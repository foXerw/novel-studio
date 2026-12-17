import type {
  ChapterListItem,
  JobRecord,
  ProjectReviewIssueView,
  ReviewInboxView,
  ReviewInboxVolumeView,
  ReviewIssueCategory,
  ReviewIssueSeverity,
  ReviewIssueStatus,
  ReviewRunStatus,
  ReviewScope
} from '@novel-studio/core'
import { REVIEW_ISSUE_LAYERS, REVIEW_ISSUE_SEVERITIES } from '@novel-studio/core'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AppShell } from '../components/AppShell'
import { Badge, type BadgeTone } from '../components/Badge'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { Rail, type RailItem } from '../components/Rail'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import { useJob } from '../hooks/useJob'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { formatLastOpened } from '../lib/format'

export interface ReviewInboxPageProps {
  api: UiApi
  onBack: () => void
  onOpenChapter: (chapterId: string) => void
}

type InboxLoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; inbox: ReviewInboxView; chapters: ChapterListItem[] }

type LayerFilter = 'all' | (typeof REVIEW_ISSUE_LAYERS)[number]
type StatusFilter = 'open' | 'all'
type SeverityFilter = 'all' | ReviewIssueSeverity

interface DismissFormState {
  issueId: string
  reason: string
  blank: boolean
}

const STALE_BANNER_COPY = '存在待修复章节，卷级/全书审阅可能基于未修复内容。'
const L0_BLOCKER_GUIDANCE = 'L0 硬冲突请在章级审阅面板标为例外处理。'
const FALLBACK_JOB_ERROR = '长线审阅失败，请重试。'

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

const RUN_SCOPE_LABELS: Record<ReviewScope, string> = {
  chapter: '章级',
  volume: '卷级',
  arc: '故事弧',
  book: '全书'
}

