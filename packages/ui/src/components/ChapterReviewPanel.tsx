import type {
  CandidateKind,
  CandidateStatus,
  CandidateView,
  ChapterReviewView,
  ChapterStatus,
  ConsistencyExceptionScope,
  JobStatus,
  L1ContextTrimDroppedItems,
  L1ContextTrimView,
  ReviewIssueCategory,
  ReviewIssueLayer,
  ReviewIssueSeverity,
  ReviewIssueStatus,
  ReviewRunStatus
} from '@novel-studio/core'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useJob } from '../hooks/useJob'
import type { UiApi } from '../lib/api'
import { FACT_PREDICATE_LABELS } from '../lib/factLabels'
import { errorMessage } from '../lib/errors'
import { formatEstimate } from '../lib/format'
import { USAGE_FEATURE_LABELS, formatTokens } from '../lib/usageLabels'
import { Badge, type BadgeTone } from './Badge'
import { Button } from './Button'
import { ChapterFactsPanel } from './ChapterFactsPanel'

export interface ChapterReviewPanelProps {
  api: UiApi
  chapterId: string
  /** Current revision of the chapter, or null when it has no revision yet. */
  revisionId: string | null
  chapterStatus: ChapterStatus
  /**
   * Bumped by the page after re-analysis or commit so the panel re-reads the
   * working set (same revision id, new extraction run or resolved candidates).
   */
  refreshToken: number
  /** Called after a successful dismiss/accept/reject so sibling views refresh. */
  onChanged?: () => void
}

type ReviewLoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; view: ChapterReviewView }

type ReviewTab = 'issues' | 'candidates' | 'facts' | 'context' | 'cost'

type ExceptionScopeOption = 'chapter' | 'book'

interface PanelError {
  title: string
  message: string
}

interface ReviewTarget {
  chapterId: string
  revisionId: string | null
}

const TABS: ReadonlyArray<{ id: ReviewTab; label: string }> = [
  { id: 'issues', label: '审阅' },
  { id: 'candidates', label: '候选' },
  { id: 'facts', label: '事实' },
  { id: 'context', label: '上下文' },
  { id: 'cost', label: '成本' }
]

const EXCEPTION_SCOPE_LABELS: Record<ConsistencyExceptionScope, string> = {
  chapter: '本章',
  volume: '分卷',
  arc: '故事弧',
  book: '全书'
}

const EXCEPTION_SCOPE_OPTIONS: ReadonlyArray<{
  value: ExceptionScopeOption
  label: string
}> = [
  { value: 'chapter', label: '本章' },
  { value: 'book', label: '全书' }
]

const TERMINAL_JOB_STATUSES: ReadonlySet<JobStatus> = new Set(['done', 'error', 'cancelled'])

const SEVERITY_LABELS: Record<ReviewIssueSeverity, string> = {
  blocker: '硬冲突',
  high: '高',
  medium: '中',
  low: '低',
  info: '提示'
}

const SEVERITY_TONES: Record<ReviewIssueSeverity, BadgeTone> = {
  blocker: 'danger',
  high: 'warn',
  medium: 'neutral',
  low: 'neutral',
  info: 'info'
}

const CATEGORY_LABELS: Record<ReviewIssueCategory, string> = {
  consistency: '一致性',
  knowledge: '认知',
  timeline: '时间线',
  foreshadow: '伏笔',
  plan: '规划',
  pacing: '节奏',
  character: '人物',
  prose: '文笔',
  continuity: '连贯性',
  style: '风格',
  safety: '安全'
}

const ISSUE_STATUS_LABELS: Record<ReviewIssueStatus, string> = {
  open: '待处理',
  dismissed: '已驳回',
  fixed: '已修复',
  converted: '已转候选',
  exception: '已例外'
}

const ISSUE_STATUS_TONES: Record<ReviewIssueStatus, BadgeTone> = {
  open: 'warn',
  dismissed: 'neutral',
  fixed: 'ok',
  converted: 'info',
  exception: 'neutral'
}

const CANDIDATE_KIND_LABELS: Record<CandidateKind, string> = {
  fact: '事实',
  event: '事件',
  knowledge: '认知',
  foreshadow: '伏笔'
}

const CANDIDATE_STATUS_LABELS: Record<CandidateStatus, string> = {
  pending: '待确认',
  accepted: '已接受',
  rejected: '已拒绝',
  merged: '已合并'
}

const CANDIDATE_STATUS_TONES: Record<CandidateStatus, BadgeTone> = {
  pending: 'warn',
  accepted: 'ok',
  rejected: 'neutral',
  merged: 'info'
}

