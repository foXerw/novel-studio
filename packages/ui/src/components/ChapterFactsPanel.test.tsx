import type { ChapterFactsView } from '@novel-studio/core'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  makeChapterFactView,
  makeChapterFactsView,
  makeFactOverrideView,
  mockApi
} from '../test/mockApi'
import { ChapterFactsPanel } from './ChapterFactsPanel'

const ENTITIES: ChapterFactsView['entities'] = [
  { id: 'entity-1', name: '林昼', type: 'character' },
  { id: 'entity-2', name: '铜铃', type: 'item' }
]

function editableView(overrides: Partial<ChapterFactsView> = {}): ChapterFactsView {
  return makeChapterFactsView({
    chapterId: 'chapter-1',
    canonRevisionId: 'rev-1',
    editable: true,
    entities: ENTITIES,
    facts: [makeChapterFactView()],
    ...overrides
  })
}

interface RenderFactsOptions {
  facts?: UiApi['chapters']['facts']
  correct?: UiApi['facts']['correct']
  onChanged?: () => void
}

function renderFacts(options: RenderFactsOptions = {}) {
  const view = editableView()
  const facts = vi.fn<UiApi['chapters']['facts']>(options.facts ?? (async () => view))
  const correct = vi.fn<UiApi['facts']['correct']>(
    options.correct ?? (async () => view)
  )
  const api = mockApi({ chapters: { facts }, facts: { correct } })
  const result = render(
    <ChapterFactsPanel
      api={api}
      chapterId="chapter-1"
      refreshToken={0}
      onChanged={options.onChanged}
    />
  )
  return { api, facts, correct, ...result }
}

function factItemFor(text: string): HTMLElement {
  const item = screen.getByText(text).closest('li')
  if (item === null) throw new Error('fact item is missing')
  return item
}

