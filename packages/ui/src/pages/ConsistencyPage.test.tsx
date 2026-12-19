import type { ExportResultView } from '@novel-studio/core'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  daysAgo,
  makeChangeSetView,
  makeConsistencyOverview,
  makeExportResultView,
  makeImpactItemView,
  makeJob,
  makeStaleChapterView,
  mockApi
} from '../test/mockApi'
import { ConsistencyPage } from './ConsistencyPage'

interface RenderOptions {
  overview?: UiApi['consistency']['overview']
  resolve?: UiApi['impacts']['resolve']
  generateRepair?: UiApi['impacts']['generateRepair']
  jobsGet?: UiApi['jobs']['get']
  snapshot?: UiApi['exports']['snapshot']
  getPdfLayout?: UiApi['exports']['getPdfLayout']
  setPdfLayout?: UiApi['exports']['setPdfLayout']
}

function renderPage(options: RenderOptions = {}) {
  const onBack = vi.fn()
  const onOpenChapter = vi.fn()
  const overview =
    options.overview ??
    vi.fn<UiApi['consistency']['overview']>(async () => makeConsistencyOverview())
  const resolve =
    options.resolve ?? vi.fn<UiApi['impacts']['resolve']>(async () => makeConsistencyOverview())
  const generateRepair =
    options.generateRepair ??
    vi.fn<UiApi['impacts']['generateRepair']>(async () =>
      makeJob({ id: 'job-repair', type: 'impact' })
    )
  const jobsGet =
    options.jobsGet ??
    vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'impact', status: 'running', progress: 0.4 })
    )
  const snapshot =
    options.snapshot ??
    vi.fn<UiApi['exports']['snapshot']>(async ({ format }) => makeExportResultView({ format }))
  const getPdfLayout = options.getPdfLayout
  const setPdfLayout = options.setPdfLayout
  const api = mockApi({
    consistency: { overview },
    impacts: { resolve, generateRepair },
    jobs: { get: jobsGet },
    exports: { snapshot, getPdfLayout, setPdfLayout }
  })
  render(<ConsistencyPage api={api} onBack={onBack} onOpenChapter={onOpenChapter} />)
  return { onBack, onOpenChapter, overview, resolve, generateRepair, jobsGet, snapshot }
}

function overviewWithDebt() {
  return makeConsistencyOverview({
    ledgerVersion: 4,
    staleChapters: [
      makeStaleChapterView({
        chapterId: 'chapter-2',
        order: 2,
        title: '第二章 反目',
        staleSince: daysAgo(1),
        pendingImpacts: 2,
        maxSeverity: 'blocker'
      })
    ],
    impactItems: [
      makeImpactItemView({
        id: 'impact-1',
        changeSetId: 'change-set-1',
        targetChapterId: 'chapter-2',
        targetChapterTitle: '第二章 反目',
        targetChapterStatus: 'canon',
        severity: 'blocker',
        status: 'pending',
        reason: '上游章节修订影响本章。',
        suggestedFix: '修订本章以消除依赖。',
        evidence: [
          {
            id: 'ev-1',
            evidenceType: 'fact',
            evidenceId: 'fact-1',
            quote: '他听见影子低语。'
          },
          {
            id: 'ev-2',
            evidenceType: 'chapter',
            evidenceId: 'chapter-1',
            quote: null
          }
        ]
      }),
      makeImpactItemView({
        id: 'impact-2',
        changeSetId: 'change-set-1',
        targetChapterId: 'chapter-3',
        targetChapterTitle: '第三章 余烬',
        targetChapterStatus: 'canon',
        severity: 'medium',
        status: 'pending',
        reason: '中等影响需要修复。',
        suggestedFix: '检查时间线。',
        evidence: []
      }),
      makeImpactItemView({
        id: 'impact-3',
        changeSetId: 'change-set-1',
        targetChapterId: 'chapter-4',
        targetChapterTitle: '第四章 尾声',
        targetChapterStatus: 'canon',
        severity: 'high',
        status: 'applied',
        reason: '已修复的高影响。',
        suggestedFix: '保持现状。',
        resolutionReason: '已按建议修订。',
        evidence: []
      })
    ],
    changeSets: [
      makeChangeSetView({
        summary: '第1章修订',
        status: 'applied',
        counts: { total: 3, pending: 2, applied: 1, dismissed: 0, exception: 0 },
        createdAt: daysAgo(1)
      })
    ]
  })
}

function impactCard(reason: string): HTMLElement {
  const card = screen.getByText(`原因：${reason}`).closest('li')
  if (card === null) throw new Error(`No impact card for ${reason}`)
  return card
}

