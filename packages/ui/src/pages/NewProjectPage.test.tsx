import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { BlueprintIntake, BlueprintView, ProjectSummary } from '@novel-studio/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  makeJob,
  makeProject,
  makeProviderView,
  makeSettingsView,
  mockApi
} from '../test/mockApi'
import { NewProjectPage } from './NewProjectPage'

const configuredSettings = makeSettingsView({
  providers: [makeProviderView({ hasKey: true, keyMask: 'sk-…abcd' })],
  defaultProviderId: 'p1'
})

const DRAFT_STORAGE_KEY = 'novel-studio:new-project-draft'

const intakeFixture: BlueprintIntake = {
  premise: '一座城市在午夜消失，只有守夜人记得它。',
  anchors: [
    {
      title: '城市在午夜消失',
      description: '第一夜的钟声之后，整座城市从地图上消失。',
      type: 'event',
      hardness: 'must'
    }
  ],
  gaps: ['守夜人为什么能记得？'],
  directions: [
    {
      id: 'dir-cold',
      title: '冷峻悬疑',
      tone: '冷、克制',
      summary: '追查城市消失的代价，是守夜人逐渐失去记忆。'
    },
    {
      id: 'dir-warm',
      title: '温柔奇幻',
      tone: '暖、缓慢',
      summary: '守夜人与城市的最后一场告别。'
    }
  ]
}

const blueprintFixture: BlueprintView = {
  premise: intakeFixture.premise,
  storyContract: {
    genre: '奇幻',
    tone: '悬疑',
    themes: ['记忆'],
    audience: '成人',
    endingDirection: '苦甜'
  },
  entities: [],
  bibleEntries: [],
  anchors: [],
  planItems: [],
  mustAnchorCount: 0,
  approvedMustAnchorCount: 0,
  approved: false
}

const intakeDoneJob = makeJob({
  id: 'job-intake',
  status: 'done',
  progress: 1,
  outputJson: JSON.stringify(intakeFixture)
})

const generateDoneJob = makeJob({
  id: 'job-generate',
  status: 'done',
  progress: 1,
  outputJson: JSON.stringify(blueprintFixture)
})

interface RenderOptions {
  getSettings?: UiApi['ai']['getSettings']
  create?: UiApi['projects']['create']
  open?: UiApi['projects']['open']
  intake?: UiApi['blueprint']['intake']
  generate?: UiApi['blueprint']['generate']
  blueprintGet?: UiApi['blueprint']['get']
  jobsGet?: UiApi['jobs']['get']
  jobsCancel?: UiApi['jobs']['cancel']
}

function renderWizard(options: RenderOptions = {}) {
  const api = mockApi({
    ai: { getSettings: options.getSettings ?? (async () => configuredSettings) },
    create: options.create,
    open: options.open,
    blueprint: {
      intake: options.intake,
      generate: options.generate,
      get: options.blueprintGet
    },
    jobs: { get: options.jobsGet, cancel: options.jobsCancel }
  })
  const onCancel = vi.fn()
  const onComplete = vi.fn()
  const onOpenSettings = vi.fn()

  const view = render(
    <NewProjectPage
      api={api}
      onCancel={onCancel}
      onComplete={onComplete}
      onOpenSettings={onOpenSettings}
    />
  )

  return { api, onCancel, onComplete, onOpenSettings, unmount: view.unmount }
}

async function fillSeed(seed: string, title?: string) {
  const textarea = await screen.findByLabelText('你的故事')
  if (title !== undefined) {
    fireEvent.change(screen.getByLabelText('书名（可选）'), { target: { value: title } })
  }
  fireEvent.change(textarea, { target: { value: seed } })
  fireEvent.click(screen.getByRole('button', { name: '让 AI 理解我的故事' }))
  return textarea
}

