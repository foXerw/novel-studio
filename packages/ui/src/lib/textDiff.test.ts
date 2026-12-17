import { describe, expect, it } from 'vitest'
import { diffLines } from './textDiff'

describe('diffLines', () => {
  it('marks identical text as unchanged with old and new line numbers', () => {
    expect(diffLines('第一行\n第二行', '第一行\n第二行')).toEqual([
      { kind: 'same', text: '第一行', oldLineNo: 1, newLineNo: 1 },
      { kind: 'same', text: '第二行', oldLineNo: 2, newLineNo: 2 }
    ])
  })

  it('reports insertions with only new line numbers', () => {
    expect(diffLines('甲\n乙', '甲\n新增\n乙')).toEqual([
      { kind: 'same', text: '甲', oldLineNo: 1, newLineNo: 1 },
      { kind: 'added', text: '新增', oldLineNo: null, newLineNo: 2 },
      { kind: 'same', text: '乙', oldLineNo: 2, newLineNo: 3 }
    ])
  })

  it('reports deletions with only old line numbers', () => {
    expect(diffLines('甲\n乙\n丙', '甲\n丙')).toEqual([
      { kind: 'same', text: '甲', oldLineNo: 1, newLineNo: 1 },
      { kind: 'removed', text: '乙', oldLineNo: 2, newLineNo: null },
      { kind: 'same', text: '丙', oldLineNo: 3, newLineNo: 2 }
    ])
  })

  it('renders replacements as removed then added', () => {
    expect(diffLines('开头\n旧行\n结尾', '开头\n新行\n结尾')).toEqual([
      { kind: 'same', text: '开头', oldLineNo: 1, newLineNo: 1 },
      { kind: 'removed', text: '旧行', oldLineNo: 2, newLineNo: null },
      { kind: 'added', text: '新行', oldLineNo: null, newLineNo: 2 },
      { kind: 'same', text: '结尾', oldLineNo: 3, newLineNo: 3 }
    ])
  })

  it('handles empty texts and preserves intentional blank lines', () => {
    expect(diffLines('', '')).toEqual([])
    expect(diffLines('', '新章')).toEqual([
      { kind: 'added', text: '新章', oldLineNo: null, newLineNo: 1 }
    ])
    expect(diffLines('旧章', '')).toEqual([
      { kind: 'removed', text: '旧章', oldLineNo: 1, newLineNo: null }
    ])
    expect(diffLines('第一段\n\n第二段', '第一段\n\n第二段')).toEqual([
      { kind: 'same', text: '第一段', oldLineNo: 1, newLineNo: 1 },
      { kind: 'same', text: '', oldLineNo: 2, newLineNo: 2 },
      { kind: 'same', text: '第二段', oldLineNo: 3, newLineNo: 3 }
    ])
  })

  it('normalizes CRLF and CR line endings before diffing', () => {
    expect(diffLines('甲\r\n乙\r\n丙', '甲\n乙\n丙')).toEqual([
      { kind: 'same', text: '甲', oldLineNo: 1, newLineNo: 1 },
      { kind: 'same', text: '乙', oldLineNo: 2, newLineNo: 2 },
      { kind: 'same', text: '丙', oldLineNo: 3, newLineNo: 3 }
    ])
  })

  it('keeps shared prefix and suffix lines intact around a multi-line change', () => {
    const oldText = ['序', '保一', '旧一', '旧二', '保二', '尾'].join('\n')
    const newText = ['序', '保一', '新一', '保二', '尾'].join('\n')
    expect(diffLines(oldText, newText)).toEqual([
      { kind: 'same', text: '序', oldLineNo: 1, newLineNo: 1 },
      { kind: 'same', text: '保一', oldLineNo: 2, newLineNo: 2 },
      { kind: 'removed', text: '旧一', oldLineNo: 3, newLineNo: null },
      { kind: 'removed', text: '旧二', oldLineNo: 4, newLineNo: null },
      { kind: 'added', text: '新一', oldLineNo: null, newLineNo: 3 },
      { kind: 'same', text: '保二', oldLineNo: 5, newLineNo: 4 },
      { kind: 'same', text: '尾', oldLineNo: 6, newLineNo: 5 }
    ])
  })

  it('is deterministic for repeated invocations', () => {
    const oldText = 'a\nb\nc\nd'
    const newText = 'a\nx\nc\ny\nd'
    expect(diffLines(oldText, newText)).toEqual(diffLines(oldText, newText))
  })
})
