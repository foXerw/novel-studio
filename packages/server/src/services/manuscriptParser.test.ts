import { countCharacters } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import {
  combineManuscriptFiles,
  splitManuscriptChapterFile,
  type ParseManuscriptFile,
  type ParsedManuscriptChapter
} from './manuscriptParser'

function markdownFile(fileName: string, content: string): ParseManuscriptFile {
  return { fileName, content, kind: 'markdown' }
}

function textFile(fileName: string, content: string): ParseManuscriptFile {
  return { fileName, content, kind: 'text' }
}

function docxFile(fileName: string, content: string): ParseManuscriptFile {
  return { fileName, content, kind: 'docx' }
}

function chapter(
  title: string,
  content: string
): ParsedManuscriptChapter {
  return { title, content, wordCount: countCharacters(content) }
}

describe('splitManuscriptChapterFile — markdown', () => {
  it('splits ATX headings at levels 1 through 3 and strips trailing hashes', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile(
        'novel.md',
        [
          '# 第一章 起点',
          '',
          '正文一。',
          '',
          '## 第二章 转折 ##',
          '',
          '正文二。',
          '',
          '### 第三章 终局 ###',
          '',
          '正文三。'
        ].join('\n')
      )
    )

    expect(chapters).toEqual([
      chapter('第一章 起点', '正文一。'),
      chapter('第二章 转折', '正文二。'),
      chapter('第三章 终局', '正文三。')
    ])
  })

  it('ignores level-4+ headings and treats their lines as content', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile(
        'novel.md',
        ['# 第一章', '正文', '#### 小标题', '更多正文'].join('\n')
      )
    )

    expect(chapters).toEqual([
      chapter('第一章', '正文\n#### 小标题\n更多正文')
    ])
  })

  it('normalizes CRLF and lone CR line endings', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile('novel.md', '# 第一章\r\n\r\n第一段。\r\n\r\n## 第二章\r\r第二段。\r')
    )

    expect(chapters).toEqual([
      chapter('第一章', '第一段。'),
      chapter('第二章', '第二段。')
    ])
  })

  it('turns non-whitespace preamble into a chapter titled after the basename', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile(
        '序章.MARKDOWN',
        '\r\n  前言第一行\r\n\r\n前言第二行  \r\n\r\n# 第一章 开端\r\n\r\n正文\r\n'
      )
    )

    expect(chapters).toEqual([
      chapter('序章', '前言第一行\n\n前言第二行'),
      chapter('第一章 开端', '正文')
    ])
  })

  it('ignores whitespace-only preamble before the first heading', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile('book.md', '\n   \n\t\n# 第一章\n正文')
    )

    expect(chapters).toEqual([chapter('第一章', '正文')])
  })

  it('treats a file with no headings as one chapter titled after the basename', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile('standalone.md', '\n  只有正文，\n没有标题。 \n')
    )

    expect(chapters).toEqual([
      chapter('standalone', '只有正文，\n没有标题。')
    ])
  })

  it('falls back to 第 N 章 when the basename is empty', () => {
    expect(
      splitManuscriptChapterFile(markdownFile('.md', '无标题正文'))
    ).toEqual([chapter('第 1 章', '无标题正文')])
    expect(
      splitManuscriptChapterFile(markdownFile('', '无标题正文'))
    ).toEqual([chapter('第 1 章', '无标题正文')])
  })

  it('drops heading-only and whitespace-only chapters', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile(
        'book.md',
        [
          '# 第一章',
          '',
          '   ',
          '',
          '## 第二章',
          '只属于第二章',
          '',
          '### 第三章',
          '\t\n'
        ].join('\n')
      )
    )

    expect(chapters).toEqual([chapter('第二章', '只属于第二章')])
  })

  it('returns an empty list for a heading-only file', () => {
    expect(
      splitManuscriptChapterFile(markdownFile('book.md', '# 第一章\n\n# 第二章\n'))
    ).toEqual([])
    expect(splitManuscriptChapterFile(markdownFile('book.md', '   \n\n'))).toEqual(
      []
    )
  })

  it('assigns fallback numbering after dropping empty chapters', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile(
        '.md',
        [
          '#   ',
          '甲',
          '# 空章节',
          '   ',
          '# 第三章',
          '丙',
          '#   ',
          '乙'
        ].join('\n')
      )
    )

    expect(chapters).toEqual([
      chapter('第 1 章', '甲'),
      chapter('第三章', '丙'),
      chapter('第 3 章', '乙')
    ])
  })

  it('preserves internal markdown and blank lines within trimmed content', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile(
        'notes.md',
        [
          '  ',
          '# 标题',
          '',
          '第一段',
          '',
          '',
          '    code block',
          '> quote',
          '',
          '# 下一章',
          '段落  ',
          ''
        ].join('\n')
      )
    )

    expect(chapters).toEqual([
      chapter('标题', '第一段\n\n\n    code block\n> quote'),
      chapter('下一章', '段落')
    ])
  })

  it('computes wordCount with countCharacters on trimmed content', () => {
    const content = '你好，世界！😀\n\n  第二段  '
    const chapters = splitManuscriptChapterFile(
      markdownFile('wc.md', `# 标题\n${content}`)
    )

    expect(chapters[0]).toEqual({
      title: '标题',
      content: '你好，世界！😀\n\n  第二段',
      wordCount: countCharacters('你好，世界！😀\n\n  第二段')
    })
    expect(chapters[0]?.wordCount).toBe(10)
  })
})

