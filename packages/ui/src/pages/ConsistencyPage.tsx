import type {
  ChangeSetScope,
  ChangeSetStatus,
  ChangeSetView,
  ConsistencyOverview,
  ExportFormat,
  ExportResultView,
  ImpactEvidenceType,
  ImpactItemView,
  ImpactSeverity,
  ImpactStatus,
  JobStatus,
  PdfOrientation,
  PdfPaper,
  StaleChapterView
} from '@novel-studio/core'
import { IMPACT_SEVERITIES } from '@novel-studio/core'
import { useEffect, useId, useRef, useState } from 'react'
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

export interface ConsistencyPageProps {
  api: UiApi
  onBack: () => void
  onOpenChapter: (chapterId: string) => void
}

type OverviewState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; overview: ConsistencyOverview }

interface RepairJobState {
  jobId: string
  itemId: string
  chapterId: string | null
}

interface ResolveFormState {
  itemId: string
  action: 'dismiss' | 'exception'
  reason: string
  blank: boolean
}

const SEVERITY_LABELS: Record<ImpactSeverity, string> = {
  blocker: '硬冲突',
  high: '高',
  medium: '中',
  low: '低'
}

const SEVERITY_TONES: Record<ImpactSeverity, BadgeTone> = {
  blocker: 'danger',
  high: 'warn',
  medium: 'neutral',
  low: 'neutral'
}

const SEVERITY_SUMMARY_LABELS: Record<ImpactSeverity, string> = {
  blocker: '硬冲突 blocker',
  high: '高 high',
  medium: '中 medium',
  low: '低 low'
}

const IMPACT_STATUS_LABELS: Record<ImpactStatus, string> = {
  pending: '待处理',
  applied: '已应用',
  dismissed: '已驳回',
  exception: '已例外'
}

const IMPACT_STATUS_TONES: Record<ImpactStatus, BadgeTone> = {
  pending: 'warn',
  applied: 'ok',
  dismissed: 'neutral',
  exception: 'info'
}

const EVIDENCE_TYPE_LABELS: Record<ImpactEvidenceType, string> = {
  fact: '事实',
  chapter: '章节',
  quote: '引文'
}

const CHANGE_SET_SCOPE_LABELS: Record<ChangeSetScope, string> = {
  chapter: '章节修订',
  fact: '事实修正',
  bible: '故事设定',
  plan: '规划',
  anchor: '锚点'
}

const CHANGE_SET_STATUS_LABELS: Record<ChangeSetStatus, string> = {
  draft: '草稿',
  analyzing: '分析中',
  ready: '就绪',
  applying: '应用中',
  applied: '已应用',
  dismissed: '已忽略'
}

const CHANGE_SET_STATUS_TONES: Record<ChangeSetStatus, BadgeTone> = {
  draft: 'neutral',
  analyzing: 'info',
  ready: 'warn',
  applying: 'info',
  applied: 'ok',
  dismissed: 'neutral'
}

const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = {
  markdown: 'Markdown',
  json: 'JSON',
  docx: 'DOCX',
  epub: 'ePub',
  pdf: 'PDF'
}

type ExportableFormat = 'markdown' | 'json' | 'docx' | 'epub' | 'pdf'

const EXPORT_STATUS_LABELS: Record<ExportResultView['status'], string> = {
  done: '已完成'
}

const EXPORT_BLOCKED_COPY = '存在未处理的高严重度影响项，暂不能导出。'
const PDF_LAYOUT_INVALID_COPY =
  'PDF 版式无效：请检查正文字号（10–18）、左右页边距（40–100）与上下页边距（40–120）'

interface ParsedPdfLayout {
  paper: PdfPaper
  orientation: PdfOrientation
  bodyFontSize: number
  marginX: number
  marginY: number
}

function parsePdfLayoutInteger(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) {
    return null
  }
  const value = Number.parseInt(trimmed, 10)
  return value >= min && value <= max ? value : null
}

function parsePdfLayoutInput(
  paper: PdfPaper,
  orientation: PdfOrientation,
  bodyFontSize: string,
  marginX: string,
  marginY: string
): ParsedPdfLayout | null {
  const size = parsePdfLayoutInteger(bodyFontSize, 10, 18)
  const horizontal = parsePdfLayoutInteger(marginX, 40, 100)
  const vertical = parsePdfLayoutInteger(marginY, 40, 120)
  if (size === null || horizontal === null || vertical === null) {
    return null
  }
  return { paper, orientation, bodyFontSize: size, marginX: horizontal, marginY: vertical }
}

