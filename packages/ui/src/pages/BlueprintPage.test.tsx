import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { UiApi } from '../lib/api'
import {
  makeAnchor,
  makeBibleEntry,
  makeBlueprintView,
  makeEntity,
  makePlanItem,
  mockApi,
  reviseBlueprintView
} from '../test/mockApi'
import { BlueprintPage } from './BlueprintPage'

const PREMISE = '雨夜里，失忆的影语者林昼被卷入一场旧案。'

function baseView() {
  return makeBlueprintView({
    premise: PREMISE,
    storyContract: {
      genre: '仙侠',
      tone: '冷峻',
      themes: ['记忆', '背叛'],
      audience: '成年读者',
      endingDirection: '主角选择遗忘'
    },
    entities: [
      makeEntity({
        id: 'e1',
        name: '林昼',
        type: 'character',
        aliases: ['昼影'],
        summary: '失忆的影语者'
      })
    ],
    bibleEntries: [
      makeBibleEntry({ id: 'b1', title: '影语规则', kind: 'rule', content: '影语只能交换记忆。' })
    ],
    anchors: [
      makeAnchor({
        id: 'a1',
        title: '雨夜相遇',
        description: '林昼在雨夜救下旧友。',
        hardness: 'must'
      }),
      makeAnchor({
        id: 'a2',
        title: '旧友反目',
        description: '旧友夺走记忆。',
        hardness: 'should'
      })
    ],
    planItems: [
      makePlanItem({ id: 'v1', parentId: null, level: 'volume', title: '第一卷 · 雨夜', order: 0 }),
      makePlanItem({ id: 'c2', parentId: 'v1', level: 'chapter', title: '第二章 · 反目', order: 1 }),
      makePlanItem({ id: 'c1', parentId: 'v1', level: 'chapter', title: '第一章 · 相遇', order: 0 })
    ]
  })
}

interface RenderOptions {
  api?: UiApi
  onApproved?: () => void
  onBack?: () => void
}

function renderPage(options: RenderOptions = {}) {
  const onApproved = options.onApproved ?? vi.fn()
  const onBack = options.onBack ?? vi.fn()

  render(
    <BlueprintPage
      api={options.api ?? mockApi()}
      onApproved={onApproved}
      onBack={onBack}
    />
  )

  return { onApproved, onBack }
}