const RUN_STATUS_LABELS: Record<ReviewRunStatus, string> = {
  queued: '排队中',
  running: '进行中',
  done: '已完成',
  error: '失败',
  cancelled: '已取消'
}

const RUN_STATUS_TONES: Record<ReviewRunStatus, BadgeTone> = {
  queued: 'info',
  running: 'info',
  done: 'ok',
  error: 'danger',
  cancelled: 'neutral'
}

/** One-line payload summary for a candidate, keyed by its discriminated kind. */
function candidateSummary(candidate: CandidateView, names?: Record<string, string>): string {
  const name = (id: string) => names?.[id] ?? id
  const payload = candidate.payload
  switch (payload.kind) {
    case 'fact': {
      const data = payload.data
      if (names) {
        const targets = [data.objectId ? name(data.objectId) : null, data.value].filter(Boolean)
        return [name(data.subjectId), FACT_PREDICATE_LABELS[data.predicate], ...targets].join(' ')
      }
      const target =
        data.objectId !== null ? `客体 ${name(data.objectId)}` : `值 ${data.value ?? '—'}`
      return `谓词 ${data.predicate} · 主体 ${name(data.subjectId)} · ${target}`
    }
    case 'event':
      return payload.data.title
    case 'knowledge': {
      const { characterId, status, targetId, propositionText } = payload.data
      const verb = { knows: '知道', forgets: '忘记', suspects: '怀疑', false_belief: '误以为' }[status]
      const target = propositionText?.trim() || (targetId ? name(targetId) : '未指明')
      return name(characterId) + ' ' + verb + ' ' + target
    }
    case 'foreshadow':
      return payload.data.title
  }
}

function candidateDetails(candidate: CandidateView, names?: Record<string, string>) {
  const payload = candidate.payload
  if (payload.kind !== 'event' && payload.kind !== 'foreshadow') return null

  const name = (id: string) => names?.[id] ?? id
  const notes: string[] = []
  if (payload.kind === 'event') {
    const { participantIds, locationId } = payload.data
    if (participantIds.length) notes.push('参与者 ' + participantIds.map(name).join('、'))
    if (locationId) notes.push('地点 ' + name(locationId))
  } else {
    const { action, relatedEntityIds, dueByChapterOrder } = payload.data
    notes.push({ plant: '埋下伏笔', mention: '提及伏笔', payoff: '兑现伏笔' }[action])
    if (relatedEntityIds.length) notes.push(relatedEntityIds.map(name).join('、'))
    if (dueByChapterOrder !== null) notes.push('期限 第 ' + dueByChapterOrder + ' 章')
  }
  return (
    <>
      <p className="review-item-description">{payload.data.description}</p>
      {notes.length > 0 ? <p className="editor-hint">{notes.join(' · ')}</p> : null}
    </>
  )
}

function isL0Blocker(layer: ReviewIssueLayer, severity: ReviewIssueSeverity): boolean {
  return layer === 'L0' && severity === 'blocker'
}

/**
 * Chapter inspector beside the manuscript. It owns the review read model, the
 * dismissal/candidate actions, and the chapter-level review job. Loading and
 * action failures stay panel-local so the editor remains usable.
 *
 * The context tab renders the stored generation-context snapshot only; it never
 * requests a fresh preview.
 */
/** Renders the persisted L1 context budget outcome for one review run. */
function contextTrimSummary(trim: L1ContextTrimView): string {
  const head = trim.trimmed ? '上下文已裁剪' : '上下文未裁剪'
  const base = `${head}（估算 ${formatTokens(trim.estimatedTokens)} / 预算 ${formatTokens(
    trim.budgetTokens
  )} tokens）`
  if (!trim.trimmed) {
    return base
  }
  const { dropped } = trim
  const parts: string[] = []
  if (dropped.recentSummaries > 0) parts.push(`摘要 ${dropped.recentSummaries}`)
  if (dropped.foreshadows > 0) parts.push(`伏笔 ${dropped.foreshadows}`)
  if (dropped.claims > 0) parts.push(`传闻 ${dropped.claims}`)
  if (dropped.knowledge > 0) parts.push(`认知 ${dropped.knowledge}`)
  if (dropped.worldFacts > 0) parts.push(`事实 ${dropped.worldFacts}`)
  if (dropped.anchors > 0) parts.push(`锚点 ${dropped.anchors}`)
  if (dropped.styleProfile) parts.push('文风已省略')
  return parts.length > 0 ? `${base}：${parts.join('、')}` : base
}