describe('ChapterFactsPanel', () => {
  it('loads and renders facts, badges, validity, quote, and overrides', async () => {
    const facts = vi.fn<UiApi['chapters']['facts']>(async () =>
      editableView({
        facts: [
          makeChapterFactView({
            validFromTick: 2,
            validToTick: 5,
            quote: '他听见影子低语。'
          })
        ],
        overrides: [
          makeFactOverrideView({ action: 'suppress', reason: '重复事实' }),
          makeFactOverrideView({
            id: 'override-2',
            action: 'replace',
            matchKey: 'entity-1|has_ability||夜视',
            reason: '原文误写'
          })
        ]
      })
    )

    renderFacts({ facts })

    expect(await screen.findByText('林昼 拥有能力 灵视')).toBeInTheDocument()
    expect(facts).toHaveBeenCalledWith({ chapterId: 'chapter-1' })

    const factItem = factItemFor('林昼 拥有能力 灵视')
    expect(within(factItem).getByText('真实')).toBeInTheDocument()
    expect(within(factItem).getByText('现实')).toBeInTheDocument()
    expect(within(factItem).getByText('有效：第 2–5 刻')).toBeInTheDocument()
    expect(within(factItem).getByText('他听见影子低语。')).toBeInTheDocument()

    const overridesSection = screen.getByText('事实覆盖').closest('section')
    if (overridesSection === null) throw new Error('overrides section is missing')
    expect(within(overridesSection).getByText('抑制')).toBeInTheDocument()
    expect(within(overridesSection).getByText('替换')).toBeInTheDocument()
    expect(
      within(overridesSection).getByText('匹配键：entity-1|has_ability||灵视')
    ).toBeInTheDocument()
    expect(within(overridesSection).getByText('理由：重复事实')).toBeInTheDocument()
    expect(
      within(overridesSection).getByText('匹配键：entity-1|has_ability||夜视')
    ).toBeInTheDocument()
    expect(within(overridesSection).getByText('理由：原文误写')).toBeInTheDocument()
  })

  it('shows the not-yet-canon hint and hides correction controls when not editable', async () => {
    renderFacts({
      facts: async () =>
        makeChapterFactsView({
          canonRevisionId: null,
          editable: false,
          entities: ENTITIES,
          facts: [makeChapterFactView({ quote: null })]
        })
    })

    expect(await screen.findByText('林昼 拥有能力 灵视')).toBeInTheDocument()
    expect(screen.getByText('本章尚未定稿，暂无可纠正的事实')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '抑制' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '替换' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '补充事实' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('主体')).not.toBeInTheDocument()
  })

  it('shows the draft-in-progress hint when a canon chapter has an unfinished draft', async () => {
    renderFacts({
      facts: async () =>
        makeChapterFactsView({
          canonRevisionId: 'rev-1',
          editable: false,
          entities: ENTITIES,
          facts: [makeChapterFactView()]
        })
    })

    expect(
      await screen.findByText('当前章节有未定稿草稿，定稿后再纠正事实')
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '抑制' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '补充事实' })).not.toBeInTheDocument()
  })

  it('shows an empty facts hint while keeping the add-fact form available', async () => {
    renderFacts({ facts: async () => editableView({ facts: [] }) })

    expect(await screen.findByText('本章还没有可纠正的已入账事实。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '补充事实' })).toBeInTheDocument()
  })

  it('reloads facts when refreshToken changes', async () => {
    const facts = vi.fn<UiApi['chapters']['facts']>()
      .mockResolvedValueOnce(editableView({ facts: [] }))
      .mockResolvedValueOnce(editableView({ facts: [makeChapterFactView()] }))
    const api = mockApi({ chapters: { facts } })

    const { rerender } = render(
      <ChapterFactsPanel api={api} chapterId="chapter-1" refreshToken={0} />
    )
    expect(await screen.findByText('本章还没有可纠正的已入账事实。')).toBeInTheDocument()

    rerender(<ChapterFactsPanel api={api} chapterId="chapter-1" refreshToken={1} />)

    expect(await screen.findByText('林昼 拥有能力 灵视')).toBeInTheDocument()
    expect(facts).toHaveBeenCalledTimes(2)
  })

  it('suppresses a fact with a trimmed reason, adopts the returned view, and notifies the page', async () => {
    const returned = editableView({
      facts: [],
      overrides: [
        makeFactOverrideView({
          action: 'suppress',
          reason: '重复事实',
          matchKey: 'entity-1|has_ability||灵视'
        })
      ]
    })
    const correct = vi.fn<UiApi['facts']['correct']>(async () => returned)
    const onChanged = vi.fn()

    renderFacts({ correct, onChanged })
    await screen.findByText('林昼 拥有能力 灵视')

    fireEvent.click(screen.getByRole('button', { name: '抑制' }))
    fireEvent.click(screen.getByRole('button', { name: '确认抑制' }))

    expect(screen.getByText('请填写抑制理由。')).toBeInTheDocument()
    expect(correct).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('抑制理由'), {
      target: { value: ' 重复事实 ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '确认抑制' }))

    await waitFor(() =>
      expect(correct).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        action: 'suppress',
        factId: 'fact-1',
        reason: '重复事实'
      })
    )
    expect(
      await screen.findByText('匹配键：entity-1|has_ability||灵视')
    ).toBeInTheDocument()
    expect(screen.queryByText('林昼 拥有能力 灵视')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '确认抑制' })).not.toBeInTheDocument()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('shows a correction alert and keeps the fact form usable when suppression fails', async () => {
    const correct = vi.fn<UiApi['facts']['correct']>(async () => {
      throw new UiError('INTERNAL', '数据库写入失败')
    })

    renderFacts({ correct })
    await screen.findByText('林昼 拥有能力 灵视')

    fireEvent.click(screen.getByRole('button', { name: '抑制' }))
    fireEvent.change(screen.getByLabelText('抑制理由'), {
      target: { value: '重复事实' }
    })
    fireEvent.click(screen.getByRole('button', { name: '确认抑制' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('修正失败')
    expect(screen.getByText('数据库写入失败')).toBeInTheDocument()
    expect(screen.getByText('林昼 拥有能力 灵视')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '确认抑制' })).toBeEnabled()
    )
    expect(screen.getByLabelText('抑制理由')).toHaveValue('重复事实')
  })

  it('replaces a fact with a changed value and selected object', async () => {
    const returned = editableView({
      facts: [
        makeChapterFactView({
          value: '夜视',
          objectId: 'entity-2',
          objectName: '铜铃'
        })
      ]
    })
    const correct = vi.fn<UiApi['facts']['correct']>(async () => returned)
    const onChanged = vi.fn()

    renderFacts({ correct, onChanged })
    await screen.findByText('林昼 拥有能力 灵视')

    fireEvent.click(screen.getByRole('button', { name: '替换' }))
    expect(screen.getByLabelText('新值')).toHaveValue('灵视')
    const objectSelect = screen.getByLabelText('替换对象')
    expect(objectSelect).toHaveValue('')
    expect(within(objectSelect).getByRole('option', { name: '（不修改）' })).toBeInTheDocument()
    expect(within(objectSelect).getByRole('option', { name: '铜铃' })).toBeInTheDocument()

    // A blank reason is blocked even when the value changed.
    fireEvent.change(screen.getByLabelText('新值'), { target: { value: '夜视' } })
    fireEvent.click(screen.getByRole('button', { name: '确认替换' }))
    expect(screen.getByText('请填写替换理由。')).toBeInTheDocument()
    expect(correct).not.toHaveBeenCalled()

    // No value/object change is blocked even with a reason.
    fireEvent.change(screen.getByLabelText('新值'), { target: { value: '灵视' } })
    fireEvent.change(screen.getByLabelText('替换理由'), {
      target: { value: '原文误写' }
    })
    fireEvent.click(screen.getByRole('button', { name: '确认替换' }))
    expect(screen.getByText('请至少修改新值或替换对象。')).toBeInTheDocument()
    expect(correct).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('新值'), { target: { value: '夜视' } })
    fireEvent.change(screen.getByLabelText('替换理由'), {
      target: { value: ' 原文误写 ' }
    })
    fireEvent.change(objectSelect, { target: { value: 'entity-2' } })
    fireEvent.click(screen.getByRole('button', { name: '确认替换' }))

    await waitFor(() =>
      expect(correct).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        action: 'replace',
        factId: 'fact-1',
        patch: { value: '夜视', objectId: 'entity-2' },
        reason: '原文误写'
      })
    )
    expect(await screen.findByText('林昼 拥有能力 铜铃')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '确认替换' })).not.toBeInTheDocument()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('clears value and object in the replace patch when emptied', async () => {
    const fact = makeChapterFactView({
      id: 'fact-2',
      objectId: 'entity-2',
      objectName: '铜铃',
      value: '旧值'
    })
    const correct = vi.fn<UiApi['facts']['correct']>(async () =>
      editableView({ facts: [] })
    )

    renderFacts({
      facts: async () => editableView({ facts: [fact] }),
      correct
    })
    await screen.findByText('林昼 拥有能力 铜铃')

    fireEvent.click(screen.getByRole('button', { name: '替换' }))
    fireEvent.change(screen.getByLabelText('新值'), { target: { value: '' } })
    const objectSelect = screen.getByLabelText('替换对象')
    const clearOption = within(objectSelect).getByRole('option', {
      name: '（清空对象）'
    }) as HTMLOptionElement
    fireEvent.change(objectSelect, { target: { value: clearOption.value } })
    fireEvent.change(screen.getByLabelText('替换理由'), {
      target: { value: '清空' }
    })
    fireEvent.click(screen.getByRole('button', { name: '确认替换' }))

    await waitFor(() =>
      expect(correct).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        action: 'replace',
        factId: 'fact-2',
        patch: { value: null, objectId: null },
        reason: '清空'
      })
    )
  })

  it('blocks an incomplete or blank-reason assertion locally without calling the API', async () => {
    const correct = vi.fn<UiApi['facts']['correct']>(async () => editableView())

    renderFacts({ facts: async () => editableView({ facts: [] }), correct })
    await screen.findByText('本章还没有可纠正的已入账事实。')

    expect(screen.getByLabelText('真值')).toHaveValue('true')
    expect(screen.getByLabelText('叙事模式')).toHaveValue('reality')

    fireEvent.click(screen.getByRole('button', { name: '补充事实' }))

    expect(screen.getByText('请选择主体。')).toBeInTheDocument()
    expect(screen.getByText('请选择谓词。')).toBeInTheDocument()
    expect(screen.getByText('请填写补充理由。')).toBeInTheDocument()
    expect(correct).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('主体'), {
      target: { value: 'entity-1' }
    })
    fireEvent.click(screen.getByRole('button', { name: '补充事实' }))

    expect(screen.queryByText('请选择主体。')).not.toBeInTheDocument()
    expect(screen.getByText('请选择谓词。')).toBeInTheDocument()
    expect(correct).not.toHaveBeenCalled()
  })

  it('asserts a fact with a full payload and then with optional fields omitted', async () => {
    const returned = editableView({
      facts: [makeChapterFactView({ id: 'fact-new', value: '回声定位' })]
    })
    const correct = vi.fn<UiApi['facts']['correct']>(async () => returned)
    const onChanged = vi.fn()

    renderFacts({ facts: async () => editableView({ facts: [] }), correct, onChanged })
    await screen.findByText('本章还没有可纠正的已入账事实。')

    fireEvent.change(screen.getByLabelText('主体'), {
      target: { value: 'entity-1' }
    })
    fireEvent.change(screen.getByLabelText('谓词'), {
      target: { value: 'has_ability' }
    })
    expect(
      within(screen.getByLabelText('谓词')).getByRole('option', { name: '拥有能力' })
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('对象'), {
      target: { value: 'entity-2' }
    })
    fireEvent.change(screen.getByLabelText('值'), {
      target: { value: ' 回声定位 ' }
    })
    fireEvent.change(screen.getByLabelText('真值'), {
      target: { value: 'belief' }
    })
    fireEvent.change(screen.getByLabelText('叙事模式'), {
      target: { value: 'flashback' }
    })
    fireEvent.change(screen.getByLabelText('补充理由'), {
      target: { value: ' 原文漏抽 ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '补充事实' }))

    await waitFor(() =>
      expect(correct).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        action: 'assert',
        assertion: {
          subjectId: 'entity-1',
          predicate: 'has_ability',
          objectId: 'entity-2',
          value: '回声定位',
          truthStatus: 'belief',
          narrativeMode: 'flashback'
        },
        reason: '原文漏抽'
      })
    )
    expect(await screen.findByText('林昼 拥有能力 回声定位')).toBeInTheDocument()
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('主体')).toHaveValue('')
    expect(screen.getByLabelText('谓词')).toHaveValue('')
    expect(screen.getByLabelText('对象')).toHaveValue('')
    expect(screen.getByLabelText('值')).toHaveValue('')
    expect(screen.getByLabelText('真值')).toHaveValue('true')
    expect(screen.getByLabelText('叙事模式')).toHaveValue('reality')
    expect(screen.getByLabelText('补充理由')).toHaveValue('')

    fireEvent.change(screen.getByLabelText('主体'), {
      target: { value: 'entity-2' }
    })
    fireEvent.change(screen.getByLabelText('谓词'), {
      target: { value: 'owns' }
    })
    fireEvent.change(screen.getByLabelText('补充理由'), {
      target: { value: '补充' }
    })
    fireEvent.click(screen.getByRole('button', { name: '补充事实' }))

    await waitFor(() =>
      expect(correct).toHaveBeenLastCalledWith({
        chapterId: 'chapter-1',
        action: 'assert',
        assertion: {
          subjectId: 'entity-2',
          predicate: 'owns',
          truthStatus: 'true',
          narrativeMode: 'reality'
        },
        reason: '补充'
      })
    )
  })

  it('shows a correction alert and keeps the assertion form usable when asserting fails', async () => {
    const correct = vi.fn<UiApi['facts']['correct']>(async () => {
      throw new UiError('INTERNAL', '数据库写入失败')
    })

    renderFacts({ facts: async () => editableView({ facts: [] }), correct })
    await screen.findByText('本章还没有可纠正的已入账事实。')

    fireEvent.change(screen.getByLabelText('主体'), {
      target: { value: 'entity-1' }
    })
    fireEvent.change(screen.getByLabelText('谓词'), {
      target: { value: 'has_ability' }
    })
    fireEvent.change(screen.getByLabelText('补充理由'), {
      target: { value: '补录' }
    })
    fireEvent.click(screen.getByRole('button', { name: '补充事实' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('修正失败')
    expect(screen.getByText('数据库写入失败')).toBeInTheDocument()
    expect(screen.getByLabelText('主体')).toHaveValue('entity-1')
    expect(screen.getByLabelText('补充理由')).toHaveValue('补录')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '补充事实' })).toBeEnabled()
    )
  })

  it('shows a load error with retry and recovers', async () => {
    const facts = vi.fn<UiApi['chapters']['facts']>()
      .mockRejectedValueOnce(new UiError('INTERNAL', '数据库读取失败'))
      .mockResolvedValueOnce(editableView())

    renderFacts({ facts })

    expect(await screen.findByText('事实读取失败')).toBeInTheDocument()
    expect(screen.getByText('数据库读取失败')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重试读取' }))

    expect(await screen.findByText('林昼 拥有能力 灵视')).toBeInTheDocument()
    expect(facts).toHaveBeenCalledTimes(2)
  })

  it('ignores stale facts responses after the chapter changes', async () => {
    let resolveFirst: ((view: ChapterFactsView) => void) | undefined
    const first = new Promise<ChapterFactsView>((resolve) => {
      resolveFirst = resolve
    })
    const facts = vi.fn<UiApi['chapters']['facts']>()
      .mockImplementationOnce(() => first)
      .mockResolvedValueOnce(
        editableView({
          chapterId: 'chapter-2',
          facts: [
            makeChapterFactView({
              id: 'fact-2',
              subjectId: '',
              subjectName: '世界',
              predicate: 'located_at',
              value: '北方',
              objectName: null
            })
          ]
        })
      )
    const api = mockApi({ chapters: { facts } })

    const { rerender } = render(<ChapterFactsPanel api={api} chapterId="chapter-1" />)
    await waitFor(() =>
      expect(facts).toHaveBeenCalledWith({ chapterId: 'chapter-1' })
    )

    rerender(<ChapterFactsPanel api={api} chapterId="chapter-2" />)
    expect(await screen.findByText('世界 位于 北方')).toBeInTheDocument()

    await act(async () => {
      resolveFirst?.(
        editableView({
          chapterId: 'chapter-1',
          facts: [makeChapterFactView({ id: 'fact-old', value: '旧事实' })]
        })
      )
    })

    expect(screen.queryByText('林昼 拥有能力 旧事实')).not.toBeInTheDocument()
    expect(screen.getByText('世界 位于 北方')).toBeInTheDocument()
    expect(facts).toHaveBeenCalledTimes(2)
  })
})