describe('splitManuscriptChapterFile — UTF-8 BOM', () => {
  it('strips a leading BOM before a single Markdown heading', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile('novel.md', '\uFEFF# 第一章 起点\n正文')
    )

    expect(chapters).toEqual([chapter('第一章 起点', '正文')])
    expect(chapters[0]?.wordCount).toBe(2)
    expect(chapters[0]?.wordCount).toBe(countCharacters('正文'))
  })

  it('strips a leading BOM before multiple Markdown headings without a preamble', () => {
    const chapters = splitManuscriptChapterFile(
      markdownFile(
        'novel.md',
        '\uFEFF# 第一章 起点\r\n正文一。\r\n\r\n# 第二章 归途\r\n正文二。'
      )
    )

    expect(chapters).toHaveLength(2)
    expect(chapters).toEqual([
      chapter('第一章 起点', '正文一。'),
      chapter('第二章 归途', '正文二。')
    ])
    for (const item of chapters) {
      expect(item.title).not.toContain('\uFEFF')
      expect(item.content).not.toContain('\uFEFF')
      expect(item.wordCount).toBe(countCharacters(item.content))
    }
  })

  it('strips a leading BOM from text manuscripts without inflating word counts', () => {
    const chapters = splitManuscriptChapterFile(
      textFile(
        'book.txt',
        '\uFEFF第一章 起点\r\n正文一。\r\n第二章 归途\r\n正文二。'
      )
    )

    expect(chapters).toEqual([
      chapter('第一章 起点', '正文一。'),
      chapter('第二章 归途', '正文二。')
    ])
    expect(chapters[0]?.wordCount).toBe(countCharacters('正文一。'))
  })

  it('keeps BOM-prefixed text preamble content without the BOM', () => {
    const chapters = splitManuscriptChapterFile(
      textFile('book.txt', '\uFEFF前言\n\n第一章 起点\n正文')
    )

    expect(chapters).toEqual([
      chapter('book', '前言'),
      chapter('第一章 起点', '正文')
    ])
  })
})