const TRIM_DETAIL_GROUPS: ReadonlyArray<{
  key: keyof L1ContextTrimDroppedItems
  label: string
}> = [
  { key: 'recentSummaries', label: '摘要' },
  { key: 'foreshadows', label: '伏笔' },
  { key: 'claims', label: '传闻' },
  { key: 'knowledge', label: '认知' },
  { key: 'worldFacts', label: '事实' },
  { key: 'anchors', label: '锚点' }
]

interface TrimDetailGroup {
  key: keyof L1ContextTrimDroppedItems
  label: string
  items: string[]
}

/** Non-empty dropped-item groups in display order; legacy trims have none. */
function contextTrimDetails(trim: L1ContextTrimView): TrimDetailGroup[] {
  const droppedItems = trim.droppedItems
  if (droppedItems === undefined) {
    return []
  }
  return TRIM_DETAIL_GROUPS.flatMap(({ key, label }) => {
    const items = droppedItems[key]
    return items.length > 0 ? [{ key, label, items }] : []
  })
}

export function ChapterReviewPanel({
  api,
  chapterId,
  revisionId,
  chapterStatus,
  refreshToken,
  onChanged
}: ChapterReviewPanelProps) {
  const [loadState, setLoadState] = useState<ReviewLoadState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [activeTab, setActiveTab] = useState<ReviewTab>('issues')
  const [actionError, setActionError] = useState<PanelError | null>(null)

  const [dismissingIssueId, setDismissingIssueId] = useState<string | null>(null)
  const [dismissReason, setDismissReason] = useState('')
  const [dismissBlank, setDismissBlank] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const [exceptionDrafts, setExceptionDrafts] = useState<
    Record<string, { reason: string; scope: ExceptionScopeOption }>
  >({})
  const [exceptionBlankId, setExceptionBlankId] = useState<string | null>(null)
  const [exceptionBusyId, setExceptionBusyId] = useState<string | null>(null)
  const [revokingExceptionId, setRevokingExceptionId] = useState<string | null>(null)
  const [candidateBusyId, setCandidateBusyId] = useState<string | null>(null)

  const [startingReview, setStartingReview] = useState(false)
  const [reviewJobId, setReviewJobId] = useState<string | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const [runNote, setRunNote] = useState<string | null>(null)
  const [expandedTrimRunIds, setExpandedTrimRunIds] = useState<string[]>([])

  const titleId = useId()
  const idPrefix = useId()
  const panelId = `${idPrefix}-panel`
  const tabRefs = useRef<Partial<Record<ReviewTab, HTMLButtonElement | null>>>({})

  const mountedRef = useRef(true)
  const targetRef = useRef<ReviewTarget>({ chapterId, revisionId })
  const handledJobRef = useRef<string | null>(null)
  targetRef.current = { chapterId, revisionId }

  const {
    job: reviewJob,
    error: reviewPollError,
    refresh: refreshReviewJob
  } = useJob(reviewJobId, api)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Review view is tied to the chapter/revision pair and the page's refresh
  // token (re-analysis keeps the revision id but replaces the working set). A
  // stale response never overwrites the view after unmount or a target change.
  useEffect(() => {
    let active = true
    setLoadState({ status: 'loading' })
    setActionError(null)
    setDismissingIssueId(null)
    setDismissReason('')
    setDismissBlank(false)
    setExceptionDrafts({})
    setExceptionBlankId(null)
    setExpandedTrimRunIds([])

    api.chapters
      .review({ chapterId })
      .then((view) => {
        if (!active) return
        setLoadState({ status: 'ready', view })
      })
      .catch((error: unknown) => {
        if (!active) return
        setLoadState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, chapterId, revisionId, refreshToken, attempt])

  function isCurrentTarget(target: ReviewTarget): boolean {
    return (
      mountedRef.current &&
      targetRef.current.chapterId === target.chapterId &&
      targetRef.current.revisionId === target.revisionId
    )
  }

  async function reloadReview(target: ReviewTarget): Promise<void> {
    try {
      const view = await api.chapters.review({ chapterId: target.chapterId })
      if (!isCurrentTarget(target)) return
      setLoadState({ status: 'ready', view })
    } catch (error) {
      if (!isCurrentTarget(target)) return
      setLoadState({ status: 'error', message: errorMessage(error) })
    }
  }

  // Terminal review jobs are handled once. The job is never cancelled here:
  // unmounting only stops local polling.
  useEffect(() => {
    if (reviewJob === null || reviewJobId === null) return
    if (reviewJob.id !== reviewJobId) return
    const key = `${reviewJob.id}:${reviewJob.status}`
    if (handledJobRef.current === key) return

    if (reviewJob.status === 'done') {
      handledJobRef.current = key
      const target = targetRef.current
      setReviewJobId(null)
      setRunNote(null)
      void reloadReview(target)
      return
    }

    if (reviewJob.status === 'error') {
      handledJobRef.current = key
      setReviewJobId(null)
      const message = reviewJob.error !== undefined ? reviewJob.error.trim() : ''
      setRunError(message.length > 0 ? message : '章级审阅失败，请重试。')
      return
    }

    if (reviewJob.status === 'cancelled') {
      handledJobRef.current = key
      setReviewJobId(null)
      setRunNote('章级审阅已取消。')
    }
  }, [api, reviewJob, reviewJobId])

  async function handleRunReview(): Promise<void> {
    if (startingReview || reviewJobId !== null) return

    const target = targetRef.current
    setStartingReview(true)
    setRunError(null)
    setRunNote(null)
    handledJobRef.current = null

    try {
      const job = await api.chapters.runReview({
        chapterId: target.chapterId,
        ...(target.revisionId !== null ? { revisionId: target.revisionId } : {})
      })
      if (!isCurrentTarget(target)) return
      setReviewJobId(job.id)
    } catch (error) {
      if (!isCurrentTarget(target)) return
      setRunError(errorMessage(error))
    } finally {
      if (mountedRef.current) setStartingReview(false)
    }
  }

  function toggleTrimDetails(runId: string) {
    setExpandedTrimRunIds((ids) =>
      ids.includes(runId) ? ids.filter((id) => id !== runId) : [...ids, runId]
    )
  }

  function beginDismiss(issueId: string) {
    setDismissingIssueId(issueId)
    setDismissReason('')
    setDismissBlank(false)
    setActionError(null)
  }

  function cancelDismiss() {
    if (dismissing) return
    setDismissingIssueId(null)
    setDismissReason('')
    setDismissBlank(false)
  }

  async function handleDismiss(issueId: string): Promise<void> {
    const reason = dismissReason.trim()
    if (reason.length === 0) {
      setDismissBlank(true)
      return
    }
    if (dismissing) return

    const target = targetRef.current
    setDismissing(true)
    setDismissBlank(false)
    setActionError(null)

    try {
      const view = await api.reviews.dismiss({ issueId, reason })
      if (!isCurrentTarget(target)) return
      setLoadState({ status: 'ready', view })
      setDismissingIssueId(null)
      setDismissReason('')
      onChanged?.()
    } catch (error) {
      if (!isCurrentTarget(target)) return
      setActionError({ title: '驳回失败', message: errorMessage(error) })
    } finally {
      if (mountedRef.current) setDismissing(false)
    }
  }

  function exceptionDraftFor(issueId: string): {
    reason: string
    scope: ExceptionScopeOption
  } {
    return exceptionDrafts[issueId] ?? { reason: '', scope: 'chapter' }
  }

  function setExceptionDraftReason(issueId: string, reason: string): void {
    setExceptionDrafts((current) => {
      const existing = current[issueId] ?? { reason: '', scope: 'chapter' as const }
      return { ...current, [issueId]: { ...existing, reason } }
    })
    setExceptionBlankId((current) => (current === issueId ? null : current))
  }

  function setExceptionDraftScope(issueId: string, scope: ExceptionScopeOption): void {
    setExceptionDrafts((current) => {
      const existing = current[issueId] ?? { reason: '', scope: 'chapter' as const }
      return { ...current, [issueId]: { ...existing, scope } }
    })
  }

  async function handleException(issueId: string): Promise<void> {
    if (exceptionBusyId !== null) return
    const draft = exceptionDraftFor(issueId)
    const reason = draft.reason.trim()
    if (reason.length === 0) {
      setExceptionBlankId(issueId)
      return
    }

    const target = targetRef.current
    setExceptionBusyId(issueId)
    setExceptionBlankId(null)
    setActionError(null)

    try {
      const view = await api.reviews.exception({
        issueId,
        reason,
        scope: draft.scope
      })
      if (!isCurrentTarget(target)) return
      setLoadState({ status: 'ready', view })
      setExceptionDrafts((current) => {
        const next = { ...current }
        delete next[issueId]
        return next
      })
      onChanged?.()
    } catch (error) {
      if (!isCurrentTarget(target)) return
      setActionError({ title: '标为例外失败', message: errorMessage(error) })
    } finally {
      if (mountedRef.current) setExceptionBusyId(null)
    }
  }

  async function handleRevokeException(exceptionId: string): Promise<void> {
    if (revokingExceptionId !== null) return

    const target = targetRef.current
    setRevokingExceptionId(exceptionId)
    setActionError(null)

    try {
      const view = await api.reviews.revokeException({ exceptionId })
      if (!isCurrentTarget(target)) return
      setLoadState({ status: 'ready', view })
      onChanged?.()
    } catch (error) {
      if (!isCurrentTarget(target)) return
      setActionError({ title: '撤销例外失败', message: errorMessage(error) })
    } finally {
      if (mountedRef.current) setRevokingExceptionId(null)
    }
  }

  async function handleCandidate(
    candidateId: string,
    action: 'accept' | 'reject'
  ): Promise<void> {
    if (candidateBusyId !== null) return

    const target = targetRef.current
    setCandidateBusyId(candidateId)
    setActionError(null)

    try {
      const view =
        action === 'accept'
          ? await api.candidates.accept({ candidateId })
          : await api.candidates.reject({ candidateId })
      if (!isCurrentTarget(target)) return
      setLoadState({ status: 'ready', view })
      onChanged?.()
    } catch (error) {
      if (!isCurrentTarget(target)) return
      setActionError({
        title: action === 'accept' ? '接受候选失败' : '拒绝候选失败',
        message: errorMessage(error)
      })
    } finally {
      if (mountedRef.current) setCandidateBusyId(null)
    }
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, tab: ReviewTab) {
    const index = TABS.findIndex((item) => item.id === tab)
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = TABS.length - 1
    if (nextIndex === null) return

    event.preventDefault()
    const next = TABS[nextIndex]
    if (next === undefined) return
    setActiveTab(next.id)
    tabRefs.current[next.id]?.focus()
  }

  const view = loadState.status === 'ready' ? loadState.view : null
  const openIssueCount =
    view !== null ? view.issues.filter((issue) => issue.status === 'open').length : 0
  const reviewRunning =
    reviewJobId !== null &&
    (reviewJob === null || !TERMINAL_JOB_STATUSES.has(reviewJob.status))
  const runButtonDisabled = startingReview || reviewJobId !== null

  function renderIssues(current: ChapterReviewView) {
    if (current.issues.length === 0) {
      return <p className="editor-hint">暂无审阅问题。</p>
    }

    return (
      <ul className="review-list">
        {current.issues.map((issue) => {
          const blocker = isL0Blocker(issue.layer, issue.severity)
          const openBlocker = blocker && issue.status === 'open'
          const canDismiss = issue.status === 'open' && !blocker
          const isDismissing = dismissingIssueId === issue.id
          const reasonId = `${idPrefix}-dismiss-${issue.id}`
          const exceptionReasonId = `${idPrefix}-exception-reason-${issue.id}`
          const exceptionScopeId = `${idPrefix}-exception-scope-${issue.id}`
          const exceptionDraft = exceptionDraftFor(issue.id)
          const exceptionBlank = exceptionBlankId === issue.id
          const exceptionBusy = exceptionBusyId !== null
          const exceptionId = issue.status === 'exception' ? issue.exceptionId : null
          const hasSuggestion = issue.suggestion.trim().length > 0
          const hasQuote = issue.anchorQuote !== null && issue.anchorQuote.trim().length > 0

          return (
            <li
              key={issue.id}
              className={`review-item${blocker ? ' review-item-blocker' : ''}`}
              data-layer={issue.layer}
              data-severity={issue.severity}
            >
              <div className="review-item-head">
                <Badge tone={issue.layer === 'L0' ? 'neutral' : 'info'}>{issue.layer}</Badge>
                <Badge tone={SEVERITY_TONES[issue.severity]}>
                  {SEVERITY_LABELS[issue.severity]}
                </Badge>
                <span className="review-item-category">
                  {CATEGORY_LABELS[issue.category]}
                </span>
                <Badge tone={ISSUE_STATUS_TONES[issue.status]}>
                  {ISSUE_STATUS_LABELS[issue.status]}
                </Badge>
                <strong className="review-item-title">{issue.title}</strong>
              </div>

              {issue.description.trim().length > 0 ? (
                <p className="review-item-description">{issue.description}</p>
              ) : null}

              {hasSuggestion ? (
                <p className="review-item-suggestion">
                  <span className="review-item-label">建议</span>
                  <span>{issue.suggestion}</span>
                </p>
              ) : null}

              {hasQuote && issue.anchorQuote !== null ? (
                <div className="review-item-quote">
                  <span className="review-item-label">原文引文</span>
                  <blockquote>{issue.anchorQuote}</blockquote>
                </div>
              ) : null}

              {issue.status === 'dismissed' &&
              issue.resolutionReason !== null &&
              issue.resolutionReason.trim().length > 0 ? (
                <p className="review-resolution">驳回原因：{issue.resolutionReason}</p>
              ) : null}

              {issue.status === 'exception' ? (
                <div className="review-exception">
                  <p className="review-exception-meta">
                    <span className="review-exception-flag">已标例外</span>
                    {issue.exceptionScope !== null ? (
                      <span>范围：{EXCEPTION_SCOPE_LABELS[issue.exceptionScope]}</span>
                    ) : null}
                  </p>
                  {issue.resolutionReason !== null &&
                  issue.resolutionReason.trim().length > 0 ? (
                    <p className="review-resolution">
                      例外理由：{issue.resolutionReason}
                    </p>
                  ) : null}
                  {exceptionId !== null ? (
                    <div className="review-item-actions">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={revokingExceptionId !== null}
                        onClick={() => {
                          void handleRevokeException(exceptionId)
                        }}
                      >
                        撤销例外
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {openBlocker ? (
                <>
                  <div className="review-exception-form">
                    <div className="review-exception-field">
                      <label className="review-dismiss-label" htmlFor={exceptionReasonId}>
                        例外理由
                      </label>
                      <input
                        id={exceptionReasonId}
                        className="review-dismiss-input"
                        value={exceptionDraft.reason}
                        aria-invalid={exceptionBlank}
                        disabled={exceptionBusy}
                        onChange={(event) =>
                          setExceptionDraftReason(issue.id, event.target.value)
                        }
                      />
                    </div>
                    <div className="review-exception-field">
                      <label className="review-dismiss-label" htmlFor={exceptionScopeId}>
                        例外范围
                      </label>
                      <select
                        id={exceptionScopeId}
                        className="review-exception-select"
                        value={exceptionDraft.scope}
                        disabled={exceptionBusy}
                        onChange={(event) =>
                          setExceptionDraftScope(
                            issue.id,
                            event.target.value as ExceptionScopeOption
                          )
                        }
                      >
                        {EXCEPTION_SCOPE_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button
                      size="sm"
                      disabled={exceptionBusy}
                      onClick={() => {
                        void handleException(issue.id)
                      }}
                    >
                      标为例外
                    </Button>
                  </div>
                  {exceptionBlank ? (
                    <p className="review-dismiss-hint" role="status">
                      请填写例外理由。
                    </p>
                  ) : null}
                </>
              ) : null}

              {canDismiss ? (
                isDismissing ? (
                  <div className="review-dismiss">
                    <label className="review-dismiss-label" htmlFor={reasonId}>
                      驳回原因
                    </label>
                    <input
                      id={reasonId}
                      className="review-dismiss-input"
                      value={dismissReason}
                      aria-invalid={dismissBlank}
                      onChange={(event) => {
                        setDismissReason(event.target.value)
                        setDismissBlank(false)
                      }}
                    />
                    <Button
                      size="sm"
                      disabled={dismissing}
                      onClick={() => {
                        void handleDismiss(issue.id)
                      }}
                    >
                      确认驳回
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={dismissing}
                      onClick={cancelDismiss}
                    >
                      取消
                    </Button>
                  </div>
                ) : (
                  <div className="review-item-actions">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => beginDismiss(issue.id)}
                    >
                      驳回
                    </Button>
                  </div>
                )
              ) : null}

              {isDismissing && dismissBlank ? (
                <p className="review-dismiss-hint" role="status">
                  请填写驳回原因。
                </p>
              ) : null}
            </li>
          )
        })}
      </ul>
    )
  }

  function renderCandidates(current: ChapterReviewView) {
    const canon = chapterStatus === 'canon'

    return (
      <>
        {canon ? (
          <p className="review-note">已定稿章节请在「事实」页纠正已入账事实</p>
        ) : null}

        {current.candidates.length === 0 ? (
          <p className="editor-hint">没有待确认的候选。</p>
        ) : (
          <ul className="review-list">
            {current.candidates.map((candidate) => {
              // R18: draft candidates always offer the opposite resolution, so
              // an accepted payoff/mention can be recovered by rejecting it.
              const canAct = !canon && candidate.status !== 'merged'
              const acceptLabel = candidate.status === 'rejected' ? '改为接受' : '接受'
              const rejectLabel = candidate.status === 'accepted' ? '改为拒绝' : '拒绝'
              const busy = candidateBusyId === candidate.id
              const hasQuote =
                candidate.sourceQuote !== null && candidate.sourceQuote.trim().length > 0

              return (
                <li key={candidate.id} className="review-item">
                  <div className="review-item-head">
                    <Badge tone="neutral">
                      {CANDIDATE_KIND_LABELS[candidate.kind]}
                    </Badge>
                    <Badge tone={CANDIDATE_STATUS_TONES[candidate.status]}>
                      {CANDIDATE_STATUS_LABELS[candidate.status]}
                    </Badge>
                  </div>

                  <p className="review-candidate-summary">{candidateSummary(candidate, current.entityNames)}</p>
                  {candidateDetails(candidate, current.entityNames)}
                  {!canon && candidate.status === 'pending' && candidate.indexed ? (
                    <p className="editor-hint">AI 选取了下方原文。请核对是否支持这条记录，手动接受后才会入账。</p>
                  ) : !canon && candidate.status === 'pending' && candidate.payload.kind === 'fact' &&
                    candidate.payload.data.predicate === 'owns' ? (
                    <p className="editor-hint">请核对原文中的持有人。AI 提出的持有关系须手动接受才会入账。</p>
                  ) : null}

                  {hasQuote && candidate.sourceQuote !== null ? (
                    <div className="review-item-quote">
                      <span className="review-item-label">原文引文</span>
                      <blockquote>{candidate.sourceQuote}</blockquote>
                    </div>
                  ) : null}

                  <p className="review-candidate-confidence">
                    置信度 {candidate.confidence.toFixed(2)}
                  </p>

                  {canAct ? (
                    <div className="review-item-actions">
                      {candidate.status !== 'accepted' ? (
                        <Button
                          size="sm"
                          disabled={candidateBusyId !== null}
                          onClick={() => {
                            void handleCandidate(candidate.id, 'accept')
                          }}
                        >
                          {acceptLabel}
                        </Button>
                      ) : null}
                      {candidate.status !== 'rejected' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={candidateBusyId !== null}
                          onClick={() => {
                            void handleCandidate(candidate.id, 'reject')
                          }}
                        >
                          {rejectLabel}
                        </Button>
                      ) : null}
                      {busy ? (
                        <span className="review-item-busy" role="status">
                          正在保存…
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </>
    )
  }

  function renderContext(current: ChapterReviewView) {
    const context = current.context
    if (context === null) {
      return <p className="editor-hint">无生成上下文快照（旧版本或未记录）。</p>
    }

    return (
      <div className="review-context">
        <p className="review-context-totals">
          <span>总估算 {formatTokens(context.totalEstimatedTokens)} tokens</span>
          <span>预算 {formatTokens(context.budgetTokens)} tokens</span>
        </p>

        {context.sections.length === 0 ? (
          <p className="editor-hint">快照中没有上下文分区。</p>
        ) : (
          <ul className="review-context-sections">
            {context.sections.map((section) => (
              <li
                key={section.id}
                className={`review-context-section${section.included ? '' : ' dropped'}`}
              >
                <span className="review-context-label">{section.label}</span>
                <span className="review-context-tokens">
                  约 {formatTokens(section.estimatedTokens)} tokens
                </span>
                <span className="review-context-flag">
                  {section.included ? '已纳入' : '已丢弃'}
                </span>
              </li>
            ))}
          </ul>
        )}

        {context.droppedFor.length > 0 ? (
          <p className="review-dropped">丢弃原因：{context.droppedFor.join('、')}</p>
        ) : null}
      </div>
    )
  }

  function renderCost(current: ChapterReviewView) {
    const usage = current.usage
    return (
      <div className="review-cost">
        <p className="editor-hint">以下为当前项目累计实报用量和已计价估算。未返回用量的请求请到成本页查看。</p>
        <p className="review-cost-totals">
          <span>输入 {formatTokens(usage.inputTokens)} tokens</span>
          <span>输出 {formatTokens(usage.outputTokens)} tokens</span>
          <span>缓存 {formatTokens(usage.cachedTokens)} tokens</span>
          <span>估算花费 {usage.byFeature.length || usage.costEstimate
            ? formatEstimate(usage.costEstimate, usage.byFeature.some(row => row.unpricedCalls) ? 1 : 0)
            : '暂无已计价支出'}</span>
        </p>

        <section className="review-cost-section">
          <h3 className="review-subheading">按功能</h3>
          {usage.byFeature.length === 0 ? (
            <p className="editor-hint">暂无功能用量记录。</p>
          ) : (
            <ul className="review-list">
              {usage.byFeature.map((row) => (
                <li key={row.feature} className="review-cost-row">
                  <span className="review-cost-feature">
                    {USAGE_FEATURE_LABELS[row.feature]}
                  </span>
                  <span>
                    输入 {formatTokens(row.inputTokens)} · 输出{' '}
                    {formatTokens(row.outputTokens)} tokens
                  </span>
                  <span className="review-cost-amount">{formatEstimate(row.costEstimate, row.unpricedCalls)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="review-cost-section">
          <h3 className="review-subheading">审阅记录</h3>
          {current.runs.length === 0 ? (
            <p className="editor-hint">暂无审阅运行记录。</p>
          ) : (
            <ul className="review-list">
              {current.runs.map((run) => {
                const trimDetails =
                  run.contextTrim !== null ? contextTrimDetails(run.contextTrim) : []
                const trimExpanded = expandedTrimRunIds.includes(run.id)
                const trimListId = `${idPrefix}-trim-${run.id}`
                return (
                  <li key={run.id} className="review-run">
                    <Badge tone="neutral">{run.layer}</Badge>
                    <Badge tone={RUN_STATUS_TONES[run.status]}>
                      {RUN_STATUS_LABELS[run.status]}
                    </Badge>
                    <span className="review-run-model">{run.model ?? '未记录模型'}</span>
                    <span>
                      输入 {formatTokens(run.inputTokens)} · 输出{' '}
                      {formatTokens(run.outputTokens)} tokens
                    </span>
                    {run.contextTrim !== null ? (
                      <span className="review-run-trim">{contextTrimSummary(run.contextTrim)}</span>
                    ) : null}
                    <span className="review-run-time">{run.createdAt}</span>
                    {trimDetails.length > 0 ? (
                      <div className="review-run-trim-details">
                        <button
                          type="button"
                          className="review-run-trim-toggle"
                          aria-expanded={trimExpanded}
                          aria-controls={trimListId}
                          onClick={() => toggleTrimDetails(run.id)}
                        >
                          {trimExpanded ? '收起明细' : '查看丢弃明细'}
                        </button>
                        {trimExpanded ? (
                          <ul id={trimListId} className="review-run-trim-list">
                            {trimDetails.map((group) => (
                              <li key={group.key}>
                                {`${group.label}：${group.items.join('、')}`}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    )
  }

  return (
    <section className="review-panel" aria-labelledby={titleId}>
      <div className="review-panel-head">
        <h2 id={titleId} className="editor-section-title">
          本章审阅
        </h2>
        {view !== null ? (
          <Badge tone={openIssueCount > 0 ? 'warn' : 'ok'}>
            待处理问题 {openIssueCount}
          </Badge>
        ) : null}
        <span className="review-panel-spacer" />
        <Button
          size="sm"
          disabled={runButtonDisabled}
          onClick={() => {
            void handleRunReview()
          }}
        >
          运行章级审阅
        </Button>
      </div>

      {startingReview ? (
        <p className="review-run-status" role="status">
          正在启动章级审阅…
        </p>
      ) : reviewRunning ? (
        <p className="review-run-status" role="status">
          正在运行章级审阅…
        </p>
      ) : null}

      {runError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <p>审阅失败：{runError}</p>
          </div>
        </div>
      ) : null}

      {runNote !== null ? (
        <p className="review-run-status" role="status">
          {runNote}
        </p>
      ) : null}

      {reviewPollError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>审阅状态读取失败</strong>
            <p>{reviewPollError}</p>
          </div>
          <div className="alert-actions">
            <Button size="sm" onClick={refreshReviewJob}>
              重新查询状态
            </Button>
          </div>
        </div>
      ) : null}

      {actionError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>{actionError.title}</strong>
            <p>{actionError.message}</p>
          </div>
        </div>
      ) : null}

      {loadState.status === 'loading' ? (
        <p className="editor-hint" role="status">
          正在读取本章审阅…
        </p>
      ) : null}

      {loadState.status === 'error' ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>审阅读取失败</strong>
            <p>{loadState.message}</p>
          </div>
          <Button size="sm" onClick={() => setAttempt((value) => value + 1)}>
            重试读取
          </Button>
        </div>
      ) : null}

      {view !== null ? (
        <>
          <div className="review-tabs" role="tablist" aria-label="本章审阅内容">
            {TABS.map((tab) => {
              const selected = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  ref={(element) => {
                    tabRefs.current[tab.id] = element
                  }}
                  type="button"
                  role="tab"
                  id={`${idPrefix}-tab-${tab.id}`}
                  className="review-tab"
                  aria-selected={selected}
                  aria-controls={panelId}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, tab.id)}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          <div
            className="review-tabpanel"
            role="tabpanel"
            id={panelId}
            aria-labelledby={`${idPrefix}-tab-${activeTab}`}
          >
            {activeTab === 'issues' ? renderIssues(view) : null}
            {activeTab === 'candidates' ? renderCandidates(view) : null}
            {activeTab === 'facts' ? (
              <ChapterFactsPanel
                api={api}
                chapterId={chapterId}
                refreshToken={refreshToken}
                onChanged={onChanged}
              />
            ) : null}
            {activeTab === 'context' ? renderContext(view) : null}
            {activeTab === 'cost' ? renderCost(view) : null}
          </div>
        </>
      ) : null}
    </section>
  )
}