describe('ConsistencyPage', () => {
  it('shows the loading state while the overview is pending', () => {
    const pending: UiApi['consistency']['overview'] = () => new Promise(() => {})
    renderPage({ overview: pending })

    expect(screen.getByText('正在载入一致性概览…')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '一致性与影响' })).toBeInTheDocument()
  })

  it('renders the overview summary, stale chapters, impact items, evidence, and change sets', async () => {
    const { onOpenChapter, onBack } = renderPage({
      overview: vi.fn(async () => overviewWithDebt())
    })

    expect(await screen.findByText('账本版本 v4')).toBeInTheDocument()
    expect(screen.getByText('待修复章节 1')).toBeInTheDocument()
    expect(screen.getByText('硬冲突 blocker 1')).toBeInTheDocument()
    expect(screen.getByText('高 high 0')).toBeInTheDocument()
    expect(screen.getByText('中 medium 1')).toBeInTheDocument()
    expect(screen.getByText('低 low 0')).toBeInTheDocument()

    const staleList = await screen.findByRole('list', { name: '待修复章节列表' })
    const staleItem = within(staleList).getByRole('listitem')
    expect(within(staleItem).getByText('第 2 章 · 第二章 反目')).toBeInTheDocument()
    expect(within(staleItem).getByText('待处理影响 2')).toBeInTheDocument()
    expect(within(staleItem).getByText('标为待修复：昨天')).toBeInTheDocument()
    expect(within(staleItem).getByText('硬冲突')).toBeInTheDocument()
    fireEvent.click(within(staleItem).getByRole('button', { name: '打开章节' }))
    expect(onOpenChapter).toHaveBeenCalledWith('chapter-2')

    const blockerCard = impactCard('上游章节修订影响本章。')
    expect(within(blockerCard).getByText('第 2 章 · 第二章 反目')).toBeInTheDocument()
    expect(within(blockerCard).getByText('硬冲突')).toBeInTheDocument()
    expect(within(blockerCard).getByText('待处理')).toBeInTheDocument()
    expect(within(blockerCard).getByText('建议：修订本章以消除依赖。')).toBeInTheDocument()
    expect(within(blockerCard).getByText('他听见影子低语。')).toBeInTheDocument()
    expect(within(blockerCard).getByText('事实')).toBeInTheDocument()
    expect(within(blockerCard).getByText('fact-1')).toBeInTheDocument()
    expect(within(blockerCard).getByText('章节')).toBeInTheDocument()
    expect(within(blockerCard).getByText('chapter-1')).toBeInTheDocument()

    const appliedCard = impactCard('已修复的高影响。')
    expect(within(appliedCard).getByText('已应用')).toBeInTheDocument()
    expect(within(appliedCard).getByText('处理理由：已按建议修订。')).toBeInTheDocument()
    expect(within(appliedCard).queryByRole('button', { name: '生成修复草稿' })).toBeNull()

    const changeList = screen.getByRole('list', { name: '修订记录列表' })
    const changeItem = within(changeList).getByRole('listitem')
    expect(within(changeItem).getByText('章节修订')).toBeInTheDocument()
    expect(within(changeItem).getByText('已应用')).toBeInTheDocument()
    expect(within(changeItem).getByText('第一章')).toBeInTheDocument()
    expect(within(changeItem).getByText('第1章修订')).toBeInTheDocument()
    expect(
      within(changeItem).getByText('影响项 3 · 待处理 2 · 已应用 1 · 已驳回 0 · 已例外 0')
    ).toBeInTheDocument()
    expect(within(changeItem).getByText('创建于 昨天')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('shows the empty consistency state when there is no debt', async () => {
    renderPage()

    expect(await screen.findByText('暂无一致性债。')).toBeInTheDocument()
    expect(screen.getByText('账本版本 v0')).toBeInTheDocument()
    expect(screen.getByText('待修复章节 0')).toBeInTheDocument()
    expect(screen.getByText('硬冲突 blocker 0')).toBeInTheDocument()
    expect(screen.getByText('高 high 0')).toBeInTheDocument()
    expect(screen.getByText('中 medium 0')).toBeInTheDocument()
    expect(screen.getByText('低 low 0')).toBeInTheDocument()
  })

  it('shows a load error and retries the overview', async () => {
    const overview = vi
      .fn<UiApi['consistency']['overview']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '概览读取失败'))
      .mockResolvedValueOnce(makeConsistencyOverview({ ledgerVersion: 7 }))
    renderPage({ overview })

    expect(await screen.findByText('概览读取失败')).toBeInTheDocument()
    expect(screen.getByText('一致性概览载入失败')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('账本版本 v7')).toBeInTheDocument()
    expect(overview).toHaveBeenCalledTimes(2)
  })

  it('lists change sets newest first and shows section empty hints', async () => {
    const older = makeChangeSetView({
      id: 'change-set-old',
      summary: '旧修订',
      createdAt: '2026-01-01T00:00:00.000Z'
    })
    const newer = makeChangeSetView({
      id: 'change-set-new',
      summary: '新修订',
      createdAt: '2026-02-01T00:00:00.000Z'
    })
    renderPage({
      overview: vi.fn(async () => makeConsistencyOverview({ changeSets: [older, newer] }))
    })

    expect(await screen.findByText('旧修订')).toBeInTheDocument()
    expect(screen.getByText('没有待修复章节。')).toBeInTheDocument()
    expect(screen.getByText('暂无一致性债。')).toBeInTheDocument()

    const list = screen.getByRole('list', { name: '修订记录列表' })
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('新修订')
    expect(items[1]).toHaveTextContent('旧修订')
  })

  it('dismisses a pending impact with a required reason and adopts the returned overview', async () => {
    const overview = makeConsistencyOverview({
      ledgerVersion: 1,
      impactItems: [makeImpactItemView({ id: 'impact-1', status: 'pending' })]
    })
    const updated = makeConsistencyOverview({
      ledgerVersion: 2,
      impactItems: [
        makeImpactItemView({
          id: 'impact-1',
          status: 'dismissed',
          resolutionReason: '已知重复'
        })
      ]
    })
    const resolve = vi.fn<UiApi['impacts']['resolve']>(async () => updated)
    const { onOpenChapter } = renderPage({
      overview: vi.fn(async () => overview),
      resolve
    })

    await screen.findByText('原因：上游章节修订影响本章。')
    fireEvent.click(screen.getByRole('button', { name: '驳回' }))
    expect(screen.getByLabelText('驳回原因')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText('驳回原因')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '驳回' }))
    fireEvent.click(screen.getByRole('button', { name: '确认驳回' }))
    expect(resolve).not.toHaveBeenCalled()
    expect(screen.getByText('请填写驳回原因。')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('驳回原因'), {
      target: { value: '  已知重复  ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '确认驳回' }))

    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith({
        impactItemId: 'impact-1',
        action: 'dismiss',
        reason: '已知重复'
      })
    )
    expect(await screen.findByText('账本版本 v2')).toBeInTheDocument()
    expect(screen.getByText('已驳回')).toBeInTheDocument()
    expect(screen.getByText('处理理由：已知重复')).toBeInTheDocument()
    expect(screen.queryByLabelText('驳回原因')).not.toBeInTheDocument()
    expect(onOpenChapter).not.toHaveBeenCalled()
  })

  it('marks a pending impact as an exception with a required reason', async () => {
    const updated = makeConsistencyOverview({
      ledgerVersion: 3,
      impactItems: [
        makeImpactItemView({
          id: 'impact-1',
          status: 'exception',
          resolutionReason: '作者确认后文解释'
        })
      ]
    })
    const resolve = vi.fn<UiApi['impacts']['resolve']>(async () => updated)
    renderPage({
      overview: vi.fn(async () =>
        makeConsistencyOverview({
          impactItems: [makeImpactItemView({ id: 'impact-1', status: 'pending' })]
        })
      ),
      resolve
    })

    await screen.findByText('原因：上游章节修订影响本章。')
    fireEvent.click(screen.getByRole('button', { name: '标为例外' }))
    expect(screen.getByLabelText('例外理由')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '确认例外' }))
    expect(resolve).not.toHaveBeenCalled()
    expect(screen.getByText('请填写例外理由。')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('例外理由'), {
      target: { value: '作者确认后文解释' }
    })
    fireEvent.click(screen.getByRole('button', { name: '确认例外' }))

    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith({
        impactItemId: 'impact-1',
        action: 'exception',
        reason: '作者确认后文解释'
      })
    )
    expect(await screen.findByText('账本版本 v3')).toBeInTheDocument()
    expect(screen.getByText('已例外')).toBeInTheDocument()
    expect(screen.getByText('处理理由：作者确认后文解释')).toBeInTheDocument()
  })

  it('keeps the item and reason form usable when resolving fails', async () => {
    const resolve = vi
      .fn<UiApi['impacts']['resolve']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '保存失败'))
      .mockResolvedValueOnce(
        makeConsistencyOverview({
          ledgerVersion: 5,
          impactItems: [
            makeImpactItemView({
              id: 'impact-1',
              status: 'dismissed',
              resolutionReason: '保留理由'
            })
          ]
        })
      )
    renderPage({
      overview: vi.fn(async () =>
        makeConsistencyOverview({
          impactItems: [makeImpactItemView({ id: 'impact-1', status: 'pending' })]
        })
      ),
      resolve
    })

    await screen.findByText('原因：上游章节修订影响本章。')
    fireEvent.click(screen.getByRole('button', { name: '驳回' }))
    fireEvent.change(screen.getByLabelText('驳回原因'), { target: { value: '保留理由' } })
    fireEvent.click(screen.getByRole('button', { name: '确认驳回' }))

    expect(await screen.findByText('保存失败')).toBeInTheDocument()
    expect(screen.getByText('处理影响项失败')).toBeInTheDocument()
    expect(screen.getByLabelText('驳回原因')).toHaveValue('保留理由')
    expect(screen.getByText('原因：上游章节修订影响本章。')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '确认驳回' }))
    await waitFor(() => expect(resolve).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('账本版本 v5')).toBeInTheDocument()
    expect(screen.getByText('处理理由：保留理由')).toBeInTheDocument()
  })

  it('opens an existing draft instead of generating a repair draft', async () => {
    const generateRepair = vi.fn<UiApi['impacts']['generateRepair']>()
    const { onOpenChapter } = renderPage({
      overview: vi.fn(async () =>
        makeConsistencyOverview({
          impactItems: [
            makeImpactItemView({
              id: 'impact-1',
              targetChapterId: 'chapter-2',
              targetChapterStatus: 'drafting'
            })
          ]
        })
      ),
      generateRepair
    })

    expect(await screen.findByRole('button', { name: '打开草稿' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '生成修复草稿' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '打开草稿' }))
    expect(onOpenChapter).toHaveBeenCalledWith('chapter-2')
    expect(generateRepair).not.toHaveBeenCalled()
  })

  it('generates a repair draft, polls to done, reloads the overview, and opens the target chapter', async () => {
    const initial = makeConsistencyOverview({
      ledgerVersion: 1,
      impactItems: [
        makeImpactItemView({
          id: 'impact-1',
          targetChapterId: 'chapter-2',
          targetChapterTitle: '第二章',
          targetChapterStatus: 'canon'
        })
      ]
    })
    const updated = makeConsistencyOverview({
      ledgerVersion: 2,
      impactItems: [
        makeImpactItemView({
          id: 'impact-1',
          targetChapterId: 'chapter-2',
          targetChapterTitle: '第二章',
          targetChapterStatus: 'drafting'
        })
      ]
    })
    const overview = vi
      .fn<UiApi['consistency']['overview']>()
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(updated)
    const generateRepair = vi
      .fn<UiApi['impacts']['generateRepair']>()
      .mockResolvedValueOnce(makeJob({ id: 'job-repair', type: 'impact' }))
    const jobsGet = vi
      .fn<UiApi['jobs']['get']>()
      .mockResolvedValueOnce(
        makeJob({ id: 'job-repair', type: 'impact', status: 'running', progress: 0.4 })
      )
      .mockResolvedValueOnce(makeJob({ id: 'job-repair', type: 'impact', status: 'done' }))
    const { onOpenChapter } = renderPage({ overview, generateRepair, jobsGet })

    await screen.findByText('原因：上游章节修订影响本章。')
    fireEvent.click(screen.getByRole('button', { name: '生成修复草稿' }))

    await waitFor(() => expect(generateRepair).toHaveBeenCalledWith({ impactItemId: 'impact-1' }))
    await waitFor(() =>
      expect(screen.getByRole('progressbar', { name: '修复草稿生成进度' })).toHaveAttribute(
        'aria-valuenow',
        '40'
      )
    )
    expect(screen.getByText(/修复草稿生成中/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '生成修复草稿' })).toBeDisabled()

    await waitFor(() => expect(onOpenChapter).toHaveBeenCalledWith('chapter-2'), { timeout: 2000 })
    expect(overview).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('账本版本 v2')).toBeInTheDocument()
  })

  it('uses the chapter id from the repair job output when present', async () => {
    const overview = vi.fn<UiApi['consistency']['overview']>(async () =>
      makeConsistencyOverview({
        impactItems: [
          makeImpactItemView({
            id: 'impact-1',
            targetChapterId: 'chapter-2',
            targetChapterStatus: 'canon'
          })
        ]
      })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({
        id: jobId,
        type: 'impact',
        status: 'done',
        outputJson: JSON.stringify({ chapterId: 'chapter-9', revisionId: 'rev-9' })
      })
    )
    const { onOpenChapter } = renderPage({ overview, jobsGet })

    await screen.findByText('原因：上游章节修订影响本章。')
    fireEvent.click(screen.getByRole('button', { name: '生成修复草稿' }))

    await waitFor(() => expect(onOpenChapter).toHaveBeenCalledWith('chapter-9'))
  })

  it('shows a repair job error and re-enables repair', async () => {
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'impact', status: 'error', error: 'AI 服务额度不足' })
    )
    const { onOpenChapter } = renderPage({
      overview: vi.fn(async () =>
        makeConsistencyOverview({ impactItems: [makeImpactItemView({ id: 'impact-1' })] })
      ),
      jobsGet
    })

    await screen.findByText('原因：上游章节修订影响本章。')
    fireEvent.click(screen.getByRole('button', { name: '生成修复草稿' }))

    expect(await screen.findByText('AI 服务额度不足')).toBeInTheDocument()
    expect(screen.getByText('生成修复草稿失败')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '生成修复草稿' })).toBeEnabled()
    expect(onOpenChapter).not.toHaveBeenCalled()
  })

  it('uses the default repair job error message when the job has no error text', async () => {
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'impact', status: 'error' })
    )
    renderPage({
      overview: vi.fn(async () =>
        makeConsistencyOverview({ impactItems: [makeImpactItemView({ id: 'impact-1' })] })
      ),
      jobsGet
    })

    await screen.findByText('原因：上游章节修订影响本章。')
    fireEvent.click(screen.getByRole('button', { name: '生成修复草稿' }))

    expect(await screen.findByText('生成修复草稿失败，请重试。')).toBeInTheDocument()
  })

  it('shows a repair poll error and resumes polling on retry', async () => {
    const overview = vi
      .fn<UiApi['consistency']['overview']>()
      .mockResolvedValueOnce(
        makeConsistencyOverview({
          ledgerVersion: 1,
          impactItems: [
            makeImpactItemView({
              id: 'impact-1',
              targetChapterId: 'chapter-2',
              targetChapterStatus: 'canon'
            })
          ]
        })
      )
      .mockResolvedValue(
        makeConsistencyOverview({
          ledgerVersion: 2,
          impactItems: []
        })
      )
    const jobsGet = vi
      .fn<UiApi['jobs']['get']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '无法读取任务状态'))
      .mockResolvedValueOnce(makeJob({ id: 'job-repair', type: 'impact', status: 'done' }))
    const { onOpenChapter } = renderPage({ overview, jobsGet })

    await screen.findByText('原因：上游章节修订影响本章。')
    fireEvent.click(screen.getByRole('button', { name: '生成修复草稿' }))

    expect(await screen.findByText('无法读取任务状态')).toBeInTheDocument()
    expect(screen.getByText('修复状态读取失败')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新查询状态' }))

    await waitFor(() => expect(onOpenChapter).toHaveBeenCalledWith('chapter-2'))
    expect(jobsGet).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('账本版本 v2')).toBeInTheDocument()
  })

  it('shows a typed repair start error and keeps the item usable', async () => {
    const generateRepair = vi
      .fn<UiApi['impacts']['generateRepair']>()
      .mockRejectedValueOnce(new UiError('INVALID_INPUT', '目标章节已有草稿'))
    const { onOpenChapter } = renderPage({
      overview: vi.fn(async () =>
        makeConsistencyOverview({
          impactItems: [makeImpactItemView({ id: 'impact-1', status: 'pending' })]
        })
      ),
      generateRepair
    })

    await screen.findByText('原因：上游章节修订影响本章。')
    fireEvent.click(screen.getByRole('button', { name: '生成修复草稿' }))

    expect(await screen.findByText('目标章节已有草稿')).toBeInTheDocument()
    expect(screen.getByText('生成修复草稿失败')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '生成修复草稿' })).toBeEnabled()
    expect(generateRepair).toHaveBeenCalledWith({ impactItemId: 'impact-1' })
    expect(onOpenChapter).not.toHaveBeenCalled()
  })

  it('shows a note when a repair job is cancelled', async () => {
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'impact', status: 'cancelled' })
    )
    renderPage({
      overview: vi.fn(async () =>
        makeConsistencyOverview({ impactItems: [makeImpactItemView({ id: 'impact-1' })] })
      ),
      jobsGet
    })

    await screen.findByText('原因：上游章节修订影响本章。')
    fireEvent.click(screen.getByRole('button', { name: '生成修复草稿' }))

    expect(await screen.findByText('修复草稿生成已取消。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '生成修复草稿' })).toBeEnabled()
  })

  it('exports a markdown snapshot and shows the path, format, and status', async () => {
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(async ({ format }) =>
      makeExportResultView({ format, path: 'C:/novel-studio/p1/exports/markdown-1' })
    )
    const { overview } = renderPage({ snapshot })

    expect(await screen.findByRole('heading', { name: '导出' })).toBeInTheDocument()
    const markdownButton = screen.getByRole('button', { name: '导出 Markdown' })
    expect(markdownButton).toBeEnabled()
    fireEvent.click(markdownButton)

    await waitFor(() => expect(snapshot).toHaveBeenCalledWith({ format: 'markdown' }))
    expect(
      await screen.findByText('已导出：C:/novel-studio/p1/exports/markdown-1')
    ).toBeInTheDocument()
    expect(screen.getByText('Markdown')).toBeInTheDocument()
    expect(screen.getByText('已完成')).toBeInTheDocument()
    expect(screen.getByText('账本版本 v0')).toBeInTheDocument()
    expect(overview).toHaveBeenCalledTimes(1)
  })

  it('exports a json snapshot with the exact format payload', async () => {
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(async () =>
      makeExportResultView({ format: 'json', path: 'C:/novel-studio/p1/exports/json-1' })
    )
    renderPage({ snapshot })

    fireEvent.click(await screen.findByRole('button', { name: '导出 JSON' }))

    await waitFor(() => expect(snapshot).toHaveBeenCalledWith({ format: 'json' }))
    expect(
      await screen.findByText('已导出：C:/novel-studio/p1/exports/json-1')
    ).toBeInTheDocument()
    expect(screen.getByText('JSON')).toBeInTheDocument()
  })

  it('exports a docx snapshot with the exact format payload and shows the DOCX label', async () => {
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(async ({ format }) =>
      makeExportResultView({ format, path: 'C:/novel-studio/p1/exports/docx-1' })
    )
    renderPage({ snapshot })

    const docxButton = await screen.findByRole('button', { name: '导出 DOCX' })
    expect(docxButton).toBeEnabled()
    fireEvent.click(docxButton)

    await waitFor(() => expect(snapshot).toHaveBeenCalledWith({ format: 'docx' }))
    expect(
      await screen.findByText('已导出：C:/novel-studio/p1/exports/docx-1')
    ).toBeInTheDocument()
    expect(screen.getByText('DOCX')).toBeInTheDocument()
    expect(screen.getByText('已完成')).toBeInTheDocument()
  })

  it('exports an epub snapshot with the exact format payload and shows the ePub label', async () => {
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(async ({ format }) =>
      makeExportResultView({ format, path: 'C:/novel-studio/p1/exports/epub-1' })
    )
    renderPage({ snapshot })

    const epubButton = await screen.findByRole('button', { name: '导出 ePub' })
    expect(epubButton).toBeEnabled()
    fireEvent.click(epubButton)

    await waitFor(() => expect(snapshot).toHaveBeenCalledWith({ format: 'epub' }))
    expect(
      await screen.findByText('已导出：C:/novel-studio/p1/exports/epub-1')
    ).toBeInTheDocument()
    expect(screen.getByText('ePub')).toBeInTheDocument()
    expect(screen.getByText('已完成')).toBeInTheDocument()
  })

  it('exports a pdf snapshot with the exact format payload and shows the PDF label', async () => {
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(async ({ format }) =>
      makeExportResultView({ format, path: 'C:/novel-studio/p1/exports/pdf-1' })
    )
    renderPage({ snapshot })

    const pdfButton = await screen.findByRole('button', { name: '导出 PDF' })
    expect(pdfButton).toBeEnabled()
    fireEvent.click(pdfButton)

    await waitFor(() =>
      expect(snapshot).toHaveBeenCalledWith({
        format: 'pdf',
        pdfLayout: {
          paper: 'A4',
          orientation: 'portrait',
          bodyFontSize: 12,
          marginX: 64,
          marginY: 72
        }
      })
    )
    expect(
      await screen.findByText('已导出：C:/novel-studio/p1/exports/pdf-1')
    ).toBeInTheDocument()
    expect(screen.getByText('PDF')).toBeInTheDocument()
    expect(screen.getByText('已完成')).toBeInTheDocument()
  })

  it('sends custom PDF layout options and validates them locally before exporting', async () => {
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(async ({ format }) =>
      makeExportResultView({ format, path: 'C:/novel-studio/p1/exports/pdf-1' })
    )
    renderPage({ snapshot })

    await screen.findByRole('heading', { name: '导出' })
    const bodySize = screen.getByLabelText('正文字号（pt）')
    const marginX = screen.getByLabelText('左右页边距（pt）')
    const marginY = screen.getByLabelText('上下页边距（pt）')
    expect(bodySize).toHaveValue('12')
    expect(marginX).toHaveValue('64')
    expect(marginY).toHaveValue('72')

    for (const [size, x, y] of [
      ['9', '64', '72'],
      ['19', '64', '72'],
      ['12.5', '64', '72'],
      ['12', '39', '72'],
      ['12', '101', '72'],
      ['12', '64', '39'],
      ['12', '64', '121'],
      ['', '64', '72'],
      ['abc', '64', '72']
    ]) {
      fireEvent.change(bodySize, { target: { value: size } })
      fireEvent.change(marginX, { target: { value: x } })
      fireEvent.change(marginY, { target: { value: y } })
      fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('导出失败')
      expect(alert).toHaveTextContent(
        'PDF 版式无效：请检查正文字号（10–18）、左右页边距（40–100）与上下页边距（40–120）'
      )
    }
    expect(snapshot).not.toHaveBeenCalled()

    fireEvent.change(bodySize, { target: { value: ' 15 ' } })
    fireEvent.change(marginX, { target: { value: '50' } })
    fireEvent.change(marginY, { target: { value: '80' } })
    fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
    await waitFor(() =>
      expect(snapshot).toHaveBeenCalledWith({
        format: 'pdf',
        pdfLayout: {
          paper: 'A4',
          orientation: 'portrait',
          bodyFontSize: 15,
          marginX: 50,
          marginY: 80
        }
      })
    )
    expect(
      await screen.findByText('已导出：C:/novel-studio/p1/exports/pdf-1')
    ).toBeInTheDocument()
  })

  it('disables all five export buttons and explains why when a pending blocker exists', async () => {
    const snapshot = vi.fn<UiApi['exports']['snapshot']>()
    renderPage({
      snapshot,
      overview: vi.fn(async () =>
        makeConsistencyOverview({
          impactItems: [
            makeImpactItemView({
              id: 'impact-1',
              severity: 'blocker',
              status: 'pending'
            })
          ]
        })
      )
    })

    await screen.findByText('原因：上游章节修订影响本章。')
    const markdownButton = screen.getByRole('button', { name: '导出 Markdown' })
    const jsonButton = screen.getByRole('button', { name: '导出 JSON' })
    const docxButton = screen.getByRole('button', { name: '导出 DOCX' })
    const epubButton = screen.getByRole('button', { name: '导出 ePub' })
    const pdfButton = screen.getByRole('button', { name: '导出 PDF' })
    expect(markdownButton).toBeDisabled()
    expect(jsonButton).toBeDisabled()
    expect(docxButton).toBeDisabled()
    expect(epubButton).toBeDisabled()
    expect(pdfButton).toBeDisabled()
    expect(screen.getByText('存在未处理的高严重度影响项，暂不能导出。')).toBeInTheDocument()

    fireEvent.click(markdownButton)
    fireEvent.click(jsonButton)
    fireEvent.click(docxButton)
    fireEvent.click(epubButton)
    fireEvent.click(pdfButton)
    expect(snapshot).not.toHaveBeenCalled()
  })

  it('allows export with a resolved blocker or a pending high impact', async () => {
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(async () =>
      makeExportResultView({ path: 'C:/novel-studio/p1/exports/allowed' })
    )
    renderPage({
      snapshot,
      overview: vi.fn(async () =>
        makeConsistencyOverview({
          impactItems: [
            makeImpactItemView({
              id: 'impact-1',
              severity: 'blocker',
              status: 'applied',
              reason: '已解决硬冲突'
            }),
            makeImpactItemView({
              id: 'impact-2',
              severity: 'high',
              status: 'pending',
              reason: '高影响待修复'
            })
          ]
        })
      )
    })

    await screen.findByText('原因：已解决硬冲突')
    const markdownButton = screen.getByRole('button', { name: '导出 Markdown' })
    const jsonButton = screen.getByRole('button', { name: '导出 JSON' })
    const docxButton = screen.getByRole('button', { name: '导出 DOCX' })
    const epubButton = screen.getByRole('button', { name: '导出 ePub' })
    const pdfButton = screen.getByRole('button', { name: '导出 PDF' })
    expect(markdownButton).toBeEnabled()
    expect(jsonButton).toBeEnabled()
    expect(docxButton).toBeEnabled()
    expect(epubButton).toBeEnabled()
    expect(pdfButton).toBeEnabled()
    expect(
      screen.queryByText('存在未处理的高严重度影响项，暂不能导出。')
    ).not.toBeInTheDocument()

    fireEvent.click(markdownButton)
    await waitFor(() => expect(snapshot).toHaveBeenCalledWith({ format: 'markdown' }))
  })

  it('disables all five export buttons while an export is in flight', async () => {
    let resolveSnapshot!: (result: ExportResultView) => void
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(
      () =>
        new Promise<ExportResultView>((resolve) => {
          resolveSnapshot = resolve
        })
    )
    renderPage({ snapshot })

    const markdownButton = await screen.findByRole('button', { name: '导出 Markdown' })
    const jsonButton = screen.getByRole('button', { name: '导出 JSON' })
    const docxButton = screen.getByRole('button', { name: '导出 DOCX' })
    const epubButton = screen.getByRole('button', { name: '导出 ePub' })
    const pdfButton = screen.getByRole('button', { name: '导出 PDF' })
    fireEvent.click(markdownButton)

    await waitFor(() => expect(markdownButton).toBeDisabled())
    expect(jsonButton).toBeDisabled()
    expect(docxButton).toBeDisabled()
    expect(epubButton).toBeDisabled()
    expect(pdfButton).toBeDisabled()
    fireEvent.click(jsonButton)
    fireEvent.click(docxButton)
    fireEvent.click(epubButton)
    fireEvent.click(pdfButton)
    expect(snapshot).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveSnapshot(
        makeExportResultView({ format: 'markdown', path: 'C:/novel-studio/p1/exports/slow' })
      )
    })
    expect(
      await screen.findByText('已导出：C:/novel-studio/p1/exports/slow')
    ).toBeInTheDocument()
    expect(markdownButton).toBeEnabled()
    expect(jsonButton).toBeEnabled()
    expect(docxButton).toBeEnabled()
    expect(epubButton).toBeEnabled()
    expect(pdfButton).toBeEnabled()
  })

  it.each([
    {
      format: 'docx',
      buttonName: '导出 DOCX',
      label: 'DOCX',
      path: 'C:/novel-studio/p1/exports/docx-slow'
    },
    {
      format: 'epub',
      buttonName: '导出 ePub',
      label: 'ePub',
      path: 'C:/novel-studio/p1/exports/epub-slow'
    },
    {
      format: 'pdf',
      buttonName: '导出 PDF',
      label: 'PDF',
      path: 'C:/novel-studio/p1/exports/pdf-slow'
    }
  ] as const)(
    'disables all five export buttons while a $format export is in flight and resolves success',
    async ({ format, buttonName, label, path }) => {
      let resolveSnapshot!: (result: ExportResultView) => void
      const snapshot = vi.fn<UiApi['exports']['snapshot']>(
        () =>
          new Promise<ExportResultView>((resolve) => {
            resolveSnapshot = resolve
          })
      )
      renderPage({ snapshot })

      const targetButton = await screen.findByRole('button', { name: buttonName })
      const markdownButton = screen.getByRole('button', { name: '导出 Markdown' })
      const jsonButton = screen.getByRole('button', { name: '导出 JSON' })
      const docxButton = screen.getByRole('button', { name: '导出 DOCX' })
      const epubButton = screen.getByRole('button', { name: '导出 ePub' })
      const pdfButton = screen.getByRole('button', { name: '导出 PDF' })

      fireEvent.click(targetButton)
      expect(snapshot).toHaveBeenCalledWith(
        format === 'pdf'
          ? {
              format,
              pdfLayout: {
                paper: 'A4',
                orientation: 'portrait',
                bodyFontSize: 12,
                marginX: 64,
                marginY: 72
              }
            }
          : { format }
      )

      await waitFor(() => expect(targetButton).toBeDisabled())
      expect(markdownButton).toBeDisabled()
      expect(jsonButton).toBeDisabled()
      expect(docxButton).toBeDisabled()
      expect(epubButton).toBeDisabled()
      expect(pdfButton).toBeDisabled()
      fireEvent.click(markdownButton)
      expect(snapshot).toHaveBeenCalledTimes(1)

      await act(async () => {
        resolveSnapshot(makeExportResultView({ format, path }))
      })
      expect(await screen.findByText(`已导出：${path}`)).toBeInTheDocument()
      expect(screen.getByText(label)).toBeInTheDocument()
      expect(markdownButton).toBeEnabled()
      expect(jsonButton).toBeEnabled()
      expect(docxButton).toBeEnabled()
      expect(epubButton).toBeEnabled()
      expect(pdfButton).toBeEnabled()
    }
  )

  it.each([
    { format: 'docx', buttonName: '导出 DOCX', message: 'DOCX 导出失败：缺少字体' },
    { format: 'epub', buttonName: '导出 ePub', message: 'ePub 导出失败：EPUB 打包错误' },
    { format: 'pdf', buttonName: '导出 PDF', message: 'PDF 导出失败：未找到字体' }
  ] as const)(
    'shows an export error alert for $format and keeps the page usable',
    async ({ format, buttonName, message }) => {
      const snapshot = vi
        .fn<UiApi['exports']['snapshot']>()
        .mockRejectedValueOnce(new UiError('INTERNAL', message))
      const overview = vi.fn(async () =>
        makeConsistencyOverview({
          ledgerVersion: 8,
          changeSets: [makeChangeSetView({ summary: '保留的修订', createdAt: daysAgo(1) })]
        })
      )
      renderPage({ snapshot, overview })

      expect(await screen.findByText('保留的修订')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: buttonName }))

      await waitFor(() =>
        expect(snapshot).toHaveBeenCalledWith(
          format === 'pdf'
            ? {
              format,
              pdfLayout: {
                paper: 'A4',
                orientation: 'portrait',
                bodyFontSize: 12,
                marginX: 64,
                marginY: 72
              }
            }
            : { format }
        )
      )
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('导出失败')
      expect(alert).toHaveTextContent(message)
      expect(screen.getByText('账本版本 v8')).toBeInTheDocument()
      expect(screen.getByText('保留的修订')).toBeInTheDocument()
      expect(overview).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('heading', { name: '导出' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: buttonName })).toBeEnabled()
      expect(screen.getByRole('button', { name: '导出 Markdown' })).toBeEnabled()
      expect(screen.getByRole('button', { name: '导出 JSON' })).toBeEnabled()
      expect(screen.getByRole('button', { name: '导出 DOCX' })).toBeEnabled()
      expect(screen.getByRole('button', { name: '导出 ePub' })).toBeEnabled()
      expect(screen.getByRole('button', { name: '导出 PDF' })).toBeEnabled()
    }
  )

  it('shows an export error alert, keeps the page usable, and retries', async () => {
    const snapshot = vi
      .fn<UiApi['exports']['snapshot']>()
      .mockRejectedValueOnce(new UiError('INTERNAL', '导出服务不可用'))
      .mockResolvedValueOnce(
        makeExportResultView({ format: 'markdown', path: 'C:/novel-studio/p1/exports/retry' })
      )
    const overview = vi.fn(async () =>
      makeConsistencyOverview({
        ledgerVersion: 6,
        changeSets: [makeChangeSetView({ summary: '保留的修订', createdAt: daysAgo(1) })]
      })
    )
    renderPage({ snapshot, overview })

    expect(await screen.findByText('保留的修订')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '导出 Markdown' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('导出失败')
    expect(alert).toHaveTextContent('导出服务不可用')
    expect(screen.getByText('账本版本 v6')).toBeInTheDocument()
    expect(screen.getByText('保留的修订')).toBeInTheDocument()
    expect(overview).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: '导出 Markdown' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: '导出 Markdown' }))
    await waitFor(() => expect(snapshot).toHaveBeenCalledTimes(2))
    expect(
      await screen.findByText('已导出：C:/novel-studio/p1/exports/retry')
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('ConsistencyPage M27 PDF layout preferences', () => {
  it('loads the saved default PDF layout into the inputs', async () => {
    const getPdfLayout = vi.fn<UiApi['exports']['getPdfLayout']>(async () => ({
      paper: 'A5',
      orientation: 'landscape',
      bodyFontSize: 15,
      marginX: 50,
      marginY: 80
    }))
    renderPage({ getPdfLayout })

    await screen.findByRole('heading', { name: '导出' })
    await waitFor(() => expect(screen.getByLabelText('正文字号（pt）')).toHaveValue('15'))
    expect(screen.getByLabelText('纸张')).toHaveValue('A5')
    expect(screen.getByLabelText('方向')).toHaveValue('landscape')
    expect(screen.getByLabelText('左右页边距（pt）')).toHaveValue('50')
    expect(screen.getByLabelText('上下页边距（pt）')).toHaveValue('80')
    expect(getPdfLayout).toHaveBeenCalledTimes(1)
  })

  it('validates and saves the default PDF layout with busy, success, and error states', async () => {
    let resolveSave!: (value: { bodyFontSize: number; marginX: number; marginY: number }) => void
    const pending = new Promise<{ bodyFontSize: number; marginX: number; marginY: number }>(
      (resolve) => {
        resolveSave = resolve
      }
    )
    const setPdfLayout = vi
      .fn<UiApi['exports']['setPdfLayout']>()
      .mockReturnValueOnce(pending)
      .mockRejectedValueOnce(new UiError('INTERNAL', '存储不可写'))
    renderPage({ setPdfLayout })

    const saveButton = await screen.findByRole('button', { name: '保存默认版式' })
    const bodySize = screen.getByLabelText('正文字号（pt）')
    const marginX = screen.getByLabelText('左右页边距（pt）')
    const marginY = screen.getByLabelText('上下页边距（pt）')

    fireEvent.change(bodySize, { target: { value: '9' } })
    fireEvent.click(saveButton)
    let alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent(
      'PDF 版式无效：请检查正文字号（10–18）、左右页边距（40–100）与上下页边距（40–120）'
    )
    expect(setPdfLayout).not.toHaveBeenCalled()

    fireEvent.change(bodySize, { target: { value: '16' } })
    fireEvent.change(marginX, { target: { value: '40' } })
    fireEvent.change(marginY, { target: { value: '40' } })
    fireEvent.click(saveButton)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled()
    )
    expect(setPdfLayout).toHaveBeenCalledWith({
      paper: 'A4',
      orientation: 'portrait',
      bodyFontSize: 16,
      marginX: 40,
      marginY: 40
    })

    resolveSave({ bodyFontSize: 16, marginX: 40, marginY: 40 })
    expect(await screen.findByText('默认版式已保存')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存默认版式' })).toBeEnabled()
    expect(bodySize).toHaveValue('16')
    expect(marginX).toHaveValue('40')
    expect(marginY).toHaveValue('40')

    fireEvent.click(screen.getByRole('button', { name: '保存默认版式' }))
    alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent('存储不可写')
    expect(screen.getByRole('button', { name: '保存默认版式' })).toBeEnabled()
    expect(setPdfLayout).toHaveBeenCalledTimes(2)
  })
})

describe('ConsistencyPage M28 PDF paper size', () => {
  it('exports and saves an A5 paper selection with the other layout fields', async () => {
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(async ({ format }) =>
      makeExportResultView({ format, path: 'C:/novel-studio/p1/exports/pdf-a5' })
    )
    const setPdfLayout = vi.fn<UiApi['exports']['setPdfLayout']>(async (input) => ({
      paper: input.paper === 'A5' ? ('A5' as const) : ('A4' as const),
      orientation: input.orientation === 'landscape' ? ('landscape' as const) : ('portrait' as const),
      bodyFontSize: input.bodyFontSize,
      marginX: input.marginX,
      marginY: input.marginY
    }))
    renderPage({ snapshot, setPdfLayout })

    await screen.findByRole('heading', { name: '导出' })
    const paperSelect = screen.getByLabelText('纸张')
    expect(paperSelect).toHaveValue('A4')
    fireEvent.change(paperSelect, { target: { value: 'A5' } })
    expect(paperSelect).toHaveValue('A5')

    fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
    await waitFor(() =>
      expect(snapshot).toHaveBeenCalledWith({
        format: 'pdf',
        pdfLayout: {
          paper: 'A5',
          orientation: 'portrait',
          bodyFontSize: 12,
          marginX: 64,
          marginY: 72
        }
      })
    )
    expect(
      await screen.findByText('已导出：C:/novel-studio/p1/exports/pdf-a5')
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '保存默认版式' }))
    await waitFor(() =>
      expect(setPdfLayout).toHaveBeenCalledWith({
        paper: 'A5',
        orientation: 'portrait',
        bodyFontSize: 12,
        marginX: 64,
        marginY: 72
      })
    )
    expect(await screen.findByText('默认版式已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('纸张')).toHaveValue('A5')
  })
})

describe('ConsistencyPage M34 PDF landscape and reset layout', () => {
  it('exports and saves a landscape orientation with the other layout fields', async () => {
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(async ({ format }) =>
      makeExportResultView({ format, path: 'C:/novel-studio/p1/exports/pdf-landscape' })
    )
    const setPdfLayout = vi.fn<UiApi['exports']['setPdfLayout']>(async (input) => ({
      paper: input.paper === 'A5' ? ('A5' as const) : ('A4' as const),
      orientation:
        input.orientation === 'landscape' ? ('landscape' as const) : ('portrait' as const),
      bodyFontSize: input.bodyFontSize,
      marginX: input.marginX,
      marginY: input.marginY
    }))
    renderPage({ snapshot, setPdfLayout })

    await screen.findByRole('heading', { name: '导出' })
    const orientationSelect = screen.getByLabelText('方向')
    expect(orientationSelect).toHaveValue('portrait')
    expect(within(orientationSelect).getAllByRole('option').map((o) => o.textContent)).toEqual([
      '纵向',
      '横向'
    ])
    fireEvent.change(orientationSelect, { target: { value: 'landscape' } })
    expect(orientationSelect).toHaveValue('landscape')

    fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
    await waitFor(() =>
      expect(snapshot).toHaveBeenCalledWith({
        format: 'pdf',
        pdfLayout: {
          paper: 'A4',
          orientation: 'landscape',
          bodyFontSize: 12,
          marginX: 64,
          marginY: 72
        }
      })
    )
    expect(
      await screen.findByText('已导出：C:/novel-studio/p1/exports/pdf-landscape')
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '保存默认版式' }))
    await waitFor(() =>
      expect(setPdfLayout).toHaveBeenCalledWith({
        paper: 'A4',
        orientation: 'landscape',
        bodyFontSize: 12,
        marginX: 64,
        marginY: 72
      })
    )
    expect(await screen.findByText('默认版式已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('方向')).toHaveValue('landscape')
  })

  it('resets the layout inputs to defaults without calling the API', async () => {
    const getPdfLayout = vi.fn<UiApi['exports']['getPdfLayout']>(async () => ({
      paper: 'A5',
      orientation: 'landscape',
      bodyFontSize: 16,
      marginX: 40,
      marginY: 40
    }))
    const setPdfLayout = vi.fn<UiApi['exports']['setPdfLayout']>()
    const snapshot = vi.fn<UiApi['exports']['snapshot']>(async ({ format }) =>
      makeExportResultView({ format, path: 'C:/novel-studio/p1/exports/pdf-reset' })
    )
    renderPage({ getPdfLayout, setPdfLayout, snapshot })

    await screen.findByRole('heading', { name: '导出' })
    await waitFor(() => expect(screen.getByLabelText('正文字号（pt）')).toHaveValue('16'))
    expect(screen.getByLabelText('纸张')).toHaveValue('A5')
    expect(screen.getByLabelText('方向')).toHaveValue('landscape')
    expect(screen.getByLabelText('左右页边距（pt）')).toHaveValue('40')
    expect(screen.getByLabelText('上下页边距（pt）')).toHaveValue('40')

    // Trigger a validation error first so reset also proves it clears notices/errors.
    fireEvent.change(screen.getByLabelText('正文字号（pt）'), { target: { value: '9' } })
    fireEvent.click(screen.getByRole('button', { name: '保存默认版式' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('PDF 版式无效')
    expect(setPdfLayout).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '恢复默认版式' }))
    expect(screen.getByLabelText('纸张')).toHaveValue('A4')
    expect(screen.getByLabelText('方向')).toHaveValue('portrait')
    expect(screen.getByLabelText('正文字号（pt）')).toHaveValue('12')
    expect(screen.getByLabelText('左右页边距（pt）')).toHaveValue('64')
    expect(screen.getByLabelText('上下页边距（pt）')).toHaveValue('72')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(setPdfLayout).not.toHaveBeenCalled()
    expect(getPdfLayout).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '导出 PDF' }))
    await waitFor(() =>
      expect(snapshot).toHaveBeenCalledWith({
        format: 'pdf',
        pdfLayout: {
          paper: 'A4',
          orientation: 'portrait',
          bodyFontSize: 12,
          marginX: 64,
          marginY: 72
        }
      })
    )
  })
})
