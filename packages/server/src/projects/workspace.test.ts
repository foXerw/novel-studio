import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProjectManifest } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import {
  makeProjectFolderName,
  readProjectManifest,
  sanitizeFolderName,
  trashPath,
  writeProjectManifest
} from './workspace'

const ILLEGAL_PUNCTUATION = '<>:"/\\|?*'
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

function hasIllegalCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.codePointAt(0) ?? 0
    return ILLEGAL_PUNCTUATION.includes(character) || code <= 0x1f || (code >= 0x7f && code <= 0x9f)
  })
}

describe('sanitizeFolderName', () => {
  it('keeps Chinese characters and returns a non-empty name', () => {
    expect(sanitizeFolderName('星海拾荒者')).toBe('星海拾荒者')
  })

  it.each([
    'a<b>c:d"e/f\\g|h?i*j',
    '星球?*: /\\|<>大战',
    'name.',
    'name   ',
    ' ... ',
    '\u0000\u0001\u001fcontrol',
    'CON',
    'con',
    'PRN',
    'AUX',
    'NUL',
    'COM1',
    'com9',
    'LPT1',
    'lpt9'
  ])('produces a Windows-safe folder name for %j', (title) => {
    const name = sanitizeFolderName(title)

    expect(name.length).toBeGreaterThan(0)
    expect(hasIllegalCharacter(name)).toBe(false)
    expect(name).not.toMatch(/[ .]$/)
    expect(WINDOWS_RESERVED.test(name.split('.')[0])).toBe(false)
  })

  it('falls back to a stable name when everything is stripped', () => {
    expect(sanitizeFolderName('')).toBe('project')
    expect(sanitizeFolderName('   ')).toBe('project')
    expect(sanitizeFolderName('...')).toBe('project')
    expect(sanitizeFolderName('///')).toBe('project')
  })

  it('caps very long titles at a safe length', () => {
    const name = sanitizeFolderName('长'.repeat(300))

    expect(name.length).toBeGreaterThan(0)
    expect(Array.from(name).length).toBeLessThanOrEqual(80)
  })
})

describe('makeProjectFolderName', () => {
  it('appends the first eight characters of the project id', () => {
    const id = '12345678-aaaa-bbbb-cccc-1234567890ab'

    expect(makeProjectFolderName('星海拾荒者', id)).toBe('星海拾荒者-12345678')
  })

  it('stays unique when different titles sanitize to the same string', () => {
    const first = makeProjectFolderName('A/B', '11111111-aaaa-bbbb-cccc-1234567890ab')
    const second = makeProjectFolderName('A:B', '22222222-aaaa-bbbb-cccc-1234567890ab')

    expect(first).toBe('A-B-11111111')
    expect(second).toBe('A-B-22222222')
    expect(first).not.toBe(second)
  })
})

describe('trashPath', () => {
  it('returns the canonical workspace trash location for a project id', () => {
    expect(trashPath('/workspace', 'abc123')).toBe(join('/workspace', '.trash', 'abc123'))
  })
})

describe('project manifest', () => {
  it('round-trips the manifest and replaces it atomically', () => {
    const dir = mkdtempSync(join(tmpdir(), 'novel-studio-manifest-'))
    try {
      const manifest: ProjectManifest = {
        schemaVersion: 1,
        projectId: '12345678-aaaa-bbbb-cccc-1234567890ab',
        title: '星海拾荒者',
        genre: '科幻',
        premise: '一句话核心',
        createdAt: '2026-12-13T00:00:00.000Z'
      }

      writeProjectManifest(dir, manifest)

      expect(readProjectManifest(dir)).toEqual(manifest)
      expect(JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'))).toEqual(manifest)
      expect(readdirSync(dir).filter((file) => file.endsWith('.tmp'))).toEqual([])

      writeProjectManifest(dir, { ...manifest, title: '新书名' })
      expect(readProjectManifest(dir).title).toBe('新书名')
      expect(readdirSync(dir).filter((file) => file.endsWith('.tmp'))).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
