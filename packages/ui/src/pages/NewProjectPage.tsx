import {
  BlueprintIntakeSchema,
  BlueprintViewSchema,
  type BlueprintResume,
  type BlueprintDirection,
  type BlueprintIntake
} from '@novel-studio/core'
import { useEffect, useRef, useState } from 'react'
import { AppShell } from '../components/AppShell'
import { Button } from '../components/Button'
import { DirectionPicker } from '../components/DirectionPicker'
import { EmptyState } from '../components/EmptyState'
import { GenerationProgress } from '../components/GenerationProgress'
import { IntakeSummary } from '../components/IntakeSummary'
import { Rail, type RailItem } from '../components/Rail'
import { SeedForm } from '../components/SeedForm'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import { useJob } from '../hooks/useJob'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'

export type NewProjectStep = 'seed' | 'understanding' | 'direction' | 'generating'

export interface NewProjectPageProps {
  resume?: (BlueprintResume & { id: string; title: string }) | null
  api: UiApi
  onCancel: () => void
  onComplete: () => void
  onOpenSettings?: () => void
}

type SettingsState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; hasKey: boolean }

/** The last start operation that failed; drives what retry re-runs. */
type FailedOperation = 'create' | 'open' | 'intake' | 'generate'

const STEP_LABELS: Record<NewProjectStep, string> = {
  seed: '第 1 步 · 故事种子',
  understanding: 'AI 理解中',
  direction: '第 2 步 · 理解与方向',
  generating: '第 3 步 · 生成蓝图'
}

const DRAFT_STORAGE_KEY = 'novel-studio:new-project-draft'

interface NewProjectDraft {
  title: string
  seed: string
}

/**
 * Local seed draft so navigating away or closing the window never loses the
 * author's input. Storage can fail (private mode, quota), so every access is
 * best-effort and must never break the wizard.
 */
function readDraft(): NewProjectDraft | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY)
    if (raw === null) {
      return null
    }
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) {
      return null
    }
    const record = parsed as Record<string, unknown>
    return {
      title: typeof record.title === 'string' ? record.title : '',
      seed: typeof record.seed === 'string' ? record.seed : ''
    }
  } catch {
    return null
  }
}

function writeDraft(draft: NewProjectDraft): void {
  try {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft))
  } catch {
    // Best-effort only; a storage failure must not block the wizard.
  }
}

function clearDraft(): void {
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY)
  } catch {
    // Best-effort only; a storage failure must not block the wizard.
  }
}

function parseJson(json: string | undefined): unknown {
  if (json === undefined) {
    return null
  }
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}

/**
 * M1 new-project wizard: seed -> AI intake -> direction -> blueprint job.
 *
 * A project is created and opened lazily on the first "让 AI 理解" click. While
 * a job is live the cancel action is the only exit; navigation back to the
 * library would abandon the job (and R17 blocks project switches anyway).
 */