describe('splitManuscriptChapterFile — text', () => {
  it('splits 章 and 卷 headings and titles chapters with the full heading line', () => {
    const chapters = splitManuscriptChapterFile(
      textFile(
        '我的小说.txt',
        [
          '第一章 起点',
          '正文一',
          '',
          '第12章 标题',
          '正文二',
          '',
          '第一卷',
          '正文三',
          '  第3卷 终章  ',
          '正文四'
        ].join('\n')
      )
    )

    expect(chapters).toEqual([
      chapter('第一章 起点', '正文一'),
      chapter('第12章 标题', '正文二'),
      chapter('第一卷', '正文三'),
      chapter('第3卷 终章', '正文四')
    ])
  })

  it('supports full-width digits, punctuation separators, and no-title headings', () => {
    const chapters = splitManuscriptChapterFile(
      textFile(
        'book.txt',
        [
          '第１章：序',
          '甲',
          '第2章、乙',
          '乙文',
          '第3章.丙',
          '丙文',
          '第4章-丁',
          '丁文',
          '第5章　戊',
          '戊文',
          '第十二章',
          '己文',
          '第 6 章 空格',
          '庚文'
        ].join('\n')
      )
    )

    expect(chapters).toEqual([
      chapter('第１章：序', '甲'),
      chapter('第2章、乙', '乙文'),
      chapter('第3章.丙', '丙文'),
      chapter('第4章-丁', '丁文'),
      chapter('第5章　戊', '戊文'),
      chapter('第十二章', '己文'),
      chapter('第 6 章 空格', '庚文')
    ])
  })

  it('does not treat chapter-like text inside a line as a heading', () => {
    const chapters = splitManuscriptChapterFile(
      textFile('book.txt', '第一章\n他说第一章写完了，第2章还没开始。')
    )

    expect(chapters).toEqual([
      chapter('第一章', '他说第一章写完了，第2章还没开始。')
    ])
  })

  it('normalizes CRLF line endings for text files', () => {
    const chapters = splitManuscriptChapterFile(
      textFile('book.txt', '第一章 起点\r\n正文一\r\n\r\n第二章 终点\r\n正文二\r\n')
    )

    expect(chapters).toEqual([
      chapter('第一章 起点', '正文一'),
      chapter('第二章 终点', '正文二')
    ])
  })

  it('turns non-whitespace preamble into a chapter titled after the basename', () => {
    const chapters = splitManuscriptChapterFile(
      textFile(
        '我的小说.TXT',
        '  前言第一行\n\n前言第二行\n\n第一章 起点\n正文\n'
      )
    )

    expect(chapters).toEqual([
      chapter('我的小说', '前言第一行\n\n前言第二行'),
      chapter('第一章 起点', '正文')
    ])
  })

  it('uses 第 N 章 fallback for preamble when the basename is empty', () => {
    const chapters = splitManuscriptChapterFile(
      textFile('.txt', '前言\n\n第一章 起点\n正文')
    )

    expect(chapters).toEqual([
      chapter('第 1 章', '前言'),
      chapter('第一章 起点', '正文')
    ])
  })

  it('treats a file with no chapter headings as one chapter titled after the basename', () => {
    const chapters = splitManuscriptChapterFile(
      textFile('短篇.TXT', '\n第一段。\n\n第二段。\n')
    )

    expect(chapters).toEqual([
      chapter('短篇', '第一段。\n\n第二段。')
    ])
  })

  it('falls back to 第 1 章 for no-heading content with an empty basename', () => {
    expect(splitManuscriptChapterFile(textFile('.txt', '只有正文'))).toEqual([
      chapter('第 1 章', '只有正文')
    ])
  })

  it('drops heading-only and whitespace-only chapters', () => {
    const chapters = splitManuscriptChapterFile(
      textFile(
        'book.txt',
        ['第一章', '', '第二章 起点', '正文', '第三章', '   '].join('\n')
      )
    )

    expect(chapters).toEqual([chapter('第二章 起点', '正文')])
    expect(
      splitManuscriptChapterFile(textFile('book.txt', '第一章\n\n第二章\n'))
    ).toEqual([])
    expect(splitManuscriptChapterFile(textFile('book.txt', '  \n\t'))).toEqual([])
  })

  it('preserves internal blank lines within trimmed chapter content', () => {
    const chapters = splitManuscriptChapterFile(
      textFile(
        'book.txt',
        ['第一章', '', '第一段', '', '', '第二段', '', '第二章', '下一段'].join(
          '\n'
        )
      )
    )

    expect(chapters).toEqual([
      chapter('第一章', '第一段\n\n\n第二段'),
      chapter('第二章', '下一段')
    ])
  })

  it('counts Chinese punctuation and emoji as single code points', () => {
    const chapters = splitManuscriptChapterFile(
      textFile('book.txt', '第一章\n你好，世界！😀 ✨\n\n你 好')
    )

    expect(chapters).toEqual([
      {
        title: '第一章',
        content: '你好，世界！😀 ✨\n\n你 好',
        wordCount: 10
      }
    ])
    expect(chapters[0]?.wordCount).toBe(
      countCharacters('你好，世界！😀 ✨\n\n你 好')
    )
  })
})

