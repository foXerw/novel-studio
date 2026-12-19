import {
  countCharacters,
  type ChapterAnalysisView,
  type ChapterRevisionSource,
  type ChapterRevisionStatus,
  type ChapterRevisionView,
  type ChapterStatus,
  type ChapterView,
  type ImpactPreview,
  type ImpactSeverity,
  type JobStatus
} from '@novel-studio/core'
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { AppShell } from '../components/AppShell'
import { Badge, type BadgeTone } from '../components/Badge'
import { Button } from '../components/Button'
import { ChapterAnalysisPanel } from '../components/ChapterAnalysisPanel'
import { ChapterReviewPanel } from '../components/ChapterReviewPanel'
import { EmptyState } from '../components/EmptyState'
import { GenerationProgress } from '../components/GenerationProgress'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import { useJob } from '../hooks/useJob'
import { UiError, type UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { formatLastOpened, formatWordCount } from '../lib/format'
import { diffLines, type DiffLineKind } from '../lib/textDiff'

export interface ChapterPageProps {
  generationJobId?: string | null
  api: UiApi
  chapterId: string
  onBack: () => void
}

type ChapterLoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; view: ChapterView }

/** Analysis is loaded next to the chapter view; a read failure never blocks editing. */
type AnalysisLoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; analysis: ChapterAnalysisView | null }

type AnalysisTarget = { chapterId: string }

/** Advisory impact projection for a canon-based revision draft; writes nothing. */
type ImpactPreviewState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; preview: ImpactPreview }
  | { status: 'error'; message: string }

/** Version history panel load state; closing the panel keeps the loaded list. */
type RevisionHistoryState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; revisions: ChapterRevisionView[] }

const LIVE_JOB_STATUSES: ReadonlySet<JobStatus> = new Set(['queued', 'running', 'paused'])

/**
 * Visible autosave status. `未保存` marks content that differs from the last
 * server write, including while the 600 ms debounce is still pending.
 */
type SaveState = '未修改' | '未保存' | '保存中' | '已保存' | '保存失败'

interface EditorError {
  title: string
  message: string
}

const AUTOSAVE_DELAY_MS = 600
/** How often a server-side `running` analysis is re-read without a local job. */
const ANALYSIS_POLL_INTERVAL_MS = 1000

const STATUS_LABELS: Record<ChapterStatus, string> = {
  planned: '待写',
  drafting: '草稿',
  reviewing: '待审阅',
  canon: '已定稿'
}

const STATUS_TONES: Record<ChapterStatus, BadgeTone> = {
  planned: 'neutral',
  drafting: 'info',
  reviewing: 'warn',
  canon: 'ok'
}

const IMPACT_SEVERITY_LABELS: Record<ImpactSeverity, string> = {
  blocker: '硬冲突',
  high: '高',
  medium: '中',
  low: '低'
}

const IMPACT_SEVERITY_TONES: Record<ImpactSeverity, BadgeTone> = {
  blocker: 'danger',
  high: 'warn',
  medium: 'neutral',
  low: 'neutral'
}

const REVISION_STATUS_LABELS: Record<ChapterRevisionStatus, string> = {
  draft: '草稿',
  canon: '定稿',
  superseded: '历史'
}

const REVISION_STATUS_TONES: Record<ChapterRevisionStatus, BadgeTone> = {
  draft: 'info',
  canon: 'ok',
  superseded: 'neutral'
}

const REVISION_SOURCE_LABELS: Record<ChapterRevisionSource, string> = {
  ai: 'AI 生成',
  human: '人工',
  hybrid: '混合'
}

const ROLLBACK_SUCCESS_NOTICE = '已创建回滚草稿：使用历史版本正文，请分析后定稿。'

/** Sign column for the revision diff viewer (current revision → historical). */
const DIFF_SIGNS: Record<DiffLineKind, string> = {
  same: ' ',
  added: '+',
  removed: '-'
}
const ROLLBACK_DISABLED_HINT = '只有已定稿章节可以回滚'

function formatCreatedAt(iso: string | null): string {
  return iso !== null && iso.trim().length > 0 ? formatLastOpened(iso) : '未知时间'
}

/**
 * Fingerprint of the loaded chapter/revision state. Version history refreshes
 * when this changes (new revision, commit, rollback, or analysis status), and
 * never on plain re-reads that keep the same fingerprint.
 */
function historyTargetKey(view: ChapterView | null): string | null {
  if (view === null) return null
  const revision = view.revision
  return [
    view.chapter.id,
    view.chapter.status,
    revision?.id ?? '',
    revision?.status ?? '',
    revision?.analysisStatus ?? ''
  ].join(':')
}

/**
 * A rejected write tells us the local revision is stale (the chapter was
 * committed or the draft revision replaced elsewhere). Only those typed
 * `INVALID_INPUT` messages trigger a reload; validation failures such as an
 * oversized body stay ordinary save errors.
 */
function isStaleRevisionError(error: unknown): boolean {
  if (!(error instanceof UiError) || error.code !== 'INVALID_INPUT') return false
  return (
    error.message.includes('定稿') ||
    error.message.includes('草稿') ||
    error.message.includes('版本')
  )
}

/**
 * Server commit preconditions mirrored after a defensive pre-commit flush. The
 * flush marks a changed revision `stale`, so the caller must stop here instead
 * of sending a commit the server is guaranteed to reject.
 */
function commitGateReason(
  view: ChapterView,
  analysis: ChapterAnalysisView | null
): string | null {
  const viewRevision = view.revision
  if (viewRevision === null || viewRevision.status !== 'draft') {
    return '当前版本不是草稿，无法定稿。'
  }
  if (viewRevision.analysisStatus !== 'ready') {
    return viewRevision.analysisStatus === 'stale'
      ? '正文已修改，分析已过期；请重新分析后再定稿。'
      : '请先完成本章分析。'
  }
  if (analysis === null || analysis.status !== 'ready') return '请先完成本章分析。'
  const blockers = analysis.issues.filter((issue) => issue.severity === 'blocker').length
  if (blockers > 0) return `存在 ${blockers} 个硬冲突，解决后才能定稿。`
  if (view.summary === null || view.summary.trim().length === 0) {
    return '本章还没有摘要，无法定稿。'
  }
  return null
}

/**
 * P05/P09 chapter editor: the approved plan beside a serif manuscript body.
 *
 * Autosave debounces content changes by 600 ms and only runs for a draft
 * revision of a non-canon chapter. 定稿 clears the pending timer, flushes the
 * latest body through `updateDraft` when it differs from the last saved text,
 * then commits that same revision. A late autosave never wins: the commit
 * freezes autosave, in-flight responses are ignored, and the server's
 * stale-revision rejection stops autosave and reloads the chapter.
 *
 * Navigating back is also a save boundary: when the body is dirty and still
 * editable, the page flushes the latest text first and only then calls
 * `onBack`. A failed flush keeps the author on the page with the typed error
 * and the body editable, so a debounce window can never silently drop edits.
 */
