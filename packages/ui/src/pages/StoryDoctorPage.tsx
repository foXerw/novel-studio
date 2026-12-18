import type {
  FactOverrideAction,
  ImpactSeverity,
  JobRecord,
  JobStatus,
  StoryDoctorBatchAction,
  StoryDoctorProposalView,
  StoryDoctorRunDetailView,
  StoryDoctorRunStatus,
  StoryDoctorRunSummaryView
} from '@novel-studio/core'
import { useEffect, useId, useRef, useState } from 'react'
import { AppShell } from '../components/AppShell'
import { Badge, type BadgeTone } from '../components/Badge'
import { Button } from '../components/Button'
import { Rail, type RailItem } from '../components/Rail'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import { useJob } from '../hooks/useJob'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { formatLastOpened } from '../lib/format'

export interface StoryDoctorPageProps {
  api: UiApi
  onBack: () => void
}

type RunsState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; runs: StoryDoctorRunSummaryView[] }

type DetailState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; detail: StoryDoctorRunDetailView }

type ActionKind = 'apply' | 'reject' | 'undo'

interface ActionError {
  label: string
  message: string
}

const STATUS_LABELS: Record<StoryDoctorRunStatus, string> = {
  proposed: '待处理',
  applied: '已应用',
  rejected: '已拒绝',
  undone: '已撤销'
}

const STATUS_TONES: Record<StoryDoctorRunStatus, BadgeTone> = {
  proposed: 'warn',
  applied: 'ok',
  rejected: 'neutral',
  undone: 'neutral'
}