const REPAIR_LIVE_STATUSES: ReadonlySet<JobStatus> = new Set(['queued', 'running', 'paused'])

const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  queued: '排队中',
  running: '进行中',
  paused: '已暂停',
  done: '已完成',
  error: '失败',
  cancelled: '已取消'
}

/** Extracts the repaired chapter id from the job output, falling back on malformed or missing JSON. */
function parseRepairChapterId(
  outputJson: string | undefined,
  fallback: string | null
): string | null {
  if (outputJson !== undefined) {
    try {
      const parsed: unknown = JSON.parse(outputJson)
      if (parsed !== null && typeof parsed === 'object') {
        const chapterId = (parsed as { chapterId?: unknown }).chapterId
        if (typeof chapterId === 'string' && chapterId.trim().length > 0) return chapterId
      }
    } catch {
      // Malformed job output falls back to the target chapter.
    }
  }
  return fallback
}

/** Uses the stale chapter order when available; otherwise falls back to the view's title or id. */
function targetChapterLabel(
  item: ImpactItemView,
  staleChapters: readonly StaleChapterView[]
): string {
  const title =
    item.targetChapterTitle !== null && item.targetChapterTitle.trim().length > 0
      ? item.targetChapterTitle
      : null
  if (item.targetChapterId !== null) {
    const stale = staleChapters.find((chapter) => chapter.chapterId === item.targetChapterId)
    if (title !== null) {
      return stale !== undefined ? `第 ${stale.order} 章 · ${title}` : title
    }
    if (stale !== undefined) return `第 ${stale.order} 章 · ${stale.title}`
    return item.targetChapterId
  }
  if (title !== null) return title
  return item.targetId
}

function formatTime(iso: string | null): string {
  return iso !== null && iso.trim().length > 0 ? formatLastOpened(iso) : '未知时间'
}

/** Newest change sets first; invalid timestamps keep their original relative order. */
function sortChangeSets(changeSets: readonly ChangeSetView[]): ChangeSetView[] {
  return [...changeSets].sort((a, b) => {
    const left = Date.parse(a.createdAt)
    const right = Date.parse(b.createdAt)
    if (Number.isNaN(left) || Number.isNaN(right)) return 0
    return right - left
  })
}

/**
 * P12 consistency and impact page: project-level consistency debt with stale
 * chapters, impact items, and revision history.
 *
 * Impact items can be resolved inline (dismiss or exception with a reason), or
 * used to generate a repair draft job for a canon target chapter. A repair job
 * only creates a draft; completion reloads the overview and opens the target
 * chapter. Resolving an item adopts the server-returned overview as state.
 */
