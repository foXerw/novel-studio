import type {
  ChapterListItem,
  JobRecord,
  ReviewInboxView,
  ReviewInboxVolumeView
} from '@novel-studio/core'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  daysAgo,
  makeChapter,
  makeJob,
  makeProjectReviewIssueView,
  makeProjectReviewRunView,
  makeReviewInboxView,
  mockApi
} from '../test/mockApi'
import { ReviewInboxPage } from './ReviewInboxPage'

function chapterList(): ChapterListItem[] {
  return [
    makeChapter({
      id: 'chapter-1',
      order: 1,
      title: '第一章 雨夜',
      volumeId: 'volume-1',
      volumeTitle: '第一卷 雨夜',
      status: 'canon'
    }),
    makeChapter({
      id: 'chapter-2',
      order: 2,
      title: '第二章 反目',
      volumeId: 'volume-1',
      volumeTitle: '第一卷 雨夜',
      status: 'canon'
    })
  ]
}

function volumeOne(overrides: Partial<ReviewInboxVolumeView> = {}): ReviewInboxVolumeView {
  return {
    id: 'volume-1',
    title: '第一卷 雨夜',
    order: 1,
    canonChapterCount: 2,
    ...overrides
  }
}

function volumeTwo(overrides: Partial<ReviewInboxVolumeView> = {}): ReviewInboxVolumeView {
  return {
    id: 'volume-2',
    title: '第二卷 余烬',
    order: 2,
    canonChapterCount: 0,
    ...overrides
  }
}

function inboxWith(overrides: Partial<ReviewInboxView> = {}): ReviewInboxView {
  return makeReviewInboxView({
    volumes: [volumeOne(), volumeTwo()],
    ...overrides
  })
}

interface RenderOptions {
  inbox?: UiApi['reviews']['inbox']
  chapters?: UiApi['chapters']['list']
  inboxDismiss?: UiApi['reviews']['inboxDismiss']
  inboxDismissMany?: UiApi['reviews']['inboxDismissMany']
  runVolume?: UiApi['reviews']['runVolume']
  runBook?: UiApi['reviews']['runBook']
  jobsGet?: UiApi['jobs']['get']
}

function renderPage(options: RenderOptions = {}) {
  const onBack = vi.fn()
  const onOpenChapter = vi.fn()
  const inbox = options.inbox ?? vi.fn<UiApi['reviews']['inbox']>(async () => inboxWith())
  const chapters =
    options.chapters ?? vi.fn<UiApi['chapters']['list']>(async () => chapterList())
  const inboxDismiss =
    options.inboxDismiss ?? vi.fn<UiApi['reviews']['inboxDismiss']>(async () => inboxWith())
  const inboxDismissMany =
    options.inboxDismissMany ??
    vi.fn<UiApi['reviews']['inboxDismissMany']>(async () => inboxWith())
  const runVolume =
    options.runVolume ??
    vi.fn<UiApi['reviews']['runVolume']>(async ({ volumeId }) =>
      makeJob({
        id: 'job-volume',
        type: 'review',
        inputJson: JSON.stringify({ volumeId })
      })
    )
  const runBook =
    options.runBook ??
    vi.fn<UiApi['reviews']['runBook']>(async () => makeJob({ id: 'job-book', type: 'review' }))
  const jobsGet =
    options.jobsGet ??
    vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'review', status: 'running', progress: 0.4 })
    )

  const api = mockApi({
    chapters: { list: chapters },
    reviews: { inbox, inboxDismiss, inboxDismissMany, runVolume, runBook },
    jobs: { get: jobsGet }
  })

  const rendered = render(
    <ReviewInboxPage api={api} onBack={onBack} onOpenChapter={onOpenChapter} />
  )

  return {
    onBack,
    onOpenChapter,
    inbox,
    chapters,
    inboxDismiss,
    inboxDismissMany,
    runVolume,
    runBook,
    jobsGet,
    unmount: rendered.unmount
  }
}

function issueCard(title: string): HTMLElement {
  const card = screen.getByText(title).closest('li')
  if (card === null) throw new Error(`No issue card for ${title}`)
  return card
}