/** Deterministic thousands separators for token counts (12,000). */
function formatTokens(value: number): string {
  return String(Math.max(0, Math.round(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function formatTime(iso: string | null): string {
  return iso !== null && iso.trim().length > 0 ? formatLastOpened(iso) : '未知时间'
}

function nonBlank(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && value.trim().length > 0 ? value : null
}

function isL0Blocker(layer: ProjectReviewIssueView['layer'], severity: ReviewIssueSeverity): boolean {
  return layer === 'L0' && severity === 'blocker'
}

/** Open, non-blocker issues can be dismissed (individually or in bulk). */
function isDismissibleIssue(issue: ProjectReviewIssueView): boolean {
  return issue.status === 'open' && !isL0Blocker(issue.layer, issue.severity)
}

/**
 * R19: chapter order comes from the chapter list (the core inbox issue view has
 * no order fields); missing order falls back to a plain chapter label. Volume
 * order comes from the inbox volumes. A present chapterId prefers the chapter
 * label, otherwise the volume label is used when available.
 */
function issueLocationLabel(
  issue: ProjectReviewIssueView,
  chapters: readonly ChapterListItem[],
  volumes: readonly ReviewInboxVolumeView[]
): string | null {
  if (issue.chapterId !== null) {
    const chapter = chapters.find((candidate) => candidate.id === issue.chapterId)
    const title =
      nonBlank(issue.chapterTitle) ??
      (chapter !== undefined ? nonBlank(chapter.title) : null)
    if (chapter !== undefined) {
      return `第 ${chapter.order} 章 · ${title ?? chapter.title}`
    }
    if (title !== null) return `章节 · ${title}`
  }

  if (issue.volumeId !== null) {
    const volume = volumes.find((candidate) => candidate.id === issue.volumeId)
    const title =
      nonBlank(issue.volumeTitle) ??
      (volume !== undefined ? nonBlank(volume.title) : null)
    if (volume !== undefined) {
      return `第 ${volume.order} 卷 · ${title ?? volume.title}`
    }
    if (title !== null) return `卷 · ${title}`
  }

  return null
}

function resolutionLabel(status: ReviewIssueStatus): string {
  if (status === 'dismissed') return '驳回原因：'
  if (status === 'exception') return '例外理由：'
  return '处理理由：'
}

/**
 * M6 review inbox: project-wide L0-L3 issues with client-side filters, inline
 * dismissal for open non-L0-blocker issues, manually triggered volume/book
 * long reviews with single-job polling, and recent long-review runs.
 *
 * The inbox and chapter list load in parallel because issue locations derive
 * chapter order from the chapter list. Dismissals and completed long reviews
 * adopt the server-returned inbox as state.
 */
export function ReviewInboxPage({ api, onBack, onOpenChapter }: ReviewInboxPageProps) {
  const [loadState, setLoadState] = useState<InboxLoadState>({ status: 'loading' })
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [layerFilter, setLayerFilter] = useState<LayerFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open')
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all')
  const [dismissForm, setDismissForm] = useState<DismissFormState | null>(null)
  const [dismissingIssueId, setDismissingIssueId] = useState<string | null>(null)
  const [dismissError, setDismissError] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [bulkReason, setBulkReason] = useState('')
  const [bulkBlank, setBulkBlank] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkError, setBulkError] = useState<string | null>(null)
  const [bulkSuccess, setBulkSuccess] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [jobError, setJobError] = useState<string | null>(null)
  const [jobCancelled, setJobCancelled] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [reloading, setReloading] = useState(false)
  const [reloadError, setReloadError] = useState<string | null>(null)
  const handledJobRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const idPrefix = useId()
  const longHeadingId = useId()
  const issuesHeadingId = useId()
  const runsHeadingId = useId()

  const { job, error: pollError, refresh } = useJob(activeJobId, api)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Both reads are required for the ready state: chapter order resolution
  // depends on the chapter list, so a failure in either retries both.
  useEffect(() => {
    let active = true
    setLoadState({ status: 'loading' })
    Promise.all([api.reviews.inbox(), api.chapters.list()])
      .then(([nextInbox, chapters]) => {
        if (!active) return
        setLoadState({ status: 'ready', inbox: nextInbox, chapters })
      })
      .catch((error: unknown) => {
        if (!active) return
        setLoadState({ status: 'error', message: errorMessage(error) })
      })
    return () => {
      active = false
    }
  }, [api, loadAttempt])

  const pruneSelection = useCallback((inboxView: ReviewInboxView) => {
    setSelectedIds((current) => {
      if (current.size === 0) return current
      const selectable = new Set(
        inboxView.issues.filter(isDismissibleIssue).map((issue) => issue.id)
      )
      const next = new Set<string>()
      for (const id of current) {
        if (selectable.has(id)) next.add(id)
      }
      return next.size === current.size ? current : next
    })
  }, [])

  const adoptInbox = useCallback(
    (nextInbox: ReviewInboxView) => {
      setLoadState((current) =>
        current.status === 'ready'
          ? { status: 'ready', inbox: nextInbox, chapters: current.chapters }
          : current
      )
      pruneSelection(nextInbox)
    },
    [pruneSelection]
  )

  const reloadInbox = useCallback(async () => {
    setReloading(true)
    setReloadError(null)
    try {
      const nextInbox = await api.reviews.inbox()
      if (!mountedRef.current) return
      adoptInbox(nextInbox)
    } catch (error) {
      if (!mountedRef.current) return
      setReloadError(errorMessage(error))
    } finally {
      if (mountedRef.current) setReloading(false)
    }
  }, [api, adoptInbox])

  const currentJob =
    activeJobId !== null && job !== null && job.id === activeJobId ? job : null

  // Terminal long-review jobs are handled once per job snapshot. Completion
  // reloads the inbox exactly once; job errors and cancellation clear the
  // active job so the author can start another review.
  useEffect(() => {
    if (activeJobId === null || currentJob === null) return
    const key = `${currentJob.id}:${currentJob.status}`
    if (handledJobRef.current === key) return

    if (currentJob.status === 'done') {
      handledJobRef.current = key
      setActiveJobId(null)
      void reloadInbox()
      return
    }

    if (currentJob.status === 'error') {
      handledJobRef.current = key
      const raw = currentJob.error
      setJobError(
        raw !== undefined && raw.trim().length > 0 ? raw : FALLBACK_JOB_ERROR
      )
      setActiveJobId(null)
      return
    }

    if (currentJob.status === 'cancelled') {
      handledJobRef.current = key
      setJobCancelled(true)
      setActiveJobId(null)
    }
  }, [activeJobId, currentJob, reloadInbox])

  const inbox = loadState.status === 'ready' ? loadState.inbox : null
  const chapters = loadState.status === 'ready' ? loadState.chapters : []
  const volumes = inbox?.volumes ?? []
  const runs = inbox?.runs ?? []
  const longJobBusy = starting || activeJobId !== null

  const filteredIssues =
    inbox === null
      ? []
      : inbox.issues.filter((issue) => {
          if (layerFilter !== 'all' && issue.layer !== layerFilter) return false
          if (statusFilter === 'open' && issue.status !== 'open') return false
          if (severityFilter !== 'all' && issue.severity !== severityFilter) return false
          return true
        })

  const selectableFiltered = filteredIssues.filter(isDismissibleIssue)
  const allSelectableFilteredSelected =
    selectableFiltered.length > 0 &&
    selectableFiltered.every((issue) => selectedIds.has(issue.id))
  const bulkBarVisible =
    inbox !== null && (selectableFiltered.length > 0 || selectedIds.size > 0)
  const singleDismissBusy = dismissingIssueId !== null

  function clearSelectionForFilter() {
    setSelectedIds(new Set())
    setBulkBlank(false)
    setBulkError(null)
    setBulkSuccess(null)
  }

  function toggleIssueSelection(issueId: string) {
    if (bulkBusy || dismissingIssueId !== null) return
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(issueId)) {
        next.delete(issueId)
      } else {
        next.add(issueId)
      }
      return next
    })
    setBulkBlank(false)
    setBulkError(null)
    setBulkSuccess(null)
  }

  function handleToggleSelectAll() {
    if (bulkBusy || dismissingIssueId !== null) return
    setSelectedIds((current) => {
      const allSelected =
        selectableFiltered.length > 0 &&
        selectableFiltered.every((issue) => current.has(issue.id))
      if (allSelected) return new Set()
      const next = new Set(current)
      for (const issue of selectableFiltered) next.add(issue.id)
      return next
    })
    setBulkBlank(false)
    setBulkError(null)
    setBulkSuccess(null)
  }

  async function handleConfirmBulkDismiss() {
    if (bulkBusy || dismissingIssueId !== null || selectedIds.size === 0) return
    const trimmed = bulkReason.trim()
    if (trimmed.length === 0) {
      setBulkBlank(true)
      setBulkSuccess(null)
      setBulkError(null)
      return
    }
    const issueIds = Array.from(selectedIds)
    setBulkBusy(true)
    setBulkBlank(false)
    setBulkError(null)
    setBulkSuccess(null)
    setDismissForm(null)
    setDismissError(null)
    try {
      const nextInbox = await api.reviews.inboxDismissMany({ issueIds, reason: trimmed })
      if (!mountedRef.current) return
      adoptInbox(nextInbox)
      setSelectedIds(new Set())
      setBulkReason('')
      setBulkSuccess(`已批量驳回 ${issueIds.length} 个问题`)
    } catch (error) {
      if (!mountedRef.current) return
      setBulkError(errorMessage(error))
    } finally {
      if (mountedRef.current) setBulkBusy(false)
    }
  }

  function beginDismiss(issueId: string) {
    if (dismissingIssueId !== null || bulkBusy) return
    setDismissForm({ issueId, reason: '', blank: false })
    setDismissError(null)
    setBulkSuccess(null)
  }

  function cancelDismiss() {
    if (dismissingIssueId !== null) return
    setDismissForm(null)
    setDismissError(null)
  }

  function updateDismissReason(reason: string) {
    setDismissForm((current) =>
      current === null ? null : { ...current, reason, blank: false }
    )
    setDismissError(null)
  }

  async function handleConfirmDismiss() {
    if (dismissForm === null || dismissingIssueId !== null) return
    const reason = dismissForm.reason.trim()
    if (reason.length === 0) {
      setDismissForm({ ...dismissForm, blank: true })
      return
    }

    const issueId = dismissForm.issueId
    setDismissingIssueId(issueId)
    setDismissError(null)
    setDismissForm((current) => (current === null ? null : { ...current, blank: false }))

    try {
      const nextInbox = await api.reviews.inboxDismiss({ issueId, reason })
      if (!mountedRef.current) return
      adoptInbox(nextInbox)
      setDismissForm(null)
    } catch (error) {
      if (!mountedRef.current) return
      setDismissError(errorMessage(error))
    } finally {
      if (mountedRef.current) setDismissingIssueId(null)
    }
  }

  async function startLongReview(run: () => Promise<JobRecord>) {
    if (starting || activeJobId !== null) return
    setStarting(true)
    setStartError(null)
    setJobError(null)
    setJobCancelled(false)
    setReloadError(null)
    handledJobRef.current = null

    try {
      const started = await run()
      if (!mountedRef.current) return
      setActiveJobId(started.id)
    } catch (error) {
      if (!mountedRef.current) return
      setStartError(errorMessage(error))
    } finally {
      if (mountedRef.current) setStarting(false)
    }
  }

  function handleRunVolume(volumeId: string) {
    void startLongReview(() => api.reviews.runVolume({ volumeId }))
  }

  function handleRunBook() {
    void startLongReview(() => api.reviews.runBook())
  }

  function renderIssueCard(issue: ProjectReviewIssueView) {
    const blocker = isL0Blocker(issue.layer, issue.severity)
    const openBlocker = blocker && issue.status === 'open'
    const canDismiss = issue.status === 'open' && !blocker
    const form = dismissForm !== null && dismissForm.issueId === issue.id ? dismissForm : null
    const dismissing = dismissingIssueId === issue.id
    const anyDismissing = dismissingIssueId !== null || bulkBusy
    const inputId = `${idPrefix}-dismiss-${issue.id}`
    const location = issueLocationLabel(issue, chapters, volumes)
    const chapterId = issue.chapterId
    const hasSuggestion = issue.suggestion.trim().length > 0
    const hasQuote = issue.anchorQuote !== null && issue.anchorQuote.trim().length > 0
    const hasResolution =
      issue.resolutionReason !== null && issue.resolutionReason.trim().length > 0

    return (
      <li
        key={issue.id}
        className={`reviews-issue${blocker ? ' reviews-issue-blocker' : ''}`}
        data-layer={issue.layer}
        data-severity={issue.severity}
        data-status={issue.status}
      >
        <div className="reviews-issue-head">
          {canDismiss ? (
            <input
              type="checkbox"
              className="reviews-issue-select"
              aria-label={`选择问题：${issue.title}`}
              checked={selectedIds.has(issue.id)}
              disabled={anyDismissing}
              onChange={() => toggleIssueSelection(issue.id)}
            />
          ) : null}
          <Badge tone={issue.layer === 'L0' ? 'neutral' : 'info'}>{issue.layer}</Badge>
          <Badge tone={SEVERITY_TONES[issue.severity]}>
            {SEVERITY_LABELS[issue.severity]}
          </Badge>
          <span className="reviews-issue-category">{CATEGORY_LABELS[issue.category]}</span>
          <Badge tone={ISSUE_STATUS_TONES[issue.status]}>
            {ISSUE_STATUS_LABELS[issue.status]}
          </Badge>
          {location !== null ? (
            <span className="reviews-issue-location">{location}</span>
          ) : null}
          <strong className="reviews-issue-title">{issue.title}</strong>
        </div>

        {issue.description.trim().length > 0 ? (
          <p className="reviews-issue-description">{issue.description}</p>
        ) : null}

        {hasSuggestion ? (
          <p className="reviews-issue-suggestion">
            <span className="reviews-issue-label">建议：</span>
            <span>{issue.suggestion}</span>
          </p>
        ) : null}

        {hasQuote && issue.anchorQuote !== null ? (
          <div className="reviews-issue-quote">
            <span className="reviews-issue-label">原文引文</span>
            <blockquote>{issue.anchorQuote}</blockquote>
          </div>
        ) : null}

        {hasResolution && issue.resolutionReason !== null ? (
          <p className="reviews-issue-resolution">
            <span className="reviews-issue-label">{resolutionLabel(issue.status)}</span>
            <span>{issue.resolutionReason}</span>
          </p>
        ) : null}

        {openBlocker ? (
          <p className="reviews-issue-guidance">{L0_BLOCKER_GUIDANCE}</p>
        ) : null}

        <div className="reviews-issue-actions">
          {chapterId !== null ? (
            <Button size="sm" onClick={() => onOpenChapter(chapterId)}>
              打开章节
            </Button>
          ) : null}

          {canDismiss ? (
            form !== null ? (
              <div className="reviews-dismiss">
                <label className="reviews-dismiss-label" htmlFor={inputId}>
                  驳回原因
                </label>
                <input
                  id={inputId}
                  className="reviews-dismiss-input"
                  value={form.reason}
                  aria-invalid={form.blank}
                  disabled={anyDismissing}
                  onChange={(event) => updateDismissReason(event.target.value)}
                />
                <Button
                  size="sm"
                  disabled={anyDismissing}
                  onClick={() => {
                    void handleConfirmDismiss()
                  }}
                >
                  确认驳回
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={anyDismissing}
                  onClick={cancelDismiss}
                >
                  取消
                </Button>
              </div>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                disabled={anyDismissing}
                onClick={() => beginDismiss(issue.id)}
              >
                驳回
              </Button>
            )
          ) : null}
        </div>

        {form !== null && form.blank ? (
          <p className="reviews-dismiss-hint" role="status">
            请填写驳回原因。
          </p>
        ) : null}

        {dismissing ? (
          <p className="reviews-dismiss-busy" role="status">
            正在保存…
          </p>
        ) : null}
      </li>
    )
  }

  const alerts = (
    <div className="reviews-alerts">
      {pollError !== null ? (
        <div className="alert alert-danger alert-stack" role="alert">
          <div className="alert-body">
            <strong>审阅状态读取失败</strong>
            <p>{pollError}</p>
            <p className="reviews-hint">任务可能仍在后台运行。先重新查询状态。</p>
          </div>
          <div className="alert-actions">
            <Button onClick={refresh}>重新查询状态</Button>
          </div>
        </div>
      ) : null}

      {jobError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>长线审阅失败</strong>
            <p>{jobError}</p>
          </div>
        </div>
      ) : null}

      {startError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>无法开始长线审阅</strong>
            <p>{startError}</p>
          </div>
        </div>
      ) : null}

      {reloadError !== null ? (
        <div className="alert alert-danger alert-stack" role="alert">
          <div className="alert-body">
            <strong>审阅收件箱刷新失败</strong>
            <p>{reloadError}</p>
          </div>
          <div className="alert-actions">
            <Button
              onClick={() => {
                void reloadInbox()
              }}
            >
              重试
            </Button>
          </div>
        </div>
      ) : null}

      {dismissError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>驳回失败</strong>
            <p>{dismissError}</p>
          </div>
        </div>
      ) : null}

      {jobCancelled ? (
        <p className="reviews-note" role="status">
          长线审阅已取消。
        </p>
      ) : null}

      {reloading ? (
        <p className="reviews-note" role="status">
          正在刷新审阅收件箱…
        </p>
      ) : null}

      {starting ? (
        <p className="reviews-note" role="status">
          正在启动长线审阅…
        </p>
      ) : null}

      {activeJobId !== null && pollError === null && !jobError && !jobCancelled ? (
        <p className="reviews-note" role="status">
          长线审阅进行中…
        </p>
      ) : null}
    </div>
  )

  const railItems: RailItem[] = [
    { id: 'studio', label: '章节工作室', onSelect: onBack },
    { id: 'reviews', label: '审阅', active: true }
  ]

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="审阅收件箱"
          actions={
            <Button variant="ghost" onClick={onBack}>
              返回工作室
            </Button>
          }
        />
      }
      rail={
        <Rail
          title="项目导航"
          items={railItems}
          footer="卷级/全书审阅只提供建议，不会修改定稿。"
        />
      }
      statusbar={<Statusbar>审阅收件箱 · 数据在本机</Statusbar>}
    >
      <div className="reviews-page">
        <header className="reviews-head">
          <div>
            <p className="eyebrow">审阅</p>
            <h1 className="reviews-title">审阅收件箱</h1>
            <p className="reviews-subtitle">
              集中查看章级、卷级与全书审阅发现，逐项驳回或打开章节处理。
            </p>
          </div>
        </header>

        {loadState.status === 'loading' ? (
          <section
            className="reviews-loading"
            aria-busy="true"
            data-testid="reviews-loading"
          >
            <p role="status">正在载入审阅收件箱…</p>
            {[0, 1, 2].map((index) => (
              <div className="studio-loading-line" key={index} aria-hidden="true" />
            ))}
          </section>
        ) : null}

        {loadState.status === 'error' ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-body">
              <strong>审阅收件箱载入失败</strong>
              <p>{loadState.message}</p>
            </div>
            <Button onClick={() => setLoadAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : null}

        {inbox !== null ? (
          <div className="reviews-ready">
            {inbox.staleChapterCount > 0 ? (
              <div className="reviews-stale-banner" role="status">
                <p>{STALE_BANNER_COPY}</p>
              </div>
            ) : null}

            {alerts}

            <section className="reviews-section" aria-labelledby={longHeadingId}>
              <h2 id={longHeadingId} className="reviews-section-title">
                长线审阅
              </h2>
              <p className="reviews-section-hint">
                卷级审阅检查单卷节奏、支线与伏笔，全书审阅检查整体结构；结果只作为建议。
              </p>

              {volumes.length === 0 ? (
                <p className="reviews-empty">还没有可审阅的分卷。</p>
              ) : (
                <ul className="reviews-volume-list" aria-label="分卷列表">
                  {volumes.map((volume) => (
                    <li key={volume.id} className="reviews-volume">
                      <div className="reviews-volume-head">
                        <strong className="reviews-volume-title">
                          {`第 ${volume.order} 卷 · ${volume.title}`}
                        </strong>
                        <span className="reviews-volume-count">
                          {`已定稿 ${volume.canonChapterCount} 章`}
                        </span>
                      </div>
                      <Button
                        size="sm"
                        disabled={longJobBusy || volume.canonChapterCount === 0}
                        onClick={() => handleRunVolume(volume.id)}
                      >
                        卷级审阅
                      </Button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="reviews-book-review">
                <Button variant="primary" disabled={longJobBusy} onClick={handleRunBook}>
                  全书审阅
                </Button>
              </div>
            </section>

            <section className="reviews-section" aria-labelledby={issuesHeadingId}>
              <div className="reviews-issues-head">
                <h2 id={issuesHeadingId} className="reviews-section-title">
                  审阅问题
                </h2>
                <div className="reviews-filters" role="group" aria-label="筛选审阅问题">
                  <div className="reviews-filter">
                    <label
                      className="reviews-filter-label"
                      htmlFor={`${idPrefix}-layer`}
                    >
                      层级
                    </label>
                    <select
                      id={`${idPrefix}-layer`}
                      className="reviews-filter-select"
                      value={layerFilter}
                      onChange={(event) => {
                        setLayerFilter(event.target.value as LayerFilter)
                        clearSelectionForFilter()
                      }}
                    >
                      <option value="all">全部</option>
                      {REVIEW_ISSUE_LAYERS.map((layer) => (
                        <option key={layer} value={layer}>
                          {layer}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="reviews-filter">
                    <label
                      className="reviews-filter-label"
                      htmlFor={`${idPrefix}-status`}
                    >
                      状态
                    </label>
                    <select
                      id={`${idPrefix}-status`}
                      className="reviews-filter-select"
                      value={statusFilter}
                      onChange={(event) => {
                        setStatusFilter(event.target.value as StatusFilter)
                        clearSelectionForFilter()
                      }}
                    >
                      <option value="open">待处理</option>
                      <option value="all">全部</option>
                    </select>
                  </div>
                  <div className="reviews-filter">
                    <label
                      className="reviews-filter-label"
                      htmlFor={`${idPrefix}-severity`}
                    >
                      严重度
                    </label>
                    <select
                      id={`${idPrefix}-severity`}
                      className="reviews-filter-select"
                      value={severityFilter}
                      onChange={(event) => {
                        setSeverityFilter(event.target.value as SeverityFilter)
                        clearSelectionForFilter()
                      }}
                    >
                      <option value="all">全部</option>
                      {REVIEW_ISSUE_SEVERITIES.map((severity) => (
                        <option key={severity} value={severity}>
                          {severity}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {bulkBarVisible ? (
                <div className="reviews-bulk" role="group" aria-label="批量驳回">
                  <label className="reviews-bulk-select">
                    <input
                      type="checkbox"
                      checked={allSelectableFilteredSelected}
                      disabled={
                        bulkBusy || singleDismissBusy || selectableFiltered.length === 0
                      }
                      onChange={handleToggleSelectAll}
                    />
                    全选可驳回问题
                  </label>
                  <span className="reviews-bulk-count">{`已选 ${selectedIds.size} 项`}</span>
                  <label className="reviews-bulk-reason-label" htmlFor={`${idPrefix}-bulk-reason`}>
                    批量驳回原因
                  </label>
                  <input
                    id={`${idPrefix}-bulk-reason`}
                    className="reviews-bulk-reason"
                    value={bulkReason}
                    aria-invalid={bulkBlank}
                    disabled={bulkBusy}
                    onChange={(event) => {
                      setBulkReason(event.target.value)
                      setBulkBlank(false)
                      setBulkError(null)
                      setBulkSuccess(null)
                    }}
                  />
                  <Button
                    size="sm"
                    disabled={selectedIds.size === 0 || bulkBusy || singleDismissBusy}
                    onClick={() => {
                      void handleConfirmBulkDismiss()
                    }}
                  >
                    {bulkBusy ? '批量驳回中…' : '批量驳回'}
                  </Button>
                </div>
              ) : null}

              {bulkSuccess !== null ? (
                <p className="reviews-bulk-success" role="status">
                  {bulkSuccess}
                </p>
              ) : null}

              {bulkBlank ? (
                <p className="reviews-bulk-hint" role="status">
                  请填写批量驳回原因。
                </p>
              ) : null}

              {bulkError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>批量驳回失败</strong>
                    <p>{bulkError}</p>
                  </div>
                </div>
              ) : null}

              {filteredIssues.length === 0 ? (
                <EmptyState
                  title="暂无审阅问题。"
                  description="调整筛选条件，或运行卷级/全书审阅后再查看。"
                />
              ) : (
                <ul className="reviews-issue-list" aria-label="审阅问题列表">
                  {filteredIssues.map((issue) => renderIssueCard(issue))}
                </ul>
              )}
            </section>

            <section className="reviews-section" aria-labelledby={runsHeadingId}>
              <h2 id={runsHeadingId} className="reviews-section-title">
                最近长线审阅
              </h2>
              {runs.length === 0 ? (
                <EmptyState
                  title="还没有卷级或全书审阅记录。"
                  description="运行卷级审阅或全书审阅后，记录会显示在这里。"
                />
              ) : (
                <ul className="reviews-run-list" aria-label="长线审阅记录列表">
                  {runs.map((run) => {
                    const target =
                      run.targetTitle !== null && run.targetTitle.trim().length > 0
                        ? run.targetTitle
                        : run.targetId
                    return (
                      <li
                        key={run.id}
                        className="reviews-run"
                        data-layer={run.layer}
                        data-scope={run.scope}
                        data-status={run.status}
                      >
                        <div className="reviews-run-head">
                          <Badge tone="info">{run.layer}</Badge>
                          <Badge tone="neutral">{RUN_SCOPE_LABELS[run.scope]}</Badge>
                          <strong className="reviews-run-target">{target}</strong>
                          <Badge tone={RUN_STATUS_TONES[run.status]}>
                            {RUN_STATUS_LABELS[run.status]}
                          </Badge>
                        </div>
                        <p className="reviews-run-meta">
                          <span>{run.model ?? '未记录模型'}</span>
                          <span>
                            {`输入 ${formatTokens(run.inputTokens)} · 输出 ${formatTokens(run.outputTokens)} tokens`}
                          </span>
                          <span>{`创建于 ${formatTime(run.createdAt)}`}</span>
                        </p>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </div>
    </AppShell>
  )
}