function runningIntakeApi() {
  return {
    intake: vi.fn<UiApi['blueprint']['intake']>(async () => makeJob({ id: 'job-intake' })),
    jobsGet: vi.fn<UiApi['jobs']['get']>(async () =>
      makeJob({ id: 'job-intake', status: 'running', progress: 0.2 })
    )
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function chooseColdDirectionAndGenerate() {
  await screen.findByText('AI 的理解')
  fireEvent.click(screen.getByRole('radio', { name: '冷峻悬疑' }))
  fireEvent.click(screen.getByRole('button', { name: '生成蓝图' }))
}

describe('NewProjectPage', () => {
  it('resumes the same seed without creating or billing until explicitly submitted', async () => {
    const create = vi.fn<UiApi['projects']['create']>()
    const open = vi.fn(async () => makeProject())
    const { intake, jobsGet } = runningIntakeApi()
    const api = mockApi({ create, open, ai: { getSettings: async () => configuredSettings },
      blueprint: { intake }, jobs: { get: jobsGet } })
    const resume = { id: 'old', title: '原书', seed: '旧种子', attemptId: null, intake: null, directionId: null }
    render(<NewProjectPage api={api} resume={resume} onCancel={vi.fn()} onComplete={vi.fn()} />)
    expect(await screen.findByLabelText('你的故事')).toHaveValue('旧种子')
    expect(intake).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '让 AI 理解我的故事' }))
    await waitFor(() => expect(intake).toHaveBeenCalledWith({ seed: '旧种子' }))
    expect(create).not.toHaveBeenCalled()
    expect(open).toHaveBeenCalledWith({ projectId: 'old' })
  })

  it('restores submitted and locally selected directions without automatic requests', async () => {
    const generate = vi.fn<UiApi['blueprint']['generate']>()
    const api = mockApi({ ai: { getSettings: async () => configuredSettings }, blueprint: { generate } })
    const resume = { id: 'old', title: '原书', seed: '旧种子', attemptId: 'a', intake: intakeFixture, directionId: 'dir-cold' }
    const wizard = <NewProjectPage api={api} resume={resume} onCancel={vi.fn()} onComplete={vi.fn()} />
    const first = render(wizard)
    expect(await screen.findByLabelText('冷峻悬疑')).toBeChecked()
    fireEvent.click(screen.getByLabelText('温柔奇幻'))
    first.unmount()
    render(wizard)
    expect(await screen.findByLabelText('温柔奇幻')).toBeChecked()
    expect(generate).not.toHaveBeenCalled()
  })

  beforeEach(() => {
    window.localStorage.clear()
  })

  it('keeps continue disabled until the seed has text', async () => {
    renderWizard()

    const seed = await screen.findByLabelText('你的故事')
    const submit = screen.getByRole('button', { name: '让 AI 理解我的故事' })

    expect(screen.getByText(/不需要大纲、不需要提示词技巧/)).toBeInTheDocument()
    expect(submit).toBeDisabled()

    fireEvent.change(seed, { target: { value: '一句话' } })
    expect(submit).toBeEnabled()

    fireEvent.change(seed, { target: { value: '   ' } })
    expect(submit).toBeDisabled()
  })

  it('offers the AI settings action when no provider has a key', async () => {
    const { onOpenSettings } = renderWizard({
      getSettings: async () =>
        makeSettingsView({
          providers: [makeProviderView({ hasKey: false })],
          defaultProviderId: 'p1'
        })
    })

    const action = await screen.findByRole('button', { name: '去设置 AI' })
    expect(screen.queryByLabelText('你的故事')).not.toBeInTheDocument()

    fireEvent.click(action)
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('shows a Chinese settings error and retries', async () => {
    const getSettings = vi
      .fn<UiApi['ai']['getSettings']>()
      .mockRejectedValueOnce(new Error('数据库不可用'))
      .mockResolvedValueOnce(configuredSettings)

    renderWizard({ getSettings })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('AI 设置载入失败')
    expect(alert).toHaveTextContent('数据库不可用')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByLabelText('你的故事')).toBeInTheDocument()
  })

  it('creates and opens the project before starting intake', async () => {
    const create = vi.fn<UiApi['projects']['create']>(async (input) =>
      makeProject({ id: 'p-new', name: input.title })
    )
    const open = vi.fn<UiApi['projects']['open']>(async ({ projectId }) =>
      makeProject({ id: projectId })
    )
    const { intake, jobsGet } = runningIntakeApi()

    renderWizard({ create, open, intake, jobsGet })
    await fillSeed('城市在午夜消失', '雾城')

    await waitFor(() => expect(intake).toHaveBeenCalledTimes(1))
    expect(create).toHaveBeenCalledWith({
      title: '雾城',
      permissionMode: 'director',
      reviewPreset: 'standard'
    })
    expect(open).toHaveBeenCalledWith({ projectId: 'p-new' })
    expect(intake).toHaveBeenCalledWith({ seed: '城市在午夜消失' })
    expect(await screen.findByText('AI 正在理解你的故事')).toBeInTheDocument()
  })

  it('restores an unsaved seed draft after unmounting', async () => {
    const first = renderWizard()
    const seedInput = await screen.findByLabelText('你的故事')
    fireEvent.change(screen.getByLabelText('书名（可选）'), { target: { value: '雾城' } })
    fireEvent.change(seedInput, { target: { value: '城市在午夜消失' } })
    first.unmount()

    renderWizard()

    expect(await screen.findByLabelText('你的故事')).toHaveValue('城市在午夜消失')
    expect(screen.getByLabelText('书名（可选）')).toHaveValue('雾城')
  })

  it('clears the seed draft once the project is created and intake starts', async () => {
    const create = vi.fn<UiApi['projects']['create']>(async (input) =>
      makeProject({ id: 'p-new', name: input.title })
    )
    const open = vi.fn<UiApi['projects']['open']>(async ({ projectId }) =>
      makeProject({ id: projectId })
    )
    const { intake, jobsGet } = runningIntakeApi()

    renderWizard({ create, open, intake, jobsGet })
    const seedInput = await screen.findByLabelText('你的故事')
    fireEvent.change(seedInput, { target: { value: '城市在午夜消失' } })
    await waitFor(() =>
      expect(window.localStorage.getItem(DRAFT_STORAGE_KEY)).toContain('城市在午夜消失')
    )

    fireEvent.click(screen.getByRole('button', { name: '让 AI 理解我的故事' }))

    await waitFor(() => expect(intake).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(window.localStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull())
    expect(create).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('falls back to 未命名故事 when the book title is blank', async () => {
    const create = vi.fn<UiApi['projects']['create']>(async (input) =>
      makeProject({ id: 'p-new', name: input.title })
    )
    const { intake, jobsGet } = runningIntakeApi()

    renderWizard({ create, intake, jobsGet })
    await fillSeed('一段故事')

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create).toHaveBeenCalledWith({
      title: '未命名故事',
      permissionMode: 'director',
      reviewPreset: 'standard'
    })
  })

  it('renders the intake premise, anchors, gaps, and directions', async () => {
    const { intake, jobsGet } = {
      intake: vi.fn<UiApi['blueprint']['intake']>(async () =>
        makeJob({ id: 'job-intake' })
      ),
      jobsGet: vi.fn<UiApi['jobs']['get']>(async () => intakeDoneJob)
    }

    renderWizard({ intake, jobsGet })
    await fillSeed('午夜时，地图上的城市不见了。')

    expect(await screen.findByText('AI 的理解')).toBeInTheDocument()
    fireEvent.click(screen.getByText('查看故事种子'))
    expect(screen.getByText('午夜时，地图上的城市不见了。')).toBeVisible()
    expect(screen.getByText(intakeFixture.premise)).toBeInTheDocument()
    expect(screen.getByText('城市在午夜消失')).toBeInTheDocument()
    expect(screen.getByText('守夜人为什么能记得？')).toBeInTheDocument()
    expect(screen.getByText('冷峻悬疑')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '冷峻悬疑' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '温柔奇幻' })).toBeInTheDocument()
  })

  it('requires a direction before generating and calls blueprint.generate', async () => {
    const generate = vi.fn<UiApi['blueprint']['generate']>(async () =>
      makeJob({ id: 'job-generate' })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      jobId === 'job-intake' ? intakeDoneJob : generateDoneJob
    )
    const { onComplete } = renderWizard({
      intake: vi.fn(async () => makeJob({ id: 'job-intake' })),
      generate,
      jobsGet
    })

    await fillSeed('城市在午夜消失')
    await screen.findByText('AI 的理解')

    const button = screen.getByRole('button', { name: '生成蓝图' })
    expect(button).toBeDisabled()

    fireEvent.click(screen.getByRole('radio', { name: '冷峻悬疑' }))
    expect(button).toBeEnabled()

    fireEvent.click(button)
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1))
    expect(generate).toHaveBeenCalledWith({
      intake: intakeFixture,
      direction: intakeFixture.directions[0]
    })
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
  })

  it('shows job progress while understanding', async () => {
    const { intake, jobsGet } = {
      intake: vi.fn<UiApi['blueprint']['intake']>(async () =>
        makeJob({ id: 'job-intake' })
      ),
      jobsGet: vi.fn<UiApi['jobs']['get']>(async () =>
        makeJob({ id: 'job-intake', status: 'running', progress: 0.42 })
      )
    }

    renderWizard({ intake, jobsGet })
    await fillSeed('城市在午夜消失')

    const bar = await screen.findByRole('progressbar')
    await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '42'))
    expect(screen.getByText(/42%/)).toBeInTheDocument()
    expect(screen.getByText('AI 正在理解你的故事')).toBeInTheDocument()
  })

  it('shows the job error and retries intake', async () => {
    const intake = vi
      .fn<UiApi['blueprint']['intake']>()
      .mockResolvedValueOnce(makeJob({ id: 'job-intake-1' }))
      .mockResolvedValueOnce(makeJob({ id: 'job-intake-2' }))
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      jobId === 'job-intake-1'
        ? makeJob({ id: jobId, status: 'error', error: 'AI 调用失败：网络错误' })
        : makeJob({
            id: jobId,
            status: 'done',
            progress: 1,
            outputJson: JSON.stringify(intakeFixture)
          })
    )

    renderWizard({ intake, jobsGet })
    await fillSeed('城市在午夜消失')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('AI 调用失败：网络错误')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(intake).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('AI 的理解')).toBeInTheDocument()
  })

  it('retries blueprint generation after a job error', async () => {
    const generate = vi
      .fn<UiApi['blueprint']['generate']>()
      .mockResolvedValueOnce(makeJob({ id: 'job-generate-1' }))
      .mockResolvedValueOnce(makeJob({ id: 'job-generate-2' }))
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) => {
      if (jobId === 'job-intake') {
        return intakeDoneJob
      }
      if (jobId === 'job-generate-1') {
        return makeJob({ id: jobId, status: 'error', error: 'AI 生成失败：超时' })
      }
      return generateDoneJob
    })
    const { onComplete } = renderWizard({
      intake: vi.fn(async () => makeJob({ id: 'job-intake' })),
      generate,
      jobsGet
    })

    await fillSeed('城市在午夜消失')
    await screen.findByText('AI 的理解')
    fireEvent.click(screen.getByRole('radio', { name: '冷峻悬疑' }))
    fireEvent.click(screen.getByRole('button', { name: '生成蓝图' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('AI 生成失败：超时')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
  })

  it('cancels a live job and returns to the seed step', async () => {
    const intake = vi.fn<UiApi['blueprint']['intake']>(async () =>
      makeJob({ id: 'job-intake' })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async () =>
      makeJob({ id: 'job-intake', status: 'running', progress: 0.2 })
    )
    const jobsCancel = vi.fn<UiApi['jobs']['cancel']>(async ({ jobId }) =>
      makeJob({ id: jobId, status: 'cancelled' })
    )

    renderWizard({ intake, jobsGet, jobsCancel })
    await fillSeed('留下的种子')
    await screen.findByRole('progressbar')

    fireEvent.click(screen.getByRole('button', { name: '取消任务' }))

    await waitFor(() => expect(jobsCancel).toHaveBeenCalledWith({ jobId: 'job-intake' }))
    const seed = await screen.findByLabelText('你的故事')
    expect(seed).toHaveValue('留下的种子')
    expect(screen.getByRole('button', { name: '让 AI 理解我的故事' })).toBeEnabled()
  })

  it('does not offer back navigation while generating', async () => {
    const generate = vi.fn<UiApi['blueprint']['generate']>(async () =>
      makeJob({ id: 'job-generate' })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      jobId === 'job-intake'
        ? intakeDoneJob
        : makeJob({ id: 'job-generate', status: 'running', progress: 0.6 })
    )

    renderWizard({
      intake: vi.fn(async () => makeJob({ id: 'job-intake' })),
      generate,
      jobsGet
    })
    await fillSeed('城市在午夜消失')
    await screen.findByText('AI 的理解')
    fireEvent.click(screen.getByRole('radio', { name: '冷峻悬疑' }))
    fireEvent.click(screen.getByRole('button', { name: '生成蓝图' }))

    expect(await screen.findByText('正在生成蓝图')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '返回书库' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '取消生成' })).toBeInTheDocument()
  })

  it('falls back to the saved blueprint when the job output is unreadable', async () => {
    const generate = vi.fn<UiApi['blueprint']['generate']>(async () =>
      makeJob({ id: 'job-generate' })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      jobId === 'job-intake'
        ? intakeDoneJob
        : makeJob({ id: 'job-generate', status: 'done', progress: 1 })
    )
    const blueprintGet = vi.fn<UiApi['blueprint']['get']>(async () => blueprintFixture)
    const { onComplete } = renderWizard({
      intake: vi.fn(async () => makeJob({ id: 'job-intake' })),
      generate,
      jobsGet,
      blueprintGet
    })

    await fillSeed('城市在午夜消失')
    await screen.findByText('AI 的理解')
    fireEvent.click(screen.getByRole('radio', { name: '冷峻悬疑' }))
    fireEvent.click(screen.getByRole('button', { name: '生成蓝图' }))

    await waitFor(() => expect(blueprintGet).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
  })

  it('retries a rejected generate without restarting intake and keeps the direction', async () => {
    const intake = vi.fn<UiApi['blueprint']['intake']>(async () =>
      makeJob({ id: 'job-intake' })
    )
    const generate = vi
      .fn<UiApi['blueprint']['generate']>()
      .mockRejectedValueOnce(new Error('网络中断'))
      .mockResolvedValueOnce(makeJob({ id: 'job-generate' }))
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      jobId === 'job-intake' ? intakeDoneJob : generateDoneJob
    )
    const { onComplete } = renderWizard({ intake, generate, jobsGet })

    await fillSeed('城市在午夜消失')
    await chooseColdDirectionAndGenerate()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('无法开始生成蓝图：网络中断')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2))
    expect(intake).toHaveBeenCalledTimes(1)
    expect(generate).toHaveBeenNthCalledWith(2, {
      intake: intakeFixture,
      direction: intakeFixture.directions[0]
    })
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
  })

  it('resumes polling the existing job after a poll error instead of starting another generate', async () => {
    const intake = vi.fn(async () => makeJob({ id: 'job-intake' }))
    const generate = vi.fn<UiApi['blueprint']['generate']>(async () =>
      makeJob({ id: 'job-generate' })
    )
    let generatePolls = 0
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) => {
      if (jobId === 'job-intake') {
        return intakeDoneJob
      }
      generatePolls += 1
      if (generatePolls === 1) {
        throw new UiError('INTERNAL', '读取任务状态失败，请稍后重试。')
      }
      return generateDoneJob
    })
    const { onComplete } = renderWizard({ intake, generate, jobsGet })

    await fillSeed('城市在午夜消失')
    await chooseColdDirectionAndGenerate()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('读取任务状态失败，请稍后重试。')

    fireEvent.click(screen.getByRole('button', { name: '重新查询状态' }))

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('cancels the old job before restarting generation', async () => {
    const intake = vi.fn(async () => makeJob({ id: 'job-intake' }))
    const generate = vi
      .fn<UiApi['blueprint']['generate']>()
      .mockResolvedValueOnce(makeJob({ id: 'job-generate-1' }))
      .mockResolvedValueOnce(makeJob({ id: 'job-generate-2' }))
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) => {
      if (jobId === 'job-intake') {
        return intakeDoneJob
      }
      if (jobId === 'job-generate-1') {
        throw new UiError('INTERNAL', '轮询失败')
      }
      return generateDoneJob
    })
    const jobsCancel = vi.fn<UiApi['jobs']['cancel']>(async ({ jobId }) =>
      makeJob({ id: jobId, status: 'cancelled' })
    )
    const { onComplete } = renderWizard({ intake, generate, jobsGet, jobsCancel })

    await fillSeed('城市在午夜消失')
    await chooseColdDirectionAndGenerate()

    expect(await screen.findByText('轮询失败')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }))

    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2))
    expect(jobsCancel).toHaveBeenCalledWith({ jobId: 'job-generate-1' })
    expect(jobsCancel.mock.invocationCallOrder[0]!).toBeLessThan(
      generate.mock.invocationCallOrder[1]!
    )
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1))
  })

  it('does not restart when cancelling the old job fails', async () => {
    const intake = vi.fn(async () => makeJob({ id: 'job-intake' }))
    const generate = vi.fn<UiApi['blueprint']['generate']>(async () =>
      makeJob({ id: 'job-generate' })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) => {
      if (jobId === 'job-intake') {
        return intakeDoneJob
      }
      throw new UiError('INTERNAL', '轮询失败')
    })
    const jobsCancel = vi.fn<UiApi['jobs']['cancel']>(async () => {
      throw new UiError('INTERNAL', '无法取消')
    })
    const { onComplete } = renderWizard({ intake, generate, jobsGet, jobsCancel })

    await fillSeed('城市在午夜消失')
    await chooseColdDirectionAndGenerate()

    expect(await screen.findByText('轮询失败')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新生成' }))

    await waitFor(() => {
      expect(screen.getByText('无法取消旧任务：无法取消')).toBeInTheDocument()
    })
    expect(generate).toHaveBeenCalledTimes(1)
    expect(onComplete).not.toHaveBeenCalled()
  })

  it('ignores a late blueprint fallback after the job is cancelled', async () => {
    const fallback = deferred<BlueprintView | null>()
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      jobId === 'job-intake'
        ? intakeDoneJob
        : makeJob({ id: 'job-generate', status: 'done', progress: 1 })
    )
    const blueprintGet = vi.fn<UiApi['blueprint']['get']>(() => fallback.promise)
    const jobsCancel = vi.fn<UiApi['jobs']['cancel']>(async ({ jobId }) =>
      makeJob({ id: jobId, status: 'cancelled' })
    )
    const { onComplete } = renderWizard({
      intake: vi.fn(async () => makeJob({ id: 'job-intake' })),
      generate: vi.fn(async () => makeJob({ id: 'job-generate' })),
      jobsGet,
      blueprintGet,
      jobsCancel
    })

    await fillSeed('城市在午夜消失')
    await chooseColdDirectionAndGenerate()
    await waitFor(() => expect(blueprintGet).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: '取消生成' }))
    await waitFor(() => expect(jobsCancel).toHaveBeenCalledWith({ jobId: 'job-generate' }))

    await act(async () => {
      fallback.resolve(blueprintFixture)
      await Promise.resolve()
    })

    expect(onComplete).not.toHaveBeenCalled()
    expect(await screen.findByLabelText('你的故事')).toBeInTheDocument()
  })

  it('ignores a late blueprint fallback after the page unmounts', async () => {
    const fallback = deferred<BlueprintView | null>()
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      jobId === 'job-intake'
        ? intakeDoneJob
        : makeJob({ id: 'job-generate', status: 'done', progress: 1 })
    )
    const blueprintGet = vi.fn<UiApi['blueprint']['get']>(() => fallback.promise)
    const { onComplete, unmount } = renderWizard({
      intake: vi.fn(async () => makeJob({ id: 'job-intake' })),
      generate: vi.fn(async () => makeJob({ id: 'job-generate' })),
      jobsGet,
      blueprintGet
    })

    await fillSeed('城市在午夜消失')
    await chooseColdDirectionAndGenerate()
    await waitFor(() => expect(blueprintGet).toHaveBeenCalledTimes(1))

    unmount()

    await act(async () => {
      fallback.resolve(blueprintFixture)
      await Promise.resolve()
    })

    expect(onComplete).not.toHaveBeenCalled()
  })

  it('hides the back action while the initial request is in flight', async () => {
    let resolveCreate!: (project: ProjectSummary) => void
    const create = vi.fn<UiApi['projects']['create']>(
      () =>
        new Promise<ProjectSummary>((resolve) => {
          resolveCreate = resolve
        })
    )
    const { intake, jobsGet } = runningIntakeApi()
    renderWizard({ create, intake, jobsGet })

    await fillSeed('城市在午夜消失')

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '返回书库' })).not.toBeInTheDocument()
    )
    expect(intake).not.toHaveBeenCalled()

    await act(async () => {
      resolveCreate(makeProject({ id: 'p-new' }))
      await Promise.resolve()
    })

    expect(await screen.findByRole('progressbar')).toBeInTheDocument()
    expect(intake).toHaveBeenCalledTimes(1)
  })
})