const ACTION_LABELS: Record<FactOverrideAction, string> = {
  suppress: '抑制',
  replace: '替换',
  assert: '补充'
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

const ACTION_FAILURE_LABELS: Record<ActionKind, string> = {
  apply: '应用修正失败',
  reject: '拒绝提案失败',
  undo: '撤销修正失败'
}

const ACTION_BUSY_LABELS: Record<ActionKind, string> = {
  apply: '正在应用修正…',
  reject: '正在拒绝提案…',
  undo: '正在撤销修正…'
}

const LIVE_JOB_STATUSES: ReadonlySet<JobStatus> = new Set(['queued', 'running', 'paused'])

const FALLBACK_JOB_ERROR = '生成修正提案失败，请重试。'
const NO_RUN_FALLBACK = '提案已生成，但未找到对应的提案记录，请刷新历史提案。'

function nonBlank(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && value.trim().length > 0 ? value : null
}

function formatTime(iso: string | null): string {
  return iso !== null && iso.trim().length > 0 ? formatLastOpened(iso) : '未知时间'
}

function formatConfidence(confidence: number): number {
  if (!Number.isFinite(confidence)) return 0
  return Math.round(Math.min(1, Math.max(0, confidence)) * 100)
}

/** Extracts `runId` from the job output, falling back on malformed or missing JSON. */
function parseRunId(outputJson: string | undefined): string | null {
  if (outputJson === undefined) return null
  try {
    const parsed: unknown = JSON.parse(outputJson)
    if (parsed !== null && typeof parsed === 'object') {
      const runId = (parsed as { runId?: unknown }).runId
      if (typeof runId === 'string' && runId.trim().length > 0) return runId
    }
  } catch {
    // Malformed job output falls back to reloading the runs list.
  }
  return null
}

/** Newest summary by createdAt; ties and invalid timestamps keep list order. */
function pickNewestRunId(runs: readonly StoryDoctorRunSummaryView[]): string | null {
  const first = runs[0]
  if (first === undefined) return null
  let newest = first
  let newestTime = Date.parse(newest.createdAt)
  if (Number.isNaN(newestTime)) return newest.id
  for (const run of runs.slice(1)) {
    const time = Date.parse(run.createdAt)
    if (!Number.isNaN(time) && time > newestTime) {
      newest = run
      newestTime = time
    }
  }
  return newest.id
}

function proposalChapterLabel(proposal: StoryDoctorProposalView): string {
  const title = nonBlank(proposal.chapterTitle)
  if (proposal.chapterOrder !== null && title !== null) {
    return `第 ${proposal.chapterOrder} 章 · ${title}`
  }
  if (title !== null) return `章节 · ${title}`
  if (proposal.chapterOrder !== null) return `第 ${proposal.chapterOrder} 章`
  return '未关联章节'
}

/**
 * M7 Story Doctor: describe a canon correction in one sentence, let the AI
 * propose fact-ledger changes, then review the interpretation, proposals and
 * downstream impact preview before applying, rejecting or undoing a run.
 *
 * The page only mutates the ledger through explicit apply/reject/undo actions;
 * it never edits chapter prose. Runs load on mount without auto-selecting, and
 * each completed propose job selects its new run and refreshes history once.
 */
export function StoryDoctorPage({ api, onBack }: StoryDoctorPageProps) {
  const [runsState, setRunsState] = useState<RunsState>({ status: 'loading' })
  const [runsAttempt, setRunsAttempt] = useState(0)
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [detailState, setDetailState] = useState<DetailState>({ status: 'idle' })
  const [detailAttempt, setDetailAttempt] = useState(0)
  const [message, setMessage] = useState('')
  const [messageBlank, setMessageBlank] = useState(false)
  const [starting, setStarting] = useState(false)
  const [jobId, setJobId] = useState<string | null>(null)
  const [jobError, setJobError] = useState<string | null>(null)
  const [jobCancelled, setJobCancelled] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)
  const [startError, setStartError] = useState<string | null>(null)
  const [reloadError, setReloadError] = useState<string | null>(null)
  const [actionBusy, setActionBusy] = useState<ActionKind | null>(null)
  const [actionError, setActionError] = useState<ActionError | null>(null)
  const [selectedForBatch, setSelectedForBatch] = useState<string[]>([])
  const [batchConfirm, setBatchConfirm] = useState<StoryDoctorBatchAction | null>(null)
  const [batchBusy, setBatchBusy] = useState<StoryDoctorBatchAction | null>(null)
  const [batchError, setBatchError] = useState<ActionError | null>(null)
  const handledJobRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const messageId = useId()
  const historyHeadingId = useId()
  const detailHeadingId = useId()

  const { job, error: pollError, refresh } = useJob(jobId, api)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let active = true
    setRunsState({ status: 'loading' })
    api.storyDoctor
      .runs()
      .then((runs) => {
        if (!active) return
        setRunsState({ status: 'ready', runs })
      })
      .catch((error: unknown) => {
        if (!active) return
        setRunsState({ status: 'error', message: errorMessage(error) })
      })
    return () => {
      active = false
    }
  }, [api, runsAttempt])

  // Drop selected ids that are no longer proposed (e.g. after a single action,
  // a batch, or a refreshed history list).
  useEffect(() => {
    if (runsState.status !== 'ready') return
    const proposedIds = new Set(
      runsState.runs.filter((run) => run.status === 'proposed').map((run) => run.id)
    )
    setSelectedForBatch((prev) => {
      const next = prev.filter((id) => proposedIds.has(id))
      return next.length === prev.length ? prev : next
    })
  }, [runsState])

  // Detail follows the selected run. Clicking retry bumps detailAttempt so the
  // same selection can be fetched again after an error.
  useEffect(() => {
    if (selectedRunId === null) {
      setDetailState({ status: 'idle' })
      return
    }
    let active = true
    setDetailState({ status: 'loading' })
    api.storyDoctor
      .get({ runId: selectedRunId })
      .then((detail) => {
        if (!active) return
        setDetailState({ status: 'ready', detail })
      })
      .catch((error: unknown) => {
        if (!active) return
        setDetailState({ status: 'error', message: errorMessage(error) })
      })
    return () => {
      active = false
    }
  }, [api, selectedRunId, detailAttempt])

  const currentJob = jobId !== null && job !== null && job.id === jobId ? job : null
  const proposeLive =
    starting ||
    (jobId !== null && (currentJob === null || LIVE_JOB_STATUSES.has(currentJob.status)))

  // Terminal propose jobs are handled once per job snapshot. Completion selects
  // the new run and refreshes history exactly once; errors and cancellation
  // clear the live job so the author can submit again.
  useEffect(() => {
    if (jobId === null || job === null || job.id !== jobId) return
    if (handledJobRef.current === job.id) return

    if (job.status === 'done') {
      handledJobRef.current = job.id
      setJobId(null)
      void processCompletedJob(job)
      return
    }

    if (job.status === 'error') {
      handledJobRef.current = job.id
      setJobId(null)
      const raw = job.error
      setJobError(raw !== undefined && raw.trim().length > 0 ? raw : FALLBACK_JOB_ERROR)
      return
    }

    if (job.status === 'cancelled') {
      handledJobRef.current = job.id
      setJobId(null)
      setJobCancelled(true)
    }
  }, [jobId, job, api])

  async function processCompletedJob(completed: JobRecord) {
    const parsedRunId = parseRunId(completed.outputJson)

    if (parsedRunId !== null) {
      if (!mountedRef.current) return
      selectRun(parsedRunId)
      await reloadRuns()
      return
    }

    try {
      const runs = await api.storyDoctor.runs()
      if (!mountedRef.current) return
      setRunsState({ status: 'ready', runs })
      const newestRunId = pickNewestRunId(runs)
      if (newestRunId === null) {
        setJobError(NO_RUN_FALLBACK)
        return
      }
      selectRun(newestRunId)
    } catch (error) {
      if (!mountedRef.current) return
      setReloadError(errorMessage(error))
    }
  }

  async function reloadRuns() {
    try {
      const runs = await api.storyDoctor.runs()
      if (!mountedRef.current) return
      setRunsState({ status: 'ready', runs })
    } catch (error) {
      if (!mountedRef.current) return
      setReloadError(errorMessage(error))
    }
  }

  function selectRun(runId: string) {
    setActionError(null)
    setSelectedRunId(runId)
    setDetailAttempt((value) => value + 1)
  }

  async function handlePropose() {
    if (proposeLive || actionBusy !== null) return
    const trimmed = message.trim()
    if (trimmed.length === 0) {
      setMessageBlank(true)
      return
    }

    setMessageBlank(false)
    setStarting(true)
    setStartError(null)
    setJobError(null)
    setJobCancelled(false)
    setCancelling(false)
    setCancelError(null)
    setReloadError(null)
    setActionError(null)
    handledJobRef.current = null
    setJobId(null)

    try {
      const started = await api.storyDoctor.propose({ message: trimmed })
      if (!mountedRef.current) return
      setJobId(started.id)
    } catch (error) {
      if (!mountedRef.current) return
      setStartError(errorMessage(error))
    } finally {
      if (mountedRef.current) setStarting(false)
    }
  }

  async function handleCancel() {
    if (jobId === null || cancelling) return
    setCancelError(null)
    setCancelling(true)
    try {
      const cancelled = await api.jobs.cancel({ jobId })
      if (!mountedRef.current) return
      if (cancelled.status === 'cancelled') {
        handledJobRef.current = jobId
        setJobId(null)
        setJobCancelled(true)
        setJobError(null)
      } else if (cancelled.status === 'error') {
        handledJobRef.current = jobId
        setJobId(null)
        setJobError(
          cancelled.error !== undefined && cancelled.error.trim().length > 0
            ? cancelled.error
            : FALLBACK_JOB_ERROR
        )
      } else if (cancelled.status === 'done') {
        handledJobRef.current = jobId
        setJobId(null)
        void processCompletedJob(cancelled)
      } else {
        refresh()
      }
    } catch (error) {
      if (!mountedRef.current) return
      setCancelError(errorMessage(error))
    } finally {
      if (mountedRef.current) setCancelling(false)
    }
  }

  async function handleAction(kind: ActionKind) {
    if (actionBusy !== null || proposeLive) return
    if (detailState.status !== 'ready') return
    const runId = detailState.detail.id

    setActionBusy(kind)
    setActionError(null)
    setReloadError(null)

    try {
      const updated =
        kind === 'apply'
          ? await api.storyDoctor.apply({ runId })
          : kind === 'reject'
            ? await api.storyDoctor.reject({ runId })
            : await api.storyDoctor.undo({ runId })
      if (!mountedRef.current) return
      setDetailState({ status: 'ready', detail: updated })
      setSelectedRunId(updated.id)
      void reloadRuns()
    } catch (error) {
      if (!mountedRef.current) return
      setActionError({ label: ACTION_FAILURE_LABELS[kind], message: errorMessage(error) })
    } finally {
      if (mountedRef.current) setActionBusy(null)
    }
  }

  function toggleRunSelection(runId: string) {
    setSelectedForBatch((prev) =>
      prev.includes(runId) ? prev.filter((id) => id !== runId) : [...prev, runId]
    )
    setBatchError(null)
    setBatchConfirm(null)
  }

  function toggleSelectAllProposed() {
    if (allProposedSelected) {
      setSelectedForBatch([])
    } else {
      setSelectedForBatch(proposedRuns.map((run) => run.id))
    }
    setBatchError(null)
    setBatchConfirm(null)
  }

  async function handleBatch(action: StoryDoctorBatchAction) {
    if (busy || selectedBatchIds.length === 0) return
    const runIds = selectedBatchIds
    setBatchBusy(action)
    setBatchError(null)
    setReloadError(null)

    try {
      const refreshed = await api.storyDoctor.batch({ runIds, action })
      if (!mountedRef.current) return
      setRunsState({ status: 'ready', runs: refreshed })
      setSelectedForBatch([])
      setBatchConfirm(null)
      if (selectedRunId !== null && runIds.includes(selectedRunId)) {
        setDetailAttempt((value) => value + 1)
      }
    } catch (error) {
      if (!mountedRef.current) return
      setBatchError({
        label: action === 'apply' ? '批量应用失败' : '批量拒绝失败',
        message: errorMessage(error)
      })
      setBatchConfirm(null)
    } finally {
      if (mountedRef.current) setBatchBusy(null)
    }
  }

  const runs = runsState.status === 'ready' ? runsState.runs : []
  const detail = detailState.status === 'ready' ? detailState.detail : null
  const busy = proposeLive || actionBusy !== null || batchBusy !== null
  const proposedRuns = runs.filter((run) => run.status === 'proposed')
  const selectedBatchIds = proposedRuns
    .filter((run) => selectedForBatch.includes(run.id))
    .map((run) => run.id)
  const selectedCount = selectedBatchIds.length
  const allProposedSelected = proposedRuns.length > 0 && selectedCount === proposedRuns.length

  useEffect(() => {
    if (selectedCount === 0 && batchConfirm !== null) {
      setBatchConfirm(null)
    }
  }, [selectedCount, batchConfirm])

  const railItems: RailItem[] = [
    { id: 'studio', label: '章节工作室', onSelect: onBack },
    { id: 'storyDoctor', label: '故事医生', active: true }
  ]

  const alerts = (
    <div className="doctor-alerts">
      {pollError !== null ? (
        <div className="alert alert-danger alert-stack" role="alert">
          <div className="alert-body">
            <strong>生成状态读取失败</strong>
            <p>{pollError}</p>
            <p className="doctor-hint">任务可能仍在后台运行。先重新查询状态。</p>
          </div>
          <div className="alert-actions">
            <Button onClick={refresh}>重新查询状态</Button>
          </div>
        </div>
      ) : null}

      {jobError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>提案生成失败</strong>
            <p>{jobError}</p>
          </div>
        </div>
      ) : null}

      {startError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>无法生成修正提案</strong>
            <p>{startError}</p>
          </div>
        </div>
      ) : null}

      {actionError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>{actionError.label}</strong>
            <p>{actionError.message}</p>
          </div>
        </div>
      ) : null}

      {batchError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>{batchError.label}</strong>
            <p>{batchError.message}</p>
          </div>
        </div>
      ) : null}

      {reloadError !== null ? (
        <div className="alert alert-danger alert-stack" role="alert">
          <div className="alert-body">
            <strong>历史提案刷新失败</strong>
            <p>{reloadError}</p>
          </div>
          <div className="alert-actions">
            <Button
              onClick={() => {
                setReloadError(null)
                void reloadRuns()
              }}
            >
              重试
            </Button>
          </div>
        </div>
      ) : null}

      {cancelError !== null ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>无法取消生成</strong>
            <p>{cancelError}</p>
          </div>
        </div>
      ) : null}

      {jobCancelled ? (
        <p className="doctor-note" role="status">
          提案生成已取消。
        </p>
      ) : null}
    </div>
  )

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="故事医生"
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
          footer="修正提案需要你确认后才会应用。"
        />
      }
      statusbar={<Statusbar>故事医生 · 数据在本机</Statusbar>}
    >
      <div className="doctor-page">
        <header className="doctor-head">
          <div>
            <p className="eyebrow">事实账本</p>
            <h1 className="doctor-title">故事医生</h1>
            <p className="doctor-subtitle">
              用一句话描述要修正的设定，查看 AI 对事实账本的修正提案。
            </p>
            <p className="doctor-hint">故事医生只修正事实账本，不修改章节正文。</p>
          </div>
        </header>

        {runsState.status === 'loading' ? (
          <section
            className="doctor-loading"
            aria-busy="true"
            data-testid="doctor-loading"
          >
            <p role="status">正在载入故事医生…</p>
            {[0, 1, 2].map((index) => (
              <div className="studio-loading-line" key={index} aria-hidden="true" />
            ))}
          </section>
        ) : null}

        {runsState.status === 'error' ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-body">
              <strong>故事医生载入失败</strong>
              <p>{runsState.message}</p>
            </div>
            <Button onClick={() => setRunsAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : null}

        {runsState.status === 'ready' ? (
          <div className="doctor-ready">
            <form
              className="doctor-form"
              onSubmit={(event) => {
                event.preventDefault()
                void handlePropose()
              }}
            >
              <label className="doctor-label" htmlFor={messageId}>
                用一句话描述要修正的设定
              </label>
              <textarea
                id={messageId}
                className="doctor-textarea"
                rows={3}
                value={message}
                disabled={busy}
                aria-invalid={messageBlank}
                placeholder="例如：林澈在第 3 章还不会灵视，他是在第 6 章才学的。"
                onChange={(event) => {
                  setMessage(event.target.value)
                  setMessageBlank(false)
                }}
              />
              {messageBlank ? (
                <p className="doctor-field-error" role="status">
                  请描述要修正的内容
                </p>
              ) : null}
              <div className="doctor-form-actions">
                <Button variant="primary" type="submit" disabled={busy}>
                  生成修正提案
                </Button>
                {jobId !== null && proposeLive ? (
                  <Button
                    onClick={() => {
                      void handleCancel()
                    }}
                    disabled={cancelling}
                  >
                    {cancelling ? '取消中…' : '取消生成'}
                  </Button>
                ) : null}
                <span className="doctor-form-hint">
                  生成后先查看理解与影响预览，应用前不会改动任何内容。
                </span>
              </div>
              {proposeLive ? (
                <p className="doctor-note" role="status">
                  正在生成修正提案…
                </p>
              ) : null}
            </form>

            {alerts}

            <div className="doctor-layout">
              <section
                className="doctor-section doctor-history"
                aria-labelledby={historyHeadingId}
              >
                <h2 id={historyHeadingId} className="doctor-section-title">
                  历史提案
                </h2>
                {proposedRuns.length > 0 ? (
                  <>
                    <div className="doctor-bulk" role="group" aria-label="批量操作">
                      <label className="doctor-bulk-select">
                        <input
                          type="checkbox"
                          checked={allProposedSelected}
                          disabled={busy}
                          onChange={toggleSelectAllProposed}
                        />
                        全选待处理提案
                      </label>
                      <span className="doctor-bulk-count">{`已选 ${selectedCount} 项`}</span>
                      <Button
                        size="sm"
                        disabled={selectedCount === 0 || busy || batchConfirm !== null}
                        onClick={() => setBatchConfirm('apply')}
                      >
                        批量应用
                      </Button>
                      <Button
                        size="sm"
                        disabled={selectedCount === 0 || busy || batchConfirm !== null}
                        onClick={() => setBatchConfirm('reject')}
                      >
                        批量拒绝
                      </Button>
                      {batchBusy !== null ? (
                        <span className="doctor-note" role="status">
                          {batchBusy === 'apply' ? '正在批量应用修正…' : '正在批量拒绝提案…'}
                        </span>
                      ) : null}
                    </div>
                    {batchConfirm !== null && selectedCount > 0 ? (
                      <div className="backup-confirm doctor-batch-confirm">
                        <span>
                          {batchConfirm === 'apply'
                            ? `确认应用选中的 ${selectedCount} 条提案？将按顺序写入事实账本。`
                            : `确认拒绝选中的 ${selectedCount} 条提案？`}
                        </span>
                        <div className="backup-actions">
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              void handleBatch(batchConfirm)
                            }}
                          >
                            {batchConfirm === 'apply' ? '确认批量应用' : '确认批量拒绝'}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={batchBusy !== null}
                            onClick={() => setBatchConfirm(null)}
                          >
                            取消
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : null}
                {runs.length === 0 ? (
                  <p className="doctor-empty">还没有故事医生提案。</p>
                ) : (
                  <ul className="doctor-run-list" aria-label="历史提案列表">
                    {runs.map((run) => {
                      const selected = run.id === selectedRunId
                      return (
                        <li key={run.id} className="doctor-run-item">
                          {run.status === 'proposed' ? (
                            <input
                              type="checkbox"
                              className="doctor-run-select"
                              aria-label={`选择提案：${run.message}`}
                              checked={selectedBatchIds.includes(run.id)}
                              disabled={busy}
                              onChange={() => toggleRunSelection(run.id)}
                            />
                          ) : null}
                          <button
                            type="button"
                            className={selected ? 'doctor-run active' : 'doctor-run'}
                            aria-current={selected ? 'true' : undefined}
                            disabled={busy}
                            onClick={() => selectRun(run.id)}
                          >
                            <span className="doctor-run-message">{run.message}</span>
                            <span className="doctor-run-meta">
                              <Badge tone={STATUS_TONES[run.status]}>
                                {STATUS_LABELS[run.status]}
                              </Badge>
                              <span>{`${run.proposalCount} 条提案`}</span>
                              <span>{`创建于 ${formatTime(run.createdAt)}`}</span>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>

              <section className="doctor-section doctor-detail" aria-labelledby={detailHeadingId}>
                <div className="doctor-detail-head">
                  <h2 id={detailHeadingId} className="doctor-section-title">
                    提案详情
                  </h2>
                  {detail !== null ? (
                    <Badge tone={STATUS_TONES[detail.status]}>
                      {STATUS_LABELS[detail.status]}
                    </Badge>
                  ) : null}
                </div>

                {detailState.status === 'idle' ? (
                  <p className="doctor-empty">选择一条历史提案查看详情。</p>
                ) : null}

                {detailState.status === 'loading' ? (
                  <p className="doctor-note" role="status">
                    正在载入提案详情…
                  </p>
                ) : null}

                {detailState.status === 'error' ? (
                  <div className="alert alert-danger" role="alert">
                    <div className="alert-body">
                      <strong>提案详情载入失败</strong>
                      <p>{detailState.message}</p>
                    </div>
                    <Button onClick={() => setDetailAttempt((value) => value + 1)}>
                      重试
                    </Button>
                  </div>
                ) : null}

                {detail !== null ? (
                  <div className="doctor-detail-body">
                    <div className="doctor-interpretation">
                      <h3 className="doctor-subsection-title">理解</h3>
                      <p className="doctor-interpretation-text">{detail.interpretation}</p>
                    </div>

                    <div className="doctor-proposals">
                      <h3 className="doctor-subsection-title">修正提案</h3>
                      {detail.proposals.length === 0 ? (
                        <p className="doctor-empty">没有修正提案。</p>
                      ) : (
                        <ul className="doctor-proposal-list" aria-label="修正提案列表">
                          {detail.proposals.map((proposal) => {
                            const targetFactLabel = nonBlank(proposal.targetFactLabel)
                            return (
                              <li
                                key={proposal.id}
                                className="doctor-proposal"
                                data-action={proposal.action}
                                data-status={proposal.status}
                              >
                                <div className="doctor-proposal-head">
                                  <Badge tone="info">{ACTION_LABELS[proposal.action]}</Badge>
                                  <Badge tone={STATUS_TONES[proposal.status]}>
                                    {STATUS_LABELS[proposal.status]}
                                  </Badge>
                                  <span className="doctor-proposal-location">
                                    {proposalChapterLabel(proposal)}
                                  </span>
                                </div>
                                {targetFactLabel !== null ? (
                                  <p className="doctor-proposal-target">
                                    <span className="doctor-label">目标事实</span>
                                    <span>{targetFactLabel}</span>
                                  </p>
                                ) : null}
                                <p className="doctor-proposal-explanation">
                                  <span className="doctor-label">说明</span>
                                  <span>{proposal.explanation}</span>
                                </p>
                                <p className="doctor-proposal-reason">
                                  <span className="doctor-label">理由</span>
                                  <span>{proposal.reason}</span>
                                </p>
                                <p className="doctor-proposal-meta">
                                  <span>{`置信度 ${formatConfidence(proposal.confidence)}%`}</span>
                                </p>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </div>

                    {detail.status === 'proposed' ? (
                      <div className="doctor-impacts">
                        <h3 className="doctor-subsection-title">影响预览</h3>
                        {detail.impacts.length === 0 ? (
                          <p className="doctor-empty">未影响下游章节</p>
                        ) : (
                          <ul className="doctor-impact-list" aria-label="影响预览列表">
                            {detail.impacts.map((impact, index) => (
                              <li
                                key={`${impact.targetChapterId}-${index}`}
                                className="doctor-impact"
                                data-severity={impact.severity}
                              >
                                <div className="doctor-impact-head">
                                  <Badge tone={SEVERITY_TONES[impact.severity]}>
                                    {SEVERITY_LABELS[impact.severity]}
                                  </Badge>
                                  <strong className="doctor-impact-chapter">
                                    {`第 ${impact.targetChapterOrder} 章 · ${impact.targetChapterTitle}`}
                                  </strong>
                                </div>
                                <p className="doctor-impact-reason">{impact.reason}</p>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : null}

                    {detail.status === 'proposed' ? (
                      <div className="doctor-actions">
                        <Button
                          variant="primary"
                          disabled={actionBusy !== null || proposeLive}
                          onClick={() => {
                            void handleAction('apply')
                          }}
                        >
                          应用修正
                        </Button>
                        <Button
                          disabled={actionBusy !== null || proposeLive}
                          onClick={() => {
                            void handleAction('reject')
                          }}
                        >
                          拒绝提案
                        </Button>
                      </div>
                    ) : detail.status === 'applied' ? (
                      <div className="doctor-actions">
                        <Button
                          disabled={actionBusy !== null || proposeLive}
                          onClick={() => {
                            void handleAction('undo')
                          }}
                        >
                          撤销修正
                        </Button>
                      </div>
                    ) : null}

                    {actionBusy !== null ? (
                      <p className="doctor-note" role="status">
                        {ACTION_BUSY_LABELS[actionBusy]}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </section>
            </div>
          </div>
        ) : null}
      </div>
    </AppShell>
  )
}
