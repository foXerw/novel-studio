import {
  BlueprintIntakeSchema,
  BlueprintViewSchema,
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
  api: UiApi
  onCancel: () => void
  onComplete: () => void
  onOpenSettings?: () => void
}

type SettingsState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; hasKey: boolean }

const STEP_LABELS: Record<NewProjectStep, string> = {
  seed: '第 1 步 · 故事种子',
  understanding: 'AI 理解中',
  direction: '第 2 步 · 理解与方向',
  generating: '第 3 步 · 生成蓝图'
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
  api,
  onCancel,
  onComplete,
  onOpenSettings
}: NewProjectPageProps) {
  const [settings, setSettings] = useState<SettingsState>({ status: 'loading' })
  const [settingsAttempt, setSettingsAttempt] = useState(0)
  const [step, setStep] = useState<NewProjectStep>('seed')
  const [title, setTitle] = useState('')
  const [seed, setSeed] = useState('')
  const [projectId, setProjectId] = useState<string | null>(null)
  const [jobId, setJobId] = useState<string | null>(null)
  const [intake, setIntake] = useState<BlueprintIntake | null>(null)
  const [direction, setDirection] = useState<BlueprintDirection | null>(null)
  const [starting, setStarting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [flowError, setFlowError] = useState<string | null>(null)
  const [cancelError, setCancelError] = useState<string | null>(null)
  const handledJobRef = useRef<string | null>(null)

  const { job, error: pollError } = useJob(jobId, api)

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
    handledJobRef.current = null
    setStep('seed')
    setJobId(null)
    setIntake(null)
    setDirection(null)
    setFlowError(null)
    setCancelError(null)
    setCancelling(false)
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
      api.blueprint
        .get()
        .then((view) => {
          const fallback = BlueprintViewSchema.safeParse(view)
          if (fallback.success) {
            onComplete()
          } else {
            setFlowError('AI 生成的蓝图无法读取，请重试。')
          }
        })
        .catch((error: unknown) => {
          setFlowError(`读取蓝图失败：${errorMessage(error)}`)
        })
        .finally(() => {
          setJobId(null)
        })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job, step, api, onComplete])

  async function startIntake() {
    if (starting || seed.trim().length === 0) return

    setStarting(true)
    setFlowError(null)
    setCancelError(null)

    try {
      let activeProjectId = projectId
      if (activeProjectId === null) {
        const created = await api.projects.create({
          title: title.trim().length > 0 ? title.trim() : '未命名故事',
          permissionMode: 'director',
          reviewPreset: 'standard'
        })
        activeProjectId = created.id
        setProjectId(created.id)
      }

      await api.projects.open({ projectId: activeProjectId })
      const started = await api.blueprint.intake({ seed })

      handledJobRef.current = null
      setJobId(started.id)
      setStep('understanding')
    } catch (error) {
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
      const started = await api.blueprint.generate({ intake, direction })

      handledJobRef.current = null
      setJobId(started.id)
      setStep('generating')
    } catch (error) {
      setFlowError(`无法开始生成蓝图：${errorMessage(error)}`)
    } finally {
      setStarting(false)
    }
  }

  async function handleCancelJob() {
    if (cancelling) return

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

  function handleRetry() {
    if (step === 'generating') {
      void startGenerate()
    } else {
      void startIntake()
    }
  }

  const jobFailure =
    job !== null && job.status === 'error'
      ? job.error !== undefined && job.error.trim().length > 0
        ? job.error
        : 'AI 任务失败，请重试。'
      : null
  const activeError = flowError ?? pollError ?? jobFailure
  const isLiveJob = step === 'understanding' || step === 'generating'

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
    if (activeError === null) return null
    return (
      <div className="alert alert-danger" role="alert">
        <div className="alert-body">
          <strong>{title}</strong>
          <p>{activeError}</p>
        </div>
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
    )
  }

  function renderStep() {
    if (step === 'seed') {
      return (
        <>
          {activeError !== null ? (
            <div className="alert alert-danger" role="alert">
              <div className="alert-body">
                <strong>无法开始</strong>
                <p>{activeError}</p>
              </div>
              <Button onClick={handleRetry} disabled={starting}>
                重试
              </Button>
            </div>
          ) : null}
          <SeedForm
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
      if (activeError !== null) {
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
          {activeError !== null ? (
            <div className="alert alert-danger" role="alert">
              <div className="alert-body">
                <strong>生成蓝图失败</strong>
                <p>{activeError}</p>
              </div>
              <Button onClick={handleRetry} disabled={starting}>
                重试
              </Button>
            </div>
          ) : null}

          <IntakeSummary intake={intake} />
          <DirectionPicker
            directions={intake.directions}
            selectedId={direction?.id ?? null}
            onSelect={setDirection}
          />

          <div className="wizard-foot">
            <p className="wizard-note">
              先选方向再写蓝图，比直接生成更不容易跑偏；仍然只花一次蓝图的钱。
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

    if (activeError !== null) {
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
            isLiveJob ? undefined : (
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
          <h1 className="wizard-title">新建故事</h1>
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
