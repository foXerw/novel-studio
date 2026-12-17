import { AppError } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { DOCX_INVALID_MESSAGE, convertDocxToManuscriptText } from './docxManuscript'
import { buildZip } from './zipWriter'

function makeDocx(bodyXml: string): Buffer {
  return buildZip([
    {
      path: 'word/document.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}</w:body></w:document>`
    }
  ])
}

function paragraph(text: string): string {
  return `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
}

function styledParagraph(style: string, text: string): string {
  return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`
}

function expectInvalid(archive: Buffer): void {
  try {
    convertDocxToManuscriptText(archive)
    expect.unreachable('conversion should have thrown')
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    expect((error as AppError).code).toBe('INVALID_INPUT')
    expect((error as AppError).message).toBe(DOCX_INVALID_MESSAGE)
  }
}

describe('convertDocxToManuscriptText', () => {
  it('joins body paragraphs with blank lines', () => {
    const archive = makeDocx(paragraph('第一段。') + paragraph('第二段。'))

    expect(convertDocxToManuscriptText(archive)).toBe('第一段。\n\n第二段。')
  })

  it('converts heading styles into Markdown headings', () => {
    const archive = makeDocx(
      styledParagraph('Heading1', '第一章 雨夜') +
        paragraph('正文。') +
        styledParagraph('Heading 1', '第一节一') +
        styledParagraph('标题 1', '中文样式一') +
        styledParagraph('标题3', '中文样式三') +
        styledParagraph('Heading2', '第二节') +
        styledParagraph('1', '本地化样式')
    )

    expect(convertDocxToManuscriptText(archive)).toBe(
      [
        '# 第一章 雨夜',
        '正文。',
        '# 第一节一',
        '# 中文样式一',
        '### 中文样式三',
        '## 第二节',
        '# 本地化样式'
      ].join('\n\n')
    )
  })

  it('uses outline levels 0-2 and ignores higher outline levels or styles', () => {
    const outline = (value: number, text: string): string =>
      `<w:p><w:pPr><w:outlineLvl w:val="${value}"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`
    const archive = makeDocx(
      `<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:outlineLvl w:val="1"/></w:pPr><w:r><w:t>大纲优先</w:t></w:r></w:p>` +
        outline(2, '三级') +
        `<w:p><w:pPr><w:pStyle w:val="Heading4"/></w:pPr><w:r><w:t>四级样式</w:t></w:r></w:p>` +
        outline(3, '四级大纲') +
        styledParagraph('Heading4', '四级样式二') +
        styledParagraph('Title', '文档标题')
    )

    expect(convertDocxToManuscriptText(archive)).toBe(
      ['## 大纲优先', '### 三级', '四级样式', '四级大纲', '四级样式二', '文档标题'].join('\n\n')
    )
  })

  it('concatenates runs and converts tabs, line breaks, and carriage returns', () => {
    const archive = makeDocx(
      `<w:p><w:r><w:t>甲</w:t></w:r><w:r><w:tab/><w:t>乙</w:t><w:br/><w:t>丙</w:t><w:cr/><w:t>丁</w:t></w:r></w:p>`
    )

    expect(convertDocxToManuscriptText(archive)).toBe('甲\t乙\n丙\n丁')
  })

  it('decodes XML entities in text and attributes and leaves invalid ones literal', () => {
    const archive = makeDocx(
      paragraph('A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos; &#20013;&#x6587; &#x1F600; &unknown;') +
        `<w:p><w:pPr><w:pStyle w:val="Heading&#49;" w:custom="a&gt;b"/></w:pPr><w:r><w:t>实体标题</w:t></w:r></w:p>`
    )

    expect(convertDocxToManuscriptText(archive)).toBe(
      `A & B <C> "D" 'E' 中文 😀 &unknown;\n\n# 实体标题`
    )
  })

  it('ignores comments, processing instructions, and decodes CDATA literally', () => {
    const archive = makeDocx(
      `<!-- <w:p><w:r><w:t>注释不应出现</w:t></w:r></w:p> -->` +
        paragraph('保留 <![CDATA[<原始> & 文本]]> 后缀')
    )

    expect(convertDocxToManuscriptText(archive)).toBe('保留 <原始> & 文本 后缀')
  })

  it('skips deleted text, field instructions, text boxes, and fallback content', () => {
    const archive = makeDocx(
      `<w:p><w:r><w:t>保留</w:t></w:r><w:del><w:r><w:t>删除</w:t></w:r></w:del><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:t>结尾</w:t></w:r></w:p>` +
        `<w:p><w:r><w:t>外</w:t></w:r><w:r><mc:AlternateContent><mc:Choice><w:txbxContent><w:p><w:r><w:t>文本框</w:t></w:r></w:p></w:txbxContent></mc:Choice><mc:Fallback><w:p><w:r><w:t>回退文本</w:t></w:r></w:p></mc:Fallback></mc:AlternateContent></w:r></w:p>`
    )

    expect(convertDocxToManuscriptText(archive)).toBe('保留结尾\n\n外')
  })

  it('ignores nested paragraphs inside a paragraph', () => {
    const archive = makeDocx(
      `<w:p><w:r><w:t>外层</w:t></w:r><w:p><w:r><w:t>内层</w:t></w:r></w:p></w:p>`
    )

    expect(convertDocxToManuscriptText(archive)).toBe('外层')
  })

  it('trims paragraph whitespace and skips empty or self-closing paragraphs', () => {
    const archive = makeDocx(
      `<w:p><w:r><w:t xml:space="preserve">  前后空格  </w:t></w:r></w:p>` +
        `<w:p><w:r><w:t>   </w:t></w:r></w:p>` +
        `<w:p/>` +
        paragraph('中 间 空格') +
        `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">  标题</w:t><w:br/><w:t>换行  </w:t></w:r></w:p>`
    )

    expect(convertDocxToManuscriptText(archive)).toBe('前后空格\n\n中 间 空格\n\n# 标题 换行')
  })

  it('returns an empty string for an empty body', () => {
    expect(convertDocxToManuscriptText(makeDocx(''))).toBe('')
    expect(convertDocxToManuscriptText(makeDocx('<w:p/><w:p><w:r><w:t>  </w:t></w:r></w:p>'))).toBe(
      ''
    )
  })

  it('handles single-quoted attributes and attributes containing angle brackets', () => {
    const archive = makeDocx(
      `<w:p><w:pPr><w:pStyle w:val='Heading1' w:note="a > b"/></w:pPr><w:r><w:t>引号</w:t></w:r></w:p>`
    )

    expect(convertDocxToManuscriptText(archive)).toBe('# 引号')
  })

  it('rejects non-zip input and archives without word/document.xml', () => {
    expectInvalid(Buffer.from('not a zip at all'))
    expectInvalid(buildZip([{ path: 'word/other.xml', content: '<w:document/>' }]))
    expectInvalid(buildZip([{ path: 'word/document.xml', content: 'x' }]).subarray(0, 30))
  })

  it('rejects invalid UTF-8 XML and documents without w:document or w:body', () => {
    expectInvalid(
      buildZip([{ path: 'word/document.xml', content: Buffer.from([0xff, 0xfe, 0x00, 0x3c]) }])
    )
    expectInvalid(
      buildZip([{ path: 'word/document.xml', content: '<w:body><w:p/></w:body>' }])
    )
    expectInvalid(
      buildZip([{ path: 'word/document.xml', content: '<w:document><w:p/></w:document>' }])
    )
  })

  it('rejects malformed or unbalanced XML', () => {
    const wrap = (body: string): Buffer =>
      buildZip([
        {
          path: 'word/document.xml',
          content: `<w:document><w:body>${body}</w:body></w:document>`
        }
      ])

    expectInvalid(wrap('<w:p><w:r><w:t>x</w:t></w:p></w:r>'))
    expectInvalid(wrap('<w:p><w:r><w:t>x</w:t></w:r></w:p></w:body></w:document>'))
    expectInvalid(
      buildZip([
        {
          path: 'word/document.xml',
          content: '<w:document><w:body><w:p><w:r><w:t>x</w:t></w:r></w:p></w:body>'
        }
      ])
    )
    expectInvalid(wrap('<w:p><w:r><w:t>未闭合'))
    expectInvalid(wrap('<!-- unterminated'))
    expectInvalid(wrap('<w:p><w:r><w:t>x</w:t></w:r></w:p><w:p'))
  })
})
