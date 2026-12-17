import { AppError } from '@novel-studio/core'
import { readZip } from './zipReader'

/** Typed error copy for any unreadable or structurally invalid DOCX file. */
export const DOCX_INVALID_MESSAGE = 'DOCX 手稿无效'

/** Stricter archive limits for Word manuscripts (images are ignored, text is small). */
export const DOCX_ZIP_LIMITS = {
  maxEntries: 1000,
  maxEntryUncompressedBytes: 32 * 1024 * 1024,
  maxTotalUncompressedBytes: 64 * 1024 * 1024
} as const

const DOCUMENT_PATH = 'word/document.xml'
const SKIP_CONTAINERS = new Set(['w:del', 'w:instrText', 'w:txbxContent', 'mc:Fallback'])
const HEADING_STYLE_PATTERN = /^(?:heading|标题)\s*([1-9])$/i

interface CurrentParagraph {
  text: string
  style: string | null
  outlineLevel: number | null
}

function invalid(): never {
  throw new AppError('INVALID_INPUT', DOCX_INVALID_MESSAGE)
}

function isValidCodePoint(cp: number): boolean {
  return (
    Number.isInteger(cp) &&
    cp > 0 &&
    cp <= 0x10ffff &&
    !(cp >= 0xd800 && cp <= 0xdfff)
  )
}

/** Decodes the five XML entities plus numeric character references; invalid ones stay literal. */
function decodeXmlEntities(value: string): string {
  return value.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const codePoint = Number.parseInt(body.slice(2), 16)
      return isValidCodePoint(codePoint) ? String.fromCodePoint(codePoint) : match
    }
    if (body.startsWith('#')) {
      const codePoint = Number.parseInt(body.slice(1), 10)
      return isValidCodePoint(codePoint) ? String.fromCodePoint(codePoint) : match
    }
    switch (body) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default:
        return match
    }
  })
}

/** Finds the `>` closing a tag, ignoring `>` inside quoted attribute values. */
function findTagEnd(xml: string, from: number): number {
  let quote: string | null = null
  for (let index = from; index < xml.length; index += 1) {
    const character = xml[index]
    if (quote !== null) {
      if (character === quote) {
        quote = null
      }
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      continue
    }
    if (character === '>') {
      return index
    }
  }
  return -1
}

function readAttr(attrs: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
  const match = pattern.exec(attrs)
  if (match === null) {
    return null
  }
  return decodeXmlEntities(match[1] ?? match[2] ?? '')
}

function headingLevelFor(style: string | null, outlineLevel: number | null): number | null {
  if (outlineLevel !== null && outlineLevel >= 0 && outlineLevel <= 2) {
    return outlineLevel + 1
  }
  if (style === null) {
    return null
  }
  const trimmed = style.trim()
  const matched = HEADING_STYLE_PATTERN.exec(trimmed)
  if (matched !== null) {
    const level = Number(matched[1])
    return level <= 3 ? level : null
  }
  // Localized Word builds sometimes use bare numeric style ids for built-in headings.
  if (trimmed === '1' || trimmed === '2' || trimmed === '3') {
    return Number(trimmed)
  }
  return null
}

function emitParagraph(target: string[], paragraph: CurrentParagraph): void {
  const text = paragraph.text.replace(/\r\n?/g, '\n').trim()
  if (text.length === 0) {
    return
  }
  const level = headingLevelFor(paragraph.style, paragraph.outlineLevel)
  if (level !== null) {
    const title = text.replace(/\s+/g, ' ').trim()
    if (title.length > 0) {
      target.push(`${'#'.repeat(level)} ${title}`)
    }
    return
  }
  target.push(text)
}

