import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AppError } from '@novel-studio/core'
import { parseTrueTypeFont, type TrueTypeFont } from './truetypeFont'

/**
 * Locates a Chinese-capable TrueType font for PDF embedding. `NOVEL_STUDIO_PDF_FONT`
 * takes precedence, followed by common platform font paths. A candidate is
 * accepted only when it parses as a supported TrueType font and maps the probe
 * code points used by Chinese prose; everything else is skipped.
 */

export const PDF_FONT_ENV = 'NOVEL_STUDIO_PDF_FONT'
export const PDF_FONT_NOT_FOUND_MESSAGE =
  '未找到可嵌入的中文字体，无法导出 PDF（可设置环境变量 NOVEL_STUDIO_PDF_FONT 指向 TrueType 字体文件）'

export interface PdfFontDiscoveryOptions {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  exists?: (path: string) => boolean
  readFile?: (path: string) => Buffer
}

const CJK_PROBE_CODE_POINTS = [
  '第'.codePointAt(0) ?? 0,
  '章'.codePointAt(0) ?? 0,
  '的'.codePointAt(0) ?? 0,
  '一'.codePointAt(0) ?? 0
]

const WINDOWS_FONT_FILES = ['simhei.ttf', 'Deng.ttf', 'Dengb.ttf', 'msyh.ttc', 'simsun.ttc'] as const
const DARWIN_FONT_PATHS = [
  '/System/Library/Fonts/STHeiti Medium.ttc',
  '/System/Library/Fonts/Hiragino Sans GB.ttc',
  '/System/Library/Fonts/Supplemental/Songti.ttc',
  '/Library/Fonts/Arial Unicode.ttf'
] as const
const LINUX_FONT_PATHS = [
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
  '/usr/share/fonts/truetype/arphic/uming.ttc',
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'
] as const

/** Ordered, de-duplicated font candidate paths for the current platform. */
export function pdfFontCandidatePaths(options: PdfFontDiscoveryOptions = {}): string[] {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const candidates: string[] = []
  const override = env[PDF_FONT_ENV]?.trim()
  if (override !== undefined && override.length > 0) {
    candidates.push(override)
  }
  if (platform === 'win32') {
    const windowsRoot =
      env.SystemRoot?.trim() || env.windir?.trim() || 'C:\\Windows'
    for (const fileName of WINDOWS_FONT_FILES) {
      candidates.push(join(windowsRoot, 'Fonts', fileName))
    }
  } else if (platform === 'darwin') {
    candidates.push(...DARWIN_FONT_PATHS)
  } else if (platform === 'linux') {
    candidates.push(...LINUX_FONT_PATHS)
  }
  return [...new Set(candidates)]
}

/**
 * Finds and parses the first usable CJK TrueType font, or throws a typed
 * `INVALID_INPUT` error with guidance on setting `NOVEL_STUDIO_PDF_FONT`.
 */
export function discoverPdfFont(options: PdfFontDiscoveryOptions = {}): TrueTypeFont {
  const exists = options.exists ?? existsSync
  const readFile = options.readFile ?? readFileSync

  for (const candidate of pdfFontCandidatePaths(options)) {
    if (!exists(candidate)) continue
    let buffer: Buffer
    try {
      buffer = readFile(candidate)
    } catch {
      continue
    }
    let font: TrueTypeFont
    try {
      font = parseTrueTypeFont(buffer)
    } catch {
      continue
    }
    if (!CJK_PROBE_CODE_POINTS.every((codePoint) => font.hasCodePoint(codePoint))) {
      continue
    }
    return font
  }
  throw new AppError('INVALID_INPUT', PDF_FONT_NOT_FOUND_MESSAGE)
}
