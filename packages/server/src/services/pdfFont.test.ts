import { join } from 'node:path'
import { AppError } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { buildTestTrueTypeFont } from './pdfTestUtils'
import {
  PDF_FONT_ENV,
  PDF_FONT_NOT_FOUND_MESSAGE,
  discoverPdfFont,
  pdfFontCandidatePaths
} from './pdfFont'

function makeFilesystem(files: Record<string, Buffer>) {
  const reads: string[] = []
  const map = new Map(Object.entries(files))
  return {
    reads,
    exists: (path: string): boolean => map.has(path),
    readFile: (path: string): Buffer => {
      reads.push(path)
      const value = map.get(path)
      if (value === undefined) throw new Error(`ENOENT: ${path}`)
      return Buffer.from(value)
    }
  }
}

describe('pdfFontCandidatePaths', () => {
  it('puts the trimmed env override first and lists Windows font candidates', () => {
    const options = {
      platform: 'win32' as const,
      env: { [PDF_FONT_ENV]: '  D:/fonts/custom.ttf  ', SystemRoot: 'R:\\Win' }
    }
    const candidates = pdfFontCandidatePaths(options)

    expect(candidates[0]).toBe('D:/fonts/custom.ttf')
    expect(candidates).toEqual([
      'D:/fonts/custom.ttf',
      join('R:\\Win', 'Fonts', 'simhei.ttf'),
      join('R:\\Win', 'Fonts', 'Deng.ttf'),
      join('R:\\Win', 'Fonts', 'Dengb.ttf'),
      join('R:\\Win', 'Fonts', 'msyh.ttc'),
      join('R:\\Win', 'Fonts', 'simsun.ttc')
    ])
  })

  it('falls back to windir and C:\\Windows and ignores blank env values', () => {
    const windir = pdfFontCandidatePaths({
      platform: 'win32',
      env: { [PDF_FONT_ENV]: '   ', windir: 'W:\\Windows' }
    })
    expect(windir[0]).toBe(join('W:\\Windows', 'Fonts', 'simhei.ttf'))

    const defaultRoot = pdfFontCandidatePaths({ platform: 'win32', env: {} })
    expect(defaultRoot[0]).toBe(join('C:\\Windows', 'Fonts', 'simhei.ttf'))
  })

  it('lists macOS and Linux candidates and deduplicates repeatedly', () => {
    const darwin = pdfFontCandidatePaths({ platform: 'darwin', env: {} })
    expect(darwin).toEqual([
      '/System/Library/Fonts/STHeiti Medium.ttc',
      '/System/Library/Fonts/Hiragino Sans GB.ttc',
      '/System/Library/Fonts/Supplemental/Songti.ttc',
      '/Library/Fonts/Arial Unicode.ttf'
    ])

    const linux = pdfFontCandidatePaths({ platform: 'linux', env: {} })
    expect(linux).toEqual([
      '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
      '/usr/share/fonts/truetype/arphic/uming.ttc',
      '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
      '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'
    ])

    const duplicate = pdfFontCandidatePaths({
      platform: 'win32',
      env: { [PDF_FONT_ENV]: join('C:\\Windows', 'Fonts', 'simhei.ttf') }
    })
    expect(new Set(duplicate).size).toBe(duplicate.length)
    expect(duplicate.filter((path) => path.endsWith('simhei.ttf'))).toHaveLength(1)

    expect(pdfFontCandidatePaths({ platform: 'freebsd', env: {} })).toEqual([])
    expect(
      pdfFontCandidatePaths({ platform: 'freebsd', env: { [PDF_FONT_ENV]: 'X:/f.ttf' } })
    ).toEqual(['X:/f.ttf'])
  })
})

