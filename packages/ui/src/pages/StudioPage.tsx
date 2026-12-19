import { DRAFT_SAVED_PROGRESS } from '@novel-studio/core'
import type {
  ChapterContextPreview,
  ChapterGenerateInput,
  ChapterListItem,
  ChapterStatus,
  ChapterView
} from '@novel-studio/core'
import { useEffect, useId, useRef, useState } from 'react'
import { AppShell } from '../components/AppShell'
import { Badge, type BadgeTone } from '../components/Badge'
import { Button } from '../components/Button'
import { ContextPreview } from '../components/ContextPreview'
import { EmptyState } from '../components/EmptyState'
import { GenerationProgress } from '../components/GenerationProgress'
import { Rail, type RailItem } from '../components/Rail'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import { useJob } from '../hooks/useJob'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { formatWordCount } from '../lib/format'

export interface StudioPageProps {
  api: UiApi
  onOpenChapter: (chapterId: string, generationJobId?: string) => void
  onBlueprint: () => void
  onBack: () => void
  onConsistency?: () => void
  onReviews?: () => void
  onStyle?: () => void
  onStoryDoctor?: () => void
  onBackups?: () => void
  onBudget?: () => void
}

type ChaptersState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'empty' }
  | { status: 'ready'; chapters: ChapterListItem[] }

type PreviewState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; preview: ChapterContextPreview }

type ChapterViewState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; view: ChapterView }

interface ChapterGroup {
  key: string
  title: string
  chapters: ChapterListItem[]
}

interface ConsistencyDebt {
  staleChapterIds: ReadonlySet<string>
  pendingImpactCount: number
}

interface StudioAction {
  kind: 'generate' | 'open'
  label: string
}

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

const LIVE_STATUSES: ReadonlySet<string> = new Set(['queued', 'running', 'paused'])

/** Delay before the optional instruction joins the context preview request. */
const INSTRUCTION_PREVIEW_DELAY_MS = 400

/** First writable chapter wins; when everything is canon, the last one wins. */
function pickDefaultChapter(chapters: ChapterListItem[]): string | null {
  const writable = chapters.find((chapter) => chapter.status !== 'canon')
  if (writable !== undefined) return writable.id
  const last = chapters.at(-1)
  return last !== undefined ? last.id : null
}

/** Groups the flat chapter list by volume while preserving its order. */
function groupChapters(chapters: ChapterListItem[]): ChapterGroup[] {
  const groups: ChapterGroup[] = []
  for (const chapter of chapters) {
    const key = chapter.volumeId ?? 'unassigned'
    let group = groups.find((candidate) => candidate.key === key)
    if (group === undefined) {
      group = {
        key,
        title: chapter.volumeTitle ?? '未分卷',
        chapters: []
      }
      groups.push(group)
    }
    group.chapters.push(chapter)
  }
  return groups
}

function actionForStatus(status: ChapterStatus): StudioAction {
  if (status === 'canon') return { kind: 'open', label: '打开定稿' }
  if (status === 'planned') return { kind: 'generate', label: '生成本章' }
  // Drafting and reviewing both have a draft to open.
  return { kind: 'open', label: '打开草稿' }
}

/**
 * P05 chapter studio: the materialized chapter tree, the approved plan and
 * budgeted context, an optional instruction, and one generation at a time.
 *
 * The approved plan comes from the typed `chapters.get` view; the context
 * preview is a separate best-effort request for the token inspector. Neither
 * failure blocks the chapter list or generation. A live generation is tied to
 * the chapter it was started for, so late snapshots cannot navigate to a
 * different selection.
 */