describe('BlueprintPage', () => {
  it('renders premise, story contract, entities, Bible entries, anchors, and the plan tree', async () => {
    renderPage({ api: mockApi({ blueprint: { get: async () => baseView() } }) })

    expect(await screen.findByRole('heading', { name: '蓝图审阅' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '一句话核心' })).toBeInTheDocument()
    expect(screen.getByText(PREMISE)).toBeInTheDocument()

    expect(screen.getByRole('heading', { name: '故事契约' })).toBeInTheDocument()
    expect(screen.getByText('仙侠')).toBeInTheDocument()
    expect(screen.getByText('冷峻')).toBeInTheDocument()
    expect(screen.getByText('记忆、背叛')).toBeInTheDocument()
    expect(screen.getByText('成年读者')).toBeInTheDocument()
    expect(screen.getByText('主角选择遗忘')).toBeInTheDocument()

    expect(screen.getByRole('heading', { name: '角色与实体' })).toBeInTheDocument()
    expect(screen.getByText('林昼')).toBeInTheDocument()
    expect(screen.getByText('失忆的影语者')).toBeInTheDocument()
    expect(screen.getByText('别名：昼影')).toBeInTheDocument()

    expect(screen.getByRole('heading', { name: '世界观与设定' })).toBeInTheDocument()
    expect(screen.getByText('影语规则')).toBeInTheDocument()
    expect(screen.getByText('影语只能交换记忆。')).toBeInTheDocument()

    expect(screen.getByRole('heading', { name: '关键剧情锚点' })).toBeInTheDocument()
    expect(screen.getByText('雨夜相遇')).toBeInTheDocument()
    expect(screen.getByText('旧友反目')).toBeInTheDocument()

    expect(screen.getByRole('heading', { name: '卷/弧/章规划' })).toBeInTheDocument()
    expect(screen.getByText('第一卷 · 雨夜')).toBeInTheDocument()
    expect(screen.getByText('第一章 · 相遇')).toBeInTheDocument()
    expect(screen.getByText('第二章 · 反目')).toBeInTheDocument()
    expect(screen.getByText('第一章 · 相遇').closest('li')?.parentElement?.closest('li')).toHaveTextContent(
      '第一卷 · 雨夜'
    )
    expect(
      screen
        .getAllByText(/^第[一二]章 · /)
        .map((node) => node.textContent)
    ).toEqual(['第一章 · 相遇', '第二章 · 反目'])

    expect(screen.getByRole('heading', { name: '待你拍板' })).toBeInTheDocument()
    expect(screen.getByText('批准后锚点锁定；再改会走规划变更')).toBeInTheDocument()

    const regenerateButtons = screen.getAllByRole('button', { name: /重新生成.*（M2）/ })
    expect(regenerateButtons).toHaveLength(6)
    for (const button of regenerateButtons) {
      expect(button).toBeDisabled()
    }
    expect(screen.queryByRole('button', { name: /编辑.*（M2）/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '编辑实体：林昼' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '编辑设定：影语规则' })).toBeEnabled()
    expect(screen.getAllByRole('button', { name: /^编辑规划：/ })).toHaveLength(3)
  })

  it('approves an anchor through approveAnchor and updates the must-anchor count', async () => {
    let view = baseView()
    const approveAnchor = vi.fn(async ({ anchorId }: { anchorId: string }) => {
      view = reviseBlueprintView(view, {
        anchors: view.anchors.map((anchor) =>
          anchor.id === anchorId
            ? { ...anchor, approvedAt: '2026-01-02T00:00:00.000Z' }
            : anchor
        )
      })
      return view
    })

    renderPage({ api: mockApi({ blueprint: { get: async () => view, approveAnchor } }) })

    expect(await screen.findByText('关键剧情 0/1 已批准')).toBeInTheDocument()
    expect(screen.getByText('还有 1 条关键剧情待批准')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '批准锚点：雨夜相遇' }))

    expect(await screen.findByText('关键剧情 1/1 已批准')).toBeInTheDocument()
    expect(approveAnchor).toHaveBeenCalledWith({ anchorId: 'a1' })
    expect(screen.queryByText('还有 1 条关键剧情待批准')).not.toBeInTheDocument()
    expect(screen.getByText('已批准')).toBeInTheDocument()
  })

  it('disables blueprint approval while a must anchor is unapproved', async () => {
    renderPage({ api: mockApi({ blueprint: { get: async () => baseView() } }) })

    expect(await screen.findByText('关键剧情 0/1 已批准')).toBeInTheDocument()
    expect(screen.getByText('还有 1 条关键剧情待批准')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '批准蓝图' })).toBeDisabled()
  })

  it('disables blueprint approval while there is no plan', async () => {
    const view = makeBlueprintView({
      anchors: [
        makeAnchor({
          id: 'a1',
          title: '雨夜相遇',
          hardness: 'must',
          approvedAt: '2026-01-02T00:00:00.000Z'
        })
      ],
      planItems: []
    })

    renderPage({ api: mockApi({ blueprint: { get: async () => view } }) })

    expect(await screen.findByText('关键剧情 1/1 已批准')).toBeInTheDocument()
    expect(screen.getByText('规划还没有生成，暂时不能批准蓝图。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '批准蓝图' })).toBeDisabled()
  })

  it('disables blueprint approval when there are no must anchors', async () => {
    const view = makeBlueprintView({
      anchors: [makeAnchor({ id: 'a2', title: '旧友反目', hardness: 'should' })],
      planItems: [makePlanItem()]
    })

    renderPage({ api: mockApi({ blueprint: { get: async () => view } }) })

    expect(await screen.findByText('关键剧情 0/0 已批准')).toBeInTheDocument()
    expect(screen.getByText('蓝图里还没有必须发生的关键剧情。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '批准蓝图' })).toBeDisabled()
  })

  it('edits an anchor inline through updateAnchor', async () => {
    let view = baseView()
    const updateAnchor = vi.fn(
      async ({
        id,
        patch
      }: {
        id: string
        patch: { title?: string; description?: string; hardness?: 'must' | 'should' }
      }) => {
        view = reviseBlueprintView(view, {
          anchors: view.anchors.map((anchor) =>
            anchor.id === id ? { ...anchor, ...patch } : anchor
          )
        })
        return view
      }
    )

    renderPage({ api: mockApi({ blueprint: { get: async () => view, updateAnchor } }) })

    fireEvent.click(await screen.findByRole('button', { name: '编辑锚点：雨夜相遇' }))

    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '雨夜重逢' } })
    fireEvent.change(screen.getByLabelText('描述'), {
      target: { value: '林昼在雨夜与旧友重逢。' }
    })
    fireEvent.change(screen.getByLabelText('硬度'), { target: { value: 'should' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(updateAnchor).toHaveBeenCalledWith({
        id: 'a1',
        patch: {
          title: '雨夜重逢',
          description: '林昼在雨夜与旧友重逢。',
          hardness: 'should'
        }
      })
    )
    expect(await screen.findByText('雨夜重逢')).toBeInTheDocument()
    expect(screen.queryByLabelText('标题')).not.toBeInTheDocument()
  })

  it('approves the blueprint and calls onApproved', async () => {
    const ready = makeBlueprintView({
      anchors: [
        makeAnchor({
          id: 'a1',
          title: '雨夜相遇',
          hardness: 'must',
          approvedAt: '2026-01-02T00:00:00.000Z'
        })
      ],
      planItems: [makePlanItem({ id: 'v1', title: '第一卷 · 雨夜', status: 'proposed' })]
    })
    const approved = reviseBlueprintView(ready, {
      planItems: ready.planItems.map((item) => ({ ...item, status: 'approved' as const }))
    })
    const approve = vi.fn(async () => approved)

    const { onApproved } = renderPage({
      api: mockApi({ blueprint: { get: async () => ready, approve } })
    })

    const button = await screen.findByRole('button', { name: '批准蓝图' })
    expect(button).toBeEnabled()
    fireEvent.click(button)

    await waitFor(() => expect(approve).toHaveBeenCalledTimes(1))
    expect(onApproved).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('蓝图已批准')).toBeInTheDocument()
  })

  it('shows a Chinese error banner and retries loading', async () => {
    const get = vi.fn<UiApi['blueprint']['get']>()
    get.mockRejectedValueOnce(new Error('项目文件不可用'))
    get.mockResolvedValueOnce(baseView())

    renderPage({ api: mockApi({ blueprint: { get } }) })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('蓝图载入失败')
    expect(alert).toHaveTextContent('项目文件不可用')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByText(PREMISE)).toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('shows an error banner when approving an anchor fails', async () => {
    const approveAnchor = vi.fn(async () => {
      throw new Error('数据库忙')
    })

    renderPage({
      api: mockApi({ blueprint: { get: async () => baseView(), approveAnchor } })
    })

    fireEvent.click(await screen.findByRole('button', { name: '批准锚点：雨夜相遇' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('批准锚点失败')
    expect(alert).toHaveTextContent('数据库忙')
    expect(screen.getByText('关键剧情 0/1 已批准')).toBeInTheDocument()
  })

  it('shows the empty state when there is no blueprint', async () => {
    const { onBack } = renderPage({ api: mockApi({ blueprint: { get: async () => null } }) })

    expect(await screen.findByText('还没有蓝图')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '回到书库' }))

    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('shows the approved state and disables editing and approval actions', async () => {
    const approved = makeBlueprintView({
      entities: [makeEntity({ id: 'e1', name: '林昼', summary: '失忆的影语者' })],
      bibleEntries: [makeBibleEntry({ id: 'b1', title: '影语规则', content: '影语只能交换记忆。' })],
      anchors: [
        makeAnchor({
          id: 'a1',
          title: '雨夜相遇',
          hardness: 'must',
          approvedAt: '2026-01-02T00:00:00.000Z'
        })
      ],
      planItems: [makePlanItem({ id: 'v1', title: '第一卷 · 雨夜', status: 'approved' })]
    })

    renderPage({ api: mockApi({ blueprint: { get: async () => approved } }) })

    expect(await screen.findByText('蓝图已批准')).toBeInTheDocument()
    expect(screen.getByText('批准后锚点锁定；再改会走规划变更')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '批准蓝图' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '批准锚点：雨夜相遇' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '编辑锚点：雨夜相遇' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '编辑实体：林昼' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '编辑设定：影语规则' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '编辑规划：第一卷 · 雨夜' })).toBeDisabled()

    for (const button of screen.getAllByRole('button', { name: /M2/ })) {
      expect(button).toBeDisabled()
    }
  })

  it('edits an entity inline through updateEntity', async () => {
    let view = baseView()
    const updateEntity = vi.fn(
      async ({ id, patch }: { id: string; patch: { name?: string; summary?: string } }) => {
        view = reviseBlueprintView(view, {
          entities: view.entities.map((entity) =>
            entity.id === id ? { ...entity, ...patch } : entity
          )
        })
        return view
      }
    )

    renderPage({ api: mockApi({ blueprint: { get: async () => view, updateEntity } }) })

    fireEvent.click(await screen.findByRole('button', { name: '编辑实体：林昼' }))
    expect(screen.getByRole('heading', { name: '编辑实体' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '  林昼改  ' } })
    fireEvent.change(screen.getByLabelText('摘要'), { target: { value: '  新的摘要  ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(updateEntity).toHaveBeenCalledWith({
        id: 'e1',
        patch: { name: '林昼改', summary: '新的摘要' }
      })
    )
    expect(await screen.findByText('林昼改')).toBeInTheDocument()
    expect(screen.getByText('新的摘要')).toBeInTheDocument()
    expect(screen.queryByLabelText('名称')).not.toBeInTheDocument()
  })

  it('edits a Bible entry inline through updateBibleEntry', async () => {
    let view = baseView()
    const updateBibleEntry = vi.fn(
      async ({ id, patch }: { id: string; patch: { title?: string; content?: string } }) => {
        view = reviseBlueprintView(view, {
          bibleEntries: view.bibleEntries.map((entry) =>
            entry.id === id ? { ...entry, ...patch } : entry
          )
        })
        return view
      }
    )

    renderPage({ api: mockApi({ blueprint: { get: async () => view, updateBibleEntry } }) })

    fireEvent.click(await screen.findByRole('button', { name: '编辑设定：影语规则' }))
    expect(screen.getByRole('heading', { name: '编辑设定' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '  新影语规则  ' } })
    fireEvent.change(screen.getByLabelText('内容'), { target: { value: '  影语不能凭空创造。  ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(updateBibleEntry).toHaveBeenCalledWith({
        id: 'b1',
        patch: { title: '新影语规则', content: '影语不能凭空创造。' }
      })
    )
    expect(await screen.findByText('新影语规则')).toBeInTheDocument()
    expect(screen.getByText('影语不能凭空创造。')).toBeInTheDocument()
    expect(screen.queryByLabelText('标题')).not.toBeInTheDocument()
  })

  it('edits a nested plan item inline through updatePlanItem', async () => {
    let view = baseView()
    const updatePlanItem = vi.fn(
      async ({ id, patch }: { id: string; patch: { title?: string; summary?: string } }) => {
        view = reviseBlueprintView(view, {
          planItems: view.planItems.map((item) =>
            item.id === id ? { ...item, ...patch } : item
          )
        })
        return view
      }
    )

    renderPage({ api: mockApi({ blueprint: { get: async () => view, updatePlanItem } }) })

    fireEvent.click(await screen.findByRole('button', { name: '编辑规划：第一章 · 相遇' }))
    expect(screen.getByRole('heading', { name: '编辑规划' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '  第一章 · 重逢  ' } })
    fireEvent.change(screen.getByLabelText('摘要'), { target: { value: '  新的章节摘要  ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(updatePlanItem).toHaveBeenCalledWith({
        id: 'c1',
        patch: { title: '第一章 · 重逢', summary: '新的章节摘要' }
      })
    )
    expect(await screen.findByText('第一章 · 重逢')).toBeInTheDocument()
    expect(screen.getByText('新的章节摘要')).toBeInTheDocument()
    expect(screen.queryByLabelText('标题')).not.toBeInTheDocument()
  })

  it('validates entity, Bible, and plan edit forms without calling the API', async () => {
    const updateEntity = vi.fn()
    const updateBibleEntry = vi.fn()
    const updatePlanItem = vi.fn()
    renderPage({
      api: mockApi({
        blueprint: { get: async () => baseView(), updateEntity, updateBibleEntry, updatePlanItem }
      })
    })

    fireEvent.click(await screen.findByRole('button', { name: '编辑实体：林昼' }))
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('实体名称不能为空')).toBeInTheDocument()
    expect(updateEntity).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText('名称')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '编辑设定：影语规则' }))
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('设定标题不能为空')).toBeInTheDocument()
    expect(updateBibleEntry).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    fireEvent.click(screen.getByRole('button', { name: '编辑规划：第一卷 · 雨夜' }))
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('规划标题不能为空')).toBeInTheDocument()
    expect(updatePlanItem).not.toHaveBeenCalled()
  })

  it('shows an alert and keeps the edit form open when a save fails', async () => {
    const updateEntity = vi.fn(async () => {
      throw new Error('实体保存失败原因')
    })
    renderPage({
      api: mockApi({ blueprint: { get: async () => baseView(), updateEntity } })
    })

    fireEvent.click(await screen.findByRole('button', { name: '编辑实体：林昼' }))
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '失败实体' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存实体失败')
    expect(alert).toHaveTextContent('实体保存失败原因')
    expect(screen.getByLabelText('名称')).toHaveValue('失败实体')
  })

  it('cancels editing on Escape without calling the API', async () => {
    const updateBibleEntry = vi.fn()
    renderPage({
      api: mockApi({ blueprint: { get: async () => baseView(), updateBibleEntry } })
    })

    fireEvent.click(await screen.findByRole('button', { name: '编辑设定：影语规则' }))
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '不会保存' } })
    fireEvent.keyDown(screen.getByLabelText('标题'), { key: 'Escape' })

    expect(screen.queryByLabelText('标题')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '编辑设定：影语规则' })).toBeInTheDocument()
    expect(updateBibleEntry).not.toHaveBeenCalled()
  })
})