describe('discoverPdfFont', () => {
  it('returns the env override when it is a valid CJK TrueType font', () => {
    const customPath = 'D:/fonts/custom.ttf'
    const fontBuffer = buildTestTrueTypeFont({
      chars: '第一章的ABC',
      postScriptName: 'EnvOverrideFont'
    })
    const fs = makeFilesystem({ [customPath]: fontBuffer })

    const font = discoverPdfFont({
      platform: 'win32',
      env: { [PDF_FONT_ENV]: ` ${customPath} `, SystemRoot: 'R:\\Win' },
      exists: fs.exists,
      readFile: fs.readFile
    })

    expect(font.postScriptName).toBe('EnvOverrideFont')
    expect(fs.reads).toEqual([customPath])
  })

  it('skips missing, unreadable, invalid, CFF, and non-CJK candidates until one qualifies', () => {
    const root = 'R:\\Win'
    const simhei = join(root, 'Fonts', 'simhei.ttf')
    const deng = join(root, 'Fonts', 'Deng.ttf')
    const dengb = join(root, 'Fonts', 'Dengb.ttf')
    const msyh = join(root, 'Fonts', 'msyh.ttc')
    const simsun = join(root, 'Fonts', 'simsun.ttc')
    const goodCollection = buildTestTrueTypeFont({
      chars: '第一章的测试',
      postScriptName: 'WinCollectionFont',
      collection: true
    })
    const fs = makeFilesystem({
      [deng]: Buffer.from('not a font'),
      [dengb]: buildTestTrueTypeFont({ chars: 'ABC', postScriptName: 'LatinOnly' }),
      [msyh]: goodCollection,
      [simsun]: buildTestTrueTypeFont({ chars: '第一章的', postScriptName: 'NeverReached' })
    })
    const originalRead = fs.readFile
    const unreadable = simhei
    const readFile = (path: string): Buffer => {
      if (path === unreadable) {
        fs.reads.push(path)
        throw new Error('EACCES')
      }
      return originalRead(path)
    }

    const font = discoverPdfFont({
      platform: 'win32',
      env: { SystemRoot: root, [PDF_FONT_ENV]: 'D:/missing/custom.ttf' },
      exists: (path) =>
        path === unreadable || path === 'D:/missing/custom.ttf' || fs.exists(path),
      readFile
    })

    expect(font.postScriptName).toBe('WinCollectionFont')
    expect(font.data.subarray(0, 4).toString('latin1')).not.toBe('ttcf')
    expect(font.glyphIdForCodePoint('第'.codePointAt(0) ?? 0)).toBeGreaterThan(0)
    expect(fs.reads).toEqual([
      'D:/missing/custom.ttf',
      unreadable,
      deng,
      dengb,
      msyh
    ])
  })

  it('skips CFF/OpenType candidates even when their files are readable', () => {
    const path = 'C:/fonts/cff.otf'
    const otto = Buffer.alloc(12)
    otto.write('OTTO', 0, 'latin1')
    const fs = makeFilesystem({ [path]: otto })

    expect(() =>
      discoverPdfFont({
        platform: 'win32',
        env: { [PDF_FONT_ENV]: path },
        exists: fs.exists,
        readFile: fs.readFile
      })
    ).toThrowError(PDF_FONT_NOT_FOUND_MESSAGE)
  })

  it('throws the typed not-found error when no candidate qualifies', () => {
    const fs = makeFilesystem({
      'C:/a.ttf': buildTestTrueTypeFont({ chars: 'ABC', postScriptName: 'LatinOnly' })
    })
    try {
      discoverPdfFont({
        platform: 'linux',
        env: { [PDF_FONT_ENV]: 'C:/a.ttf' },
        exists: (path) => fs.exists(path) || path === '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
        readFile: fs.readFile
      })
      throw new Error('expected discoverPdfFont to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(AppError)
      if (error instanceof AppError) {
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe(PDF_FONT_NOT_FOUND_MESSAGE)
      }
    }
  })

  it('reads a duplicated candidate path only once', () => {
    const customPath = join('C:\\Windows', 'Fonts', 'simhei.ttf')
    const fs = makeFilesystem({
      [customPath]: buildTestTrueTypeFont({
        chars: '第一章的',
        postScriptName: 'DuplicateCandidateFont'
      })
    })
    const font = discoverPdfFont({
      platform: 'win32',
      env: { [PDF_FONT_ENV]: customPath },
      exists: fs.exists,
      readFile: fs.readFile
    })
    expect(font.postScriptName).toBe('DuplicateCandidateFont')
    expect(fs.reads).toEqual([customPath])
  })
})