export function ConsistencyPage({ api, onBack, onOpenChapter }: ConsistencyPageProps) {
  const [overviewState, setOverviewState] = useState<OverviewState>({ status: 'loading' })
  const [overviewAttempt, setOverviewAttempt] = useState(0)
  const [exporting, setExporting] = useState<ExportableFormat | null>(null)
  const [exportResult, setExportResult] = useState<ExportResultView | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [pdfPaper, setPdfPaper] = useState<PdfPaper>('A4')
  const [pdfOrientation, setPdfOrientation] = useState<PdfOrientation>('portrait')
  const [pdfBodyFontSize, setPdfBodyFontSize] = useState('12')
  const [pdfMarginX, setPdfMarginX] = useState('64')
  const [pdfMarginY, setPdfMarginY] = useState('72')
  const [pdfLayoutSaving, setPdfLayoutSaving] = useState(false)
  const [pdfLayoutNotice, setPdfLayoutNotice] = useState<string | null>(null)
  const [pdfLayoutError, setPdfLayoutError] = useState<string | null>(null)
  const [resolveForm, setResolveForm] = useState<ResolveFormState | null>(null)
  const [resolvingItemId, setResolvingItemId] = useState<string | null>(null)
  const [resolveError, setResolveError] = useState<string | null>(null)
  const [repair, setRepair] = useState<RepairJobState | null>(null)
  const [repairStartingItemId, setRepairStartingItemId] = useState<string | null>(null)
  const [repairStartError, setRepairStartError] = useState<string | null>(null)
  const [repairJobError, setRepairJobError] = useState<string | null>(null)
  const [repairCancelled, setRepairCancelled] = useState(false)
  const handledRepairJobRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const idPrefix = useId()
  const staleHeadingId = useId()
  const impactsHeadingId = useId()
  const changesHeadingId = useId()
  const exportHeadingId = useId()
  const pdfBodyFontSizeId = useId()
  const pdfMarginXId = useId()
  const pdfMarginYId = useId()
  const pdfPaperId = useId()
  const pdfOrientationId = useId()

  useEffect(() => {
    let active = true
    api.exports
      .getPdfLayout()
      .then((layout) => {
        if (!active) return
        setPdfPaper(layout.paper === 'A5' ? 'A5' : 'A4')
        setPdfOrientation(layout.orientation === 'landscape' ? 'landscape' : 'portrait')
        setPdfBodyFontSize(String(layout.bodyFontSize))
        setPdfMarginX(String(layout.marginX))
        setPdfMarginY(String(layout.marginY))
      })
      .catch(() => {
        // A missing preference keeps the default layout inputs.
      })
    return () => {
      active = false
    }
  }, [api])

  const {
    job: repairJob,
    error: repairPollError,
    refresh: refreshRepairJob
  } = useJob(repair?.jobId ?? null, api)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let active = true
    setOverviewState({ status: 'loading' })
    api.consistency
      .overview()
      .then((overview) => {
        if (!active) return
        setOverviewState({ status: 'ready', overview })
      })
      .catch((error: unknown) => {
        if (!active) return
        setOverviewState({ status: 'error', message: errorMessage(error) })
      })
    return () => {
      active = false
    }
  }, [api, overviewAttempt])

  // Terminal repair jobs are handled once per job snapshot. Completion reloads
  // the overview and navigates to the repaired (or target) chapter; a job error
  // or cancellation clears the live job so the author can try again.
  useEffect(() => {
    if (repair === null || repairJob === null) return
    if (repairJob.id !== repair.jobId) return
    const key = `${repairJob.id}:${repairJob.status}`
    if (handledRepairJobRef.current === key) return

    if (repairJob.status === 'done') {
      handledRepairJobRef.current = key
      const targetChapterId = parseRepairChapterId(repairJob.outputJson, repair.chapterId)
      setRepair(null)
      setRepairCancelled(false)
      setRepairJobError(null)
      void api.consistency
        .overview()
        .then((overview) => {
          if (!mountedRef.current) return
          setOverviewState({ status: 'ready', overview })
        })
        .catch(() => {
          // Keep the current overview if the post-repair refresh fails.
        })
      if (targetChapterId !== null) onOpenChapter(targetChapterId)
      return
    }

    if (repairJob.status === 'error') {
      handledRepairJobRef.current = key
      const raw = repairJob.error
      const message =
        raw !== undefined && raw.trim().length > 0 ? raw : '生成修复草稿失败，请重试。'
      setRepair(null)
      setRepairJobError(message)
      return
    }

    if (repairJob.status === 'cancelled') {
      handledRepairJobRef.current = key
      setRepair(null)
      setRepairCancelled(true)
    }
  }, [api, repair, repairJob, onOpenChapter])

  const overview = overviewState.status === 'ready' ? overviewState.overview : null
  const staleChapters = overview?.staleChapters ?? []
  const impactItems = overview?.impactItems ?? []
  const sortedChangeSets = overview !== null ? sortChangeSets(overview.changeSets) : []
  const pendingCounts: Record<ImpactSeverity, number> = {
    blocker: 0,
    high: 0,
    medium: 0,
    low: 0
  }
  for (const item of impactItems) {
    if (item.status === 'pending') pendingCounts[item.severity] += 1
  }
  const hasPendingBlocker = impactItems.some(
    (item) => item.status === 'pending' && item.severity === 'blocker'
  )
  const allEmpty =
    overview !== null &&
    staleChapters.length === 0 &&
    impactItems.length === 0 &&
    overview.changeSets.length === 0
  const repairLive =
    repair !== null && (repairJob === null || REPAIR_LIVE_STATUSES.has(repairJob.status))
  const repairPercent =
    repairJob === null ? 0 : Math.round(Math.min(1, Math.max(0, repairJob.progress)) * 100)
  const repairStatusLabel = repairJob === null ? '正在启动' : JOB_STATUS_LABELS[repairJob.status]
  const repairBusy = repairStartingItemId !== null || repair !== null
  const hasAlerts =
    repairPollError !== null ||
    repairJobError !== null ||
    repairStartError !== null ||
    resolveError !== null ||
    repairCancelled

  function beginResolve(itemId: string, action: 'dismiss' | 'exception') {
    if (resolvingItemId !== null) return
    setResolveForm({ itemId, action, reason: '', blank: false })
    setResolveError(null)
  }

  function cancelResolve() {
    if (resolvingItemId !== null) return
    setResolveForm(null)
    setResolveError(null)
  }

  function updateResolveReason(reason: string) {
    setResolveForm((current) => (current === null ? null : { ...current, reason, blank: false }))
    setResolveError(null)
  }

  async function handleConfirmResolve() {
    if (resolveForm === null || resolvingItemId !== null) return
    const reason = resolveForm.reason.trim()
    if (reason.length === 0) {
      setResolveForm({ ...resolveForm, blank: true })
      return
    }

    const target = { itemId: resolveForm.itemId, action: resolveForm.action }
    setResolvingItemId(target.itemId)
    setResolveError(null)
    setResolveForm((current) => (current === null ? null : { ...current, blank: false }))

    try {
      const nextOverview = await api.impacts.resolve({
        impactItemId: target.itemId,
        action: target.action,
        reason
      })
      if (!mountedRef.current) return
      setOverviewState({ status: 'ready', overview: nextOverview })
      setResolveForm(null)
    } catch (error) {
      if (!mountedRef.current) return
      setResolveError(errorMessage(error))
    } finally {
      if (mountedRef.current) setResolvingItemId(null)
    }
  }

  async function handleStartRepair(item: ImpactItemView) {
    if (repairStartingItemId !== null || repair !== null) return
    if (item.targetChapterId === null) return
    const chapterId = item.targetChapterId

    setRepairStartingItemId(item.id)
    setRepairStartError(null)
    setRepairJobError(null)
    setRepairCancelled(false)
    setResolveError(null)
    handledRepairJobRef.current = null

    try {
      const job = await api.impacts.generateRepair({ impactItemId: item.id })
      if (!mountedRef.current) return
      setRepair({ jobId: job.id, itemId: item.id, chapterId })
    } catch (error) {
      if (!mountedRef.current) return
      setRepairStartError(errorMessage(error))
    } finally {
      if (mountedRef.current) setRepairStartingItemId(null)
    }
  }

  async function handleSavePdfLayout() {
    if (pdfLayoutSaving) return
    setPdfLayoutNotice(null)
    setPdfLayoutError(null)
    const parsed = parsePdfLayoutInput(
      pdfPaper,
      pdfOrientation,
      pdfBodyFontSize,
      pdfMarginX,
      pdfMarginY
    )
    if (parsed === null) {
      setPdfLayoutError(PDF_LAYOUT_INVALID_COPY)
      return
    }
    setPdfLayoutSaving(true)
    try {
      const saved = await api.exports.setPdfLayout(parsed)
      setPdfPaper(saved.paper === 'A5' ? 'A5' : 'A4')
      setPdfOrientation(saved.orientation === 'landscape' ? 'landscape' : 'portrait')
      setPdfBodyFontSize(String(saved.bodyFontSize))
      setPdfMarginX(String(saved.marginX))
      setPdfMarginY(String(saved.marginY))
      setPdfLayoutNotice('默认版式已保存')
    } catch (error) {
      setPdfLayoutError(errorMessage(error))
    } finally {
      setPdfLayoutSaving(false)
    }
  }

  function handleResetPdfLayout() {
    setPdfPaper('A4')
    setPdfOrientation('portrait')
    setPdfBodyFontSize('12')
    setPdfMarginX('64')
    setPdfMarginY('72')
    setExportError(null)
    setPdfLayoutNotice(null)
    setPdfLayoutError(null)
  }

  async function handleExport(format: ExportableFormat) {
    if (exporting !== null) return
    if (impactItems.some((item) => item.status === 'pending' && item.severity === 'blocker')) {
      return
    }

    let pdfLayout: ParsedPdfLayout | undefined
    if (format === 'pdf') {
      const parsed = parsePdfLayoutInput(
        pdfPaper,
        pdfOrientation,
        pdfBodyFontSize,
        pdfMarginX,
        pdfMarginY
      )
      if (parsed === null) {
        setExportResult(null)
        setExportError(PDF_LAYOUT_INVALID_COPY)
        return
      }
      pdfLayout = parsed
    }

    setExporting(format)
    setExportError(null)
    setExportResult(null)
    try {
      const result = await api.exports.snapshot(
        pdfLayout === undefined ? { format } : { format, pdfLayout }
      )
      if (!mountedRef.current) return
      setExportResult(result)
    } catch (error) {
      if (!mountedRef.current) return
      setExportError(errorMessage(error))
    } finally {
      if (mountedRef.current) setExporting(null)
    }
  }

  function renderPendingActions(item: ImpactItemView) {
    if (item.status !== 'pending') return null
    const form = resolveForm?.itemId === item.id ? resolveForm : null
    const isDrafting = item.targetChapterStatus === 'drafting'
    const anyResolving = resolvingItemId !== null
    const inputId = `${idPrefix}-resolve-${item.id}`

    return (
      <div className="consistency-impact-actions">
        {isDrafting ? (
          <Button
            size="sm"
            disabled={item.targetChapterId === null}
            onClick={() => {
              if (item.targetChapterId !== null) onOpenChapter(item.targetChapterId)
            }}
          >
            打开草稿
          </Button>
        ) : (
          <Button
            size="sm"
            variant="primary"
            disabled={repairBusy || item.targetChapterId === null}
            onClick={() => {
              void handleStartRepair(item)
            }}
          >
            生成修复草稿
          </Button>
        )}

        {form !== null ? (
          <div className="consistency-resolve-form">
            <label className="consistency-resolve-label" htmlFor={inputId}>
              {form.action === 'dismiss' ? '驳回原因' : '例外理由'}
            </label>
            <input
              id={inputId}
              className="consistency-resolve-input"
              value={form.reason}
              aria-invalid={form.blank}
              disabled={anyResolving}
              onChange={(event) => updateResolveReason(event.target.value)}
            />
            <Button
              size="sm"
              disabled={anyResolving}
              onClick={() => {
                void handleConfirmResolve()
              }}
            >
              {form.action === 'dismiss' ? '确认驳回' : '确认例外'}
            </Button>
            <Button size="sm" variant="ghost" disabled={anyResolving} onClick={cancelResolve}>
              取消
            </Button>
          </div>
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={anyResolving}
              onClick={() => beginResolve(item.id, 'dismiss')}
            >
              驳回
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={anyResolving}
              onClick={() => beginResolve(item.id, 'exception')}
            >
              标为例外
            </Button>
          </>
        )}

        {form !== null && form.blank ? (
          <p className="consistency-resolve-hint" role="status">
            {form.action === 'dismiss' ? '请填写驳回原因。' : '请填写例外理由。'}
          </p>
        ) : null}

        {resolvingItemId === item.id ? (
          <p className="consistency-resolve-busy" role="status">
            正在保存…
          </p>
        ) : null}

        {repairStartingItemId === item.id ? (
          <p className="generation-meta" role="status">
            正在启动修复草稿…
          </p>
        ) : null}
      </div>
    )
  }

  const alerts = (
    <div className="consistency-alerts">
      {repairPollError !== null ? (
        <div className="alert alert-danger alert-stack" role="alert">
          <div className="alert-body">
            <strong>修复状态读取失败</strong>
            <p>{repairPollError}</p>
            <p className="consistency-hint">任务可能仍在后台运行。先重新查询状态。</p>
          </div>
          <div className="alert-actions">
            <Button onClick={refreshRepairJob}>重新查询状态</Button>
          </div>
        </div>
      ) : null}

      {repairJobError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>生成修复草稿失败</strong>
            <p>{repairJobError}</p>
          </div>
        </div>
      ) : null}

      {repairStartError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>生成修复草稿失败</strong>
            <p>{repairStartError}</p>
          </div>
        </div>
      ) : null}

      {resolveError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>处理影响项失败</strong>
            <p>{resolveError}</p>
          </div>
        </div>
      ) : null}

      {repairCancelled ? (
        <p className="consistency-note" role="status">
          修复草稿生成已取消。
        </p>
      ) : null}
    </div>
  )

  const railItems: RailItem[] = [
    { id: 'studio', label: '章节工作室', onSelect: onBack },
    { id: 'consistency', label: '一致性', active: true }
  ]

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="一致性与影响"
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
          footer="修复草稿只生成草稿，不会自动定稿。"
        />
      }
      statusbar={<Statusbar>一致性 · 数据在本机</Statusbar>}
    >
      <div className="consistency-page">
        <header className="consistency-head">
          <div>
            <p className="eyebrow">一致性</p>
            <h1 className="consistency-title">一致性与影响</h1>
            <p className="consistency-subtitle">
              查看上游修订留下的下游影响，逐项生成修复草稿、驳回或标为例外。
            </p>
          </div>
        </header>

        {overviewState.status === 'loading' ? (
          <section className="consistency-loading" aria-busy="true" data-testid="consistency-loading">
            <p role="status">正在载入一致性概览…</p>
            {[0, 1, 2].map((index) => (
              <div className="studio-loading-line" key={index} aria-hidden="true" />
            ))}
          </section>
        ) : null}

        {overviewState.status === 'error' ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-body">
              <strong>一致性概览载入失败</strong>
              <p>{overviewState.message}</p>
            </div>
            <Button onClick={() => setOverviewAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : null}

        {overview !== null ? (
          <div className="consistency-ready">
            <section className="consistency-summary" aria-label="一致性概览">
              <span className="consistency-stat">账本版本 v{overview.ledgerVersion}</span>
              <span className="consistency-stat">待修复章节 {staleChapters.length}</span>
              {IMPACT_SEVERITIES.map((severity) => (
                <span
                  key={severity}
                  className="consistency-stat"
                  data-severity={severity}
                >
                  {SEVERITY_SUMMARY_LABELS[severity]} {pendingCounts[severity]}
                </span>
              ))}
            </section>

            {hasAlerts ? alerts : null}

            {allEmpty ? (
              <EmptyState
                title="暂无一致性债。"
                description="修订或修正设定后，下游影响会出现在这里。"
              />
            ) : (
              <>
                <section className="consistency-section" aria-labelledby={staleHeadingId}>
                  <h2 id={staleHeadingId} className="consistency-section-title">
                    待修复章节
                  </h2>
                  {staleChapters.length === 0 ? (
                    <p className="consistency-empty">没有待修复章节。</p>
                  ) : (
                    <ul className="consistency-stale-list" aria-label="待修复章节列表">
                      {staleChapters.map((chapter) => (
                        <li key={chapter.chapterId} className="consistency-stale-item">
                          <div className="consistency-item-head">
                            <strong className="consistency-target">
                              第 {chapter.order} 章 · {chapter.title}
                            </strong>
                            {chapter.maxSeverity !== null ? (
                              <Badge tone={SEVERITY_TONES[chapter.maxSeverity]}>
                                {SEVERITY_LABELS[chapter.maxSeverity]}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="consistency-meta">
                            <span>待处理影响 {chapter.pendingImpacts}</span>
                            <span>标为待修复：{formatTime(chapter.staleSince)}</span>
                          </p>
                          <div className="consistency-item-actions">
                            <Button
                              size="sm"
                              onClick={() => onOpenChapter(chapter.chapterId)}
                            >
                              打开章节
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="consistency-section" aria-labelledby={impactsHeadingId}>
                  <h2 id={impactsHeadingId} className="consistency-section-title">
                    影响项
                  </h2>
                  {impactItems.length === 0 ? (
                    <p className="consistency-empty">暂无一致性债。</p>
                  ) : (
                    <ul className="consistency-impact-list" aria-label="影响项列表">
                      {impactItems.map((item) => (
                        <li
                          key={item.id}
                          className="consistency-impact-item"
                          data-severity={item.severity}
                          data-status={item.status}
                        >
                          <div className="consistency-item-head">
                            <Badge tone={SEVERITY_TONES[item.severity]}>
                              {SEVERITY_LABELS[item.severity]}
                            </Badge>
                            <Badge tone={IMPACT_STATUS_TONES[item.status]}>
                              {IMPACT_STATUS_LABELS[item.status]}
                            </Badge>
                            <strong className="consistency-target">
                              {targetChapterLabel(item, staleChapters)}
                            </strong>
                          </div>

                          <p className="consistency-reason">原因：{item.reason}</p>
                          {item.suggestedFix.trim().length > 0 ? (
                            <p className="consistency-fix">建议：{item.suggestedFix}</p>
                          ) : null}

                          {item.evidence.length > 0 ? (
                            <ul className="consistency-evidence-list" aria-label="影响证据">
                              {item.evidence.map((evidence) => (
                                <li key={evidence.id} className="consistency-evidence">
                                  <Badge tone="neutral">
                                    {EVIDENCE_TYPE_LABELS[evidence.evidenceType]}
                                  </Badge>
                                  {evidence.evidenceId !== null &&
                                  evidence.evidenceId.trim().length > 0 ? (
                                    <span className="consistency-evidence-id">
                                      {evidence.evidenceId}
                                    </span>
                                  ) : null}
                                  {evidence.quote !== null &&
                                  evidence.quote.trim().length > 0 ? (
                                    <blockquote className="consistency-evidence-quote">
                                      {evidence.quote}
                                    </blockquote>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          ) : null}

                          {item.status !== 'pending' &&
                          item.resolutionReason !== null &&
                          item.resolutionReason.trim().length > 0 ? (
                            <p className="consistency-resolution">
                              处理理由：{item.resolutionReason}
                            </p>
                          ) : null}

                          {renderPendingActions(item)}

                          {repair !== null &&
                          repair.itemId === item.id &&
                          repairLive &&
                          repairPollError === null ? (
                            <div className="consistency-repair-progress">
                              <p className="generation-meta" role="status">
                                修复草稿生成中 · {repairStatusLabel} · {repairPercent}%
                              </p>
                              <div
                                className="generation-bar"
                                role="progressbar"
                                aria-label="修复草稿生成进度"
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={repairPercent}
                              >
                                <div
                                  className="generation-fill"
                                  style={{ width: `${repairPercent}%` }}
                                />
                              </div>
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="consistency-section" aria-labelledby={changesHeadingId}>
                  <h2 id={changesHeadingId} className="consistency-section-title">
                    修订记录
                  </h2>
                  {sortedChangeSets.length === 0 ? (
                    <p className="consistency-empty">暂无修订记录。</p>
                  ) : (
                    <ul className="consistency-changeset-list" aria-label="修订记录列表">
                      {sortedChangeSets.map((changeSet) => {
                        const targetLabel =
                          changeSet.targetTitle !== null &&
                          changeSet.targetTitle.trim().length > 0
                            ? changeSet.targetTitle
                            : changeSet.targetId
                        return (
                          <li key={changeSet.id} className="consistency-changeset">
                            <div className="consistency-changeset-head">
                              <Badge tone="neutral">
                                {CHANGE_SET_SCOPE_LABELS[changeSet.scope]}
                              </Badge>
                              <Badge tone={CHANGE_SET_STATUS_TONES[changeSet.status]}>
                                {CHANGE_SET_STATUS_LABELS[changeSet.status]}
                              </Badge>
                              <strong className="consistency-changeset-title">
                                {targetLabel}
                              </strong>
                              <span className="consistency-meta">
                                创建于 {formatTime(changeSet.createdAt)}
                              </span>
                            </div>
                            {changeSet.summary.trim().length > 0 ? (
                              <p className="consistency-changeset-summary">
                                {changeSet.summary}
                              </p>
                            ) : null}
                            <p className="consistency-meta">
                              {`影响项 ${changeSet.counts.total} · 待处理 ${changeSet.counts.pending} · 已应用 ${changeSet.counts.applied} · 已驳回 ${changeSet.counts.dismissed} · 已例外 ${changeSet.counts.exception}`}
                            </p>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </section>
              </>
            )}

            <section className="consistency-section" aria-labelledby={exportHeadingId}>
              <h2 id={exportHeadingId} className="consistency-section-title">
                导出
              </h2>
              <p className="consistency-hint">
                将已定稿章节导出为项目文件夹中的快照。存在未处理硬冲突时暂不能导出。
              </p>
              <div className="consistency-pdf-layout">
                <p className="consistency-hint">
                  PDF 版式（仅用于导出 PDF；默认 A4 纵向、字号 12、左右页边距 64、上下页边距 72，单位 pt）。
                </p>
                <div className="consistency-pdf-layout-fields">
                  <div className="consistency-pdf-field">
                    <label htmlFor={pdfPaperId}>纸张</label>
                    <select
                      id={pdfPaperId}
                      className="settings-select"
                      value={pdfPaper}
                      disabled={exporting !== null}
                      onChange={(event) => {
                        setPdfPaper(event.target.value === 'A5' ? 'A5' : 'A4')
                        setExportError(null)
                        setPdfLayoutNotice(null)
                        setPdfLayoutError(null)
                      }}
                    >
                      <option value="A4">A4</option>
                      <option value="A5">A5</option>
                    </select>
                  </div>
                  <div className="consistency-pdf-field">
                    <label htmlFor={pdfOrientationId}>方向</label>
                    <select
                      id={pdfOrientationId}
                      className="settings-select"
                      value={pdfOrientation}
                      disabled={exporting !== null}
                      onChange={(event) => {
                        setPdfOrientation(
                          event.target.value === 'landscape' ? 'landscape' : 'portrait'
                        )
                        setExportError(null)
                        setPdfLayoutNotice(null)
                        setPdfLayoutError(null)
                      }}
                    >
                      <option value="portrait">纵向</option>
                      <option value="landscape">横向</option>
                    </select>
                  </div>
                  <div className="consistency-pdf-field">
                    <label htmlFor={pdfBodyFontSizeId}>正文字号（pt）</label>
                    <input
                      id={pdfBodyFontSizeId}
                      type="text"
                      inputMode="numeric"
                      value={pdfBodyFontSize}
                      disabled={exporting !== null}
                      onChange={(event) => {
                        setPdfBodyFontSize(event.target.value)
                        setExportError(null)
                        setPdfLayoutNotice(null)
                        setPdfLayoutError(null)
                      }}
                    />
                  </div>
                  <div className="consistency-pdf-field">
                    <label htmlFor={pdfMarginXId}>左右页边距（pt）</label>
                    <input
                      id={pdfMarginXId}
                      type="text"
                      inputMode="numeric"
                      value={pdfMarginX}
                      disabled={exporting !== null}
                      onChange={(event) => {
                        setPdfMarginX(event.target.value)
                        setExportError(null)
                        setPdfLayoutNotice(null)
                        setPdfLayoutError(null)
                      }}
                    />
                  </div>
                  <div className="consistency-pdf-field">
                    <label htmlFor={pdfMarginYId}>上下页边距（pt）</label>
                    <input
                      id={pdfMarginYId}
                      type="text"
                      inputMode="numeric"
                      value={pdfMarginY}
                      disabled={exporting !== null}
                      onChange={(event) => {
                        setPdfMarginY(event.target.value)
                        setExportError(null)
                        setPdfLayoutNotice(null)
                        setPdfLayoutError(null)
                      }}
                    />
                  </div>
                </div>
                <div className="consistency-export-actions">
                  <Button
                    onClick={() => {
                      void handleSavePdfLayout()
                    }}
                    disabled={pdfLayoutSaving || exporting !== null}
                  >
                    {pdfLayoutSaving ? '保存中…' : '保存默认版式'}
                  </Button>
                  <Button
                    onClick={handleResetPdfLayout}
                    disabled={pdfLayoutSaving || exporting !== null}
                  >
                    恢复默认版式
                  </Button>
                  {pdfLayoutNotice !== null ? (
                    <p className="backup-success" role="status">
                      {pdfLayoutNotice}
                    </p>
                  ) : null}
                </div>
                {pdfLayoutError !== null ? (
                  <div className="alert alert-danger" role="alert">
                    <div className="alert-body">
                      <strong>保存失败</strong>
                      <p>{pdfLayoutError}</p>
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="consistency-export-actions">
                <Button
                  disabled={hasPendingBlocker || exporting !== null}
                  onClick={() => {
                    void handleExport('markdown')
                  }}
                >
                  导出 Markdown
                </Button>
                <Button
                  disabled={hasPendingBlocker || exporting !== null}
                  onClick={() => {
                    void handleExport('json')
                  }}
                >
                  导出 JSON
                </Button>
                <Button
                  disabled={hasPendingBlocker || exporting !== null}
                  onClick={() => {
                    void handleExport('docx')
                  }}
                >
                  导出 DOCX
                </Button>
                <Button
                  disabled={hasPendingBlocker || exporting !== null}
                  onClick={() => {
                    void handleExport('epub')
                  }}
                >
                  导出 ePub
                </Button>
                <Button
                  disabled={hasPendingBlocker || exporting !== null}
                  onClick={() => {
                    void handleExport('pdf')
                  }}
                >
                  导出 PDF
                </Button>
              </div>

              {hasPendingBlocker ? (
                <p className="consistency-export-blocked" role="status">
                  {EXPORT_BLOCKED_COPY}
                </p>
              ) : null}

              {exporting !== null ? (
                <p className="consistency-export-busy" role="status">
                  正在导出…
                </p>
              ) : null}

              {exportError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>导出失败</strong>
                    <p>{exportError}</p>
                  </div>
                </div>
              ) : null}

              {exportResult !== null ? (
                <div className="consistency-export-result" role="status">
                  <span className="consistency-export-path">
                    {`已导出：${exportResult.path}`}
                  </span>
                  <Badge tone="ok">{EXPORT_FORMAT_LABELS[exportResult.format]}</Badge>
                  <Badge tone="ok">{EXPORT_STATUS_LABELS[exportResult.status]}</Badge>
                </div>
              ) : null}
            </section>
          </div>
        ) : null}
      </div>
    </AppShell>
  )
}