describe('combineManuscriptFiles', () => {
  it('concatenates chapters in file order and sums word counts', () => {
    const files: ParseManuscriptFile[] = [
      markdownFile('a.md', '# 甲\n内容甲'),
      textFile('b.txt', '第一章 乙\n内容乙\n\n第二章 丙\n内容丙'),
      markdownFile('c.md', '# 丁\n内容丁')
    ]
    const expectedChapters = [
      chapter('甲', '内容甲'),
      chapter('第一章 乙', '内容乙'),
      chapter('第二章 丙', '内容丙'),
      chapter('丁', '内容丁')
    ]

    const combined = combineManuscriptFiles('合集', files)

    expect(combined).toEqual({
      suggestedTitle: '合集',
      chapters: expectedChapters,
      totalWords: 12
    })
    expect(combined.totalWords).toBe(
      combined.chapters.reduce((sum, item) => sum + item.wordCount, 0)
    )
  })

  it('strips supported extensions from suggestedTitle case-insensitively', () => {
    const cases: [string, string][] = [
      ['  My Novel.MD  ', 'My Novel'],
      ['story.markdown', 'story'],
      ['notes.Txt', 'notes'],
      ['manuscript.DOCX', 'manuscript'],
      ['book.v2', 'book.v2'],
      ['archive.md.zip', 'archive.md.zip']
    ]
    for (const [sourceName, expected] of cases) {
      expect(combineManuscriptFiles(sourceName, []).suggestedTitle).toBe(
        expected
      )
    }
  })

  it('uses the basename for folder-like source names without an extension', () => {
    expect(combineManuscriptFiles('我的小说', []).suggestedTitle).toBe('我的小说')
    expect(combineManuscriptFiles('books/我的小说', []).suggestedTitle).toBe(
      '我的小说'
    )
    expect(
      combineManuscriptFiles('books\\我的小说\\', []).suggestedTitle
    ).toBe('我的小说')
    expect(combineManuscriptFiles('books/我的小说.md', []).suggestedTitle).toBe(
      '我的小说'
    )
  })

  it('falls back to 导入手稿 when sourceName has no usable name', () => {
    for (const sourceName of ['', '   ', '.md', '/', '\\']) {
      expect(combineManuscriptFiles(sourceName, []).suggestedTitle).toBe(
        '导入手稿'
      )
    }
  })

  it('clamps long suggested titles to 100 UTF-16 code units without splitting surrogates', () => {
    const clampedLong = combineManuscriptFiles(
      `${'书'.repeat(120)}.md`,
      []
    ).suggestedTitle
    expect(clampedLong).toBe('书'.repeat(100))
    expect(clampedLong.length).toBe(100)

    const beforeEmoji = combineManuscriptFiles(
      `${'a'.repeat(99)}😀.md`,
      []
    ).suggestedTitle
    expect(beforeEmoji).toBe('a'.repeat(99))
    expect(beforeEmoji.length).toBeLessThanOrEqual(100)
    expect(beforeEmoji).not.toContain('\uFFFD')

    const withEmoji = combineManuscriptFiles(
      `${'a'.repeat(98)}😀b.md`,
      []
    ).suggestedTitle
    expect(withEmoji).toBe(`${'a'.repeat(98)}😀`)
    expect(withEmoji.length).toBe(100)

    const trailingSpace = combineManuscriptFiles(
      `${'b'.repeat(99)} ${'c'.repeat(10)}.md`,
      []
    ).suggestedTitle
    expect(trailingSpace).toBe('b'.repeat(99))
  })

  it('keeps short source names unchanged', () => {
    expect(combineManuscriptFiles('短书名.md', []).suggestedTitle).toBe('短书名')
    expect(
      combineManuscriptFiles(`${'a'.repeat(100)}.md`, []).suggestedTitle
    ).toBe('a'.repeat(100))
  })

  it('returns empty chapters and zero words for empty input', () => {
    expect(combineManuscriptFiles('空书.md', [])).toEqual({
      suggestedTitle: '空书',
      chapters: [],
      totalWords: 0
    })
    expect(
      combineManuscriptFiles('空书.md', [
        markdownFile('a.md', '# 只有标题\n\n# 又一个标题'),
        textFile('b.txt', '   \n\n'),
        textFile('c.txt', '第一章\n第二章')
      ])
    ).toEqual({
      suggestedTitle: '空书',
      chapters: [],
      totalWords: 0
    })
  })

  it('skips empty files while keeping order of remaining chapters', () => {
    const files: ParseManuscriptFile[] = [
      markdownFile('a.md', '# 甲\n甲文'),
      textFile('empty.txt', '   '),
      textFile('b.txt', '第一章 乙\n乙文')
    ]

    const combined = combineManuscriptFiles('书名', files)

    expect(combined.chapters).toEqual([
      chapter('甲', '甲文'),
      chapter('第一章 乙', '乙文')
    ])
    expect(combined.totalWords).toBe(4)
  })

  it('counts UTF-8 Chinese, punctuation, and emoji word counts consistently', () => {
    const content = '你好，世界！😀'
    const combined = combineManuscriptFiles('unicode', [
      textFile('a.txt', `第一章\n${content}`),
      markdownFile('b.md', '# 第二章\n✨第二段')
    ])

    expect(combined.chapters[0]?.wordCount).toBe(7)
    expect(combined.chapters[1]?.wordCount).toBe(4)
    expect(combined.totalWords).toBe(11)
    expect(combined.totalWords).toBe(
      countCharacters(content) + countCharacters('✨第二段')
    )
  })

  it('is deterministic and does not mutate input files', () => {
    const files: ParseManuscriptFile[] = [
      markdownFile('a.md', '# 甲\r\n甲文\r\n\r\n乙'),
      textFile('b.txt', '第一章 乙\r\n乙文')
    ]
    const snapshot = files.map((file) => ({ ...file }))

    const first = combineManuscriptFiles('合集.md', files)
    const second = combineManuscriptFiles('合集.md', files)

    expect(first).toEqual(second)
    expect(files).toEqual(snapshot)
    expect(first).not.toBe(second)
    expect(first.chapters).not.toBe(second.chapters)
    expect(first.chapters[0]).not.toBe(second.chapters[0])
  })
})