export function ChapterPage({ api, chapterId, onBack, generationJobId = null }: ChapterPageProps) {
  const [loadState, setLoadState] = useState<ChapterLoadState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [content, setContent] = useState('')
  const [lastSavedContent, setLastSavedContent] = useState('')
  const [summaryDraft, setSummaryDraft] = useState<string | null>(null)
  const [savingSummary, setSavingSummary] = useState(false)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('未修改')
  const [frozen, setFrozen] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [startingRevision, setStartingRevision] = useState(false)
  const [navigating, setNavigating] = useState(false)
  const [actionError, setActionError] = useState<EditorError | null>(null)
  const [impactPreview, setImpactPreview] = useState<ImpactPreviewState>({
    status: 'idle'
  })
  const [analysisState, setAnalysisState] = useState<AnalysisLoadState>({
    status: 'loading'
  })
  const [analysisAttempt, setAnalysisAttempt] = useState(0)
  // Bumped after re-analysis/commit so the review panel re-reads its working
  // set even though the revision id is unchanged.
  const [reviewRefreshToken, setReviewRefreshToken] = useState(0)
  const [analysisJobId, setAnalysisJobId] = useState<string | null>(null)
  const [startingAnalysis, setStartingAnalysis] = useState(false)
  const [cancellingAnalysis, setCancellingAnalysis] = useState(false)
  const [analysisActionError, setAnalysisActionError] = useState<EditorError | null>(null)
  const [analysisJobError, setAnalysisJobError] = useState<string | null>(null)

  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyState, setHistoryState] = useState<RevisionHistoryState>({ status: 'idle' })
  const [historyNotice, setHistoryNotice] = useState<string | null>(null)
  const [rollbackConfirmId, setRollbackConfirmId] = useState<string | null>(null)
  const [rollbackBusy, setRollbackBusy] = useState(false)
  const [diffRevisionId, setDiffRevisionId] = useState<string | null>(null)

  const contentId = useId()
  const planHeadingId = useId()
  const summaryHeadingId = useId()
  const previewHeadingId = useId()
  const historyHeadingId = useId()
  const historyPanelId = `${historyHeadingId}-panel`

  const mountedRef = useRef(true)
  const activeChapterRef = useRef(chapterId)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const savingRef = useRef(false)
  const savingPromiseRef = useRef<Promise<void> | null>(null)
  const committedRef = useRef(false)
  const commitInFlightRef = useRef(false)
  const startRevisionInFlightRef = useRef(false)
  const previewRequestRef = useRef(0)
  const navigatingRef = useRef(false)
  const contentRef = useRef('')
  const lastSavedContentRef = useRef('')
  const viewRef = useRef<ChapterView | null>(null)
  const analysisTargetRef = useRef<AnalysisTarget | null>(null)
  const handledAnalysisJobRef = useRef<string | null>(null)
  const historyRequestRef = useRef(0)
  const historyLoadedChapterRef = useRef<string | null>(null)
  const historyRevisionRef = useRef<string | null>(null)
  const rollbackInFlightRef = useRef(false)

  const {
    job: analysisJob,
    error: analysisPollError,
    refresh: refreshAnalysisJob
  } = useJob(analysisJobId, api)

  activeChapterRef.current = chapterId

  function clearSaveTimer() {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  /**
   * A slow analysis response can land after an autosave already marked the
   * same revision stale. The chapter view is the newer write, so its revision
   * status wins; a response for another chapter/revision is left untouched.
   */
  function reconcileAnalysisStatus(
    analysis: ChapterAnalysisView | null
  ): ChapterAnalysisView | null {
    if (analysis === null) return null
    const view = viewRef.current
    if (view === null || view.chapter.id !== chapterId) return analysis
    const revision = view.revision
    if (revision === null || revision.id !== analysis.revisionId) return analysis
    if (revision.analysisStatus === analysis.status) return analysis
    return { ...analysis, status: revision.analysisStatus }
  }

  /**
   * The chapter view's revision status is authoritative: an autosave response
   * says `stale` even before the analysis view is fetched again. Only the same
   * revision is patched; a new revision keeps the full analysis state until a
   * re-analysis reloads it.
   */
  function applyRevisionAnalysisStatus(next: ChapterView) {
    setAnalysisState((current) => {
      if (current.status !== 'ready' || current.analysis === null) return current
      const nextRevision = next.revision
      if (nextRevision === null || nextRevision.id !== current.analysis.revisionId) {
        return current
      }
      if (nextRevision.analysisStatus === current.analysis.status) return current
      return {
        status: 'ready',
        analysis: { ...current.analysis, status: nextRevision.analysisStatus }
      }
    })
  }

  function applyLoadedView(next: ChapterView, keepFrozen: boolean, keepSaveState: boolean) {
    const revisionContent = next.revision?.content ?? ''
    viewRef.current = next
    setLoadState({ status: 'ready', view: next })
    contentRef.current = revisionContent
    lastSavedContentRef.current = revisionContent
    setContent(revisionContent)
    setLastSavedContent(revisionContent)
    savingRef.current = false
    clearSaveTimer()
    setCommitting(false)
    commitInFlightRef.current = false
    setFrozen(keepFrozen || next.chapter.status === 'canon')
    committedRef.current = keepFrozen || next.chapter.status === 'canon'
    if (!keepSaveState) setSaveState('未修改')
    applyRevisionAnalysisStatus(next)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearSaveTimer()
    }
  }, [])

  useEffect(() => {
    let active = true
    clearSaveTimer()
    setSummaryDraft(null)
    setSummaryError(null)
    setSavingSummary(false)
    setLoadState({ status: 'loading' })
    setCommitting(false)
    setStartingRevision(false)
    startRevisionInFlightRef.current = false
    setFrozen(false)
    setActionError(null)
    setSaveState('未修改')
    savingRef.current = false
    committedRef.current = false
    commitInFlightRef.current = false
    lastSavedContentRef.current = ''
    setAnalysisJobId(null)
    setStartingAnalysis(false)
    setCancellingAnalysis(false)
    setAnalysisActionError(null)
    setAnalysisJobError(null)
    analysisTargetRef.current = generationJobId ? { chapterId } : null
    handledAnalysisJobRef.current = null
    setHistoryOpen(false)
    setHistoryState({ status: 'idle' })
    setHistoryNotice(null)
    setRollbackConfirmId(null)
    setRollbackBusy(false)
    setDiffRevisionId(null)
    rollbackInFlightRef.current = false
    historyRequestRef.current += 1
    historyLoadedChapterRef.current = null
    historyRevisionRef.current = null

    api.chapters
      .get({ chapterId })
      .then((next) => {
        if (!active) return
        applyLoadedView(next, false, false)
        setAnalysisJobId(generationJobId)
      })
      .catch((error: unknown) => {
        if (!active) return
        setLoadState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, chapterId, attempt, generationJobId])

  // Impact preview describes one revision only; switching chapters or loading
  // another revision drops it and invalidates any in-flight preview response.
  const previewTargetRevision =
    loadState.status === 'ready' ? loadState.view.revision : null
  const previewTargetRevisionId = previewTargetRevision?.id ?? null
  const previewTargetRevisionStatus = previewTargetRevision?.status ?? null

  useEffect(() => {
    previewRequestRef.current += 1
    setImpactPreview({ status: 'idle' })
  }, [chapterId, previewTargetRevisionId, previewTargetRevisionStatus])

  // The analysis panel loads alongside the chapter view. Its failure is
  // isolated: the manuscript stays editable and only commit gating waits.
  useEffect(() => {
    let active = true
    setAnalysisState({ status: 'loading' })

    api.chapters
      .analysis({ chapterId })
      .then((analysis) => {
        if (!active) return
        setAnalysisState({ status: 'ready', analysis: reconcileAnalysisStatus(analysis) })
      })
      .catch((error: unknown) => {
        if (!active) return
        setAnalysisState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, chapterId, attempt, analysisAttempt])

  // An analysis that was already `running` when this page loaded has no local
  // job id, so `useJob` cannot poll it. Re-read the analysis view until the
  // server leaves `running`, then reload the chapter so the revision badge and
  // commit gate agree. Cleaned up on unmount/chapter change.
  const analysisRunningWithoutJob =
    analysisJobId === null &&
    analysisState.status === 'ready' &&
    analysisState.analysis !== null &&
    analysisState.analysis.status === 'running'

  useEffect(() => {
    if (!analysisRunningWithoutJob) return
    let active = true
    const targetChapterId = chapterId
    const poll = async () => {
      try {
        const next = await api.chapters.analysis({ chapterId: targetChapterId })
        if (!active || activeChapterRef.current !== targetChapterId) return
        if (next === null || next.status !== 'running') {
          active = false
          await reloadAfterAnalysis({ chapterId: targetChapterId })
          return
        }
        setAnalysisState({ status: 'ready', analysis: next })
      } catch (error) {
        if (!active || activeChapterRef.current !== targetChapterId) return
        active = false
        setAnalysisState({ status: 'error', message: errorMessage(error) })
      }
    }
    const timer = setInterval(() => {
      void poll()
    }, ANALYSIS_POLL_INTERVAL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [api, chapterId, analysisRunningWithoutJob])

  // Terminal analysis jobs are handled once. The target ref ties late
  // completions to the chapter/revision that started them, so navigating away
  // can never reload another chapter's editor.
  useEffect(() => {
    if (analysisJob === null || analysisJobId === null) return
    if (analysisJob.id !== analysisJobId) return
    const key = `${analysisJob.id}:${analysisJob.status}`
    if (handledAnalysisJobRef.current === key) return

    if (analysisJob.status === 'done') {
      handledAnalysisJobRef.current = key
      const target = analysisTargetRef.current
      analysisTargetRef.current = null
      setAnalysisJobId(null)
      if (target !== null) void reloadAfterAnalysis(target)
      return
    }

    if (analysisJob.status === 'error') {
      handledAnalysisJobRef.current = key
      const target = analysisTargetRef.current
      analysisTargetRef.current = null
      setAnalysisJobId(null)
      const message =
        analysisJob.error !== undefined && analysisJob.error.trim().length > 0
          ? analysisJob.error.trim()
          : 'AI 分析失败，请重试。'
      setAnalysisJobError(message)
      if (target !== null) void fetchAnalysisFor(target.chapterId)
      return
    }

    if (analysisJob.status === 'cancelled') {
      handledAnalysisJobRef.current = key
      const target = analysisTargetRef.current
      analysisTargetRef.current = null
      setAnalysisJobId(null)
      if (target !== null) void fetchAnalysisFor(target.chapterId)
    }
  }, [analysisJob, analysisJobId])

  /** Reads just the analysis view; used after cancel/failure bookkeeping. */
  async function fetchAnalysisFor(targetChapterId: string): Promise<void> {
    try {
      const next = await api.chapters.analysis({ chapterId: targetChapterId })
      if (!mountedRef.current || activeChapterRef.current !== targetChapterId) return
      setAnalysisState({ status: 'ready', analysis: next })
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== targetChapterId) return
      setAnalysisState({ status: 'error', message: errorMessage(error) })
    }
  }

  /**
   * Reloads the analysis and chapter after a completed job. The server body is
   * only adopted when there is no unsaved/in-flight editor text, so an author
   * who kept typing during the job never loses those edits.
   */
  async function reloadAfterAnalysis(target: AnalysisTarget): Promise<void> {
    const priorView = viewRef.current
    try {
      const [nextView, nextAnalysis] = await Promise.all([
        api.chapters.get({ chapterId: target.chapterId }),
        api.chapters.analysis({ chapterId: target.chapterId })
      ])
      if (!mountedRef.current || activeChapterRef.current !== target.chapterId) return

      // A save may have completed while this older IPC response was in flight.
      if (viewRef.current !== priorView) return
      if (!savingRef.current && contentRef.current === lastSavedContentRef.current) {
        applyLoadedView(nextView, false, false)
      } else {
        viewRef.current = nextView
        setLoadState({ status: 'ready', view: nextView })
      }
      // The reloaded revision wins when the pair disagrees: a stale chapter
      // must never display a fresh `就绪` badge.
      setAnalysisState({
        status: 'ready',
        analysis: reconcileAnalysisStatus(nextAnalysis)
      })
      // A re-analysis replaces candidates/L0 issues without changing the
      // revision id, so the review inspector must be told to re-read.
      setReviewRefreshToken((value) => value + 1)
      refreshHistoryIfLoaded(target.chapterId)
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== target.chapterId) return
      const message = errorMessage(error)
      setAnalysisState({ status: 'error', message })
      setAnalysisActionError({ title: '重新载入分析失败', message })
    }
  }

  /**
   * Refreshes version history after an explicit server action when the panel
   * has been opened/loaded before. Capturing the fingerprint synchronously here
   * also keeps the revision-change effect from issuing a duplicate read.
   */
  function refreshHistoryIfLoaded(targetChapterId: string): void {
    if (historyLoadedChapterRef.current !== targetChapterId) return
    void loadRevisions(targetChapterId)
  }

  /**
   * Reads the chapter's revision history. Responses for another chapter or a
   * superseded request are dropped; the loaded revision fingerprint is captured
   * at request start so a mid-flight revision change refreshes once more.
   */
  async function loadRevisions(targetChapterId: string): Promise<void> {
    const requestId = historyRequestRef.current + 1
    historyRequestRef.current = requestId
    const current = viewRef.current
    historyRevisionRef.current =
      current !== null && current.chapter.id === targetChapterId
        ? historyTargetKey(current)
        : null
    setHistoryState({ status: 'loading' })
    // A reload (rollback, commit, revision change) invalidates any open diff.
    setDiffRevisionId(null)

    try {
      const revisions = await api.chapters.revisions({ chapterId: targetChapterId })
      if (!mountedRef.current || activeChapterRef.current !== targetChapterId) return
      if (historyRequestRef.current !== requestId) return
      historyLoadedChapterRef.current = targetChapterId
      setHistoryState({ status: 'ready', revisions })
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== targetChapterId) return
      if (historyRequestRef.current !== requestId) return
      setHistoryState({ status: 'error', message: errorMessage(error) })
    }
  }

  const readyView = loadState.status === 'ready' ? loadState.view : null
  const chapter = readyView !== null ? readyView.chapter : null
  const revision = readyView !== null ? readyView.revision : null
  const currentRevisionId = revision !== null ? revision.id : null
  const currentHistoryKey = historyTargetKey(readyView)
  const isCanon = chapter !== null && chapter.status === 'canon'
  const hasDraftRevision = revision !== null && revision.status === 'draft'
  const showStartRevision = chapter !== null && chapter.status === 'canon'
  const showPreviewImpact =
    chapter !== null && chapter.canonRevisionId !== null && hasDraftRevision
  const readOnly = chapter !== null && (isCanon || frozen || !hasDraftRevision)
  const canEdit = chapter !== null && !readOnly
  const count = countCharacters(content)

  // Opening the panel loads history once; closing keeps the loaded state.
  useEffect(() => {
    if (!historyOpen || historyState.status !== 'idle') return
    void loadRevisions(chapterId)
  }, [api, chapterId, historyOpen, historyState.status])

  // Once history has been loaded for this chapter, refresh it whenever the
  // current chapter/revision fingerprint changes (rollback, commit, new
  // revision, re-analysis). Comparing against the captured key prevents loops.
  useEffect(() => {
    if (historyState.status !== 'ready') return
    if (historyLoadedChapterRef.current !== chapterId) return
    if (historyRevisionRef.current === currentHistoryKey) return
    void loadRevisions(chapterId)
  }, [api, chapterId, currentHistoryKey, historyState.status])

  // Dirty means the body differs from the last server write, including while
  // the debounce timer is still pending. In-flight and failed writes keep
  // their own labels; once a failed/settled state is no longer dirty, the view
  // returns to the saved state instead of sticking.
  const isDirty = canEdit && content !== lastSavedContent
  const visibleSaveState: SaveState =
    saveState === '保存中' || saveState === '保存失败'
      ? saveState
      : isDirty
        ? '未保存'
        : saveState === '未保存'
          ? '已保存'
          : saveState

  const planSummary =
    readyView !== null && readyView.plan.summary.trim().length > 0
      ? readyView.plan.summary.trim()
      : null
  const beats =
    readyView !== null
      ? readyView.plan.beats.map((beat) => beat.trim()).filter((beat) => beat.length > 0)
      : []
  const summary =
    readyView !== null && readyView.summary !== null && readyView.summary.trim().length > 0
      ? readyView.summary.trim()
      : null

  const loadedAnalysis = analysisState.status === 'ready' ? analysisState.analysis : null
  const blockerCount =
    loadedAnalysis !== null
      ? loadedAnalysis.issues.filter((issue) => issue.severity === 'blocker').length
      : 0
  const analysisBusy = startingAnalysis || cancellingAnalysis || analysisJobId !== null
  const analysisJobRunning =
    analysisJobId !== null &&
    (analysisJob === null || LIVE_JOB_STATUSES.has(analysisJob.status))

  /**
   * Why 定稿 is closed. The same copy is rendered once beside the header so the
   * disabled button always has a visible explanation (the panel adds details).
   */
  const analysisGateReason: string | null = (() => {
    if (analysisBusy) return '正在重新分析本章，请稍候…'
    // An edit invalidates the analysis even before the autosave round-trip.
    // The author must save and re-analyze the new body before 定稿.
    if (isDirty) return '正文有未保存修改，请先保存并重新分析。'
    if (analysisState.status === 'loading') return '正在读取本章分析…'
    if (analysisState.status === 'error') return '分析状态读取失败，重试后才能定稿。'
    if (loadedAnalysis === null) return '本章尚未分析，无法定稿。'
    if (loadedAnalysis.status === 'running') return '本章正在分析，完成后才能定稿。'
    if (loadedAnalysis.status === 'stale') {
      return '正文已修改，分析已过期；请重新分析后再定稿。'
    }
    if (loadedAnalysis.status === 'error') return '本章分析失败，请重新分析后再定稿。'
    if (loadedAnalysis.status !== 'ready') return '本章尚未分析，无法定稿。'
    if (blockerCount > 0) return `存在 ${blockerCount} 个硬冲突，解决后才能定稿。`
    if (summary === null) return '本章还没有摘要，无法定稿。'
    return null
  })()

  const showReanalyze =
    canEdit &&
    hasDraftRevision &&
    !analysisBusy &&
    !committing &&
    analysisState.status !== 'loading' &&
    (analysisState.status === 'error' ||
      loadedAnalysis === null ||
      loadedAnalysis.status === 'none' ||
      loadedAnalysis.status === 'stale' ||
      loadedAnalysis.status === 'error')

  const showCommit =
    chapter !== null && chapter.status !== 'canon' && hasDraftRevision
  // Canon content is non-empty by plan constraint; block the button here too so
  // an empty body never reaches the server's commit guard.
  const commitDisabled =
    summaryDraft !== null ||
    committing ||
    frozen ||
    saveState === '保存中' ||
    count === 0 ||
    isDirty ||
    analysisGateReason !== null

  /**
   * Reloads the server view after a stale-revision rejection. Keeps the typed
   * error and the failed save state visible, and keeps autosave frozen even if
   * the fresh view still looks like a draft (the same stale revision must not
   * be retried in a loop).
   */
  async function reloadAfterRejection() {
    try {
      const next = await api.chapters.get({ chapterId })
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return
      applyLoadedView(next, true, true)
    } catch (error) {
      if (!mountedRef.current) return
      setActionError((current) =>
        current ?? { title: '重新载入失败', message: errorMessage(error) }
      )
    }
  }

  async function saveDraft(revisionId: string, contentToSave: string) {
    if (savingRef.current || committedRef.current) return
    savingRef.current = true
    setSaveState('保存中')
    setActionError(null)

    try {
      const next = await api.chapters.updateDraft({
        chapterId,
        revisionId,
        content: contentToSave
      })
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return
      if (committedRef.current) return

      viewRef.current = next
      setLoadState({ status: 'ready', view: next })
      setLastSavedContent(contentToSave)
      lastSavedContentRef.current = contentToSave
      applyRevisionAnalysisStatus(next)
      if (next.chapter.status === 'canon') {
        committedRef.current = true
        setFrozen(true)
      }
      // Text equality is the source of truth: a response whose text equals the
      // latest body settles at 已保存; otherwise the newer edit stays dirty and
      // the debounced effect schedules the next write.
      setSaveState(contentRef.current === contentToSave ? '已保存' : '未保存')
    } catch (error) {
      if (!mountedRef.current) return
      if (isStaleRevisionError(error)) {
        committedRef.current = true
        setFrozen(true)
        setSaveState('保存失败')
        setActionError({ title: '自动保存失败', message: errorMessage(error) })
        await reloadAfterRejection()
        return
      }
      if (committedRef.current) return
      setSaveState('保存失败')
      setActionError({ title: '自动保存失败', message: errorMessage(error) })
    } finally {
      savingRef.current = false
    }
  }

  /**
   * Tracks the in-flight autosave so navigation can await it instead of racing
   * a second write. The promise never rejects (saveDraft handles its errors).
   */
  function runSave(revisionId: string, contentToSave: string): Promise<void> {
    const promise = saveDraft(revisionId, contentToSave)
    savingPromiseRef.current = promise
    void promise.finally(() => {
      if (savingPromiseRef.current === promise) {
        savingPromiseRef.current = null
      }
    })
    return promise
  }

  // Debounced autosave: only a non-canon chapter with a draft revision writes,
  // and only when the body differs from the last successful save.
  useEffect(() => {
    const revisionId = revision?.id
    if (!canEdit || !hasDraftRevision || revisionId === undefined) return
    if (committedRef.current || savingRef.current) return
    if (content === lastSavedContent) return

    const contentToSave = content
    const timer = setTimeout(() => {
      if (timerRef.current === timer) timerRef.current = null
      void runSave(revisionId, contentToSave)
    }, AUTOSAVE_DELAY_MS)
    timerRef.current = timer

    return () => {
      clearTimeout(timer)
      if (timerRef.current === timer) timerRef.current = null
    }
  }, [api, canEdit, chapterId, content, hasDraftRevision, lastSavedContent, revision?.id])

  function handleContentChange(event: ChangeEvent<HTMLTextAreaElement>) {
    if (!canEdit) return
    const next = event.target.value
    contentRef.current = next
    setContent(next)
    setActionError(null)
  }

  /**
   * 重新分析 is a save boundary just like 定稿: wait for an in-flight autosave,
   * then flush any remaining dirty body. Only a fully saved draft starts the
   * job; a failed flush leaves the editor editable and the analysis untouched.
   */
  async function handleReanalyze() {
    if (
      startingAnalysis ||
      cancellingAnalysis ||
      analysisJobId !== null ||
      commitInFlightRef.current
    ) {
      return
    }

    const startChapterId = chapterId
    const currentView = viewRef.current
    const currentRevision = currentView !== null ? currentView.revision : null
    if (
      currentView === null ||
      currentView.chapter.status === 'canon' ||
      currentRevision === null ||
      currentRevision.status !== 'draft' ||
      committedRef.current
    ) {
      return
    }

    setStartingAnalysis(true)
    setAnalysisActionError(null)
    setAnalysisJobError(null)
    clearSaveTimer()

    let flushing = false
    try {
      const pendingSave = savingPromiseRef.current
      if (pendingSave !== null) await pendingSave
      if (!mountedRef.current || activeChapterRef.current !== startChapterId) return

      const viewAfterSave = viewRef.current
      const revisionAfterSave = viewAfterSave !== null ? viewAfterSave.revision : null
      if (
        viewAfterSave === null ||
        viewAfterSave.chapter.status === 'canon' ||
        revisionAfterSave === null ||
        revisionAfterSave.status !== 'draft' ||
        committedRef.current
      ) {
        return
      }

      let revisionId = revisionAfterSave.id
      const latest = contentRef.current
      if (latest !== lastSavedContentRef.current) {
        flushing = true
        setSaveState('保存中')
        const updated = await api.chapters.updateDraft({
          chapterId: startChapterId,
          revisionId,
          content: latest
        })
        if (!mountedRef.current || activeChapterRef.current !== startChapterId) return

        viewRef.current = updated
        setLoadState({ status: 'ready', view: updated })
        setLastSavedContent(latest)
        lastSavedContentRef.current = latest
        revisionId = updated.revision?.id ?? revisionId
        applyRevisionAnalysisStatus(updated)

        // An edit landed while the flush was in flight; analyzing now would
        // describe a body the author no longer sees. Keep the draft dirty.
        if (contentRef.current !== latest) {
          setSaveState('未保存')
          setAnalysisActionError({
            title: '无法开始重新分析',
            message: '正文又有新的改动，已保存本次内容；请停笔片刻后再重新分析。'
          })
          return
        }

        setSaveState('已保存')
        flushing = false
      }

      const started = await api.chapters.analyze({
        chapterId: startChapterId,
        revisionId
      })
      if (!mountedRef.current || activeChapterRef.current !== startChapterId) return

      analysisTargetRef.current = { chapterId: startChapterId }
      handledAnalysisJobRef.current = null
      setAnalysisJobId(started.id)
      setAnalysisState((current) => {
        if (current.status === 'ready' && current.analysis !== null) {
          return {
            status: 'ready',
            analysis: { ...current.analysis, status: 'running' }
          }
        }
        if (current.status === 'ready') {
          return {
            status: 'ready',
            analysis: {
              chapterId: startChapterId,
              revisionId,
              status: 'running',
              extractionRunId: null,
              candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 },
              issues: [],
              chapterTime: null
            }
          }
        }
        return current
      })
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== startChapterId) return
      if (isStaleRevisionError(error)) {
        // Same discipline as commit: a rejected revision freezes autosave and
        // reloads the server view instead of retrying the same stale write.
        committedRef.current = true
        setFrozen(true)
        setSaveState('保存失败')
        setAnalysisActionError({ title: '无法重新分析', message: errorMessage(error) })
        await reloadAfterRejection()
        return
      }
      if (flushing) setSaveState('保存失败')
      setAnalysisActionError({ title: '无法重新分析', message: errorMessage(error) })
    } finally {
      if (mountedRef.current && activeChapterRef.current === startChapterId) {
        setStartingAnalysis(false)
      }
    }
  }

  /**
   * Cancels the analysis job. Polling stops before the round-trip, so a late
   * snapshot cannot resurrect the job; only a failed cancel restores it.
   */
  async function handleCancelAnalysis() {
    if (analysisJobId === null || cancellingAnalysis) return

    const cancelledJobId = analysisJobId
    const target = analysisTargetRef.current
    setCancellingAnalysis(true)
    setAnalysisActionError(null)
    setAnalysisJobError(null)
    setAnalysisJobId(null)
    analysisTargetRef.current = null

    try {
      await api.jobs.cancel({ jobId: cancelledJobId })
      if (!mountedRef.current) return
      if (target !== null) await fetchAnalysisFor(target.chapterId)
    } catch (error) {
      if (!mountedRef.current) return
      setAnalysisJobId(cancelledJobId)
      analysisTargetRef.current = target
      setAnalysisActionError({ title: '无法取消分析', message: errorMessage(error) })
    } finally {
      if (mountedRef.current) setCancellingAnalysis(false)
    }
  }

  /**
   * Adopts a fresh draft revision returned by the server (修订本章 or rollback):
   * the editor re-opens on the returned body, the autosave baseline matches it,
   * and the analysis/review inspectors reload for the new revision.
   */
  function adoptNewDraftRevision(next: ChapterView): void {
    const nextContent = next.revision?.content ?? ''
    clearSaveTimer()
    viewRef.current = next
    setLoadState({ status: 'ready', view: next })
    contentRef.current = nextContent
    setContent(nextContent)
    lastSavedContentRef.current = nextContent
    setLastSavedContent(nextContent)
    savingRef.current = false
    setSaveState('已保存')
    setFrozen(false)
    committedRef.current = false
    commitInFlightRef.current = false
    setCommitting(false)
    setActionError(null)
    setImpactPreview({ status: 'idle' })
    setAnalysisAttempt((value) => value + 1)
    setReviewRefreshToken((value) => value + 1)
    setHistoryNotice(null)
  }

  /**
   * Branches a canon chapter into a fresh editable draft revision. The server
   * copies the canon body; adopting its view re-opens the editor, and the
   * analysis/review inspectors reload for the new revision.
   */
  async function handleStartRevision(): Promise<void> {
    if (startRevisionInFlightRef.current) return
    const targetChapterId = chapterId
    startRevisionInFlightRef.current = true
    setStartingRevision(true)
    setActionError(null)

    try {
      const next = await api.chapters.startRevision({ chapterId: targetChapterId })
      if (!mountedRef.current || activeChapterRef.current !== targetChapterId) return
      adoptNewDraftRevision(next)
      refreshHistoryIfLoaded(targetChapterId)
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== targetChapterId) return
      setActionError({ title: '无法开始修订', message: errorMessage(error) })
    } finally {
      if (activeChapterRef.current === targetChapterId) {
        startRevisionInFlightRef.current = false
        if (mountedRef.current) setStartingRevision(false)
      }
    }
  }

  function toggleHistory(): void {
    if (historyOpen) {
      setHistoryOpen(false)
      setRollbackConfirmId(null)
      return
    }
    setHistoryOpen(true)
  }

  function beginRollback(revisionId: string): void {
    if (rollbackBusy) return
    setRollbackConfirmId(revisionId)
  }

  function cancelRollback(): void {
    if (rollbackBusy) return
    setRollbackConfirmId(null)
  }

  /**
   * Stages a rollback draft from a superseded revision of a canon chapter. The
   * returned drafting view replaces the canon view; the revision list reloads
   * for the new draft either explicitly (panel open) or via the revision-change
   * refresh once the adopted view lands.
   */
  async function handleRollback(targetRevisionId: string): Promise<void> {
    if (rollbackInFlightRef.current) return
    const targetChapterId = chapterId
    const currentView = viewRef.current
    if (
      currentView === null ||
      currentView.chapter.id !== targetChapterId ||
      currentView.chapter.status !== 'canon'
    ) {
      return
    }
    const loadedRevisions = historyState.status === 'ready' ? historyState.revisions : null
    const target = loadedRevisions?.find((item) => item.id === targetRevisionId)
    if (target === undefined || target.status !== 'superseded') return

    rollbackInFlightRef.current = true
    setRollbackBusy(true)
    setActionError(null)
    setHistoryNotice(null)

    try {
      const next = await api.chapters.rollback({
        chapterId: targetChapterId,
        revisionId: targetRevisionId
      })
      if (!mountedRef.current || activeChapterRef.current !== targetChapterId) return
      adoptNewDraftRevision(next)
      setRollbackConfirmId(null)
      setHistoryNotice(ROLLBACK_SUCCESS_NOTICE)
      refreshHistoryIfLoaded(targetChapterId)
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== targetChapterId) return
      setActionError({ title: '回滚失败', message: errorMessage(error) })
    } finally {
      if (activeChapterRef.current === targetChapterId) {
        rollbackInFlightRef.current = false
        if (mountedRef.current) setRollbackBusy(false)
      }
    }
  }

  /**
   * Read-only projection of the downstream impacts a revision would cause if
   * committed. Writes nothing and never blocks 定稿; the preview is advisory.
   */
  async function handlePreviewImpact(): Promise<void> {
    if (impactPreview.status === 'loading') return
    const currentView = viewRef.current
    const currentRevision = currentView !== null ? currentView.revision : null
    if (
      currentView === null ||
      currentView.chapter.canonRevisionId === null ||
      currentRevision === null ||
      currentRevision.status !== 'draft'
    ) {
      return
    }

    const targetChapterId = chapterId
    const targetRevisionId = currentRevision.id
    const requestId = previewRequestRef.current + 1
    previewRequestRef.current = requestId
    setImpactPreview({ status: 'loading' })

    try {
      const preview = await api.chapters.previewImpact({
        chapterId: targetChapterId,
        revisionId: targetRevisionId
      })
      if (!mountedRef.current || activeChapterRef.current !== targetChapterId) return
      if (previewRequestRef.current !== requestId) return
      const latestRevision = viewRef.current?.revision ?? null
      if (
        latestRevision === null ||
        latestRevision.id !== targetRevisionId ||
        latestRevision.status !== 'draft'
      ) {
        return
      }
      setImpactPreview({ status: 'ready', preview })
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== targetChapterId) return
      if (previewRequestRef.current !== requestId) return
      setImpactPreview({ status: 'error', message: errorMessage(error) })
    }
  }

  async function saveSummary() {
    const original = viewRef.current
    const draft = original?.revision
    if (summaryDraft === null || !original?.summary || !draft || savingSummary || isDirty) return
    setSavingSummary(true)
    setSummaryError(null)
    try {
      const next = await api.chapters.updateSummary({
        chapterId,
        revisionId: draft.id,
        expectedContent: draft.content,
        expectedSummary: original.summary,
        summary: summaryDraft.trim()
      })
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return
      if (viewRef.current !== original) {
        setSummaryError('章节已变化，请重新核对摘要。')
        return
      }
      viewRef.current = next
      setLoadState({ status: 'ready', view: next })
      setSummaryDraft(null)
      setSaveState('已保存')
    } catch (error) {
      if (activeChapterRef.current === chapterId) setSummaryError(errorMessage(error))
    } finally {
      if (activeChapterRef.current === chapterId) setSavingSummary(false)
    }
  }

  async function handleCommit() {
    if (summaryDraft !== null) return
    const current = viewRef.current
    const currentRevision = current !== null ? current.revision : null
    if (
      current === null ||
      current.chapter.status === 'canon' ||
      currentRevision === null ||
      currentRevision.status !== 'draft' ||
      commitInFlightRef.current
    ) {
      return
    }

    const startChapterId = chapterId
    const contentToCommit = contentRef.current
    // Defense in depth: the disabled button cannot be the only guard. A dirty
    // body can still reach this handler through a same-tick race, so it is
    // flushed first and the server view is re-checked before committing.
    if (contentToCommit.trim().length === 0) return
    const needsFlush = contentToCommit !== lastSavedContentRef.current
    if (!needsFlush && analysisGateReason !== null) return
    let revisionId = currentRevision.id

    clearSaveTimer()
    commitInFlightRef.current = true
    committedRef.current = true
    setCommitting(true)
    setFrozen(true)
    setActionError(null)

    let flushed = false
    try {
      if (needsFlush) {
        flushed = true
        setSaveState('保存中')
        const updated = await api.chapters.updateDraft({
          chapterId,
          revisionId,
          content: contentToCommit
        })
        if (!mountedRef.current || activeChapterRef.current !== startChapterId) return

        viewRef.current = updated
        setLoadState({ status: 'ready', view: updated })
        setLastSavedContent(contentToCommit)
        lastSavedContentRef.current = contentToCommit
        revisionId = updated.revision?.id ?? revisionId
        applyRevisionAnalysisStatus(updated)

        // The flush itself usually marks the analysis stale. Never send a
        // commit the server is guaranteed to reject; surface the stale panel
        // and leave the editor editable instead.
        const postFlushReason = commitGateReason(updated, loadedAnalysis)
        if (postFlushReason !== null) {
          committedRef.current = false
          setFrozen(false)
          setSaveState('已保存')
          setActionError({
            title: '无法定稿',
            message:
              updated.revision?.analysisStatus === 'stale'
                ? '正文已保存，分析已过期；请重新分析后再定稿。'
                : postFlushReason
          })
          return
        }
      }

      const committed = await api.chapters.commit({ chapterId, revisionId })
      if (!mountedRef.current || activeChapterRef.current !== startChapterId) return

      const committedContent = committed.revision?.content ?? contentToCommit
      viewRef.current = committed
      setLoadState({ status: 'ready', view: committed })
      contentRef.current = committedContent
      setContent(committedContent)
      setLastSavedContent(committedContent)
      lastSavedContentRef.current = committedContent
      setSaveState('已保存')
      setFrozen(true)
      committedRef.current = true
      setHistoryNotice(null)
      refreshHistoryIfLoaded(startChapterId)

      // Canon commit resolves the run's candidates (pending → accepted); refresh
      // the analysis panel for counts and the review inspector for candidate
      // statuses/actions, even when the analysis refresh itself fails.
      try {
        const nextAnalysis = await api.chapters.analysis({ chapterId: startChapterId })
        if (!mountedRef.current || activeChapterRef.current !== startChapterId) return
        setAnalysisState({
          status: 'ready',
          analysis: reconcileAnalysisStatus(nextAnalysis)
        })
      } catch {
        // The commit already succeeded; keep the previous panel rather than
        // turning a successful commit into an error.
      }
      if (mountedRef.current && activeChapterRef.current === startChapterId) {
        setReviewRefreshToken((value) => value + 1)
      }
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== startChapterId) return
      if (isStaleRevisionError(error)) {
        committedRef.current = true
        setFrozen(true)
        setSaveState('保存失败')
        setActionError({ title: '无法定稿', message: errorMessage(error) })
        await reloadAfterRejection()
        return
      }
      committedRef.current = false
      setFrozen(false)
      if (flushed) setSaveState('保存失败')
      setActionError({ title: '无法定稿', message: errorMessage(error) })
    } finally {
      if (mountedRef.current && activeChapterRef.current === startChapterId) {
        commitInFlightRef.current = false
        setCommitting(false)
      }
    }
  }

  /** Revision that can still receive autosaves, or null when read-only/frozen. */
  function editableRevisionId(): string | null {
    const view = viewRef.current
    if (view === null || view.chapter.status === 'canon' || committedRef.current) {
      return null
    }
    const currentRevision = view.revision
    return currentRevision !== null && currentRevision.status === 'draft'
      ? currentRevision.id
      : null
  }

  /**
   * 返回工作室 is a save boundary. Dirty editable content is flushed first and
   * only a successful write navigates; a failed flush keeps the page mounted
   * with the typed error and the body editable. Read-only/canon chapters
   * navigate directly, and the navigating guard prevents double navigation.
   */
  async function handleBack(leave = true) {
    if (summaryDraft !== null) {
      if (leave) setSummaryError('请先保存或取消摘要修改。')
      else await saveSummary()
      return
    }
    if (navigatingRef.current || commitInFlightRef.current) return
    clearSaveTimer()

    const pendingSave = savingPromiseRef.current
    if (
      pendingSave === null &&
      (editableRevisionId() === null ||
        contentRef.current === lastSavedContentRef.current)
    ) {
      if (leave) onBack()
      return
    }

    navigatingRef.current = true
    setNavigating(true)
    setActionError(null)

    try {
      // Reuse the in-flight autosave instead of racing a second write.
      if (pendingSave !== null) await pendingSave
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return

      const latest = contentRef.current
      const revisionId = editableRevisionId()
      if (revisionId === null || latest === lastSavedContentRef.current) {
        if (leave) onBack()
        return
      }

      setSaveState('保存中')
      const updated = await api.chapters.updateDraft({
        chapterId,
        revisionId,
        content: latest
      })
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return

      viewRef.current = updated
      setLoadState({ status: 'ready', view: updated })
      setLastSavedContent(latest)
      lastSavedContentRef.current = latest
      applyRevisionAnalysisStatus(updated)
      if (updated.chapter.status === 'canon') {
        committedRef.current = true
        setFrozen(true)
      }

      // An edit that landed while the final write was in flight is still
      // unsaved; stay and let the debounce persist it.
      if (contentRef.current !== latest) {
        setSaveState('未保存')
        return
      }

      setSaveState('已保存')
      if (leave) onBack()
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return
      setSaveState('保存失败')
      setActionError({ title: '自动保存失败', message: errorMessage(error) })
    } finally {
      if (mountedRef.current && activeChapterRef.current === chapterId) {
        navigatingRef.current = false
        setNavigating(false)
      }
    }
  }

  useEffect(() => {
    function beforeUnload(event: BeforeUnloadEvent) {
      if (summaryDraft !== null) {
        event.preventDefault()
        event.returnValue = false
        setSummaryError('请先保存或取消摘要修改。')
        return
      }
      const revisionId = editableRevisionId()
      const latest = contentRef.current
      if (!revisionId || (!savingRef.current && latest === lastSavedContentRef.current)) return
      try {
        if (api.saveBeforeUnload?.({ chapterId, revisionId, content: latest })) return
      } catch {
        // A lost IPC connection must not silently discard the last edit.
      }
      event.preventDefault()
      event.returnValue = false
      setSaveState('保存失败')
      setActionError({ title: '关闭前保存失败', message: '请保留窗口并重试保存，或先复制正文。' })
    }
    function saveShortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        if (!event.repeat && editableRevisionId()) void handleBack(false)
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('keydown', saveShortcut)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('keydown', saveShortcut)
    }
  }, [api, chapterId, summaryDraft, savingSummary])

  const editorHint = summaryDraft !== null
    ? '正在修改摘要。保存或取消后可继续编辑正文。'
    : committing
    ? '正在定稿，请稍候…'
    : isCanon
      ? '本章已定稿，只能阅读。'
      : frozen
        ? '本章版本已变化，自动保存已停止；请返回工作室重新打开。'
        : !hasDraftRevision
          ? '当前版本不是草稿，只能阅读。'
          : count === 0
            ? '正文为空，不能定稿；先写一点正文。'
            : '停笔 600 毫秒后自动保存，也可按 Ctrl+S 或 ⌘S 保存。修改后请重新分析，更新摘要和事实再定稿。'

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="手稿编辑器"
          actions={
            <>
              <Button
                variant="ghost"
                disabled={navigating}
                onClick={() => {
                  void handleBack()
                }}
              >
                返回工作室
              </Button>
              {readyView !== null ? (
                <Button
                  aria-expanded={historyOpen}
                  aria-controls={historyPanelId}
                  onClick={toggleHistory}
                >
                  版本历史
                </Button>
              ) : null}
              {showStartRevision ? (
                <Button
                  variant="primary"
                  disabled={startingRevision || navigating}
                  onClick={() => {
                    void handleStartRevision()
                  }}
                >
                  修订本章
                </Button>
              ) : null}
              {showPreviewImpact ? (
                <Button
                  disabled={impactPreview.status === 'loading'}
                  onClick={() => {
                    void handlePreviewImpact()
                  }}
                >
                  预览影响
                </Button>
              ) : null}
              {showCommit ? (
                <Button
                  variant="primary"
                  onClick={() => {
                    void handleCommit()
                  }}
                  disabled={commitDisabled}
                >
                  定稿
                </Button>
              ) : null}
            </>
          }
        />
      }
      statusbar={
        <Statusbar>
          {chapter !== null ? (
            <>
              第 {chapter.order} 章 · {formatWordCount(count)} ·{' '}
              <span className="editor-save-state" aria-live="polite">
                {visibleSaveState}
              </span>
            </>
          ) : (
            '手稿编辑器 · 数据在本机'
          )}
        </Statusbar>
      }
    >
      {loadState.status === 'loading' ? (
        <section className="editor-loading" aria-busy="true" data-testid="chapter-loading">
          <p role="status">正在载入章节…</p>
        </section>
      ) : null}

      {loadState.status === 'error' ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>章节载入失败</strong>
            <p>{loadState.message}</p>
          </div>
          <Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>
        </div>
      ) : null}

      {readyView !== null && chapter !== null ? (
        <div className="editor-page">
          <header className="editor-head">
            <div>
              <p className="eyebrow">手稿编辑器</p>
              <h1 className="editor-title">{chapter.title}</h1>
              <div className="editor-meta">
                <Badge tone={STATUS_TONES[chapter.status]}>
                  {STATUS_LABELS[chapter.status]}
                </Badge>
                <span>第 {chapter.order} 章</span>
                {chapter.targetWordCount !== null ? (
                  <span>目标 {formatWordCount(chapter.targetWordCount)}</span>
                ) : null}
              </div>
              {showCommit && analysisGateReason !== null ? (
                <p className="editor-commit-gate" role="status">
                  <span className="editor-commit-gate-label">定稿已禁用</span>
                  <span>{analysisGateReason}</span>
                </p>
              ) : null}
            </div>
          </header>

          {actionError !== null ? (
            <div className="alert alert-danger" role="alert">
              <div className="alert-body">
                <strong>{actionError.title}</strong>
                <p>{actionError.message}</p>
              </div>
              <div className="alert-actions">
                <Button
                  variant="ghost"
                  disabled={navigating}
                  onClick={() => {
                    void handleBack()
                  }}
                >
                  返回工作室
                </Button>
              </div>
            </div>
          ) : null}

          {historyNotice !== null ? (
            <div className="editor-notice" role="status">
              {historyNotice}
            </div>
          ) : null}

          {historyOpen ? (
            <section
              id={historyPanelId}
              className="editor-history"
              aria-labelledby={historyHeadingId}
              data-testid="chapter-history"
            >
              <div className="editor-history-head">
                <h2 id={historyHeadingId} className="editor-section-title">
                  版本历史
                </h2>
              </div>

              {chapter.status !== 'canon' ? (
                <p className="editor-history-hint" role="status">
                  {ROLLBACK_DISABLED_HINT}
                </p>
              ) : null}

              {historyState.status === 'idle' || historyState.status === 'loading' ? (
                <p className="editor-hint" role="status">
                  正在载入版本历史…
                </p>
              ) : null}

              {historyState.status === 'error' ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>版本历史载入失败</strong>
                    <p>{historyState.message}</p>
                  </div>
                  <Button
                    onClick={() => {
                      void loadRevisions(chapterId)
                    }}
                  >
                    重试
                  </Button>
                </div>
              ) : null}

              {historyState.status === 'ready' ? (
                historyState.revisions.length === 0 ? (
                  <p className="editor-hint">还没有版本记录。</p>
                ) : (
                  <ol className="editor-history-list">
                    {historyState.revisions.map((item) => {
                      const isCurrent = item.id === currentRevisionId
                      const isConfirming = rollbackConfirmId === item.id
                      const rollbackDisabled = !isCanon || rollbackBusy
                      const model =
                        item.model !== null && item.model.trim().length > 0 ? item.model : null
                      // Diffs compare the current saved revision (old side) to
                      // the selected historical revision (new side).
                      const currentContent = revision !== null ? revision.content : null
                      const canDiff = !isCurrent && currentContent !== null
                      const diffOpen = canDiff && diffRevisionId === item.id
                      const diff =
                        diffOpen && currentContent !== null
                          ? diffLines(currentContent, item.content)
                          : []
                      const addedCount = diff.filter((line) => line.kind === 'added').length
                      const removedCount = diff.filter((line) => line.kind === 'removed').length
                      const hasDiffChanges = addedCount > 0 || removedCount > 0
                      return (
                        <li
                          key={item.id}
                          className="editor-history-item"
                          data-current={isCurrent ? 'true' : undefined}
                        >
                          <div className="editor-history-item-head">
                            <strong className="editor-history-item-no">
                              第 {item.revisionNo} 版
                            </strong>
                            <Badge tone={REVISION_STATUS_TONES[item.status]}>
                              {REVISION_STATUS_LABELS[item.status]}
                            </Badge>
                            {isCurrent ? <Badge tone="info">当前版本</Badge> : null}
                          </div>

                          <p className="editor-history-item-meta">
                            <span className="editor-history-item-source">
                              {REVISION_SOURCE_LABELS[item.source]}
                            </span>
                            {model !== null ? (
                              <span className="editor-history-item-model">{model}</span>
                            ) : null}
                            <span>{`${item.wordCount} 字`}</span>
                            <span>{`创建于 ${formatCreatedAt(item.createdAt)}`}</span>
                          </p>

                          {item.status === 'superseded' ? (
                            isConfirming ? (
                              <div className="editor-history-confirm">
                                <span>确认回滚到此版本并创建回滚草稿？</span>
                                <div className="editor-history-actions">
                                  <Button
                                    size="sm"
                                    disabled={rollbackBusy}
                                    onClick={() => {
                                      void handleRollback(item.id)
                                    }}
                                  >
                                    确认回滚
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={rollbackBusy}
                                    onClick={cancelRollback}
                                  >
                                    取消
                                  </Button>
                                  {rollbackBusy ? (
                                    <span className="editor-history-busy" role="status">
                                      正在回滚…
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            ) : (
                              <div className="editor-history-actions">
                                <Button
                                  size="sm"
                                  disabled={rollbackDisabled}
                                  onClick={() => beginRollback(item.id)}
                                >
                                  回滚到此版本
                                </Button>
                              </div>
                            )
                          ) : null}

                          {canDiff ? (
                            <div className="editor-history-actions">
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={rollbackBusy}
                                aria-expanded={diffOpen}
                                onClick={() => setDiffRevisionId(diffOpen ? null : item.id)}
                              >
                                {diffOpen ? '收起差异' : '查看差异'}
                              </Button>
                            </div>
                          ) : null}

                          {diffOpen ? (
                            <div
                              className="editor-history-diff"
                              role="region"
                              aria-label={`版本差异：第 ${item.revisionNo} 版`}
                            >
                              <p className="editor-history-diff-title">
                                {`版本差异（当前版本 → 第 ${item.revisionNo} 版）`}
                              </p>
                              <p className="editor-history-diff-summary">
                                {`+${addedCount} 行 / -${removedCount} 行`}
                              </p>
                              {hasDiffChanges ? (
                                <ul className="editor-history-diff-lines" aria-label="差异行">
                                  {diff.map((line, index) => (
                                    <li
                                      key={`${line.kind}-${index}`}
                                      className={`editor-history-diff-line editor-history-diff-${line.kind}`}
                                    >
                                      <span className="editor-history-diff-sign">
                                        {DIFF_SIGNS[line.kind]}
                                      </span>
                                      <span className="editor-history-diff-text">
                                        {line.text.length > 0 ? line.text : ' '}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="editor-history-diff-empty">两个版本内容相同。</p>
                              )}
                            </div>
                          ) : null}
                        </li>
                      )
                    })}
                  </ol>
                )
              ) : null}
            </section>
          ) : null}

          {readyView.revision === null ? (
            <EmptyState
              title="本章还没有草稿"
              description="先在章节工作室生成本章草稿，再回来编辑。"
              action={
                <Button
                  onClick={() => {
                    void handleBack()
                  }}
                >
                  返回工作室
                </Button>
              }
            />
          ) : (
            <div className="editor-layout">
              <div className="editor-column">
                <section className="editor-body">
                  <div className="editor-body-head">
                    <label className="editor-label" htmlFor={contentId}>
                      正文
                    </label>
                    <span className="editor-count" aria-live="polite">
                      字数 {count}
                    </span>
                  </div>
                  <textarea
                    id={contentId}
                    className="editor-textarea"
                    value={content}
                    readOnly={readOnly || summaryDraft !== null}
                    rows={18}
                    placeholder={canEdit ? '从这里开始写这一章的正文……' : undefined}
                    onChange={handleContentChange}
                  />
                  <p className="editor-hint">{editorHint}</p>
                </section>

                {summary !== null ? (
                  <section className="editor-summary" aria-labelledby={summaryHeadingId}>
                    <h2 id={summaryHeadingId} className="editor-section-title">
                      本章摘要
                    </h2>
                    {summaryDraft === null ? (
                      <>
                        <p className="editor-summary-text">{summary}</p>
                        {canEdit && !isDirty && !committing && !analysisBusy &&
                          revision?.analysisStatus === 'ready' && saveState !== '保存中' ? (
                          <Button size="sm" onClick={() => {
                            setSummaryError(null)
                            setSummaryDraft(summary)
                          }}>修改摘要</Button>
                        ) : null}
                      </>
                    ) : (
                      <div className="summary-correction">
                        <textarea
                          aria-label="修订摘要"
                          rows={5}
                          maxLength={4000}
                          value={summaryDraft}
                          disabled={savingSummary}
                          onChange={(event) => setSummaryDraft(event.target.value)}
                        />
                        <p className="editor-hint">定稿后将用于后续章节。只改摘要不会调用 AI。</p>
                        {summaryError ? <p role="alert">{summaryError}</p> : null}
                        <div>
                          <Button size="sm" variant="primary" disabled={savingSummary || !summaryDraft.trim() || summaryDraft.length > 4000}
                            onClick={() => void saveSummary()}>保存摘要</Button>
                          <Button size="sm" disabled={savingSummary} onClick={() => setSummaryDraft(null)}>取消修改</Button>
                        </div>
                      </div>
                    )}
                  </section>
                ) : null}
              </div>

              <aside className="editor-aside">
                <ChapterAnalysisPanel
                  analysis={loadedAnalysis}
                  analysisError={
                    loadedAnalysis !== null && loadedAnalysis.status === 'error'
                      ? revision?.analysisError ?? null
                      : null
                  }
                  loading={analysisState.status === 'loading'}
                  error={analysisState.status === 'error' ? analysisState.message : null}
                  onRetry={() => setAnalysisAttempt((value) => value + 1)}
                  showReanalyze={showReanalyze}
                  reanalyzeDisabled={startingAnalysis}
                  reanalyzeBusy={startingAnalysis}
                  onReanalyze={() => {
                    void handleReanalyze()
                  }}
                />

                {impactPreview.status !== 'idle' ? (
                  <section className="impact-preview" aria-labelledby={previewHeadingId}>
                    <h2 id={previewHeadingId} className="editor-section-title">
                      影响预览
                    </h2>

                    {impactPreview.status === 'loading' ? (
                      <p className="editor-hint" role="status">
                        正在预览影响…
                      </p>
                    ) : null}

                    {impactPreview.status === 'error' ? (
                      <div className="alert alert-danger" role="alert">
                        <div className="alert-body">
                          <strong>影响预览失败</strong>
                          <p>{impactPreview.message}</p>
                        </div>
                      </div>
                    ) : null}

                    {impactPreview.status === 'ready' ? (
                      <>
                        {impactPreview.preview.summary.trim().length > 0 ? (
                          <p className="impact-preview-summary">
                            {impactPreview.preview.summary}
                          </p>
                        ) : null}
                        {impactPreview.preview.items.length === 0 ? (
                          <p className="editor-hint">未发现受影响的下游章节。</p>
                        ) : (
                          <ul className="impact-preview-list">
                            {impactPreview.preview.items.map((item, index) => (
                              <li
                                key={`${item.targetChapterId}-${index}`}
                                className="impact-preview-item"
                                data-severity={item.severity}
                              >
                                <div className="impact-preview-item-head">
                                  <Badge tone={IMPACT_SEVERITY_TONES[item.severity]}>
                                    {IMPACT_SEVERITY_LABELS[item.severity]}
                                  </Badge>
                                  <strong className="impact-preview-target">
                                    第 {item.targetChapterOrder} 章 ·{' '}
                                    {item.targetChapterTitle}
                                  </strong>
                                </div>
                                <p className="impact-preview-reason">原因：{item.reason}</p>
                                {item.suggestedFix.trim().length > 0 ? (
                                  <p className="impact-preview-fix">
                                    建议：{item.suggestedFix}
                                  </p>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    ) : null}
                  </section>
                ) : null}

                <ChapterReviewPanel
                  api={api}
                  chapterId={chapterId}
                  revisionId={revision?.id ?? null}
                  chapterStatus={chapter.status}
                  refreshToken={reviewRefreshToken}
                  onChanged={() => setAnalysisAttempt((value) => value + 1)}
                />

                {analysisActionError !== null ? (
                  <div className="alert alert-danger" role="alert">
                    <div className="alert-body">
                      <strong>{analysisActionError.title}</strong>
                      <p>{analysisActionError.message}</p>
                    </div>
                  </div>
                ) : null}

                {analysisJobError !== null ? (
                  <div className="alert alert-danger" role="alert">
                    <div className="alert-body">
                      <strong>重新分析失败</strong>
                      <p>{analysisJobError}</p>
                    </div>
                  </div>
                ) : null}

                {analysisPollError !== null ? (
                  <div className="alert alert-danger" role="alert">
                    <div className="alert-body">
                      <strong>分析状态读取失败</strong>
                      <p>{analysisPollError}</p>
                    </div>
                    <div className="alert-actions">
                      <Button size="sm" onClick={refreshAnalysisJob} disabled={cancellingAnalysis}>
                        重新查询状态
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={cancellingAnalysis}
                        onClick={() => {
                          void handleCancelAnalysis()
                        }}
                      >
                        取消分析
                      </Button>
                    </div>
                  </div>
                ) : null}

                {analysisJobRunning && analysisPollError === null ? (
                  <GenerationProgress
                    title={analysisJobId === generationJobId ? '正文已保存，正在分析，可继续编辑' : '正在重新分析本章'}
                    description="AI 会重新抽取本章事实，然后运行 L0 校验。"
                    progress={analysisJob?.progress ?? 0}
                    status={analysisJob?.status}
                    cancelLabel="取消分析"
                    cancelling={cancellingAnalysis}
                    onCancel={() => {
                      void handleCancelAnalysis()
                    }}
                  />
                ) : null}

                <section className="editor-plan" aria-labelledby={planHeadingId}>
                  <h2 id={planHeadingId} className="editor-section-title">
                    本章计划
                  </h2>
                  <h3 className="editor-plan-title">{readyView.plan.title}</h3>
                  {planSummary !== null ? (
                    <p className="editor-plan-summary">{planSummary}</p>
                  ) : null}
                  {beats.length > 0 ? (
                    <>
                      <h4 className="editor-plan-beats-title">节拍</h4>
                      <ul className="editor-beats">
                        {beats.map((beat, index) => (
                          <li key={`${beat}-${index}`}>{beat}</li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <p className="editor-hint">这一章还没有批准节拍。</p>
                  )}
                </section>
              </aside>
            </div>
          )}
        </div>
      ) : null}
    </AppShell>
  )
}
