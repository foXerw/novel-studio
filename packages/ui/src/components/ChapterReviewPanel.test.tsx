import type { ChapterReviewView, ChapterStatus } from '@novel-studio/core'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  makeCandidateView,
  makeChapterContextPreview,
  makeChapterFactView,
  makeChapterFactsView,
  makeChapterReviewView,
  makeJob,
  makeReviewIssueView,
  makeReviewRunView,
  makeUsageSummary,
  mockApi
} from '../test/mockApi'
import { ChapterReviewPanel } from './ChapterReviewPanel'

const FACT_CANDIDATE = makeCandidateView({
  id: 'candidate-1',
  confidence: 0.72,
  sourceQuote: '他听见影子低语。'
})

const EVENT_CANDIDATE = makeCandidateView({
  id: 'candidate-2',
  kind: 'event',
  confidence: 0.65,
  sourceQuote: '城门在雨中缓缓关闭。',
  payload: {
    kind: 'event',
    data: {
      title: '城门关闭',
      description: '城门在雨夜关闭。',
      participantIds: [],
      locationId: null,
      storyTick: 3,
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '城门在雨中缓缓关闭。',
      confidence: 0.65
    }
  }
})

interface RenderPanelOptions {
  view?: ChapterReviewView
  chapterStatus?: ChapterStatus
  revisionId?: string | null
  refreshToken?: number
  onChanged?: () => void
  review?: UiApi['chapters']['review']
  runReview?: UiApi['chapters']['runReview']
  jobsGet?: UiApi['jobs']['get']
  dismiss?: UiApi['reviews']['dismiss']
  exception?: UiApi['reviews']['exception']
  revokeException?: UiApi['reviews']['revokeException']
  accept?: UiApi['candidates']['accept']
  reject?: UiApi['candidates']['reject']
  previewContext?: UiApi['chapters']['previewContext']
  facts?: UiApi['chapters']['facts']
}

async function renderPanel(options: RenderPanelOptions = {}) {
  const view = options.view ?? makeChapterReviewView()
  const review = vi.fn<UiApi['chapters']['review']>(options.review ?? (async () => view))
  const runReview = vi.fn<UiApi['chapters']['runReview']>(
    options.runReview ?? (async () => makeJob({ id: 'job-review', type: 'review' }))
  )
  const previewContext = vi.fn<UiApi['chapters']['previewContext']>(
    options.previewContext ?? (async () => makeChapterContextPreview())
  )
  const facts = vi.fn<UiApi['chapters']['facts']>(
    options.facts ?? (async () => makeChapterFactsView())
  )
  const api = mockApi({
    chapters: { review, runReview, previewContext, facts },
    reviews: {
      ...(options.dismiss !== undefined ? { dismiss: options.dismiss } : {}),
      ...(options.exception !== undefined ? { exception: options.exception } : {}),
      ...(options.revokeException !== undefined
        ? { revokeException: options.revokeException }
        : {})
    },
    ...(options.accept !== undefined || options.reject !== undefined
      ? {
          candidates: {
            ...(options.accept !== undefined ? { accept: options.accept } : {}),
            ...(options.reject !== undefined ? { reject: options.reject } : {})
          }
        }
      : {}),
    ...(options.jobsGet !== undefined ? { jobs: { get: options.jobsGet } } : {})
  })

  render(
    <ChapterReviewPanel
      api={api}
      chapterId="chapter-1"
      revisionId={options.revisionId === undefined ? 'rev-1' : options.revisionId}
      chapterStatus={options.chapterStatus ?? 'drafting'}
      refreshToken={options.refreshToken ?? 0}
      onChanged={options.onChanged}
    />
  )

  await screen.findByRole('tab', { name: '审阅' })

  return { api, review, runReview, previewContext, facts }
}