describe('splitManuscriptChapterFile — docx', () => {
  it('splits converted DOCX headings and Chinese chapter-heading paragraphs', () => {
    const chapters = splitManuscriptChapterFile(
      docxFile(
        '星海.docx',
        [
          '# 第一章 启程',
          '',
          '第一段。',
          '',
          '## 途中',
          '',
          '第二段。',
          '',
          '第三章 归途',
          '',
          '第三段。'
        ].join('\n')
      )
    )

    expect(chapters).toEqual([
      chapter('第一章 启程', '第一段。'),
      chapter('途中', '第二段。'),
      chapter('第三章 归途', '第三段。')
    ])
  })

  it('uses the file basename for preamble text and falls back to one chapter without headings', () => {
    const withPreamble = splitManuscriptChapterFile(
      docxFile('长夜.docx', '序言段落。\n\n第 2 章 正文\n\n正文内容。')
    )
    expect(withPreamble).toEqual([
      chapter('长夜', '序言段落。'),
      chapter('第 2 章 正文', '正文内容。')
    ])

    expect(splitManuscriptChapterFile(docxFile('无标题.docx', '只有正文。\n第二行。'))).toEqual([
      chapter('无标题', '只有正文。\n第二行。')
    ])
  })

  it('drops empty docx chapters', () => {
    const chapters = splitManuscriptChapterFile(
      docxFile('空章.docx', '# 空章节\n\n   \n\n# 有效\n\n内容。')
    )
    expect(chapters).toEqual([chapter('有效', '内容。')])
  })
})