describe('ReviewInboxPage', () => {
  it('renders inbox issues, volumes, runs, default filters, and navigation', async () => {
    const inbox = inboxWith({
      issues: [
        makeProjectReviewIssueView({
          id: 'issue-1',
          layer: 'L2',
          severity: 'high',
          category: 'pacing',
          status: 'open',
          title: '卷内节奏拖沓',
          description: '中段节奏偏慢。',
          suggestion: '压缩支线。',
          anchorQuote: '雨还在下。',
          chapterId: 'chapter-1',
          chapterTitle: '第一章 雨夜'
        }),
        makeProjectReviewIssueView({
          id: 'issue-2',
          layer: 'L2',
          severity: 'medium',
          category: 'continuity',
          status: 'dismissed',
          title: '已处理问题',
          resolutionReason: '已知重复',
          chapterId: null,
          volumeId: 'volume-1',
          volumeTitle: '第一卷 雨夜'
        })
      ],
      runs: [
        makeProjectReviewRunView({
          id: 'run-1',
          layer: 'L2',
          scope: 'volume',
          targetId: 'volume-1',
          targetTitle: '第一卷 雨夜',
          status: 'done',
          model: 'gpt-test',
          inputTokens: 1200,
          outputTokens: 300,
          createdAt: daysAgo(1)
        })
      ]
    })
    const { onBack, onOpenChapter } = renderPage({
      inbox: vi.fn(async () => inbox)
    })

    expect(
      await screen.findByRole('heading', { level: 1, name: '审阅收件箱' })
    ).toBeInTheDocument()

    // Volume controls: order label, canon count, and disabled empty volume.
    expect(screen.getByText('第 1 卷 · 第一卷 雨夜')).toBeInTheDocument()
    expect(screen.getByText('第 2 卷 · 第二卷 余烬')).toBeInTheDocument()
    expect(screen.getByText('已定稿 2 章')).toBeInTheDocument()
    expect(screen.getByText('已定稿 0 章')).toBeInTheDocument()
    const volumeButtons = screen.getAllByRole('button', { name: '卷级审阅' })
    expect(volumeButtons).toHaveLength(2)
    expect(volumeButtons[0]).toBeEnabled()
    expect(volumeButtons[1]).toBeDisabled()
    expect(screen.getByRole('button', { name: '全书审阅' })).toBeEnabled()

    // Open issue is shown by default with all card fields.
    const card = issueCard('卷内节奏拖沓')
    expect(within(card).getByText('L2')).toBeInTheDocument()
    expect(within(card).getByText('高')).toBeInTheDocument()
    expect(within(card).getByText('节奏')).toBeInTheDocument()
    expect(within(card).getByText('待处理')).toBeInTheDocument()
    expect(within(card).getByText('第 1 章 · 第一章 雨夜')).toBeInTheDocument()
    expect(within(card).getByText('中段节奏偏慢。')).toBeInTheDocument()
    expect(within(card).getByText('压缩支线。')).toBeInTheDocument()
    expect(within(card).getByText('雨还在下。')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '驳回' })).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: '打开章节' }))
    expect(onOpenChapter).toHaveBeenCalledWith('chapter-1')

    // Dismissed issue is hidden under the default 待处理 filter.
    expect(screen.queryByText('已处理问题')).not.toBeInTheDocument()

    // Default filter values and option lists.
    const layerSelect = screen.getByLabelText('层级')
    expect(layerSelect).toHaveValue('all')
    expect(within(layerSelect).getAllByRole('option').map((option) => option.textContent)).toEqual([
      '全部',
      'L0',
      'L1',
      'L2',
      'L3'
    ])
    const statusSelect = screen.getByLabelText('状态')
    expect(statusSelect).toHaveValue('open')
    expect(within(statusSelect).getAllByRole('option').map((option) => option.textContent)).toEqual([
      '待处理',
      '全部'
    ])
    const severitySelect = screen.getByLabelText('严重度')
    expect(severitySelect).toHaveValue('all')
    expect(
      within(severitySelect).getAllByRole('option').map((option) => option.textContent)
    ).toEqual(['全部', 'blocker', 'high', 'medium', 'low', 'info'])

    // Recent runs list.
    expect(screen.getByRole('heading', { name: '最近长线审阅' })).toBeInTheDocument()
    const run = screen.getByText('gpt-test').closest('li')
    expect(run).not.toBeNull()
    if (run !== null) {
      expect(within(run).getByText('L2')).toBeInTheDocument()
      expect(within(run).getByText('卷级')).toBeInTheDocument()
      expect(within(run).getByText('第一卷 雨夜')).toBeInTheDocument()
      expect(within(run).getByText('已完成')).toBeInTheDocument()
      expect(within(run).getByText('输入 1,200 · 输出 300 tokens')).toBeInTheDocument()
      expect(within(run).getByText('创建于 昨天')).toBeInTheDocument()
    }

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('resolves chapter and volume location labels with fallbacks', async () => {
    const inbox = inboxWith({
      issues: [
        makeProjectReviewIssueView({
          id: 'ch-ordered',
          title: '章节有顺序',
          chapterId: 'chapter-1',
          chapterTitle: '第一章 雨夜'
        }),
        makeProjectReviewIssueView({
          id: 'ch-untitled',
          title: '章节无标题',
          chapterId: 'chapter-2',
          chapterTitle: null
        }),
        makeProjectReviewIssueView({
          id: 'ch-missing',
          title: '章节缺顺序',
          chapterId: 'missing-chapter',
          chapterTitle: '断章'
        }),
        makeProjectReviewIssueView({
          id: 'vol-ordered',
          title: '卷有顺序',
          chapterId: null,
          volumeId: 'volume-1',
          volumeTitle: '第一卷 雨夜'
        }),
        makeProjectReviewIssueView({
          id: 'vol-untitled',
          title: '卷无标题',
          chapterId: null,
          volumeId: 'volume-2',
          volumeTitle: null
        }),
        makeProjectReviewIssueView({
          id: 'vol-missing',
          title: '卷缺顺序',
          chapterId: null,
          volumeId: 'missing-volume',
          volumeTitle: '残卷'
        }),
        makeProjectReviewIssueView({
          id: 'no-location',
          title: '无位置',
          chapterId: null,
          volumeId: null
        })
      ]
    })
    renderPage({ inbox: vi.fn(async () => inbox) })

    await screen.findByText('章节有顺序')
    expect(
      within(issueCard('章节有顺序')).getByText('第 1 章 · 第一章 雨夜')
    ).toBeInTheDocument()
    expect(
      within(issueCard('章节无标题')).getByText('第 2 章 · 第二章 反目')
    ).toBeInTheDocument()
    expect(within(issueCard('章节缺顺序')).getByText('章节 · 断章')).toBeInTheDocument()
    expect(
      within(issueCard('卷有顺序')).getByText('第 1 卷 · 第一卷 雨夜')
    ).toBeInTheDocument()
    expect(
      within(issueCard('卷无标题')).getByText('第 2 卷 · 第二卷 余烬')
    ).toBeInTheDocument()
    expect(within(issueCard('卷缺顺序')).getByText('卷 · 残卷')).toBeInTheDocument()
    expect(within(issueCard('无位置')).queryByText(/章 ·|卷 ·/)).not.toBeInTheDocument()

    expect(
      within(issueCard('卷有顺序')).queryByRole('button', { name: '打开章节' })
    ).not.toBeInTheDocument()
    expect(
      within(issueCard('章节有顺序')).getByRole('button', { name: '打开章节' })
    ).toBeInTheDocument()
  })

  it('shows the stale chapter banner only when the inbox reports stale chapters', async () => {
    const { unmount } = renderPage({
      inbox: vi.fn(async () => inboxWith({ staleChapterCount: 2 }))
    })

    expect(
      await screen.findByText('存在待修复章节，卷级/全书审阅可能基于未修复内容。')
    ).toBeInTheDocument()

    unmount()
    renderPage({ inbox: vi.fn(async () => inboxWith({ staleChapterCount: 0 })) })
    await screen.findByRole('button', { name: '全书审阅' })
    expect(
      screen.queryByText('存在待修复章节，卷级/全书审阅可能基于未修复内容。')
    ).not.toBeInTheDocument()
  })

  it('filters issues by layer, status, and severity with open issues by default', async () => {
    const issues = [
      makeProjectReviewIssueView({
        id: 'i-l1',
        layer: 'L1',
        severity: 'high',
        status: 'open',
        title: 'L1 开放高'
      }),
      makeProjectReviewIssueView({
        id: 'i-blocker',
        layer: 'L0',
        severity: 'blocker',
        status: 'open',
        title: 'L0 硬冲突'
      }),
      makeProjectReviewIssueView({
        id: 'i-l2',
        layer: 'L2',
        severity: 'medium',
        status: 'open',
        title: 'L2 开放中'
      }),
      makeProjectReviewIssueView({
        id: 'i-l3',
        layer: 'L3',
        severity: 'info',
        status: 'open',
        title: 'L3 提示'
      }),
      makeProjectReviewIssueView({
        id: 'i-dismissed',
        layer: 'L2',
        severity: 'high',
        status: 'dismissed',
        title: '已驳回问题',
        resolutionReason: '已知'
      })
    ]
    renderPage({ inbox: vi.fn(async () => inboxWith({ issues })) })

    await screen.findByText('L1 开放高')
    expect(screen.getByText('L0 硬冲突')).toBeInTheDocument()
    expect(screen.getByText('L2 开放中')).toBeInTheDocument()
    expect(screen.getByText('L3 提示')).toBeInTheDocument()
    expect(screen.queryByText('已驳回问题')).not.toBeInTheDocument()

    const layerSelect = screen.getByLabelText('层级')
    const statusSelect = screen.getByLabelText('状态')
    const severitySelect = screen.getByLabelText('严重度')

    fireEvent.change(statusSelect, { target: { value: 'all' } })
    expect(screen.getByText('已驳回问题')).toBeInTheDocument()
    const dismissedCard = issueCard('已驳回问题')
    expect(within(dismissedCard).getByText('已驳回')).toBeInTheDocument()
    expect(within(dismissedCard).getByText('已知')).toBeInTheDocument()
    expect(within(dismissedCard).queryByRole('button', { name: '驳回' })).not.toBeInTheDocument()

    fireEvent.change(layerSelect, { target: { value: 'L2' } })
    expect(screen.getByText('L2 开放中')).toBeInTheDocument()
    expect(screen.getByText('已驳回问题')).toBeInTheDocument()
    expect(screen.queryByText('L1 开放高')).not.toBeInTheDocument()
    expect(screen.queryByText('L0 硬冲突')).not.toBeInTheDocument()
    expect(screen.queryByText('L3 提示')).not.toBeInTheDocument()

    fireEvent.change(layerSelect, { target: { value: 'all' } })
    fireEvent.change(severitySelect, { target: { value: 'high' } })
    expect(screen.getByText('L1 开放高')).toBeInTheDocument()
    expect(screen.getByText('已驳回问题')).toBeInTheDocument()
    expect(screen.queryByText('L0 硬冲突')).not.toBeInTheDocument()
    expect(screen.queryByText('L2 开放中')).not.toBeInTheDocument()
    expect(screen.queryByText('L3 提示')).not.toBeInTheDocument()

    fireEvent.change(statusSelect, { target: { value: 'open' } })
    expect(screen.getByText('L1 开放高')).toBeInTheDocument()
    expect(screen.queryByText('已驳回问题')).not.toBeInTheDocument()
  })

  it('dismisses an open issue with a trimmed reason and adopts the returned inbox', async () => {
    const initial = inboxWith({
      issues: [
        makeProjectReviewIssueView({
          id: 'issue-1',
          layer: 'L2',
          severity: 'medium',
          title: '可驳回问题',
          status: 'open',
          chapterId: null,
          volumeId: 'volume-1',
          volumeTitle: '第一卷 雨夜'
        })
      ]
    })
    const updated = inboxWith({
      issues: [
        makeProjectReviewIssueView({
          id: 'issue-1',
          layer: 'L2',
          severity: 'medium',
          title: '可驳回问题',
          status: 'dismissed',
          resolutionReason: '误报',
          chapterId: null,
          volumeId: 'volume-1',
          volumeTitle: '第一卷 雨夜'
        })
      ],
      runs: [
        makeProjectReviewRunView({
          id: 'run-new',
          layer: 'L3',
          scope: 'book',
          targetTitle: '全书新记录',
          status: 'done'
        })
      ]
    })
    const inboxDismiss = vi.fn<UiApi['reviews']['inboxDismiss']>(async () => updated)
    renderPage({ inbox: vi.fn(async () => initial), inboxDismiss })

    await screen.findByText('可驳回问题')
    const card = issueCard('可驳回问题')

    fireEvent.click(within(card).getByRole('button', { name: '驳回' }))
    expect(within(card).getByLabelText('驳回原因')).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: '取消' }))
    expect(within(card).queryByLabelText('驳回原因')).not.toBeInTheDocument()

    fireEvent.click(within(card).getByRole('button', { name: '驳回' }))
    fireEvent.click(within(card).getByRole('button', { name: '确认驳回' }))
    expect(inboxDismiss).not.toHaveBeenCalled()
    expect(within(card).getByText('请填写驳回原因。')).toBeInTheDocument()

    const input = within(card).getByLabelText('驳回原因')
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.click(within(card).getByRole('button', { name: '确认驳回' }))
    expect(inboxDismiss).not.toHaveBeenCalled()
    expect(within(card).getByText('请填写驳回原因。')).toBeInTheDocument()

    fireEvent.change(input, { target: { value: '  误报  ' } })
    fireEvent.click(within(card).getByRole('button', { name: '确认驳回' }))
    await waitFor(() =>
      expect(inboxDismiss).toHaveBeenCalledWith({ issueId: 'issue-1', reason: '误报' })
    )

    await waitFor(() => expect(screen.queryByText('可驳回问题')).not.toBeInTheDocument())
    expect(await screen.findByText('全书新记录')).toBeInTheDocument()
    expect(screen.queryByLabelText('驳回原因')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('状态'), { target: { value: 'all' } })
    const dismissedCard = issueCard('可驳回问题')
    expect(within(dismissedCard).getByText('已驳回')).toBeInTheDocument()
    expect(within(dismissedCard).getByText('驳回原因：')).toBeInTheDocument()
    expect(within(dismissedCard).getByText('误报')).toBeInTheDocument()
    expect(
      within(dismissedCard).queryByRole('button', { name: '驳回' })
    ).not.toBeInTheDocument()
  })

  it('keeps the dismiss form usable after a dismissal error', async () => {
    const initial = inboxWith({
      issues: [
        makeProjectReviewIssueView({
          id: 'issue-1',
          layer: 'L2',
          severity: 'medium',
          title: '保留理由问题',
          status: 'open'
        })
      ]
    })
    const updated = inboxWith({
      issues: [
        makeProjectReviewIssueView({
          id: 'issue-1',
          layer: 'L2',
          severity: 'medium',
          title: '保留理由问题',
          status: 'dismissed',
          resolutionReason: '保留理由'
        })
      ]
    })
    const inboxDismiss = vi
      .fn<UiApi['reviews']['inboxDismiss']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '保存失败'))
      .mockResolvedValueOnce(updated)
    renderPage({ inbox: vi.fn(async () => initial), inboxDismiss })

    await screen.findByText('保留理由问题')
    const card = issueCard('保留理由问题')
    fireEvent.click(within(card).getByRole('button', { name: '驳回' }))
    const input = within(card).getByLabelText('驳回原因')
    fireEvent.change(input, { target: { value: '保留理由' } })
    fireEvent.click(within(card).getByRole('button', { name: '确认驳回' }))

    expect(await screen.findByText('保存失败')).toBeInTheDocument()
    expect(screen.getByText('驳回失败')).toBeInTheDocument()
    expect(within(card).getByLabelText('驳回原因')).toHaveValue('保留理由')
    expect(screen.getByText('保留理由问题')).toBeInTheDocument()

    fireEvent.click(within(card).getByRole('button', { name: '确认驳回' }))
    await waitFor(() => expect(inboxDismiss).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText('保留理由问题')).not.toBeInTheDocument())
    expect(screen.queryByText('保存失败')).not.toBeInTheDocument()
  })

  it('blocks dismissal for open L0 blockers and allows dismissing other open L0 issues', async () => {
    const initial = inboxWith({
      issues: [
        makeProjectReviewIssueView({
          id: 'blocker-1',
          layer: 'L0',
          severity: 'blocker',
          title: '硬冲突问题',
          status: 'open',
          chapterId: 'chapter-1',
          chapterTitle: '第一章 雨夜'
        }),
        makeProjectReviewIssueView({
          id: 'l0-high',
          layer: 'L0',
          severity: 'high',
          title: 'L0 提示可驳回',
          status: 'open'
        })
      ]
    })
    const updated = inboxWith({
      issues: [
        makeProjectReviewIssueView({
          id: 'blocker-1',
          layer: 'L0',
          severity: 'blocker',
          title: '硬冲突问题',
          status: 'open',
          chapterId: 'chapter-1',
          chapterTitle: '第一章 雨夜'
        }),
        makeProjectReviewIssueView({
          id: 'l0-high',
          layer: 'L0',
          severity: 'high',
          title: 'L0 提示可驳回',
          status: 'dismissed',
          resolutionReason: '非硬冲突可驳回'
        })
      ]
    })
    const inboxDismiss = vi.fn<UiApi['reviews']['inboxDismiss']>(async () => updated)
    renderPage({ inbox: vi.fn(async () => initial), inboxDismiss })

    await screen.findByText('硬冲突问题')
    const blockerCard = issueCard('硬冲突问题')
    expect(
      within(blockerCard).getByText('L0 硬冲突请在章级审阅面板标为例外处理。')
    ).toBeInTheDocument()
    expect(
      within(blockerCard).queryByRole('button', { name: '驳回' })
    ).not.toBeInTheDocument()
    expect(within(blockerCard).queryByLabelText('驳回原因')).not.toBeInTheDocument()

    const otherCard = issueCard('L0 提示可驳回')
    fireEvent.click(within(otherCard).getByRole('button', { name: '驳回' }))
    fireEvent.change(within(otherCard).getByLabelText('驳回原因'), {
      target: { value: '误报' }
    })
    fireEvent.click(within(otherCard).getByRole('button', { name: '确认驳回' }))
    await waitFor(() =>
      expect(inboxDismiss).toHaveBeenCalledWith({ issueId: 'l0-high', reason: '误报' })
    )
  })

  it('starts a volume review, disables controls while polling, and reloads the inbox once on done', async () => {
    const initial = inboxWith({
      volumes: [volumeOne()],
      runs: []
    })
    const updated = inboxWith({
      volumes: [volumeOne()],
      runs: [
        makeProjectReviewRunView({
          id: 'run-volume',
          layer: 'L2',
          scope: 'volume',
          targetTitle: '第一卷 雨夜',
          status: 'done',
          model: 'gpt-test',
          inputTokens: 500,
          outputTokens: 100
        })
      ]
    })
    const inbox = vi
      .fn<UiApi['reviews']['inbox']>()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(updated)
    const runVolume = vi.fn<UiApi['reviews']['runVolume']>(async ({ volumeId }) =>
      makeJob({
        id: 'job-volume',
        type: 'review',
        inputJson: JSON.stringify({ volumeId })
      })
    )
    const jobsGet = vi
      .fn<UiApi['jobs']['get']>()
      .mockResolvedValueOnce(
        makeJob({ id: 'job-volume', type: 'review', status: 'running', progress: 0.4 })
      )
      .mockResolvedValueOnce(makeJob({ id: 'job-volume', type: 'review', status: 'done' }))
    renderPage({ inbox, runVolume, jobsGet })

    const volumeButton = await screen.findByRole('button', { name: '卷级审阅' })
    const bookButton = screen.getByRole('button', { name: '全书审阅' })
    fireEvent.click(volumeButton)

    await waitFor(() => expect(runVolume).toHaveBeenCalledWith({ volumeId: 'volume-1' }))
    await waitFor(() => expect(volumeButton).toBeDisabled())
    expect(bookButton).toBeDisabled()
    expect(await screen.findByText('长线审阅进行中…')).toBeInTheDocument()

    await waitFor(() => expect(inbox).toHaveBeenCalledTimes(2), { timeout: 2000 })
    expect(await screen.findByText('gpt-test', {}, { timeout: 2000 })).toBeInTheDocument()
    expect(screen.getByText('输入 500 · 输出 100 tokens')).toBeInTheDocument()
    expect(inbox).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(volumeButton).toBeEnabled())
    expect(bookButton).toBeEnabled()
  })

  it('starts a book review with no arguments and reloads the inbox on done', async () => {
    const initial = inboxWith({ runs: [] })
    const updated = inboxWith({
      runs: [
        makeProjectReviewRunView({
          id: 'run-book',
          layer: 'L3',
          scope: 'book',
          targetTitle: '全书总览',
          status: 'done'
        })
      ]
    })
    const inbox = vi
      .fn<UiApi['reviews']['inbox']>()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(updated)
    const runBook = vi.fn<UiApi['reviews']['runBook']>(async () =>
      makeJob({ id: 'job-book', type: 'review' })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'review', status: 'done' })
    )
    renderPage({ inbox, runBook, jobsGet })

    fireEvent.click(await screen.findByRole('button', { name: '全书审阅' }))
    await waitFor(() => expect(runBook).toHaveBeenCalledTimes(1))
    expect(runBook).toHaveBeenCalledWith()
    await waitFor(() => expect(inbox).toHaveBeenCalledTimes(2), { timeout: 2000 })
    expect(await screen.findByText('全书总览')).toBeInTheDocument()
  })

  it('disables run buttons while a start request is in flight', async () => {
    const runVolume = vi.fn<UiApi['reviews']['runVolume']>(
      () => new Promise<JobRecord>(() => {})
    )
    renderPage({
      inbox: vi.fn(async () => inboxWith({ volumes: [volumeOne()] })),
      runVolume
    })

    const volumeButton = await screen.findByRole('button', { name: '卷级审阅' })
    const bookButton = screen.getByRole('button', { name: '全书审阅' })
    fireEvent.click(volumeButton)

    await waitFor(() => expect(runVolume).toHaveBeenCalledTimes(1))
    expect(volumeButton).toBeDisabled()
    expect(bookButton).toBeDisabled()
  })

  it('shows a job error with its message and re-enables run controls', async () => {
    const inbox = vi.fn(async () => inboxWith({ volumes: [volumeOne()] }))
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'review', status: 'error', error: 'AI 服务额度不足' })
    )
    renderPage({ inbox, jobsGet })

    const button = await screen.findByRole('button', { name: '卷级审阅' })
    fireEvent.click(button)

    expect(await screen.findByText('AI 服务额度不足')).toBeInTheDocument()
    expect(screen.getByText('长线审阅失败')).toBeInTheDocument()
    await waitFor(() => expect(button).toBeEnabled())
    expect(inbox).toHaveBeenCalledTimes(1)
  })

  it('uses a fallback message when a job error has no text', async () => {
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'review', status: 'error' })
    )
    renderPage({
      inbox: vi.fn(async () => inboxWith({ volumes: [volumeOne()] })),
      jobsGet
    })

    fireEvent.click(await screen.findByRole('button', { name: '卷级审阅' }))
    expect(await screen.findByText('长线审阅失败，请重试。')).toBeInTheDocument()
  })

  it('shows a note when a long review job is cancelled and re-enables controls', async () => {
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'review', status: 'cancelled' })
    )
    renderPage({
      inbox: vi.fn(async () => inboxWith({ volumes: [volumeOne()] })),
      jobsGet
    })

    const button = await screen.findByRole('button', { name: '卷级审阅' })
    fireEvent.click(button)

    expect(await screen.findByText('长线审阅已取消。')).toBeInTheDocument()
    await waitFor(() => expect(button).toBeEnabled())
  })

  it('shows a poll error and resumes polling on 重新查询状态', async () => {
    const initial = inboxWith({ volumes: [volumeOne()], runs: [] })
    const updated = inboxWith({
      volumes: [volumeOne()],
      runs: [
        makeProjectReviewRunView({
          id: 'run-done',
          layer: 'L2',
          scope: 'volume',
          targetTitle: '刷新后的记录',
          status: 'done'
        })
      ]
    })
    const inbox = vi
      .fn<UiApi['reviews']['inbox']>()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(updated)
    const jobsGet = vi
      .fn<UiApi['jobs']['get']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '无法读取任务状态'))
      .mockResolvedValueOnce(makeJob({ id: 'job-volume', type: 'review', status: 'done' }))
    renderPage({ inbox, jobsGet })

    fireEvent.click(await screen.findByRole('button', { name: '卷级审阅' }))

    expect(await screen.findByText('无法读取任务状态')).toBeInTheDocument()
    expect(screen.getByText('审阅状态读取失败')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新查询状态' }))

    await waitFor(() => expect(jobsGet).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(inbox).toHaveBeenCalledTimes(2), { timeout: 2000 })
    expect(await screen.findByText('刷新后的记录')).toBeInTheDocument()
  })

  it('shows a reload error after a completed review and retries the inbox reload', async () => {
    const initial = inboxWith({ volumes: [volumeOne()], runs: [] })
    const updated = inboxWith({
      volumes: [volumeOne()],
      runs: [
        makeProjectReviewRunView({
          id: 'run-reloaded',
          layer: 'L3',
          scope: 'book',
          targetTitle: '刷新成功记录',
          status: 'done'
        })
      ]
    })
    const inbox = vi
      .fn<UiApi['reviews']['inbox']>()
      .mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '刷新失败'))
      .mockResolvedValueOnce(updated)
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'review', status: 'done' })
    )
    renderPage({ inbox, jobsGet })

    fireEvent.click(await screen.findByRole('button', { name: '全书审阅' }))

    expect(await screen.findByText('刷新失败')).toBeInTheDocument()
    expect(screen.getByText('审阅收件箱刷新失败')).toBeInTheDocument()
    expect(screen.getByText('第 1 卷 · 第一卷 雨夜')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('刷新成功记录')).toBeInTheDocument()
    expect(inbox).toHaveBeenCalledTimes(3)
  })

  it('shows a typed start error and keeps run controls usable', async () => {
    const runVolume = vi
      .fn<UiApi['reviews']['runVolume']>()
      .mockRejectedValueOnce(new UiError('INVALID_INPUT', '本卷尚无已定稿章节，无法进行卷级审阅'))
    renderPage({
      inbox: vi.fn(async () => inboxWith({ volumes: [volumeOne()] })),
      runVolume
    })

    const button = await screen.findByRole('button', { name: '卷级审阅' })
    fireEvent.click(button)

    expect(
      await screen.findByText('本卷尚无已定稿章节，无法进行卷级审阅')
    ).toBeInTheDocument()
    expect(screen.getByText('无法开始长线审阅')).toBeInTheDocument()
    await waitFor(() => expect(button).toBeEnabled())
    expect(runVolume).toHaveBeenCalledWith({ volumeId: 'volume-1' })
  })

  it('shows the loading state until both the inbox and chapter list resolve', async () => {
    let resolveInbox!: (inbox: ReviewInboxView) => void
    let resolveChapters!: (chapters: ChapterListItem[]) => void
    const inbox = vi.fn(
      () =>
        new Promise<ReviewInboxView>((resolve) => {
          resolveInbox = resolve
        })
    )
    const chapters = vi.fn(
      () =>
        new Promise<ChapterListItem[]>((resolve) => {
          resolveChapters = resolve
        })
    )
    renderPage({ inbox, chapters })

    expect(screen.getByText('正在载入审阅收件箱…')).toBeInTheDocument()
    expect(inbox).toHaveBeenCalledTimes(1)
    expect(chapters).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveChapters(chapterList())
    })
    expect(screen.getByText('正在载入审阅收件箱…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '全书审阅' })).not.toBeInTheDocument()

    await act(async () => {
      resolveInbox(
        inboxWith({
          issues: [makeProjectReviewIssueView({ title: '载入完成问题' })]
        })
      )
    })
    expect(await screen.findByText('载入完成问题')).toBeInTheDocument()
    expect(screen.queryByText('正在载入审阅收件箱…')).not.toBeInTheDocument()
  })

  it('shows a load error when the inbox fails and retries both requests', async () => {
    const inbox = vi
      .fn<UiApi['reviews']['inbox']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '收件箱读取失败'))
      .mockResolvedValueOnce(
        inboxWith({
          issues: [makeProjectReviewIssueView({ title: '重试后问题' })]
        })
      )
    const chapters = vi.fn<UiApi['chapters']['list']>(async () => chapterList())
    renderPage({ inbox, chapters })

    expect(await screen.findByText('收件箱读取失败')).toBeInTheDocument()
    expect(screen.getByText('审阅收件箱载入失败')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByText('重试后问题')).toBeInTheDocument()
    expect(inbox).toHaveBeenCalledTimes(2)
    expect(chapters).toHaveBeenCalledTimes(2)
  })

  it('shows a load error when the chapter list fails and retries both requests', async () => {
    const inbox = vi.fn<UiApi['reviews']['inbox']>(async () =>
      inboxWith({
        issues: [
          makeProjectReviewIssueView({
            title: '章节顺序问题',
            chapterId: 'chapter-1',
            chapterTitle: '第一章 雨夜'
          })
        ]
      })
    )
    const chapters = vi
      .fn<UiApi['chapters']['list']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '章节读取失败'))
      .mockResolvedValueOnce(chapterList())
    renderPage({ inbox, chapters })

    expect(await screen.findByText('章节读取失败')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    await screen.findByText('章节顺序问题')
    expect(
      within(issueCard('章节顺序问题')).getByText('第 1 章 · 第一章 雨夜')
    ).toBeInTheDocument()
    expect(inbox).toHaveBeenCalledTimes(2)
    expect(chapters).toHaveBeenCalledTimes(2)
  })

  it('shows empty states and keeps the book review control available', async () => {
    renderPage({
      inbox: vi.fn(async () =>
        inboxWith({ volumes: [], issues: [], runs: [], staleChapterCount: 0 })
      )
    })

    expect(await screen.findByText('暂无审阅问题。')).toBeInTheDocument()
    expect(screen.getByText('还没有卷级或全书审阅记录。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '全书审阅' })).toBeEnabled()
  })
})