export function StudioPage({
  api,
  onOpenChapter,
  onBlueprint,
  onBack,
  onConsistency,
  onReviews,
  onStyle,
  onStoryDoctor,
  onBackups,
  onBudget
}: StudioPageProps) {
  const [chaptersState, setChaptersState] = useState<ChaptersState>({ status: 'loading' })
  const [adding, setAdding] = useState(false)
  const [appending, setAppending] = useState(false)
  const [appendError, setAppendError] = useState<string | null>(null)
  const [chaptersAttempt, setChaptersAttempt] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [previewState, setPreviewState] = useState<PreviewState>({ status: 'loading' })
  const [previewAttempt, setPreviewAttempt] = useState(0)
  const [chapterViewState, setChapterViewState] = useState<ChapterViewState>({
    status: 'loading'
  })
  const [chapterViewAttempt, setChapterViewAttempt] = useState(0)
  const [instruction, setInstruction] = useState('')
  const [previewInstruction, setPreviewInstruction] = useState('')
  const [checkedJobId, setCheckedJobId] = useState<string | null>(null)
  const [jobId, setJobId] = useState<string | null>(null)
  const [generationChapterId, setGenerationChapterId] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [cancelError, setCancelError] = useState<string | null>(null)
  const [debt, setDebt] = useState<ConsistencyDebt>({
    staleChapterIds: new Set<string>(),
    pendingImpactCount: 0
  })
  const handledJobRef = useRef<string | null>(null)
  const ignoredJobsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)
  const planHeadingId = useId()
  const instructionId = useId()

  const { job, error: pollError, refresh } = useJob(jobId, api)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Consistency debt is best-effort: the studio stays fully usable when the
  // overview cannot be read or a project has no revision work yet.
  useEffect(() => {
    let active = true
    api.consistency
      .overview()
      .then((overview) => {
        if (!active) return
        setDebt({
          staleChapterIds: new Set(overview.staleChapters.map((chapter) => chapter.chapterId)),
          pendingImpactCount: overview.impactItems.filter((item) => item.status === 'pending')
            .length
        })
      })
      .catch(() => {
        // Ignore overview failures; stale markers and counts simply stay empty.
      })
    return () => {
      active = false
    }
  }, [api])

  useEffect(() => {
    let active = true
    setChaptersState({ status: 'loading' })
    setJobId(null)
    setGenerationChapterId(null)
    setSelectedId(null)
    setPreviewState({ status: 'loading' })
    setChapterViewState({ status: 'loading' })

    api.chapters
      .list()
      .then((chapters) => {
        if (!active) return
        if (chapters.length === 0) {
          setChaptersState({ status: 'empty' })
          return
        }
        setChaptersState({ status: 'ready', chapters })
        setSelectedId(pickDefaultChapter(chapters))
      })
      .catch((error: unknown) => {
        if (!active) return
        setChaptersState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, chaptersAttempt])

  // Debounce the optional instruction so the inspector follows typing without
  // one request per keystroke. The trimmed value mirrors the generate payload;
  // a blank instruction is omitted entirely.
  useEffect(() => {
    const trimmed = instruction.trim()
    if (trimmed === '') {
      setPreviewInstruction('')
      return
    }
    const timer = setTimeout(() => setPreviewInstruction(trimmed), INSTRUCTION_PREVIEW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [instruction])

  // The preview follows selection and instruction changes (and explicit
  // retries). It never blocks generation: a failed preview only replaces this
  // card's body.
  useEffect(() => {
    if (selectedId === null) {
      setPreviewState({ status: 'loading' })
      return
    }

    let active = true
    setPreviewState({ status: 'loading' })
    api.chapters
      .previewContext(
        previewInstruction.length > 0
          ? { chapterId: selectedId, instruction: previewInstruction }
          : { chapterId: selectedId }
      )
      .then((preview) => {
        if (!active) return
        setPreviewState({ status: 'ready', preview })
      })
      .catch((error: unknown) => {
        if (!active) return
        setPreviewState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, selectedId, previewAttempt, previewInstruction])

  // The approved plan comes from the typed `chapters.get` view. It has its own
  // error/retry state, so neither a context-preview failure nor a plan failure
  // can take down the chapter list or block generation.
  useEffect(() => {
    if (selectedId === null) {
      setChapterViewState({ status: 'loading' })
      return
    }

    let active = true
    setChapterViewState({ status: 'loading' })
    api.chapters
      .get({ chapterId: selectedId })
      .then((view) => {
        if (!active) return
        setChapterViewState({ status: 'ready', view })
      })
      .catch((error: unknown) => {
        if (!active) return
        setChapterViewState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, selectedId, chapterViewAttempt])

  // Generation persists the draft before extraction starts. Re-read the list
  // after any failed or cancelled job before offering another billed request.
  async function checkSavedDraft(target: string | null): Promise<boolean> {
    try {
      const chapters = await api.chapters.list()
      if (!mountedRef.current) return true
      const current = chapters.find(chapter => chapter.id === target)
      if (!current) throw new Error('章节已变化，请重新载入')
      setChaptersState({ status: 'ready', chapters })
      setChapterViewAttempt(value => value + 1)
      return current.status !== 'planned'
    } catch (error) {
      if (mountedRef.current) {
        setChaptersState({ status: 'error', message: '无法确认草稿状态：' + errorMessage(error) })
      }
      return true
    }
  }

  // Terminal job handling is idempotent and only navigates for the chapter the
  // job was started for. Cancelled jobs are ignored if a late snapshot arrives.
  useEffect(() => {
    if (job === null || job.id !== jobId) return
    if (ignoredJobsRef.current.has(job.id)) {
      setJobId(null)
      setGenerationChapterId(null)
      return
    }
    const key = `${job.id}:${job.status}`
    if (handledJobRef.current === key) return

    if (job.status === 'running' && job.progress >= DRAFT_SAVED_PROGRESS && generationChapterId) {
      handledJobRef.current = key
      setJobId(null)
      setGenerationChapterId(null)
      onOpenChapter(generationChapterId, job.id)
      return
    }

    if (job.status === 'done') {
      handledJobRef.current = key
      const target = generationChapterId
      setJobId(null)
      setGenerationChapterId(null)
      if (target !== null) onOpenChapter(target)
      return
    }

    if ((job.status === 'error' || job.status === 'cancelled') && generationChapterId !== null) {
      handledJobRef.current = key
      void checkSavedDraft(generationChapterId).then(() => {
        if (!mountedRef.current) return
        setCheckedJobId(job.id)
        if (job.status === 'cancelled') {
          setJobId(null)
          setGenerationChapterId(null)
        }
      })
    }
  }, [job, jobId, generationChapterId, onOpenChapter])

  const selectedChapter =
    chaptersState.status === 'ready'
      ? (chaptersState.chapters.find((chapter) => chapter.id === selectedId) ?? null)
      : null

  const plan = chapterViewState.status === 'ready' ? chapterViewState.view.plan : null
  const beats =
    plan !== null
      ? plan.beats.map((beat) => beat.trim()).filter((beat) => beat.length > 0)
      : []

  const checkingDraft =
    jobId !== null && (job?.status === 'error' || job?.status === 'cancelled') && checkedJobId !== jobId
  const jobRunning = jobId !== null && (job === null || LIVE_STATUSES.has(job.status))
  // A `done` snapshot still counts as live for one render until the effect
  // above clears the job id, so the primary action cannot flash while
  // navigation is in flight.
  const jobIsLive =
    checkingDraft || (jobId !== null && (job === null || LIVE_STATUSES.has(job.status) || job.status === 'done'))

  const jobErrorMessage =
    job !== null && job.status === 'error'
      ? job.error !== undefined && job.error.trim().length > 0
        ? job.error
        : 'AI 任务失败，请重试。'
      : null

  /**
   * Selection changes dismiss any leftover terminal job banner. Live jobs keep
   * the chapter list disabled, and done/cancelled jobs are already cleared.
   */
  function selectChapter(nextId: string): void {
    if (nextId === selectedId) return
    setSelectedId(nextId)
    setJobId(null)
    setGenerationChapterId(null)
    setStartError(null)
    setCancelError(null)
  }

  async function appendChapter(form: HTMLFormElement) {
    if (appending || jobIsLive || starting) return
    const data = new FormData(form)
    const title = String(data.get('title') ?? '').trim()
    const summary = String(data.get('summary') ?? '').trim()
    if (!title) return setAppendError('请填写章节标题')
    setAppending(true)
    setAppendError(null)
    try {
      const chapters = await api.chapters.append({ title, summary })
      if (!mountedRef.current) return
      const last = chapters.at(-1)
      if (!last) throw new Error('未读取到新章节，请重新打开项目。')
      setChaptersState({ status: 'ready', chapters })
      setInstruction('')
      selectChapter(last.id)
      setAdding(false)
    } catch (error) {
      setAppendError(errorMessage(error))
    } finally {
      setAppending(false)
    }
  }

  const appendControl = adding ? (
    <form className="studio-plan" onSubmit={(event) => {
      event.preventDefault()
      void appendChapter(event.currentTarget)
    }}>
      <p>追加到全书末尾，保留已有章节和顺序。批准后即可生成正文。</p>
      <label>章节标题<input className="wizard-input" name="title" required maxLength={200} disabled={appending} /></label>
      <label>本章计划（可选）<textarea className="wizard-textarea" name="summary" rows={3} maxLength={2000} disabled={appending} /></label>
      {appendError && <p role="alert">{appendError}</p>}
      <Button type="submit" variant="primary" disabled={appending || jobIsLive || starting}>批准并追加</Button>
      <Button disabled={appending} onClick={() => setAdding(false)}>取消</Button>
    </form>
  ) : (
    <Button disabled={jobIsLive || starting} onClick={() => { setAppendError(null); setAdding(true) }}>
      追加章节
    </Button>
  )

  async function startGeneration(regenerateRevisionId?: string) {
    if (selectedChapter === null || starting || restarting || cancelling || appending) return
    if (checkingDraft || selectedChapter.status === 'canon') return
    if (selectedChapter.status !== 'planned' && !regenerateRevisionId) return

    const chapterId = selectedChapter.id
    const trimmed = instruction.trim()
    setStarting(true)
    setStartError(null)
    setCancelError(null)
    // Drop a previous terminal job so its banner cannot mask this start error.
    setJobId(null)
    setGenerationChapterId(null)
    setCheckedJobId(null)
    handledJobRef.current = null

    try {
      const payload: ChapterGenerateInput =
        trimmed.length > 0 ? { chapterId, instruction: trimmed } : { chapterId }
      if (regenerateRevisionId) payload.regenerateRevisionId = regenerateRevisionId
      const started = await api.chapters.generate(payload)
      if (!mountedRef.current) return
      setGenerationChapterId(chapterId)
      setJobId(started.id)
    } catch (error) {
      if (!mountedRef.current) return
      setStartError(`无法开始生成本章：${errorMessage(error)}`)
    } finally {
      if (mountedRef.current) setStarting(false)
    }
  }

  async function handleCancelJob() {
    if (jobId === null || cancelling) return

    const id = jobId
    const target = generationChapterId
    setCancelError(null)
    setCancelling(true)
    // Stop polling before the cancel round-trip so a late `done` snapshot
    // cannot call onOpenChapter after the author has cancelled.
    ignoredJobsRef.current.add(id)
    setJobId(null)
    setGenerationChapterId(null)

    try {
      await api.jobs.cancel({ jobId: id })
      await checkSavedDraft(target)
    } catch (error) {
      if (!mountedRef.current) return
      ignoredJobsRef.current.delete(id)
      setJobId(id)
      setGenerationChapterId(target)
      setCancelError(`取消生成失败：${errorMessage(error)}`)
    } finally {
      if (mountedRef.current) setCancelling(false)
    }
  }

  /**
   * Poll failures do not prove the job stopped, so restarting first cancels the
   * old job. Only a successful cancel starts a new (billed) generation.
   */
  async function handleRestartJob() {
    if (restarting || starting) return

    const oldJobId = jobId
    setRestarting(true)
    setCancelError(null)
    setStartError(null)

    if (oldJobId !== null) {
      ignoredJobsRef.current.add(oldJobId)
      setJobId(null)
      try {
        await api.jobs.cancel({ jobId: oldJobId })
      } catch (error) {
        if (!mountedRef.current) return
        ignoredJobsRef.current.delete(oldJobId)
        setJobId(oldJobId)
        setRestarting(false)
        setCancelError(`无法取消旧任务：${errorMessage(error)}`)
        return
      }
    }

    if (!mountedRef.current) return
    const saved = await checkSavedDraft(generationChapterId)
    if (!mountedRef.current) return
    setGenerationChapterId(null)
    setRestarting(false)
    if (!saved) await startGeneration()
  }

  const railItems: RailItem[] = [
    { id: 'studio', label: '章节工作室', active: true },
    { id: 'blueprint', label: '蓝图纸', onSelect: onBlueprint },
    ...(onConsistency !== undefined
      ? [{ id: 'consistency', label: '一致性', onSelect: onConsistency }]
      : []),
    ...(onReviews !== undefined
      ? [{ id: 'reviews', label: '审阅', onSelect: onReviews }]
      : []),
    ...(onStyle !== undefined
      ? [{ id: 'style', label: '文风', onSelect: onStyle }]
      : []),
    ...(onStoryDoctor !== undefined
      ? [{ id: 'storyDoctor', label: '故事医生', onSelect: onStoryDoctor }]
      : []),
    ...(onBackups !== undefined
      ? [{ id: 'backup', label: '备份', onSelect: onBackups }]
      : []),
    ...(onBudget !== undefined
      ? [{ id: 'budget', label: '成本', onSelect: onBudget }]
      : [])
  ]
  const groups = chaptersState.status === 'ready' ? groupChapters(chaptersState.chapters) : []
  const draft = chapterViewState.status === 'ready' && chapterViewState.view.chapter.id === selectedId &&
    chapterViewState.view.revision?.status === 'draft' ? chapterViewState.view.revision : null
  const action = selectedChapter !== null ? actionForStatus(selectedChapter.status) : null

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="章节工作室"
          actions={
            <>
              {debt.pendingImpactCount > 0 ? (
                <Badge tone="warn">一致性债 {debt.pendingImpactCount}</Badge>
              ) : null}
              <Button variant="ghost" onClick={onBack}>
                返回书库
              </Button>
            </>
          }
        />
      }
      rail={<Rail title="项目导航" items={railItems} footer="生成会按批准的蓝图上下文进行。" />}
      statusbar={<Statusbar>章节工作室 · 数据在本机</Statusbar>}
    >
      {chaptersState.status === 'loading' ? (
        <section className="studio-loading" aria-busy="true" data-testid="studio-loading">
          <p className="visually-hidden" role="status">
            正在载入章节…
          </p>
          {[0, 1, 2].map((index) => (
            <div className="studio-loading-line" key={index} aria-hidden="true" />
          ))}
        </section>
      ) : null}

      {chaptersState.status === 'error' ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>章节载入失败</strong>
            <p>{chaptersState.message}</p>
          </div>
          <Button onClick={() => setChaptersAttempt((value) => value + 1)}>重试</Button>
        </div>
      ) : null}

      {chaptersState.status === 'empty' ? (
        <EmptyState
          title="这份蓝图还没有可写的章节"
          description="可以直接追加第一章，或返回蓝图查看规划。"
          action={<div>{appendControl}<Button onClick={onBlueprint}>去审阅蓝图</Button></div>}
        />
      ) : null}

      {chaptersState.status === 'ready' && selectedChapter !== null ? (
        <div className="studio-page">
          <header className="studio-head">
            <div>
              <p className="eyebrow">章节工作室</p>
              <h1 className="studio-title">章节工作室</h1>
              <p className="studio-subtitle">
                从批准的计划开写；生成前先看清 AI 会读到什么，再决定要不要补一句指令。
              </p>
            </div>
          </header>

          {appendControl}
          <div className="studio-layout">
            <nav className="studio-chapters" aria-label="章节列表">
              {groups.map((group) => (
                <section className="studio-volume" key={group.key}>
                  <h2 className="studio-volume-title">{group.title}</h2>
                  <div className="studio-chapter-list">
                    {group.chapters.map((chapter) => {
                      const isSelected = chapter.id === selectedChapter.id
                      return (
                        <button
                          key={chapter.id}
                          type="button"
                          className={isSelected ? 'studio-chapter active' : 'studio-chapter'}
                          aria-current={isSelected ? 'true' : undefined}
                          disabled={jobRunning || checkingDraft || starting || restarting || cancelling}
                          onClick={() => selectChapter(chapter.id)}
                        >
                          <span className="studio-chapter-title">{chapter.title}</span>
                          <span className="studio-chapter-meta">
                            <Badge tone={STATUS_TONES[chapter.status]}>
                              {STATUS_LABELS[chapter.status]}
                            </Badge>
                            {debt.staleChapterIds.has(chapter.id) ? (
                              <Badge tone="warn">待修复</Badge>
                            ) : null}
                            <span>
                              {chapter.wordCount > 0
                                ? formatWordCount(chapter.wordCount)
                                : '未开写'}
                            </span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </section>
              ))}
            </nav>

            <div className="studio-main">
              <section className="studio-plan" aria-labelledby={planHeadingId}>
                <h2 id={planHeadingId} className="studio-section-title">
                  本章计划
                </h2>
                {chapterViewState.status === 'error' ? (
                  <div className="alert alert-danger" role="alert">
                    <div className="alert-body">
                      <strong>计划载入失败</strong>
                      <p>{chapterViewState.message}</p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => setChapterViewAttempt((value) => value + 1)}
                    >
                      重试
                    </Button>
                  </div>
                ) : null}
                <h3 className="studio-plan-title">
                  {plan !== null ? plan.title : selectedChapter.title}
                </h3>
                {plan !== null && plan.summary.trim().length > 0 ? (
                  <p className="studio-plan-summary">{plan.summary}</p>
                ) : null}
                {beats.length > 0 ? (
                  <>
                    <h4 className="studio-plan-beats-title">节拍</h4>
                    <ul className="studio-beats">
                      {beats.map((beat, index) => (
                        <li key={`${beat}-${index}`}>{beat}</li>
                      ))}
                    </ul>
                  </>
                ) : plan !== null ? (
                  <p className="studio-empty">这一章还没有可用的批准节拍。</p>
                ) : chapterViewState.status === 'loading' ? (
                  <p className="studio-empty" role="status">
                    正在载入本章计划…
                  </p>
                ) : null}
              </section>

              <ContextPreview
                preview={previewState.status === 'ready' ? previewState.preview : null}
                loading={instruction.trim() !== previewInstruction || previewState.status === 'loading'}
                error={previewState.status === 'error' ? previewState.message : null}
                onRetry={() => setPreviewAttempt((value) => value + 1)}
              />

              {selectedChapter.status !== 'canon' ? (
                <section className="studio-instruction">
                  <label className="studio-label" htmlFor={instructionId}>
                    本章指令（可选）
                  </label>
                  <textarea
                    id={instructionId}
                    className="studio-textarea"
                    rows={3}
                    value={instruction}
                    disabled={jobRunning || checkingDraft || starting || restarting || cancelling}
                    placeholder="例如：这一章重点写雨夜的试探，节奏快一点。"
                    onChange={(event) => setInstruction(event.target.value)}
                  />
                  <p className="studio-hint">
                    指令只影响这一次生成，不会写入蓝图；留空就按计划与上下文来写。
                  </p>
                </section>
              ) : (
                <p className="studio-hint">本章已定稿，只能阅读，不能再生成。</p>
              )}

              {pollError !== null ? (
                <div className="alert alert-danger alert-stack" role="alert">
                  <div className="alert-body">
                    <strong>生成状态读取失败</strong>
                    <p>{pollError}</p>
                    <p className="studio-hint">
                      先重新查询状态。重试会先取消旧任务并检查草稿。没有草稿时将重新调用 AI，可能产生费用。
                    </p>
                  </div>
                  <div className="alert-actions">
                    <Button onClick={refresh} disabled={restarting || cancelling}>
                      重新查询状态
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        void handleRestartJob()
                      }}
                      disabled={restarting || starting || cancelling}
                    >
                      重试生成
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        void handleCancelJob()
                      }}
                      disabled={cancelling || restarting}
                    >
                      取消生成
                    </Button>
                  </div>
                </div>
              ) : checkingDraft ? (
                <p role="status">正在检查已保存的草稿…</p>
              ) : jobErrorMessage !== null && action?.kind === 'open' ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>本章有已保存的草稿</strong>
                    <p>{jobErrorMessage}</p>
                    <p>若分析未完成，打开草稿后点击「重新分析」。只分析最新正文，不会再次生成本章。分析可能产生费用。</p>
                  </div>
                </div>
              ) : jobErrorMessage !== null ? (
                <div className="alert alert-danger alert-stack" role="alert">
                  <div className="alert-body">
                    <strong>生成失败</strong>
                    <p>{jobErrorMessage}</p>
                    <p>重试生成将重新调用 AI，可能产生费用。</p>
                  </div>
                  <div className="alert-actions">
                    <Button
                      onClick={() => {
                        void startGeneration()
                      }}
                      disabled={starting}
                    >
                      重试生成
                    </Button>
                  </div>
                </div>
              ) : startError !== null && action?.kind === 'open' ? (
                <p role="alert">{startError}</p>
              ) : startError !== null ? (
                <div className="alert alert-danger alert-stack" role="alert">
                  <div className="alert-body">
                    <strong>生成没有开始</strong>
                    <p>{startError}</p>
                    <p>重试生成将重新调用 AI，可能产生费用。</p>
                  </div>
                  <div className="alert-actions">
                    <Button
                      onClick={() => {
                        void startGeneration()
                      }}
                      disabled={starting}
                    >
                      重试生成
                    </Button>
                  </div>
                </div>
              ) : null}

              {jobRunning && pollError === null ? (
                <GenerationProgress
                  title="正在生成本章"
                  description="AI 正在按批准的计划与上下文写草稿。"
                  progress={job?.progress ?? 0}
                  status={job?.status}
                  cancelLabel="取消生成"
                  cancelling={cancelling}
                  onCancel={() => {
                    void handleCancelJob()
                  }}
                />
              ) : null}

              {!jobIsLive && action && !(action.kind === 'generate' && (jobErrorMessage || startError)) ? (
                <div className="studio-actions">
                  <Button
                    variant="primary"
                    disabled={starting || restarting || cancelling || appending}
                    onClick={
                      action.kind === 'generate'
                        ? () => {
                            void startGeneration()
                          }
                        : () => onOpenChapter(selectedChapter.id)
                    }
                  >
                    {starting ? '正在开始…' : action.label}
                  </Button>
                  <span className="studio-action-hint">
                    {action.kind === 'generate'
                      ? '生成会先按当前上下文组装提示词，可随时取消。'
                      : '在编辑器里继续写这一章。'}
                  </span>
                </div>
              ) : null}

              {draft && selectedChapter.status !== 'canon' && selectedChapter.status !== 'planned' && !jobIsLive && (
                <details key={draft.id}>
                  <summary>重新生成正文</summary>
                  <p className="studio-hint">
                    这会再次调用 AI 写作和分析，可能产生额外费用。当前草稿会保留在版本历史中。
                    只需更新分析时，请打开草稿并点击「重新分析」。
                  </p>
                  <Button disabled={starting || restarting || cancelling || appending}
                    onClick={() => void startGeneration(draft.id)}>
                    确认重新生成
                  </Button>
                </details>
              )}

              {cancelError !== null ? (
                <p className="wizard-inline-error" role="alert">
                  {cancelError}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
  )
}