export function NewProjectPage({
  resume,
  api,
  onCancel,
  onComplete,
  onOpenSettings
}: NewProjectPageProps) {
  const [settings, setSettings] = useState<SettingsState>({ status: 'loading' })
  const [settingsAttempt, setSettingsAttempt] = useState(0)
  const [step, setStep] = useState<NewProjectStep>(resume?.intake ? 'direction' : 'seed')
  const [initialDraft] = useState(() => resume ?? readDraft())
  const [title, setTitle] = useState(initialDraft?.title ?? '')
  const [seed, setSeed] = useState(initialDraft?.seed ?? '')
  const [projectId, setProjectId] = useState<string | null>(resume?.id ?? null)
  const [attemptId, setAttemptId] = useState(resume?.attemptId ?? null)
  const selectionKey = 'novel-studio:direction:' + projectId + ':' + attemptId
  const [jobId, setJobId] = useState<string | null>(null)
  const [intake, setIntake] = useState<BlueprintIntake | null>(resume?.intake ?? null)
  const [direction, setDirection] = useState<BlueprintDirection | null>(() => {
    if (!resume?.intake) return null
    let id = resume.directionId
    try {
      id = window.localStorage.getItem(selectionKey) ?? id
    } catch {
      // Submitted selections can still be restored from the project database.
    }
    return resume.intake.directions.find(item => item.id === id) ?? null
  })
  const [starting, setStarting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [failedOperation, setFailedOperation] = useState<FailedOperation | null>(null)
  const [flowError, setFlowError] = useState<string | null>(null)
  const [cancelError, setCancelError] = useState<string | null>(null)
  const handledJobRef = useRef<string | null>(null)
  const fallbackTokenRef = useRef(0)

  const { job, error: pollError, refresh } = useJob(jobId, api)

  // Invalidates any in-flight `blueprint.get()` fallback on unmount so a late
  // continuation cannot call onComplete or write stale error state.
  useEffect(() => {
    return () => {
      fallbackTokenRef.current += 1
    }
  }, [])

  // Autosave the seed step so navigating away or closing the app never drops
  // the author's input. Once intake starts the seed lives in project.seed_text.
  useEffect(() => {
    if (step !== 'seed' || resume) return
    writeDraft({ title, seed })
  }, [step, title, seed, resume])

  useEffect(() => {
    let active = true
    setSettings({ status: 'loading' })

    api.ai
      .getSettings()
      .then((view) => {
        if (!active) return
        setSettings({
          status: 'ready',
          hasKey: view.providers.some((provider) => provider.hasKey)
        })
      })
      .catch((error: unknown) => {
        if (!active) return
        setSettings({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, settingsAttempt])

  function resetToSeed() {
    fallbackTokenRef.current += 1
    handledJobRef.current = null
    setStep('seed')
    setJobId(null)
    setIntake(null)
    setDirection(null)
    setFailedOperation(null)
    setFlowError(null)
    setCancelError(null)
    setCancelling(false)
    setRestarting(false)
  }

  // Reacts to terminal job snapshots. `handledJobRef` makes the transition
  // idempotent even when the captured `onComplete` changes identity.
  useEffect(() => {
    if (job === null) return
    const jobKey = `${job.id}:${job.status}`
    if (handledJobRef.current === jobKey) return

    if (job.status === 'cancelled') {
      handledJobRef.current = jobKey
      resetToSeed()
      return
    }

    if (job.status !== 'done') return

    if (step === 'understanding') {
      handledJobRef.current = jobKey
      const parsed = BlueprintIntakeSchema.safeParse(parseJson(job.outputJson))
      if (!parsed.success) {
        setFlowError('AI 返回的理解结果无法读取，请重试。')
        return
      }
      setAttemptId(job.id)
      setIntake(parsed.data)
      setDirection(null)
      setFlowError(null)
      setJobId(null)
      setStep('direction')
      return
    }

    if (step === 'generating') {
      handledJobRef.current = jobKey
      const parsed = BlueprintViewSchema.safeParse(parseJson(job.outputJson))
      if (parsed.success) {
        onComplete()
        return
      }

      // The job may omit/fail to serialize its output; the saved blueprint is
      // the source of truth for the review page, so try that before failing.
      const token = fallbackTokenRef.current + 1
      fallbackTokenRef.current = token
      api.blueprint
        .get()
        .then((view) => {
          if (fallbackTokenRef.current !== token) return
          const fallback = BlueprintViewSchema.safeParse(view)
          if (fallback.success) {
            onComplete()
          } else {
            setFlowError('AI 生成的蓝图无法读取，请重试。')
          }
        })
        .catch((error: unknown) => {
          if (fallbackTokenRef.current !== token) return
          setFlowError(`读取蓝图失败：${errorMessage(error)}`)
        })
        .finally(() => {
          if (fallbackTokenRef.current === token) {
            setJobId(null)
          }
        })
    }
    // Intentional dependency list: this effect must run only when the job
    // snapshot, step, api, or completion callback changes. `resetToSeed` is
    // redefined on every render (it only calls stable setters/refs), so listing
    // it would re-run the effect each render; `handledJobRef` makes repeated
    // evaluations of the same job snapshot a no-op.
  }, [job, step, api, onComplete])

  async function startIntake() {
    if (starting || seed.trim().length === 0) return

    setStarting(true)
    setFlowError(null)
    setCancelError(null)

    try {
      let activeProjectId = projectId
      if (activeProjectId === null) {
        try {
          const created = await api.projects.create({
            title: title.trim().length > 0 ? title.trim() : '未命名故事',
            permissionMode: 'director',
            reviewPreset: 'standard'
          })
          activeProjectId = created.id
          setProjectId(created.id)
        } catch (error) {
          setFailedOperation('create')
          setFlowError(`无法创建项目：${errorMessage(error)}`)
          return
        }
      }

      try {
        await api.projects.open({ projectId: activeProjectId })
      } catch (error) {
        setFailedOperation('open')
        setFlowError(`无法打开项目：${errorMessage(error)}`)
        return
      }

      try {
        const started = await api.blueprint.intake({ seed })
        // The server persists the seed when intake starts; the draft is no
        // longer the only copy.
        if (!resume) clearDraft()
        setFailedOperation(null)
        handledJobRef.current = null
        setJobId(started.id)
        setStep('understanding')
      } catch (error) {
        setFailedOperation('intake')
        setFlowError(`无法开始理解故事：${errorMessage(error)}`)
      }
    } finally {
      setStarting(false)
    }
  }

  /**
   * Retries only the operation that actually failed. In particular, an intake
   * failure retries the intake call itself rather than re-opening the project
   * (which R17 rejects while a job is live) and re-running paid work.
   */
  async function retryIntake() {
    if (starting || seed.trim().length === 0) return

    if (failedOperation !== 'intake' || projectId === null) {
      await startIntake()
      return
    }

    setStarting(true)
    setFlowError(null)
    setCancelError(null)

    try {
      const started = await api.blueprint.intake({ seed })
      if (!resume) clearDraft()
      setFailedOperation(null)
      handledJobRef.current = null
      setJobId(started.id)
      setStep('understanding')
    } catch (error) {
      setFailedOperation('intake')
      setFlowError(`无法开始理解故事：${errorMessage(error)}`)
    } finally {
      setStarting(false)
    }
  }

  async function startGenerate() {
    if (starting || intake === null || direction === null) return

    setStarting(true)
    setFlowError(null)
    setCancelError(null)

    try {
      const started = await api.blueprint.generate({
        intake, direction, ...(resume ? { projectId: resume.id } : {})
      })

      setFailedOperation(null)
      handledJobRef.current = null
      setJobId(started.id)
      setStep('generating')
    } catch (error) {
      setFailedOperation('generate')
      setFlowError(`无法开始生成蓝图：${errorMessage(error)}`)
    } finally {
      setStarting(false)
    }
  }

  async function handleCancelJob() {
    if (cancelling || restarting) return

    // Cancel immediately invalidates a pending blueprint.get() continuation.
    fallbackTokenRef.current += 1
    setCancelError(null)

    if (jobId === null) {
      resetToSeed()
      return
    }

    setCancelling(true)
    try {
      await api.jobs.cancel({ jobId })
      resetToSeed()
    } catch (error) {
      setCancelError(`取消失败：${errorMessage(error)}`)
    } finally {
      setCancelling(false)
    }
  }

  /**
   * Explicit restart after a poll failure. The old job may still be running,
   * so cancel it first; only a successful cancel starts replacement work.
   */
  async function handleRestartJob() {
    if (restarting || starting || cancelling) return

    const oldJobId = jobId
    setCancelError(null)
    setFlowError(null)
    setRestarting(true)

    if (oldJobId !== null) {
      // Stop polling the old job so its cancellation snapshot cannot reset the
      // wizard while the restart is being prepared.
      setJobId(null)
      try {
        await api.jobs.cancel({ jobId: oldJobId })
      } catch (error) {
        setJobId(oldJobId)
        setCancelError(`无法取消旧任务：${errorMessage(error)}`)
        setRestarting(false)
        return
      }
    }

    setRestarting(false)
    if (step === 'generating') {
      await startGenerate()
    } else {
      await retryIntake()
    }
  }

  function handleRetry() {
    if (failedOperation === 'generate') {
      void startGenerate()
      return
    }
    if (failedOperation === 'intake') {
      void retryIntake()
      return
    }
    if (failedOperation === 'create' || failedOperation === 'open') {
      void startIntake()
      return
    }
    if (step === 'generating') {
      void startGenerate()
    } else {
      void retryIntake()
    }
  }

  const jobFailure =
    job !== null && job.status === 'error'
      ? job.error !== undefined && job.error.trim().length > 0
        ? job.error
        : 'AI 任务失败，请重试。'
      : null
  const startError = flowError ?? jobFailure
  const isLiveJob = step === 'understanding' || step === 'generating'
  const hideBack = isLiveJob || starting

  const railItems: RailItem[] = [
    { id: 'seed', label: '1 · 故事种子', active: step === 'seed' },
    {
      id: 'intake',
      label: '2 · 理解与方向',
      active: step === 'understanding' || step === 'direction'
    },
    { id: 'generate', label: '3 · 生成蓝图', active: step === 'generating' }
  ]

  function renderJobError(title: string) {
    if (startError === null) return null
    return (
      <div className="alert alert-danger alert-stack" role="alert">
        <div className="alert-body">
          <strong>{title}</strong>
          <p>{startError}</p>
        </div>
        <div className="alert-actions">
          <Button onClick={handleRetry} disabled={starting}>
            重试
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              void handleCancelJob()
            }}
            disabled={cancelling}
          >
            取消任务
          </Button>
        </div>
      </div>
    )
  }

  /**
   * Poll failure recovery: the job itself may still be running, so offer to
   * resume polling in place. Restarting is explicit and cancels the old job
   * first, preventing a second, concurrently billed AI job.
   */
  function renderPollError(title: string, restartLabel: string) {
    if (pollError === null) return null
    return (
      <div className="alert alert-danger alert-stack" role="alert">
        <div className="alert-body">
          <strong>{title}</strong>
          <p>{pollError}</p>
          <p className="wizard-hint-text">
            任务可能仍在后台运行。先重新查询状态；如需重来，会先取消旧任务。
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
            {restarting ? '正在重来…' : restartLabel}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              void handleCancelJob()
            }}
            disabled={cancelling || restarting}
          >
            取消任务
          </Button>
        </div>
      </div>
    )
  }

  function renderStep() {
    if (step === 'seed') {
      return (
        <>
          {startError !== null ? (
            <div className="alert alert-danger" role="alert">
              <div className="alert-body">
                <strong>无法开始</strong>
                <p>{startError}</p>
              </div>
              <Button onClick={handleRetry} disabled={starting}>
                重试
              </Button>
            </div>
          ) : null}
          <SeedForm
            fixedTitle={!!resume}
            title={title}
            seed={seed}
            submitting={starting}
            onTitleChange={setTitle}
            onSeedChange={setSeed}
            onSubmit={() => {
              void startIntake()
            }}
          />
        </>
      )
    }

    if (step === 'understanding') {
      if (pollError !== null) {
        return (
          <>
            {renderPollError('理解状态读取失败', '重新理解')}
            {cancelError !== null ? (
              <p className="wizard-inline-error" role="alert">
                {cancelError}
              </p>
            ) : null}
          </>
        )
      }
      if (startError !== null) {
        return (
          <>
            {renderJobError('理解失败')}
            {cancelError !== null ? (
              <p className="wizard-inline-error" role="alert">
                {cancelError}
              </p>
            ) : null}
          </>
        )
      }
      return (
        <>
          <GenerationProgress
            title="AI 正在理解你的故事"
            description="它先复述理解、找出锚点，再标出还缺的空白。"
            progress={job?.progress ?? 0}
            status={job?.status}
            cancelLabel="取消任务"
            cancelling={cancelling}
            onCancel={() => {
              void handleCancelJob()
            }}
          />
          {cancelError !== null ? (
            <p className="wizard-inline-error" role="alert">
              {cancelError}
            </p>
          ) : null}
        </>
      )
    }

    if (step === 'direction') {
      if (intake === null) return null
      return (
        <>
          {startError !== null ? (
            <div className="alert alert-danger" role="alert">
              <div className="alert-body">
                <strong>生成蓝图失败</strong>
                <p>{startError}</p>
                <p>重试将重新请求完整蓝图，可能再次计费。已保存的故事理解和方向会保留。</p>
              </div>
              <Button onClick={handleRetry} disabled={starting}>
                重试
              </Button>
            </div>
          ) : null}

          {seed && (
            <details>
              <summary>查看故事种子</summary>
              <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{seed}</p>
            </details>
          )}
          <IntakeSummary intake={intake} />
          <DirectionPicker
            directions={intake.directions}
            selectedId={direction?.id ?? null}
            onSelect={(choice) => {
              setDirection(choice)
              try {
                window.localStorage.setItem(selectionKey, choice.id)
              } catch {
                // The submitted choice will be persisted by the generation job.
              }
            }}
          />

          <div className="wizard-foot">
            <p className="wizard-note">
              生成蓝图可能触发格式回退和结构修复，每次请求都可能计费。可在成本页核对请求明细和预估费用。
            </p>
            <Button
              variant="primary"
              onClick={() => {
                void startGenerate()
              }}
              disabled={direction === null || starting}
            >
              生成蓝图
            </Button>
          </div>
        </>
      )
    }

    if (pollError !== null) {
      return (
        <>
          {renderPollError('生成状态读取失败', '重新生成')}
          {cancelError !== null ? (
            <p className="wizard-inline-error" role="alert">
              {cancelError}
            </p>
          ) : null}
        </>
      )
    }

    if (startError !== null) {
      return (
        <>
          {renderJobError('生成失败')}
          {cancelError !== null ? (
            <p className="wizard-inline-error" role="alert">
              {cancelError}
            </p>
          ) : null}
        </>
      )
    }

    return (
      <>
        <GenerationProgress
          title="正在生成蓝图"
          description="AI 正在把理解和方向铺成可审阅的蓝图。"
          progress={job?.progress ?? 0}
          status={job?.status}
          cancelLabel="取消生成"
          cancelling={cancelling}
          onCancel={() => {
            void handleCancelJob()
          }}
        />
        {direction !== null ? (
          <p className="wizard-hint-text">已选方向：{direction.title}</p>
        ) : null}
        {cancelError !== null ? (
          <p className="wizard-inline-error" role="alert">
            {cancelError}
          </p>
        ) : null}
      </>
    )
  }

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="新建故事"
          actions={
            hideBack ? undefined : (
              <Button variant="ghost" onClick={onCancel}>
                返回书库
              </Button>
            )
          }
        />
      }
      rail={<Rail title="创作向导" items={railItems} />}
      statusbar={
        <Statusbar>新建故事 · {STEP_LABELS[step]} · 数据保存在本机</Statusbar>
      }
    >
      <div className="wizard-page">
        <header className="wizard-head">
          <p className="eyebrow">创作向导</p>
          <h1 className="wizard-title">{resume ? '继续创作《' + resume.title + '》' : '新建故事'}</h1>
          {resume && (
            <p className="wizard-note">
              {intake ? '已恢复故事理解，请确认方向后生成蓝图。' :
                '尚未生成蓝图，请核对故事种子后继续。找不到原文时可在此补填。'}
              恢复不会自动调用 AI。
            </p>
          )}
          <p className="wizard-subtitle">从一句话开始，让 AI 陪你把它铺成蓝图纸。</p>
        </header>

        {settings.status === 'loading' ? (
          <section className="wizard-loading" aria-busy="true">
            <p role="status">正在载入 AI 设置…</p>
          </section>
        ) : null}

        {settings.status === 'error' ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-body">
              <strong>AI 设置载入失败</strong>
              <p>{settings.message}</p>
            </div>
            <Button onClick={() => setSettingsAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : null}

        {settings.status === 'ready' && !settings.hasKey ? (
          <EmptyState
            title="先配置 AI"
            description="还没有可用的 AI 服务。配置好服务与 Key，再回来开始你的故事。"
            mark="AI"
            action={
              onOpenSettings ? (
                <Button variant="primary" onClick={onOpenSettings}>
                  去设置 AI
                </Button>
              ) : null
            }
          />
        ) : null}

        {settings.status === 'ready' && settings.hasKey ? renderStep() : null}
      </div>
    </AppShell>
  )
}