function convertDocumentXml(xml: string): string {
  const paragraphs: string[] = []
  const stack: string[] = []
  let paragraphDepth = 0
  let current: CurrentParagraph | null = null
  let capturingText = false
  let sawDocument = false
  let sawBody = false
  let index = 0

  const ancestorSkipped = (): boolean => stack.some((name) => SKIP_CONTAINERS.has(name))

  while (index < xml.length) {
    if (xml[index] !== '<') {
      const nextTag = xml.indexOf('<', index)
      const end = nextTag === -1 ? xml.length : nextTag
      if (capturingText && paragraphDepth === 1 && current !== null) {
        current.text += decodeXmlEntities(xml.slice(index, end))
      }
      index = end
      continue
    }

    if (xml.startsWith('<!--', index)) {
      const end = xml.indexOf('-->', index + 4)
      if (end === -1) invalid()
      index = end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', index)) {
      const end = xml.indexOf(']]>', index + 9)
      if (end === -1) invalid()
      if (capturingText && paragraphDepth === 1 && current !== null) {
        current.text += xml.slice(index + 9, end)
      }
      index = end + 3
      continue
    }
    if (xml.startsWith('<?', index)) {
      const end = xml.indexOf('?>', index + 2)
      if (end === -1) invalid()
      index = end + 2
      continue
    }
    if (xml.startsWith('<!', index)) {
      const end = findTagEnd(xml, index + 2)
      if (end === -1) invalid()
      index = end + 1
      continue
    }

    const tagEnd = findTagEnd(xml, index + 1)
    if (tagEnd === -1) invalid()
    const raw = xml.slice(index + 1, tagEnd)
    index = tagEnd + 1

    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim()
      if (name.length === 0 || stack.length === 0 || stack[stack.length - 1] !== name) {
        invalid()
      }
      stack.pop()
      if (name === 'w:t') {
        capturingText = false
      }
      if (name === 'w:p' && !ancestorSkipped()) {
        if (paragraphDepth === 1 && current !== null) {
          emitParagraph(paragraphs, current)
        }
        paragraphDepth -= 1
        if (paragraphDepth === 0) {
          current = null
        }
      }
      continue
    }

    const selfClosing = raw.endsWith('/')
    const body = selfClosing ? raw.slice(0, -1) : raw
    const nameMatch = /^([^\s/>]+)/.exec(body)
    if (nameMatch === null) invalid()
    const name = nameMatch[1]!
    const attrs = body.slice(nameMatch[0].length)
    const skipped = ancestorSkipped()

    if (name === 'w:document') sawDocument = true
    if (name === 'w:body') sawBody = true

    if (!skipped) {
      if (name === 'w:p') {
        if (!selfClosing) {
          if (paragraphDepth === 0) {
            current = { text: '', style: null, outlineLevel: null }
          }
          paragraphDepth += 1
        }
      } else if (name === 'w:t') {
        if (!selfClosing && paragraphDepth === 1) {
          capturingText = true
        }
      } else if (name === 'w:tab') {
        if (paragraphDepth === 1 && current !== null) current.text += '\t'
      } else if (name === 'w:br' || name === 'w:cr') {
        if (paragraphDepth === 1 && current !== null) current.text += '\n'
      } else if (name === 'w:pStyle') {
        if (paragraphDepth === 1 && current !== null) {
          const value = readAttr(attrs, 'w:val')
          if (value !== null) current.style = value
        }
      } else if (name === 'w:outlineLvl') {
        if (paragraphDepth === 1 && current !== null) {
          const value = readAttr(attrs, 'w:val')?.trim() ?? ''
          if (/^\d+$/.test(value)) current.outlineLevel = Number(value)
        }
      }
    }

    if (!selfClosing) {
      stack.push(name)
    }
  }

  if (stack.length > 0 || paragraphDepth !== 0 || capturingText) {
    invalid()
  }
  if (!sawDocument || !sawBody) {
    invalid()
  }
  return paragraphs.join('\n\n')
}

/**
 * Converts a `.docx` archive into Markdown-like manuscript text understood by
 * the manuscript parser: Heading 1–3 styles (or outline levels 0–2) become
 * `#`/`##`/`###` headings, body paragraphs are separated by blank lines, and
 * tabs/line breaks inside runs are preserved. Images, list numbering, headers,
 * footnotes, comments, deleted text, text boxes, and field instructions are
 * ignored. Any malformed archive or XML throws `INVALID_INPUT('DOCX 手稿无效')`.
 */
export function convertDocxToManuscriptText(archive: Buffer): string {
  let entries: ReturnType<typeof readZip>
  try {
    entries = readZip(archive, DOCX_ZIP_LIMITS)
  } catch {
    invalid()
  }
  const documentEntry = entries.find((entry) => entry.path === DOCUMENT_PATH)
  if (documentEntry === undefined) {
    invalid()
  }
  let xml: string
  try {
    xml = new TextDecoder('utf-8', { fatal: true }).decode(documentEntry.content)
  } catch {
    invalid()
  }
  if (xml.charCodeAt(0) === 0xfeff) {
    xml = xml.slice(1)
  }
  return convertDocumentXml(xml)
}