describe('ReviewInboxPage bulk dismissal', () => {
  function issue(
    id: string,
    title: string,
    overrides: Partial<Parameters<typeof makeProjectReviewIssueView>[0]> = {}
  ) {
    return makeProjectReviewIssueView({
      id,
      title,
      layer: 'L2',
      severity: 'medium',
      status: 'open',
      ...overrides
    })
  }

  function dismissedCopy(source: ReturnType<typeof issue>, reason = '批量误报') {
    return { ...source, status: 'dismissed' as const, resolutionReason: reason }
  }

  function bulkBar(): HTMLElement {
    return screen.getByRole('group', { name: '批量驳回' })
  }

  it('renders selection checkboxes only for dismissible open issues', async () => {
    const initial = inboxWith({
      issues: [
        issue('bulk-1', '可批量一'),
        issue('bulk-2', 'L0 高危可批量', { layer: 'L0', severity: 'high' }),
        issue('blocker-1', '硬冲突不可选', { layer: 'L0', severity: 'blocker' }),
        issue('done-1', '已驳回不可选', { status: 'dismissed', resolutionReason: '旧原因' })
      ]
    })
    renderPage({ inbox: vi.fn(async () => initial) })

    await screen.findByText('可批量一')
    expect(
      within(issueCard('可批量一')).getByRole('checkbox', { name: '选择问题：可批量一' })
    ).toBeInTheDocument()
    expect(
      within(issueCard('L0 高危可批量')).getByRole('checkbox', {
        name: '选择问题：L0 高危可批量'
      })
    ).toBeInTheDocument()
    expect(within(issueCard('硬冲突不可选')).queryByRole('checkbox')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('状态'), { target: { value: 'all' } })
    expect(within(issueCard('已驳回不可选')).queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('dismisses selected issues with a trimmed shared reason and clears the selection', async () => {
    const first = issue('bulk-1', '批量问题一')
    const second = issue('bulk-2', '批量问题二')
    const kept = issue('bulk-3', '保留问题三')
    const initial = inboxWith({ issues: [first, second, kept] })
    const updated = inboxWith({ issues: [dismissedCopy(first), dismissedCopy(second), kept] })
    const inboxDismissMany = vi.fn<UiApi['reviews']['inboxDismissMany']>(async () => updated)
    renderPage({ inbox: vi.fn(async () => initial), inboxDismissMany })

    await screen.findByText('批量问题一')
    fireEvent.click(
      within(issueCard('批量问题一')).getByRole('checkbox', { name: '选择问题：批量问题一' })
    )
    fireEvent.click(
      within(issueCard('批量问题二')).getByRole('checkbox', { name: '选择问题：批量问题二' })
    )
    expect(screen.getByText('已选 2 项')).toBeInTheDocument()

    const reasonInput = screen.getByLabelText('批量驳回原因')
    fireEvent.change(reasonInput, { target: { value: '  统一误报  ' } })
    fireEvent.click(screen.getByRole('button', { name: '批量驳回' }))

    await waitFor(() =>
      expect(inboxDismissMany).toHaveBeenCalledWith({
        issueIds: ['bulk-1', 'bulk-2'],
        reason: '统一误报'
      })
    )
    expect(await screen.findByText('已批量驳回 2 个问题')).toBeInTheDocument()
    expect(screen.queryByText('批量问题一')).not.toBeInTheDocument()
    expect(screen.queryByText('批量问题二')).not.toBeInTheDocument()
    expect(screen.getByText('保留问题三')).toBeInTheDocument()
    expect(screen.getByText('已选 0 项')).toBeInTheDocument()
    expect(screen.getByLabelText('批量驳回原因')).toHaveValue('')
  })

  it('select-all only toggles selectable issues in the current filter and clears selection on filter change', async () => {
    const l2 = issue('bulk-l2', 'L2 问题甲')
    const l1 = issue('bulk-l1', 'L1 问题乙', { layer: 'L1', severity: 'high' })
    const blocker = issue('bulk-blocker', 'L2 硬冲突', { layer: 'L0', severity: 'blocker' })
    const initial = inboxWith({ issues: [l2, l1, blocker] })
    const updated = inboxWith({
      issues: [dismissedCopy(l2), l1, blocker]
    })
    const inboxDismissMany = vi.fn<UiApi['reviews']['inboxDismissMany']>(async () => updated)
    renderPage({ inbox: vi.fn(async () => initial), inboxDismissMany })

    await screen.findByText('L2 问题甲')
    const selectAll = within(bulkBar()).getByRole('checkbox', { name: '全选可驳回问题' })
    fireEvent.click(selectAll)
    expect(screen.getByText('已选 2 项')).toBeInTheDocument()
    fireEvent.click(selectAll)
    expect(screen.getByText('已选 0 项')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('层级'), { target: { value: 'L2' } })
    await waitFor(() => expect(screen.queryByText('L1 问题乙')).not.toBeInTheDocument())
    fireEvent.click(
      within(bulkBar()).getByRole('checkbox', { name: '全选可驳回问题' })
    )
    expect(screen.getByText('已选 1 项')).toBeInTheDocument()
    expect(
      within(issueCard('L2 问题甲')).getByRole('checkbox', { name: '选择问题：L2 问题甲' })
    ).toBeChecked()

    fireEvent.change(screen.getByLabelText('严重度'), { target: { value: 'high' } })
    expect(screen.queryByRole('group', { name: '批量驳回' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('严重度'), { target: { value: 'all' } })
    expect(screen.getByText('已选 0 项')).toBeInTheDocument()
    expect(
      within(issueCard('L2 问题甲')).getByRole('checkbox', { name: '选择问题：L2 问题甲' })
    ).not.toBeChecked()

    fireEvent.click(
      within(bulkBar()).getByRole('checkbox', { name: '全选可驳回问题' })
    )
    fireEvent.change(screen.getByLabelText('批量驳回原因'), { target: { value: '仅驳回 L2' } })
    fireEvent.click(screen.getByRole('button', { name: '批量驳回' }))
    await waitFor(() =>
      expect(inboxDismissMany).toHaveBeenCalledWith({
        issueIds: ['bulk-l2'],
        reason: '仅驳回 L2'
      })
    )
  })

  it('requires a non-blank bulk reason before calling the API', async () => {
    const first = issue('bulk-1', '待校验问题')
    const inboxDismissMany = vi.fn<UiApi['reviews']['inboxDismissMany']>(async () => inboxWith())
    renderPage({ inbox: vi.fn(async () => inboxWith({ issues: [first] })), inboxDismissMany })

    await screen.findByText('待校验问题')
    fireEvent.click(
      within(issueCard('待校验问题')).getByRole('checkbox', { name: '选择问题：待校验问题' })
    )
    fireEvent.click(screen.getByRole('button', { name: '批量驳回' }))
    expect(screen.getByText('请填写批量驳回原因。')).toBeInTheDocument()
    expect(inboxDismissMany).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('批量驳回原因'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '批量驳回' }))
    expect(screen.getByText('请填写批量驳回原因。')).toBeInTheDocument()
    expect(inboxDismissMany).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('checkbox', { name: '选择问题：待校验问题' }))
    fireEvent.change(screen.getByLabelText('批量驳回原因'), { target: { value: '有理由' } })
    expect(screen.getByRole('button', { name: '批量驳回' })).toBeDisabled()
    expect(inboxDismissMany).not.toHaveBeenCalled()
  })

  it('shows the bulk error alert and keeps the selection and reason', async () => {
    const first = issue('bulk-1', '失败保留问题')
    const inboxDismissMany = vi
      .fn<UiApi['reviews']['inboxDismissMany']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '批量驳回失败原因'))
    renderPage({ inbox: vi.fn(async () => inboxWith({ issues: [first] })), inboxDismissMany })

    await screen.findByText('失败保留问题')
    fireEvent.click(
      within(issueCard('失败保留问题')).getByRole('checkbox', { name: '选择问题：失败保留问题' })
    )
    fireEvent.change(screen.getByLabelText('批量驳回原因'), { target: { value: '保留的理由' } })
    fireEvent.click(screen.getByRole('button', { name: '批量驳回' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('批量驳回失败')
    expect(alert).toHaveTextContent('批量驳回失败原因')
    expect(screen.getByText('失败保留问题')).toBeInTheDocument()
    expect(screen.getByText('已选 1 项')).toBeInTheDocument()
    expect(screen.getByLabelText('批量驳回原因')).toHaveValue('保留的理由')
    expect(
      within(issueCard('失败保留问题')).getByRole('checkbox', { name: '选择问题：失败保留问题' })
    ).toBeChecked()
  })

  it('disables bulk and single dismissal controls while a bulk request is running', async () => {
    let resolveBulk!: (value: ReviewInboxView) => void
    const pending = new Promise<ReviewInboxView>((resolve) => {
      resolveBulk = resolve
    })
    const first = issue('bulk-1', '进行中问题一')
    const second = issue('bulk-2', '进行中问题二')
    const inboxDismissMany = vi.fn<UiApi['reviews']['inboxDismissMany']>(async () => pending)
    renderPage({
      inbox: vi.fn(async () => inboxWith({ issues: [first, second] })),
      inboxDismissMany
    })

    await screen.findByText('进行中问题一')
    fireEvent.click(
      within(issueCard('进行中问题一')).getByRole('checkbox', { name: '选择问题：进行中问题一' })
    )
    fireEvent.change(screen.getByLabelText('批量驳回原因'), { target: { value: '批量原因' } })
    fireEvent.click(screen.getByRole('button', { name: '批量驳回' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: '批量驳回中…' })).toBeDisabled()
    )
    expect(screen.getByLabelText('批量驳回原因')).toBeDisabled()
    expect(within(bulkBar()).getByRole('checkbox', { name: '全选可驳回问题' })).toBeDisabled()
    expect(
      within(issueCard('进行中问题二')).getByRole('checkbox', { name: '选择问题：进行中问题二' })
    ).toBeDisabled()
    expect(
      within(issueCard('进行中问题二')).getByRole('button', { name: '驳回' })
    ).toBeDisabled()

    resolveBulk(
      inboxWith({ issues: [dismissedCopy(first), dismissedCopy(second, '批量原因') ] })
    )
  })

  it('prunes the selection after a single dismissal succeeds', async () => {
    const first = issue('bulk-1', '单条先驳回')
    const second = issue('bulk-2', '仍选中问题')
    const initial = inboxWith({ issues: [first, second] })
    const updated = inboxWith({ issues: [dismissedCopy(first, '单条原因'), second] })
    const inboxDismiss = vi.fn<UiApi['reviews']['inboxDismiss']>(async () => updated)
    renderPage({ inbox: vi.fn(async () => initial), inboxDismiss })

    await screen.findByText('单条先驳回')
    fireEvent.click(
      within(issueCard('单条先驳回')).getByRole('checkbox', { name: '选择问题：单条先驳回' })
    )
    fireEvent.click(
      within(issueCard('仍选中问题')).getByRole('checkbox', { name: '选择问题：仍选中问题' })
    )
    expect(screen.getByText('已选 2 项')).toBeInTheDocument()

    const card = issueCard('单条先驳回')
    fireEvent.click(within(card).getByRole('button', { name: '驳回' }))
    fireEvent.change(within(card).getByLabelText('驳回原因'), { target: { value: '单条原因' } })
    fireEvent.click(within(card).getByRole('button', { name: '确认驳回' }))

    await waitFor(() =>
      expect(inboxDismiss).toHaveBeenCalledWith({ issueId: 'bulk-1', reason: '单条原因' })
    )
    expect(await screen.findByText('已选 1 项')).toBeInTheDocument()
    expect(
      within(issueCard('仍选中问题')).getByRole('checkbox', { name: '选择问题：仍选中问题' })
    ).toBeChecked()
  })
})