describe('ChapterReviewPanel', () => {
  it('renders accessible issue, candidate, facts, context, and cost tabs', async () => {
    await renderPanel()

    expect(screen.getByRole('tablist', { name: '本章审阅内容' })).toBeInTheDocument()
    for (const name of ['审阅', '候选', '事实', '上下文', '成本']) {
      expect(screen.getByRole('tab', { name })).toBeInTheDocument()
    }
    expect(screen.getByRole('tab', { name: '审阅' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(screen.getByRole('tabpanel')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: '候选' }))

    expect(screen.getByRole('tab', { name: '候选' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(screen.getByText('没有待确认的候选。')).toBeInTheDocument()
  })

  it('lists issues with layer, severity, category, quote, status, and dismissal reason', async () => {
    await renderPanel({
      view: makeChapterReviewView({
        issues: [
          makeReviewIssueView({
            layer: 'L1',
            severity: 'high',
            category: 'pacing',
            title: '节奏拖沓',
            description: '中段缺少推进。',
            suggestion: '压缩过渡段落。',
            anchorQuote: '雨一直下。',
            status: 'open'
          }),
          makeReviewIssueView({
            id: 'issue-2',
            layer: 'L0',
            severity: 'low',
            category: 'foreshadow',
            title: '伏笔提醒',
            status: 'dismissed',
            resolutionReason: '有意为之'
          })
        ]
      })
    })

    expect(screen.getByText('待处理问题 1')).toBeInTheDocument()
    expect(screen.getByText('L1')).toBeInTheDocument()
    expect(screen.getByText('高')).toBeInTheDocument()
    expect(screen.getByText('节奏')).toBeInTheDocument()
    expect(screen.getByText('节奏拖沓')).toBeInTheDocument()
    expect(screen.getByText('中段缺少推进。')).toBeInTheDocument()
    expect(screen.getByText('压缩过渡段落。')).toBeInTheDocument()
    expect(screen.getByText('雨一直下。')).toBeInTheDocument()
    expect(screen.getByText('待处理')).toBeInTheDocument()
    expect(screen.getByText('已驳回')).toBeInTheDocument()
    expect(screen.getByText('驳回原因：有意为之')).toBeInTheDocument()
  })

  it('dismisses an open issue with a trimmed reason and adopts the returned view', async () => {
    const issue = makeReviewIssueView({
      title: '人物失声',
      layer: 'L1',
      severity: 'medium',
      status: 'open'
    })
    const dismiss = vi.fn<UiApi['reviews']['dismiss']>(async ({ issueId, reason }) =>
      makeChapterReviewView({
        issues: [{ ...issue, id: issueId, status: 'dismissed', resolutionReason: reason }]
      })
    )

    await renderPanel({ view: makeChapterReviewView({ issues: [issue] }), dismiss })

    fireEvent.click(screen.getByRole('button', { name: '驳回' }))
    fireEvent.change(screen.getByLabelText('驳回原因'), {
      target: { value: ' 不符合角色设定 ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '确认驳回' }))

    await waitFor(() =>
      expect(dismiss).toHaveBeenCalledWith({
        issueId: 'issue-1',
        reason: '不符合角色设定'
      })
    )
    expect(await screen.findByText('已驳回')).toBeInTheDocument()
    expect(await screen.findByText('驳回原因：不符合角色设定')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '确认驳回' })).not.toBeInTheDocument()
    expect(screen.getByText('待处理问题 0')).toBeInTheDocument()
  })

  it('blocks a blank dismissal reason locally without calling the API', async () => {
    const dismiss = vi.fn<UiApi['reviews']['dismiss']>(async () => makeChapterReviewView())

    await renderPanel({
      view: makeChapterReviewView({ issues: [makeReviewIssueView({ status: 'open' })] }),
      dismiss
    })

    fireEvent.click(screen.getByRole('button', { name: '驳回' }))
    fireEvent.click(screen.getByRole('button', { name: '确认驳回' }))

    expect(screen.getByText('请填写驳回原因。')).toBeInTheDocument()
    expect(dismiss).not.toHaveBeenCalled()
    expect(screen.getByText('测试问题')).toBeInTheDocument()
  })

  it('keeps the issue view usable when dismissal fails', async () => {
    const dismiss = vi.fn<UiApi['reviews']['dismiss']>(async () => {
      throw new UiError('INTERNAL', '数据库写入失败')
    })

    await renderPanel({
      view: makeChapterReviewView({
        issues: [
          makeReviewIssueView({
            title: '人物失声',
            layer: 'L1',
            severity: 'medium',
            status: 'open'
          })
        ]
      }),
      dismiss
    })

    fireEvent.click(screen.getByRole('button', { name: '驳回' }))
    fireEvent.change(screen.getByLabelText('驳回原因'), {
      target: { value: '不符合角色设定' }
    })
    fireEvent.click(screen.getByRole('button', { name: '确认驳回' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('驳回失败')
    expect(screen.getByText('数据库写入失败')).toBeInTheDocument()
    expect(screen.getByText('人物失声')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '确认驳回' })).toBeInTheDocument()
  })

  it('renders the chapter facts panel in the facts tab', async () => {
    const { facts } = await renderPanel({
      facts: async () =>
        makeChapterFactsView({
          chapterId: 'chapter-1',
          canonRevisionId: 'rev-1',
          editable: true,
          facts: [makeChapterFactView()]
        })
    })

    fireEvent.click(screen.getByRole('tab', { name: '事实' }))

    expect(screen.getByRole('tab', { name: '事实' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(await screen.findByText('林昼 拥有能力 灵视')).toBeInTheDocument()
    expect(screen.getByRole('tabpanel')).toHaveTextContent('林昼 拥有能力 灵视')
    expect(facts).toHaveBeenCalledWith({ chapterId: 'chapter-1' })
  })

  it('shows an exception form and no dismiss control for an open L0 blocker', async () => {
    await renderPanel({
      view: makeChapterReviewView({
        issues: [
          makeReviewIssueView({
            layer: 'L0',
            severity: 'blocker',
            title: '死亡后行动',
            status: 'open'
          })
        ]
      })
    })

    expect(screen.getByText('硬冲突')).toBeInTheDocument()
    expect(screen.getByLabelText('例外理由')).toBeInTheDocument()
    const scopeSelect = screen.getByLabelText('例外范围')
    expect(scopeSelect).toHaveValue('chapter')
    expect(within(scopeSelect).getByRole('option', { name: '本章' })).toBeInTheDocument()
    expect(within(scopeSelect).getByRole('option', { name: '全书' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '标为例外' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '驳回' })).not.toBeInTheDocument()
    expect(
      screen.queryByText('阻断定稿；驳回与例外流程将在 M5 提供')
    ).not.toBeInTheDocument()
  })

  it('blocks a blank exception reason locally without calling the API', async () => {
    const exception = vi.fn<UiApi['reviews']['exception']>(async () =>
      makeChapterReviewView()
    )

    await renderPanel({
      view: makeChapterReviewView({
        issues: [
          makeReviewIssueView({
            layer: 'L0',
            severity: 'blocker',
            title: '死亡后行动',
            status: 'open'
          })
        ]
      }),
      exception
    })

    fireEvent.click(screen.getByRole('button', { name: '标为例外' }))

    expect(screen.getByText('请填写例外理由。')).toBeInTheDocument()
    expect(exception).not.toHaveBeenCalled()
    expect(screen.getByText('死亡后行动')).toBeInTheDocument()
  })

  it('marks an open L0 blocker as an exception with scope and adopts the returned view', async () => {
    const issue = makeReviewIssueView({
      id: 'issue-1',
      layer: 'L0',
      severity: 'blocker',
      title: '死亡后行动',
      status: 'open'
    })
    const exception = vi.fn<UiApi['reviews']['exception']>(
      async ({ issueId, reason, scope }) =>
        makeChapterReviewView({
          issues: [
            {
              ...issue,
              id: issueId,
              status: 'exception',
              resolutionReason: reason,
              exceptionId: 'exception-1',
              exceptionScope: scope
            }
          ]
        })
    )
    const onChanged = vi.fn()

    await renderPanel({
      view: makeChapterReviewView({ issues: [issue] }),
      exception,
      onChanged
    })

    fireEvent.change(screen.getByLabelText('例外理由'), {
      target: { value: ' 时间线有意留白 ' }
    })
    fireEvent.change(screen.getByLabelText('例外范围'), {
      target: { value: 'book' }
    })
    fireEvent.click(screen.getByRole('button', { name: '标为例外' }))

    await waitFor(() =>
      expect(exception).toHaveBeenCalledWith({
        issueId: 'issue-1',
        reason: '时间线有意留白',
        scope: 'book'
      })
    )
    expect(await screen.findByText('已标例外')).toBeInTheDocument()
    expect(screen.getByText('例外理由：时间线有意留白')).toBeInTheDocument()
    expect(screen.getByText('范围：全书')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '撤销例外' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '标为例外' })).not.toBeInTheDocument()
    expect(screen.getByText('待处理问题 0')).toBeInTheDocument()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('keeps the blocker view usable when adding an exception fails', async () => {
    const exception = vi.fn<UiApi['reviews']['exception']>(async () => {
      throw new UiError('INTERNAL', '数据库写入失败')
    })

    await renderPanel({
      view: makeChapterReviewView({
        issues: [
          makeReviewIssueView({
            layer: 'L0',
            severity: 'blocker',
            title: '死亡后行动',
            status: 'open'
          })
        ]
      }),
      exception
    })

    fireEvent.change(screen.getByLabelText('例外理由'), {
      target: { value: '待确认' }
    })
    fireEvent.click(screen.getByRole('button', { name: '标为例外' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('标为例外失败')
    expect(screen.getByText('数据库写入失败')).toBeInTheDocument()
    expect(screen.getByText('死亡后行动')).toBeInTheDocument()
    expect(screen.getByLabelText('例外理由')).toHaveValue('待确认')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '标为例外' })).toBeEnabled()
    )
  })

  it('revokes an exception and adopts the reopened issue', async () => {
    const exceptionIssue = makeReviewIssueView({
      id: 'issue-1',
      layer: 'L0',
      severity: 'blocker',
      title: '死亡后行动',
      status: 'exception',
      resolutionReason: '已确认',
      exceptionId: 'exception-1',
      exceptionScope: 'chapter'
    })
    const revokeException = vi.fn<UiApi['reviews']['revokeException']>(
      async () =>
        makeChapterReviewView({
          issues: [
            {
              ...exceptionIssue,
              status: 'open',
              resolutionReason: null,
              exceptionId: null,
              exceptionScope: null
            }
          ]
        })
    )
    const onChanged = vi.fn()

    await renderPanel({
      view: makeChapterReviewView({ issues: [exceptionIssue] }),
      revokeException,
      onChanged
    })

    expect(screen.getByText('已标例外')).toBeInTheDocument()
    expect(screen.getByText('例外理由：已确认')).toBeInTheDocument()
    expect(screen.getByText('范围：本章')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '撤销例外' }))

    await waitFor(() =>
      expect(revokeException).toHaveBeenCalledWith({ exceptionId: 'exception-1' })
    )
    expect(await screen.findByRole('button', { name: '标为例外' })).toBeInTheDocument()
    expect(screen.queryByText('已标例外')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '撤销例外' })).not.toBeInTheDocument()
    expect(screen.getByText('待处理问题 1')).toBeInTheDocument()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('keeps the exception status and button when revoking fails', async () => {
    const exceptionIssue = makeReviewIssueView({
      id: 'issue-1',
      layer: 'L0',
      severity: 'blocker',
      title: '死亡后行动',
      status: 'exception',
      resolutionReason: '已确认',
      exceptionId: 'exception-1',
      exceptionScope: 'book'
    })
    const revokeException = vi.fn<UiApi['reviews']['revokeException']>(
      async () => {
        throw new UiError('INTERNAL', '数据库写入失败')
      }
    )

    await renderPanel({
      view: makeChapterReviewView({ issues: [exceptionIssue] }),
      revokeException
    })

    fireEvent.click(screen.getByRole('button', { name: '撤销例外' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('撤销例外失败')
    expect(screen.getByText('数据库写入失败')).toBeInTheDocument()
    expect(screen.getByText('已标例外')).toBeInTheDocument()
    expect(screen.getByText('范围：全书')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '撤销例外' })).toBeEnabled()
    )
  })

  it('shows the full claim even when the title and source agree', async () => {
    const quote = '林昼把钥匙放进影手中。'
    const description = '林昼用钥匙抵偿欠款。'
    const event = makeCandidateView({
      kind: 'event', indexed: true, sourceQuote: quote,
      payload: {
        kind: 'event',
        data: {
          title: '交接钥匙', description, participantIds: ['a', 'b'], locationId: null,
          storyTick: 1, narrativeMode: 'reality', truthStatus: 'true', quote, confidence: 1
        }
      }
    })
    const clue = makeCandidateView({
      id: 'clue', kind: 'foreshadow', indexed: true, sourceQuote: quote,
      payload: {
        kind: 'foreshadow',
        data: {
          title: '一笔欠款', description: '影不再追债。', relatedEntityIds: ['b'],
          action: 'payoff', dueByChapterOrder: 2, quote, confidence: 1
        }
      }
    })
    await renderPanel({
      view: makeChapterReviewView({ entityNames: { a: '林昼', b: '影' }, candidates: [event, clue] })
    })
    fireEvent.click(screen.getByRole('tab', { name: '候选' }))
    expect(screen.getByText('交接钥匙')).toBeInTheDocument()
    expect(screen.getByText(description)).toBeInTheDocument()
    expect(screen.getByText('参与者 林昼、影')).toBeInTheDocument()
    expect(screen.getByText('影不再追债。')).toBeInTheDocument()
    expect(screen.getByText(/兑现伏笔.*第 2 章/)).toBeInTheDocument()
    expect(screen.getAllByText(quote)).toHaveLength(2)
  })

  it('accepts and rejects pending candidates with their ids and adopts returned views', async () => {
    const accept = vi.fn<UiApi['candidates']['accept']>(async () =>
      makeChapterReviewView({
        candidates: [{ ...FACT_CANDIDATE, status: 'accepted' }, EVENT_CANDIDATE]
      })
    )
    const reject = vi.fn<UiApi['candidates']['reject']>(async () =>
      makeChapterReviewView({
        candidates: [{ ...FACT_CANDIDATE, status: 'accepted' }, { ...EVENT_CANDIDATE, status: 'rejected' }]
      })
    )

    await renderPanel({
      view: makeChapterReviewView({ candidates: [FACT_CANDIDATE, EVENT_CANDIDATE] }),
      accept,
      reject
    })

    fireEvent.click(screen.getByRole('tab', { name: '候选' }))

    expect(within(screen.getByRole('tabpanel')).getByText('事实')).toBeInTheDocument()
    expect(screen.getByText('事件')).toBeInTheDocument()
    expect(
      screen.getByText('谓词 has_ability · 主体 entity-1 · 值 听见影子说话')
    ).toBeInTheDocument()
    expect(screen.getByText('城门关闭')).toBeInTheDocument()
    expect(screen.getByText('他听见影子低语。')).toBeInTheDocument()
    expect(screen.getByText('置信度 0.72')).toBeInTheDocument()
    expect(screen.getAllByText('待确认')).toHaveLength(2)

    fireEvent.click(screen.getAllByRole('button', { name: '接受' })[0]!)

    await waitFor(() =>
      expect(accept).toHaveBeenCalledWith({ candidateId: 'candidate-1' })
    )
    expect(await screen.findByText('已接受')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '拒绝' }))

    await waitFor(() =>
      expect(reject).toHaveBeenCalledWith({ candidateId: 'candidate-2' })
    )
    expect(await screen.findByText('已拒绝')).toBeInTheDocument()
  })

  it('offers flip actions for resolved draft candidates and none for merged', async () => {
    const acceptedCandidate = makeCandidateView({
      id: 'candidate-accepted',
      status: 'accepted'
    })
    const rejectedCandidate = makeCandidateView({
      id: 'candidate-rejected',
      status: 'rejected'
    })
    const mergedCandidate = makeCandidateView({
      id: 'candidate-merged',
      status: 'merged'
    })
    const view = makeChapterReviewView({
      candidates: [acceptedCandidate, rejectedCandidate, mergedCandidate]
    })
    const accept = vi.fn<UiApi['candidates']['accept']>(async () => view)
    const reject = vi.fn<UiApi['candidates']['reject']>(async () => view)

    await renderPanel({ view, accept, reject })

    fireEvent.click(screen.getByRole('tab', { name: '候选' }))

    expect(screen.getByText('已接受')).toBeInTheDocument()
    expect(screen.getByText('已拒绝')).toBeInTheDocument()
    expect(screen.getByText('已合并')).toBeInTheDocument()
    // Pending-only labels are gone; each resolved row offers the opposite move.
    expect(screen.queryByRole('button', { name: '接受' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '拒绝' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '改为拒绝' }))
    await waitFor(() =>
      expect(reject).toHaveBeenCalledWith({ candidateId: 'candidate-accepted' })
    )

    fireEvent.click(screen.getByRole('button', { name: '改为接受' }))
    await waitFor(() =>
      expect(accept).toHaveBeenCalledWith({ candidateId: 'candidate-rejected' })
    )
  })

  it('notifies the page after a successful dismiss, accept, and reject', async () => {
    const issue = makeReviewIssueView({
      id: 'issue-1',
      layer: 'L1',
      severity: 'medium',
      status: 'open'
    })
    const onChanged = vi.fn()
    const dismiss = vi.fn<UiApi['reviews']['dismiss']>(async ({ issueId, reason }) =>
      makeChapterReviewView({
        issues: [
          { ...issue, id: issueId, status: 'dismissed', resolutionReason: reason }
        ],
        candidates: [FACT_CANDIDATE]
      })
    )
    const accept = vi.fn<UiApi['candidates']['accept']>(async () =>
      makeChapterReviewView({
        issues: [],
        candidates: [{ ...FACT_CANDIDATE, status: 'accepted' }]
      })
    )
    const reject = vi.fn<UiApi['candidates']['reject']>(async () =>
      makeChapterReviewView({
        issues: [],
        candidates: [{ ...FACT_CANDIDATE, status: 'rejected' }]
      })
    )

    await renderPanel({
      view: makeChapterReviewView({ issues: [issue], candidates: [FACT_CANDIDATE] }),
      dismiss,
      accept,
      reject,
      onChanged
    })

    fireEvent.click(screen.getByRole('button', { name: '驳回' }))
    fireEvent.change(screen.getByLabelText('驳回原因'), {
      target: { value: '接受现状' }
    })
    fireEvent.click(screen.getByRole('button', { name: '确认驳回' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('tab', { name: '候选' }))
    fireEvent.click(screen.getByRole('button', { name: '接受' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2))

    fireEvent.click(screen.getByRole('button', { name: '改为拒绝' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(3))
  })

  it('shows the facts-page note and no candidate actions on a canon chapter', async () => {
    await renderPanel({
      view: makeChapterReviewView({ candidates: [FACT_CANDIDATE] }),
      chapterStatus: 'canon'
    })

    fireEvent.click(screen.getByRole('tab', { name: '候选' }))

    expect(
      screen.getByText('已定稿章节请在「事实」页纠正已入账事实')
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '接受' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '拒绝' })).not.toBeInTheDocument()
  })

  it('renders the stored context snapshot without calling previewContext', async () => {
    const previewContext = vi.fn<UiApi['chapters']['previewContext']>(async () =>
      makeChapterContextPreview()
    )

    await renderPanel({
      view: makeChapterReviewView({
        context: makeChapterContextPreview({
          sections: [
            {
              id: 'section-plan',
              label: '本章计划',
              content: '',
              estimatedTokens: 1200,
              included: true
            },
            {
              id: 'section-summary',
              label: '前情摘要',
              content: '',
              estimatedTokens: 800,
              included: false
            }
          ],
          totalEstimatedTokens: 2000,
          budgetTokens: 1600,
          droppedFor: ['前情摘要']
        })
      }),
      previewContext
    })

    fireEvent.click(screen.getByRole('tab', { name: '上下文' }))

    expect(screen.getByText('总估算 2,000 tokens')).toBeInTheDocument()
    expect(screen.getByText('预算 1,600 tokens')).toBeInTheDocument()
    expect(screen.getByText('本章计划')).toBeInTheDocument()
    expect(screen.getByText('约 1,200 tokens')).toBeInTheDocument()
    expect(screen.getByText('已纳入')).toBeInTheDocument()
    expect(screen.getByText('约 800 tokens')).toBeInTheDocument()
    expect(screen.getByText('已丢弃')).toBeInTheDocument()
    expect(screen.getByText('丢弃原因：前情摘要')).toBeInTheDocument()
    expect(previewContext).not.toHaveBeenCalled()
  })

  it('renders the empty context snapshot message', async () => {
    await renderPanel({ view: makeChapterReviewView({ context: null }) })

    fireEvent.click(screen.getByRole('tab', { name: '上下文' }))

    expect(
      screen.getByText('无生成上下文快照（旧版本或未记录）。')
    ).toBeInTheDocument()
  })

  it('renders token usage, estimated cost, feature rows, and review runs', async () => {
    await renderPanel({
      view: makeChapterReviewView({
        usage: makeUsageSummary({
          inputTokens: 12_345,
          outputTokens: 6789,
          cachedTokens: 456,
          costEstimate: 0.1234,
          byFeature: [
            { feature: 'generation', inputTokens: 1000, outputTokens: 500, costEstimate: 0.08 },
            { feature: 'review_l1', inputTokens: 200, outputTokens: 100, costEstimate: 0.02 }
          ]
        }),
        runs: [
          makeReviewRunView({
            id: 'run-1',
            layer: 'L1',
            status: 'done',
            model: 'gpt-test',
            inputTokens: 900,
            outputTokens: 300
          })
        ]
      })
    })

    fireEvent.click(screen.getByRole('tab', { name: '成本' }))

    expect(screen.getByText('输入 12,345 tokens')).toBeInTheDocument()
    expect(screen.getByText('输出 6,789 tokens')).toBeInTheDocument()
    expect(screen.getByText('缓存 456 tokens')).toBeInTheDocument()
    expect(screen.getByText('估算花费 ¥0.12')).toBeInTheDocument()
    expect(screen.getByText('生成')).toBeInTheDocument()
    expect(screen.getByText('输入 1,000 · 输出 500 tokens')).toBeInTheDocument()
    expect(screen.getByText('¥0.08')).toBeInTheDocument()
    expect(screen.getByText('L1 审阅')).toBeInTheDocument()
    expect(screen.getByText('¥0.02')).toBeInTheDocument()
    expect(screen.getByText('gpt-test')).toBeInTheDocument()
    expect(screen.getByText('已完成')).toBeInTheDocument()
    expect(screen.getByText('输入 900 · 输出 300 tokens')).toBeInTheDocument()

    const text = document.body.textContent ?? ''
    expect(text).toContain('¥')
    expect(text).not.toContain('$')
  })

  it('shows L1 context trim summaries for trimmed, untrimmed, and legacy runs', async () => {
    await renderPanel({
      view: makeChapterReviewView({
        runs: [
          makeReviewRunView({
            id: 'run-trimmed',
            contextTrim: {
              budgetTokens: 16_000,
              estimatedTokens: 18_500,
              trimmed: true,
              dropped: {
                recentSummaries: 2,
                foreshadows: 1,
                claims: 4,
                knowledge: 3,
                worldFacts: 5,
                anchors: 6,
                styleProfile: true
              }
            }
          }),
          makeReviewRunView({
            id: 'run-clean',
            contextTrim: {
              budgetTokens: 16_000,
              estimatedTokens: 12_000,
              trimmed: false,
              dropped: {
                recentSummaries: 0,
                foreshadows: 0,
                claims: 0,
                knowledge: 0,
                worldFacts: 0,
                anchors: 0,
                styleProfile: false
              }
            }
          }),
          makeReviewRunView({ id: 'run-legacy', layer: 'L0', contextTrim: null })
        ]
      })
    })

    fireEvent.click(screen.getByRole('tab', { name: '成本' }))

    expect(
      screen.getByText(
        '上下文已裁剪（估算 18,500 / 预算 16,000 tokens）：摘要 2、伏笔 1、传闻 4、认知 3、事实 5、锚点 6、文风已省略'
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText('上下文未裁剪（估算 12,000 / 预算 16,000 tokens）')
    ).toBeInTheDocument()
    // The legacy L0 run has no trim data and renders no extra summary.
    const runSection = screen.getByRole('heading', { name: '审阅记录' }).closest('section')!
    expect(within(runSection).getAllByText(/^上下文/)).toHaveLength(2)
  })

  it('expands and collapses dropped context item details for a trimmed run', async () => {
    await renderPanel({
      view: makeChapterReviewView({
        runs: [
          makeReviewRunView({
            id: 'run-trimmed-details',
            contextTrim: {
              budgetTokens: 16_000,
              estimatedTokens: 18_500,
              trimmed: true,
              dropped: {
                recentSummaries: 1,
                foreshadows: 1,
                claims: 0,
                knowledge: 0,
                worldFacts: 1,
                anchors: 0,
                styleProfile: false
              },
              droppedItems: {
                recentSummaries: ['第 2 章《第二章 无光之城》'],
                foreshadows: ['青铜钥匙的秘密'],
                claims: [],
                knowledge: [],
                worldFacts: ['主体：林昼（entity-1）；谓词：has_ability；对象：无；值：看见灵视'],
                anchors: []
              }
            }
          })
        ]
      })
    })

    fireEvent.click(screen.getByRole('tab', { name: '成本' }))

    const toggle = screen.getByRole('button', { name: '查看丢弃明细' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('摘要：第 2 章《第二章 无光之城》')).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: '收起明细' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
    expect(screen.getByText('摘要：第 2 章《第二章 无光之城》')).toBeInTheDocument()
    expect(screen.getByText('伏笔：青铜钥匙的秘密')).toBeInTheDocument()
    expect(
      screen.getByText('事实：主体：林昼（entity-1）；谓词：has_ability；对象：无；值：看见灵视')
    ).toBeInTheDocument()
    expect(screen.queryByText(/^传闻：/)).not.toBeInTheDocument()
    expect(screen.queryByText(/^认知：/)).not.toBeInTheDocument()
    expect(screen.queryByText(/^锚点：/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '收起明细' }))
    expect(screen.getByRole('button', { name: '查看丢弃明细' })).toHaveAttribute(
      'aria-expanded',
      'false'
    )
    expect(screen.queryByText('摘要：第 2 章《第二章 无光之城》')).not.toBeInTheDocument()
  })

  it('shows no details toggle for legacy trims, style-only trims, or untrimmed runs', async () => {
    await renderPanel({
      view: makeChapterReviewView({
        runs: [
          makeReviewRunView({
            id: 'run-legacy-trim',
            contextTrim: {
              budgetTokens: 16_000,
              estimatedTokens: 18_500,
              trimmed: true,
              dropped: {
                recentSummaries: 2,
                foreshadows: 0,
                claims: 0,
                knowledge: 0,
                worldFacts: 0,
                anchors: 0,
                styleProfile: false
              }
            }
          }),
          makeReviewRunView({
            id: 'run-style-only',
            contextTrim: {
              budgetTokens: 16_000,
              estimatedTokens: 17_000,
              trimmed: true,
              dropped: {
                recentSummaries: 0,
                foreshadows: 0,
                claims: 0,
                knowledge: 0,
                worldFacts: 0,
                anchors: 0,
                styleProfile: true
              },
              droppedItems: {
                recentSummaries: [],
                foreshadows: [],
                claims: [],
                knowledge: [],
                worldFacts: [],
                anchors: []
              }
            }
          }),
          makeReviewRunView({
            id: 'run-clean-with-empty-items',
            contextTrim: {
              budgetTokens: 16_000,
              estimatedTokens: 12_000,
              trimmed: false,
              dropped: {
                recentSummaries: 0,
                foreshadows: 0,
                claims: 0,
                knowledge: 0,
                worldFacts: 0,
                anchors: 0,
                styleProfile: false
              },
              droppedItems: {
                recentSummaries: [],
                foreshadows: [],
                claims: [],
                knowledge: [],
                worldFacts: [],
                anchors: []
              }
            }
          })
        ]
      })
    })

    fireEvent.click(screen.getByRole('tab', { name: '成本' }))

    expect(screen.queryByRole('button', { name: '查看丢弃明细' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '收起明细' })).not.toBeInTheDocument()
    expect(
      screen.getByText('上下文已裁剪（估算 18,500 / 预算 16,000 tokens）：摘要 2')
    ).toBeInTheDocument()
    expect(
      screen.getByText('上下文已裁剪（估算 17,000 / 预算 16,000 tokens）：文风已省略')
    ).toBeInTheDocument()
  })

  it('runs a chapter review, polls to done, and reloads the review view once', async () => {
    const review = vi.fn<UiApi['chapters']['review']>(async () =>
      makeChapterReviewView({
        issues: [makeReviewIssueView({ id: 'issue-new', title: '新的审阅问题' })]
      })
    )
    review.mockResolvedValueOnce(makeChapterReviewView())

    const jobsGet = vi.fn<UiApi['jobs']['get']>(async () =>
      makeJob({ id: 'job-review', type: 'review', status: 'done', progress: 1 })
    )
    jobsGet.mockResolvedValueOnce(
      makeJob({ id: 'job-review', type: 'review', status: 'running', progress: 0.5 })
    )

    const runReview = vi.fn<UiApi['chapters']['runReview']>(async () =>
      makeJob({ id: 'job-review', type: 'review', status: 'queued' })
    )

    await renderPanel({ review, runReview, jobsGet })

    fireEvent.click(screen.getByRole('button', { name: '运行章级审阅' }))

    expect(screen.getByRole('button', { name: '运行章级审阅' })).toBeDisabled()
    await waitFor(() =>
      expect(runReview).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        revisionId: 'rev-1'
      })
    )
    expect(
      await screen.findByText('新的审阅问题', {}, { timeout: 2500 })
    ).toBeInTheDocument()
    expect(review).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: '运行章级审阅' })).toBeEnabled()
  })

  it('omits revisionId when the chapter has no revision', async () => {
    const runReview = vi.fn<UiApi['chapters']['runReview']>(async () =>
      makeJob({ id: 'job-review', type: 'review', status: 'done' })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async () =>
      makeJob({ id: 'job-review', type: 'review', status: 'done' })
    )

    await renderPanel({ revisionId: null, runReview, jobsGet })

    fireEvent.click(screen.getByRole('button', { name: '运行章级审阅' }))

    await waitFor(() =>
      expect(runReview).toHaveBeenCalledWith({ chapterId: 'chapter-1' })
    )
  })

  it('shows the job error message when a review run fails', async () => {
    const runReview = vi.fn<UiApi['chapters']['runReview']>(async () =>
      makeJob({ id: 'job-review', type: 'review', status: 'queued' })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async () =>
      makeJob({ id: 'job-review', type: 'review', status: 'error', error: 'AI 服务超时' })
    )

    await renderPanel({ runReview, jobsGet })

    fireEvent.click(screen.getByRole('button', { name: '运行章级审阅' }))

    expect(await screen.findByText('审阅失败：AI 服务超时')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '运行章级审阅' })).toBeEnabled()
  })

  it('shows a poll error alert and retries the same job', async () => {
    const review = vi.fn<UiApi['chapters']['review']>(async () =>
      makeChapterReviewView()
    )
    const runReview = vi.fn<UiApi['chapters']['runReview']>(async () =>
      makeJob({ id: 'job-review', type: 'review', status: 'queued' })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async () => {
      throw new UiError('INTERNAL', '读取任务失败')
    })

    await renderPanel({ review, runReview, jobsGet })

    fireEvent.click(screen.getByRole('button', { name: '运行章级审阅' }))

    expect(await screen.findByText('审阅状态读取失败')).toBeInTheDocument()
    expect(screen.getByText('读取任务失败')).toBeInTheDocument()

    jobsGet.mockResolvedValue(makeJob({ id: 'job-review', type: 'review', status: 'done' }))
    fireEvent.click(screen.getByRole('button', { name: '重新查询状态' }))

    await waitFor(() => expect(review).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('button', { name: '运行章级审阅' })).toBeEnabled()
  })
})
