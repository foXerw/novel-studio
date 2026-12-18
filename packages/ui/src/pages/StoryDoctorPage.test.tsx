import type {
  JobRecord,
  StoryDoctorRunDetailView,
  StoryDoctorRunSummaryView
} from '@novel-studio/core'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  daysAgo,
  makeImpactPreviewItem,
  makeJob,
  makeStoryDoctorProposalView,
  makeStoryDoctorRunDetailView,
  makeStoryDoctorRunSummaryView,
  mockApi
} from '../test/mockApi'
import { StoryDoctorPage } from './StoryDoctorPage'

const FORM_LABEL = '用一句话描述要修正的设定'
const SUBMIT_LABEL = '生成修正提案'
const HINT_COPY = '故事医生只修正事实账本，不修改章节正文。'

function makeRun(overrides: Partial<StoryDoctorRunSummaryView> = {}): StoryDoctorRunSummaryView {
  return makeStoryDoctorRunSummaryView({
    id: 'run-1',
    message: '修正灵视设定',
    status: 'proposed',
    proposalCount: 1,
    createdAt: daysAgo(1),
    ...overrides
  })
}

function makeDetail(
  overrides: Partial<StoryDoctorRunDetailView> = {}
): StoryDoctorRunDetailView {
  return makeStoryDoctorRunDetailView({
    createdAt: daysAgo(1),
    ...overrides
  })
}

interface RenderOptions {
  runs?: UiApi['storyDoctor']['runs']
  get?: UiApi['storyDoctor']['get']
  propose?: UiApi['storyDoctor']['propose']
  apply?: UiApi['storyDoctor']['apply']
  reject?: UiApi['storyDoctor']['reject']
  undo?: UiApi['storyDoctor']['undo']
  batch?: UiApi['storyDoctor']['batch']
  jobsGet?: UiApi['jobs']['get']
  cancel?: UiApi['jobs']['cancel']
}

function renderPage(options: RenderOptions = {}) {
  const onBack = vi.fn()
  const runs =
    options.runs ??
    vi.fn<UiApi['storyDoctor']['runs']>(async () => [makeRun()])
  const get =
    options.get ??
    vi.fn<UiApi['storyDoctor']['get']>(async ({ runId }) => makeDetail({ id: runId }))
  const propose =
    options.propose ??
    vi.fn<UiApi['storyDoctor']['propose']>(async () =>
      makeJob({ id: 'job-doctor', type: 'story_doctor' })
    )
  const apply =
    options.apply ??
    vi.fn<UiApi['storyDoctor']['apply']>(async ({ runId }) =>
      makeDetail({ id: runId, status: 'applied', proposals: [], impacts: [] })
    )
  const reject =
    options.reject ??
    vi.fn<UiApi['storyDoctor']['reject']>(async ({ runId }) =>
      makeDetail({ id: runId, status: 'rejected', proposals: [], impacts: [] })
    )
  const undo =
    options.undo ??
    vi.fn<UiApi['storyDoctor']['undo']>(async ({ runId }) =>
      makeDetail({ id: runId, status: 'undone', proposals: [], impacts: [] })
    )
  const jobsGet =
    options.jobsGet ??
    vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'story_doctor', status: 'running', progress: 0.4 })
    )

  const batch = options.batch ?? vi.fn<UiApi['storyDoctor']['batch']>(async () => [])

  const api = mockApi({
    storyDoctor: { runs, get, propose, apply, reject, undo, batch },
    jobs: { get: jobsGet, cancel: options.cancel }
  })

  render(<StoryDoctorPage api={api} onBack={onBack} />)

  return { onBack, runs, get, propose, apply, reject, undo, batch, jobsGet }
}

function detailHead(): HTMLElement {
  const section = screen.getByRole('heading', { name: '提案详情' }).closest('section')
  if (section === null) throw new Error('No detail section')
  const head = within(section).getByRole('heading', { name: '提案详情' }).closest('div')
  if (head === null) throw new Error('No detail head')
  return head
}

describe('StoryDoctorPage', () => {
  it('loads runs, shows the header, hint and form, does not auto-select, and goes back', async () => {
    const runs = vi.fn<UiApi['storyDoctor']['runs']>(async () => [
      makeRun({
        id: 'run-1',
        message: '旧提案一',
        status: 'proposed',
        proposalCount: 2,
        createdAt: daysAgo(1)
      }),
      makeRun({
        id: 'run-2',
        message: '旧提案二',
        status: 'applied',
        proposalCount: 0,
        createdAt: daysAgo(2)
      })
    ])
    const get = vi.fn<UiApi['storyDoctor']['get']>(async ({ runId }) =>
      makeDetail({ id: runId })
    )
    const { onBack } = renderPage({ runs, get })

    expect(
      await screen.findByRole('heading', { level: 1, name: '故事医生' })
    ).toBeInTheDocument()
    expect(screen.getByText(HINT_COPY)).toBeInTheDocument()
    expect(screen.getByLabelText(FORM_LABEL)).toHaveAttribute(
      'placeholder',
      '例如：林澈在第 3 章还不会灵视，他是在第 6 章才学的。'
    )
    expect(screen.getByRole('button', { name: SUBMIT_LABEL })).toBeEnabled()

    expect(await screen.findByRole('heading', { name: '历史提案' })).toBeInTheDocument()
    expect(screen.getByText('旧提案一')).toBeInTheDocument()
    expect(screen.getByText('旧提案二')).toBeInTheDocument()
    const firstItem = screen.getByText('旧提案一').closest('button')
    expect(firstItem).not.toBeNull()
    if (firstItem !== null) {
      expect(within(firstItem).getByText('待处理')).toBeInTheDocument()
      expect(within(firstItem).getByText('2 条提案')).toBeInTheDocument()
      expect(within(firstItem).getByText(/创建于/)).toBeInTheDocument()
    }
    const secondItem = screen.getByText('旧提案二').closest('button')
    expect(secondItem).not.toBeNull()
    if (secondItem !== null) {
      expect(within(secondItem).getByText('已应用')).toBeInTheDocument()
      expect(within(secondItem).getByText('0 条提案')).toBeInTheDocument()
    }

    expect(get).not.toHaveBeenCalled()
    expect(screen.getByText('选择一条历史提案查看详情。')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('shows loading, then an error with retry, and reloads runs', async () => {
    let rejectFirst!: (reason?: unknown) => void
    const runs = vi
      .fn<UiApi['storyDoctor']['runs']>()
      .mockImplementationOnce(
        () =>
          new Promise<StoryDoctorRunSummaryView[]>((_, reject) => {
            rejectFirst = reject
          })
      )
      .mockResolvedValueOnce([makeRun({ message: '重试后的提案' })])
    renderPage({ runs })

    expect(screen.getByTestId('doctor-loading')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('正在载入故事医生…')

    await act(async () => {
      rejectFirst(new UiError('IPC_ERROR', '提案列表读取失败'))
    })
    expect(await screen.findByText('故事医生载入失败')).toBeInTheDocument()
    expect(screen.getByText('提案列表读取失败')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('重试后的提案')).toBeInTheDocument()
    expect(runs).toHaveBeenCalledTimes(2)
  })

  it('shows the empty runs state', async () => {
    renderPage({ runs: vi.fn(async () => []) })

    expect(await screen.findByText('还没有故事医生提案。')).toBeInTheDocument()
  })

  it('blocks blank submission locally with a hint and no API call', async () => {
    const propose = vi.fn<UiApi['storyDoctor']['propose']>(async () =>
      makeJob({ type: 'story_doctor' })
    )
    renderPage({ runs: vi.fn(async () => []), propose })

    const textarea = await screen.findByLabelText(FORM_LABEL)
    const submit = screen.getByRole('button', { name: SUBMIT_LABEL })

    fireEvent.click(submit)
    expect(screen.getByText('请描述要修正的内容')).toBeInTheDocument()
    expect(propose).not.toHaveBeenCalled()

    fireEvent.change(textarea, { target: { value: '   ' } })
    expect(screen.queryByText('请描述要修正的内容')).not.toBeInTheDocument()
    fireEvent.click(submit)
    expect(screen.getByText('请描述要修正的内容')).toBeInTheDocument()
    expect(propose).not.toHaveBeenCalled()
    expect(textarea).toHaveAttribute('aria-invalid', 'true')
  })

  it('submits a trimmed message, polls the job, loads detail, and reloads runs once', async () => {
    const initialRuns = [makeRun({ id: 'run-1', message: '旧提案', status: 'proposed' })]
    const updatedRuns = [
      makeRun({ id: 'run-9', message: '新的提案', status: 'proposed', proposalCount: 1 }),
      ...initialRuns
    ]
    const runs = vi
      .fn<UiApi['storyDoctor']['runs']>()
      .mockResolvedValueOnce(initialRuns)
      .mockResolvedValue(updatedRuns)
    const propose = vi.fn<UiApi['storyDoctor']['propose']>(async () =>
      makeJob({ id: 'job-9', type: 'story_doctor' })
    )
    const jobsGet = vi
      .fn<UiApi['jobs']['get']>()
      .mockResolvedValueOnce(
        makeJob({ id: 'job-9', type: 'story_doctor', status: 'running', progress: 0.4 })
      )
      .mockResolvedValueOnce(
        makeJob({
          id: 'job-9',
          type: 'story_doctor',
          status: 'done',
          outputJson: JSON.stringify({ runId: 'run-9' })
        })
      )
    const get = vi.fn<UiApi['storyDoctor']['get']>(async ({ runId }) =>
      makeDetail({
        id: runId,
        message: '新的提案',
        interpretation: '作者希望修正灵视设定。'
      })
    )
    renderPage({ runs, propose, jobsGet, get })

    const textarea = await screen.findByLabelText(FORM_LABEL)
    fireEvent.change(textarea, { target: { value: '  林澈第 3 章还不会灵视  ' } })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))

    await waitFor(() => expect(propose).toHaveBeenCalledWith({ message: '林澈第 3 章还不会灵视' }))
    await waitFor(() => expect(jobsGet).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: SUBMIT_LABEL })).toBeDisabled()
    expect(textarea).toBeDisabled()
    expect(screen.getByText('正在生成修正提案…')).toBeInTheDocument()

    await waitFor(() => expect(get).toHaveBeenCalledWith({ runId: 'run-9' }), {
      timeout: 2000
    })
    expect(await screen.findByText('作者希望修正灵视设定。')).toBeInTheDocument()
    expect(await screen.findByText('新的提案')).toBeInTheDocument()
    expect(runs).toHaveBeenCalledTimes(2)
    expect(propose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByRole('button', { name: SUBMIT_LABEL })).toBeEnabled())
    expect(textarea).toBeEnabled()
  })

  it('reloads runs and selects the newest run when the job output lacks a run id', async () => {
    const initialRuns = [makeRun({ id: 'run-old', message: '旧提案', createdAt: daysAgo(3) })]
    const older = makeRun({ id: 'run-older', message: '更早的提案', createdAt: daysAgo(2) })
    const newer = makeRun({ id: 'run-new', message: '最新的提案', createdAt: daysAgo(1) })
    const runs = vi
      .fn<UiApi['storyDoctor']['runs']>()
      .mockResolvedValueOnce(initialRuns)
      .mockResolvedValue([older, newer])
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'story_doctor', status: 'done' })
    )
    const get = vi.fn<UiApi['storyDoctor']['get']>(async ({ runId }) =>
      makeDetail({ id: runId, interpretation: `详情 ${runId}` })
    )
    renderPage({ runs, jobsGet, get })

    const textarea = await screen.findByLabelText(FORM_LABEL)
    fireEvent.change(textarea, { target: { value: '修正时间线' } })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))

    await waitFor(() => expect(get).toHaveBeenCalledWith({ runId: 'run-new' }))
    expect(await screen.findByText('详情 run-new')).toBeInTheDocument()
    expect(runs).toHaveBeenCalledTimes(2)
    const selected = screen.getByText('最新的提案').closest('button')
    expect(selected).toHaveAttribute('aria-current', 'true')
  })

  it('shows job.error when the proposal job fails', async () => {
    const runs = vi.fn<UiApi['storyDoctor']['runs']>(async () => [])
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({
        id: jobId,
        type: 'story_doctor',
        status: 'error',
        error: 'AI 服务额度不足'
      })
    )
    renderPage({ runs, jobsGet })

    const textarea = await screen.findByLabelText(FORM_LABEL)
    fireEvent.change(textarea, { target: { value: '修正设定' } })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))

    expect(await screen.findByText('提案生成失败')).toBeInTheDocument()
    expect(screen.getByText('AI 服务额度不足')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: SUBMIT_LABEL })).toBeEnabled())
    expect(runs).toHaveBeenCalledTimes(1)
  })

  it('uses a fallback message when a failed proposal job has no error text', async () => {
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'story_doctor', status: 'error' })
    )
    renderPage({ runs: vi.fn(async () => []), jobsGet })

    const textarea = await screen.findByLabelText(FORM_LABEL)
    fireEvent.change(textarea, { target: { value: '修正设定' } })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))

    expect(await screen.findByText('生成修正提案失败，请重试。')).toBeInTheDocument()
  })

  it('shows a note when a proposal job is cancelled and re-enables the form', async () => {
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'story_doctor', status: 'cancelled' })
    )
    renderPage({ runs: vi.fn(async () => []), jobsGet })

    const textarea = await screen.findByLabelText(FORM_LABEL)
    fireEvent.change(textarea, { target: { value: '修正设定' } })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))

    expect(await screen.findByText('提案生成已取消。')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: SUBMIT_LABEL })).toBeEnabled())
  })

  it('shows a poll error and resumes polling via 重新查询状态', async () => {
    const updatedRuns = [makeRun({ id: 'run-9', message: '恢复后的提案' })]
    const runs = vi
      .fn<UiApi['storyDoctor']['runs']>()
      .mockResolvedValueOnce([])
      .mockResolvedValue(updatedRuns)
    const jobsGet = vi
      .fn<UiApi['jobs']['get']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '无法读取任务状态'))
      .mockResolvedValueOnce(
        makeJob({
          id: 'job-doctor',
          type: 'story_doctor',
          status: 'done',
          outputJson: JSON.stringify({ runId: 'run-9' })
        })
      )
    const get = vi.fn<UiApi['storyDoctor']['get']>(async ({ runId }) =>
      makeDetail({ id: runId, interpretation: '恢复后的详情' })
    )
    renderPage({ runs, jobsGet, get })

    const textarea = await screen.findByLabelText(FORM_LABEL)
    fireEvent.change(textarea, { target: { value: '修正设定' } })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))

    expect(await screen.findByText('生成状态读取失败')).toBeInTheDocument()
    expect(screen.getByText('无法读取任务状态')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重新查询状态' }))
    await waitFor(() => expect(jobsGet).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(get).toHaveBeenCalledWith({ runId: 'run-9' }))
    expect(await screen.findByText('恢复后的详情')).toBeInTheDocument()
    expect(runs).toHaveBeenCalledTimes(2)
  })

  it('shows a typed start error and keeps the form usable', async () => {
    const propose = vi
      .fn<UiApi['storyDoctor']['propose']>()
      .mockRejectedValueOnce(
        new UiError('INVALID_INPUT', '尚无已定稿章节，无法使用故事医生')
      )
    const { jobsGet } = renderPage({ runs: vi.fn(async () => []), propose })

    const textarea = await screen.findByLabelText(FORM_LABEL)
    fireEvent.change(textarea, { target: { value: '修正设定' } })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))

    expect(await screen.findByText('无法生成修正提案')).toBeInTheDocument()
    expect(screen.getByText('尚无已定稿章节，无法使用故事医生')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: SUBMIT_LABEL })).toBeEnabled())
    expect(textarea).toBeEnabled()
    expect(jobsGet).not.toHaveBeenCalled()
  })

  it('selects a run, shows detail loading and error, and retries the detail load', async () => {
    const runs = vi.fn<UiApi['storyDoctor']['runs']>(async () => [
      makeRun({ id: 'run-1', message: '待查看的提案', status: 'proposed' })
    ])
    let rejectFirst!: (reason?: unknown) => void
    const get = vi
      .fn<UiApi['storyDoctor']['get']>()
      .mockImplementationOnce(
        () =>
          new Promise<StoryDoctorRunDetailView>((_, reject) => {
            rejectFirst = reject
          })
      )
      .mockResolvedValueOnce(makeDetail({ id: 'run-1', interpretation: '重试后的理解。' }))
    renderPage({ runs, get })

    const itemButton = (await screen.findByText('待查看的提案')).closest('button')
    expect(itemButton).not.toBeNull()
    if (itemButton === null) return

    fireEvent.click(itemButton)
    await waitFor(() => expect(get).toHaveBeenCalledWith({ runId: 'run-1' }))
    expect(itemButton).toHaveAttribute('aria-current', 'true')
    expect(await screen.findByText('正在载入提案详情…')).toBeInTheDocument()

    await act(async () => {
      rejectFirst(new UiError('IPC_ERROR', '详情读取失败'))
    })
    expect(await screen.findByText('提案详情载入失败')).toBeInTheDocument()
    expect(screen.getByText('详情读取失败')).toBeInTheDocument()
    expect(itemButton).toHaveAttribute('aria-current', 'true')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('重试后的理解。')).toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(2)
    expect(get).toHaveBeenLastCalledWith({ runId: 'run-1' })
  })

  it('renders interpretation, proposals with labels, confidence, and impact previews', async () => {
    const replaceProposal = makeStoryDoctorProposalView({
      id: 'proposal-replace',
      action: 'replace',
      chapterId: 'chapter-1',
      chapterOrder: 1,
      chapterTitle: '第一章 雨夜',
      targetFactId: 'fact-1',
      targetFactLabel: '林昼 拥有能力：灵视',
      explanation: '前文使用新视，账本仍记录灵视。',
      reason: '统一名称',
      confidence: 0.85,
      status: 'proposed'
    })
    const assertProposal = makeStoryDoctorProposalView({
      id: 'proposal-assert',
      action: 'assert',
      chapterId: 'chapter-2',
      chapterOrder: null,
      chapterTitle: '断章',
      targetFactId: null,
      targetFactLabel: null,
      explanation: '第二章明确写到他获得新能力。',
      reason: '补充事实',
      confidence: 0.8,
      status: 'proposed'
    })
    const suppressProposal = makeStoryDoctorProposalView({
      id: 'proposal-suppress',
      action: 'suppress',
      chapterId: 'chapter-3',
      chapterOrder: null,
      chapterTitle: null,
      targetFactId: 'fact-3',
      targetFactLabel: '重复能力记录',
      explanation: '同一事实存在两条记录。',
      reason: '清理重复',
      confidence: 0.9,
      status: 'proposed'
    })
    const detail = makeDetail({
      id: 'run-1',
      message: '统一灵视名称',
      interpretation: '作者希望把灵视统一为新视。',
      proposals: [replaceProposal, assertProposal, suppressProposal],
      impacts: [
        makeImpactPreviewItem({
          targetChapterId: 'chapter-2',
          targetChapterTitle: '第二章 无光之城',
          targetChapterOrder: 2,
          severity: 'blocker',
          reason: '下游章节仍引用旧事实。'
        }),
        makeImpactPreviewItem({
          targetChapterId: 'chapter-3',
          targetChapterTitle: '第三章',
          targetChapterOrder: 3,
          severity: 'high',
          reason: '高严重度影响。'
        }),
        makeImpactPreviewItem({
          targetChapterId: 'chapter-4',
          targetChapterTitle: '第四章',
          targetChapterOrder: 4,
          severity: 'medium',
          reason: '中严重度影响。'
        }),
        makeImpactPreviewItem({
          targetChapterId: 'chapter-5',
          targetChapterTitle: '第五章',
          targetChapterOrder: 5,
          severity: 'low',
          reason: '低严重度影响。'
        })
      ]
    })
    const runs = vi.fn<UiApi['storyDoctor']['runs']>(async () => [
      makeRun({ id: 'run-1', message: '统一灵视名称', status: 'proposed', proposalCount: 3 })
    ])
    const get = vi.fn<UiApi['storyDoctor']['get']>(async () => detail)
    renderPage({ runs, get })

    fireEvent.click(await screen.findByText('统一灵视名称'))

    expect(await screen.findByText('作者希望把灵视统一为新视。')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '理解' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '影响预览' })).toBeInTheDocument()

    const detailSection = screen.getByRole('heading', { name: '提案详情' }).closest('section')
    expect(detailSection).not.toBeNull()
    if (detailSection === null) return
    expect(within(detailHead()).getByText('待处理')).toBeInTheDocument()
    expect(within(detailSection).getAllByText('待处理').length).toBeGreaterThanOrEqual(3)

    const replaceCard = within(detailSection)
      .getByText('前文使用新视，账本仍记录灵视。')
      .closest('li')
    expect(replaceCard).not.toBeNull()
    if (replaceCard !== null) {
      expect(within(replaceCard).getByText('替换')).toBeInTheDocument()
      expect(within(replaceCard).getByText('第 1 章 · 第一章 雨夜')).toBeInTheDocument()
      expect(within(replaceCard).getByText('林昼 拥有能力：灵视')).toBeInTheDocument()
      expect(within(replaceCard).getByText('统一名称')).toBeInTheDocument()
      expect(within(replaceCard).getByText('置信度 85%')).toBeInTheDocument()
      expect(within(replaceCard).getByText('待处理')).toBeInTheDocument()
    }

    const assertCard = within(detailSection)
      .getByText('第二章明确写到他获得新能力。')
      .closest('li')
    expect(assertCard).not.toBeNull()
    if (assertCard !== null) {
      expect(within(assertCard).getByText('补充')).toBeInTheDocument()
      expect(within(assertCard).getByText('章节 · 断章')).toBeInTheDocument()
      expect(within(assertCard).getByText('置信度 80%')).toBeInTheDocument()
      expect(within(assertCard).queryByText('目标事实')).not.toBeInTheDocument()
    }

    const suppressCard = within(detailSection)
      .getByText('同一事实存在两条记录。')
      .closest('li')
    expect(suppressCard).not.toBeNull()
    if (suppressCard !== null) {
      expect(within(suppressCard).getByText('抑制')).toBeInTheDocument()
      expect(within(suppressCard).getByText('未关联章节')).toBeInTheDocument()
      expect(within(suppressCard).getByText('重复能力记录')).toBeInTheDocument()
      expect(within(suppressCard).getByText('置信度 90%')).toBeInTheDocument()
    }

    const impactList = within(detailSection).getByRole('list', { name: '影响预览列表' })
    const blockerImpact = within(impactList).getByText('下游章节仍引用旧事实。').closest('li')
    expect(blockerImpact).not.toBeNull()
    if (blockerImpact !== null) {
      expect(within(blockerImpact).getByText('硬冲突')).toBeInTheDocument()
      expect(within(blockerImpact).getByText('第 2 章 · 第二章 无光之城')).toBeInTheDocument()
    }
    const highImpact = within(impactList).getByText('高严重度影响。').closest('li')
    expect(highImpact).not.toBeNull()
    if (highImpact !== null) {
      expect(within(highImpact).getByText('高')).toBeInTheDocument()
      expect(within(highImpact).getByText('第 3 章 · 第三章')).toBeInTheDocument()
    }
    const mediumImpact = within(impactList).getByText('中严重度影响。').closest('li')
    expect(mediumImpact).not.toBeNull()
    if (mediumImpact !== null) {
      expect(within(mediumImpact).getByText('中')).toBeInTheDocument()
    }
    const lowImpact = within(impactList).getByText('低严重度影响。').closest('li')
    expect(lowImpact).not.toBeNull()
    if (lowImpact !== null) {
      expect(within(lowImpact).getByText('低')).toBeInTheDocument()
    }
  })

  it('shows empty proposals and no downstream impacts states', async () => {
    const runs = vi.fn<UiApi['storyDoctor']['runs']>(async () => [
      makeRun({ id: 'run-1', message: '空提案', status: 'proposed', proposalCount: 0 })
    ])
    const get = vi.fn<UiApi['storyDoctor']['get']>(async () =>
      makeDetail({ id: 'run-1', proposals: [], impacts: [] })
    )
    renderPage({ runs, get })

    fireEvent.click(await screen.findByText('空提案'))
    expect(await screen.findByText('没有修正提案。')).toBeInTheDocument()
    expect(screen.getByText('未影响下游章节')).toBeInTheDocument()
  })

  it('applies a proposal, disables buttons while busy, adopts the returned detail, and reloads runs', async () => {
    const initialRuns = [
      makeRun({ id: 'run-1', message: '待应用提案', status: 'proposed', proposalCount: 1 })
    ]
    const updatedRuns = [
      makeRun({ id: 'run-1', message: '待应用提案', status: 'applied', proposalCount: 1 })
    ]
    const runs = vi
      .fn<UiApi['storyDoctor']['runs']>()
      .mockResolvedValueOnce(initialRuns)
      .mockResolvedValue(updatedRuns)
    const initialDetail = makeDetail({
      id: 'run-1',
      status: 'proposed',
      proposals: [makeStoryDoctorProposalView({ runId: 'run-1', status: 'proposed' })],
      impacts: [makeImpactPreviewItem({ reason: '下游章节仍引用旧事实。' })]
    })
    const appliedDetail = makeDetail({
      id: 'run-1',
      status: 'applied',
      proposals: [makeStoryDoctorProposalView({ runId: 'run-1', status: 'applied' })],
      impacts: []
    })
    const get = vi.fn<UiApi['storyDoctor']['get']>(async () => initialDetail)
    let resolveApply!: (detail: StoryDoctorRunDetailView) => void
    const apply = vi.fn<UiApi['storyDoctor']['apply']>(
      () =>
        new Promise<StoryDoctorRunDetailView>((resolve) => {
          resolveApply = resolve
        })
    )
    renderPage({ runs, get, apply })

    fireEvent.click(await screen.findByText('待应用提案'))
    expect(await screen.findByText('下游章节仍引用旧事实。')).toBeInTheDocument()

    const applyButton = screen.getByRole('button', { name: '应用修正' })
    const rejectButton = screen.getByRole('button', { name: '拒绝提案' })
    fireEvent.click(applyButton)

    await waitFor(() => expect(apply).toHaveBeenCalledWith({ runId: 'run-1' }))
    expect(applyButton).toBeDisabled()
    expect(rejectButton).toBeDisabled()
    expect(screen.getByText('正在应用修正…')).toBeInTheDocument()

    await act(async () => {
      resolveApply(appliedDetail)
    })

    expect(await screen.findByRole('button', { name: '撤销修正' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '应用修正' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '拒绝提案' })).not.toBeInTheDocument()
    expect(screen.queryByText('未影响下游章节')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '影响预览' })).not.toBeInTheDocument()
    expect(screen.queryByText('下游章节仍引用旧事实。')).not.toBeInTheDocument()
    expect(within(detailHead()).getByText('已应用')).toBeInTheDocument()

    await waitFor(() => expect(runs).toHaveBeenCalledTimes(2))
    await waitFor(() => {
      const refreshed = screen.getByText('待应用提案').closest('button')
      expect(refreshed).not.toBeNull()
      expect(refreshed).toHaveAttribute('aria-current', 'true')
      if (refreshed !== null) {
        expect(within(refreshed).getByText('已应用')).toBeInTheDocument()
      }
    })
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('rejects a proposal with the correct payload and adopts the rejected detail', async () => {
    const runs = vi
      .fn<UiApi['storyDoctor']['runs']>()
      .mockResolvedValueOnce([
        makeRun({ id: 'run-1', message: '待拒绝提案', status: 'proposed', proposalCount: 1 })
      ])
      .mockResolvedValue([
        makeRun({ id: 'run-1', message: '待拒绝提案', status: 'rejected', proposalCount: 1 })
      ])
    const initialDetail = makeDetail({ id: 'run-1', status: 'proposed' })
    const rejectedDetail = makeDetail({
      id: 'run-1',
      status: 'rejected',
      proposals: [makeStoryDoctorProposalView({ runId: 'run-1', status: 'rejected' })],
      impacts: []
    })
    const get = vi.fn<UiApi['storyDoctor']['get']>(async () => initialDetail)
    const reject = vi.fn<UiApi['storyDoctor']['reject']>(async () => rejectedDetail)
    renderPage({ runs, get, reject })

    fireEvent.click(await screen.findByText('待拒绝提案'))
    const rejectButton = await screen.findByRole('button', { name: '拒绝提案' })
    fireEvent.click(rejectButton)

    await waitFor(() => expect(reject).toHaveBeenCalledWith({ runId: 'run-1' }))
    await waitFor(() => expect(runs).toHaveBeenCalledTimes(2))
    expect(within(detailHead()).getByText('已拒绝')).toBeInTheDocument()
    expect(screen.queryByText('未影响下游章节')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '影响预览' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '应用修正' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '拒绝提案' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '撤销修正' })).not.toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('undoes an applied run with the correct payload and adopts the undone detail', async () => {
    const runs = vi
      .fn<UiApi['storyDoctor']['runs']>()
      .mockResolvedValueOnce([
        makeRun({ id: 'run-1', message: '已应用提案', status: 'applied', proposalCount: 1 })
      ])
      .mockResolvedValue([
        makeRun({ id: 'run-1', message: '已应用提案', status: 'undone', proposalCount: 1 })
      ])
    const initialDetail = makeDetail({
      id: 'run-1',
      status: 'applied',
      proposals: [makeStoryDoctorProposalView({ runId: 'run-1', status: 'applied' })],
      impacts: []
    })
    const undoneDetail = makeDetail({
      id: 'run-1',
      status: 'undone',
      proposals: [makeStoryDoctorProposalView({ runId: 'run-1', status: 'undone' })],
      impacts: []
    })
    const get = vi.fn<UiApi['storyDoctor']['get']>(async () => initialDetail)
    const undo = vi.fn<UiApi['storyDoctor']['undo']>(async () => undoneDetail)
    renderPage({ runs, get, undo })

    fireEvent.click(await screen.findByText('已应用提案'))
    const undoButton = await screen.findByRole('button', { name: '撤销修正' })
    expect(screen.queryByRole('button', { name: '应用修正' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '拒绝提案' })).not.toBeInTheDocument()
    expect(screen.queryByText('未影响下游章节')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '影响预览' })).not.toBeInTheDocument()
    fireEvent.click(undoButton)

    await waitFor(() => expect(undo).toHaveBeenCalledWith({ runId: 'run-1' }))
    await waitFor(() => expect(runs).toHaveBeenCalledTimes(2))
    expect(within(detailHead()).getByText('已撤销')).toBeInTheDocument()
    expect(screen.queryByText('未影响下游章节')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '影响预览' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '应用修正' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '拒绝提案' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '撤销修正' })).not.toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      const refreshed = screen.getByText('已应用提案').closest('button')
      expect(refreshed).not.toBeNull()
      if (refreshed !== null) {
        expect(within(refreshed).getByText('已撤销')).toBeInTheDocument()
      }
    })
  })

  it('shows a typed action error and keeps the proposal usable', async () => {
    const runs = vi.fn<UiApi['storyDoctor']['runs']>(async () => [
      makeRun({ id: 'run-1', message: '应用失败提案', status: 'proposed' })
    ])
    const initialDetail = makeDetail({ id: 'run-1', status: 'proposed' })
    const appliedDetail = makeDetail({
      id: 'run-1',
      status: 'applied',
      proposals: [],
      impacts: []
    })
    const get = vi.fn<UiApi['storyDoctor']['get']>(async () => initialDetail)
    const apply = vi
      .fn<UiApi['storyDoctor']['apply']>()
      .mockRejectedValueOnce(new UiError('INVALID_STATE', '只能应用待处理的提案'))
      .mockResolvedValueOnce(appliedDetail)
    renderPage({ runs, get, apply })

    fireEvent.click(await screen.findByText('应用失败提案'))
    fireEvent.click(await screen.findByRole('button', { name: '应用修正' }))

    expect(await screen.findByText('应用修正失败')).toBeInTheDocument()
    expect(screen.getByText('只能应用待处理的提案')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: '应用修正' })).toBeEnabled())
    expect(screen.getByText('上游章节修订影响本章。')).toBeInTheDocument()
    expect(screen.getByText('提案详情')).toBeInTheDocument()
    expect(apply).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '应用修正' }))
    expect(await screen.findByRole('button', { name: '撤销修正' })).toBeInTheDocument()
    expect(apply).toHaveBeenCalledTimes(2)
  })
})

describe('StoryDoctorPage cancel', () => {
  it('cancels a live proposal job, shows the cancelled note, and re-enables the form', async () => {
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'story_doctor', status: 'running', progress: 0.4 })
    )
    const cancel = vi.fn<UiApi['jobs']['cancel']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'story_doctor', status: 'cancelled' })
    )
    renderPage({ runs: vi.fn(async () => []), jobsGet, cancel })

    const textarea = await screen.findByLabelText(FORM_LABEL)
    fireEvent.change(textarea, { target: { value: '取消这次提案' } })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))

    const cancelButton = await screen.findByRole('button', { name: '取消生成' })
    expect(cancelButton).toBeEnabled()
    fireEvent.click(cancelButton)

    await waitFor(() => expect(cancel).toHaveBeenCalledWith({ jobId: 'job-doctor' }))
    expect(await screen.findByText('提案生成已取消。')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '取消生成' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: SUBMIT_LABEL })).toBeEnabled()
  })

  it('shows a busy label while the cancel request is in flight', async () => {
    let resolveCancel!: (value: JobRecord) => void
    const pending = new Promise<JobRecord>((resolve) => {
      resolveCancel = resolve
    })
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'story_doctor', status: 'running', progress: 0.2 })
    )
    const cancel = vi.fn<UiApi['jobs']['cancel']>(async () => pending)
    renderPage({ runs: vi.fn(async () => []), jobsGet, cancel })

    fireEvent.change(await screen.findByLabelText(FORM_LABEL), {
      target: { value: '取消进行中' }
    })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))
    fireEvent.click(await screen.findByRole('button', { name: '取消生成' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: '取消中…' })).toBeDisabled()
    )
    resolveCancel(makeJob({ id: 'job-doctor', type: 'story_doctor', status: 'cancelled' }))
    expect(await screen.findByText('提案生成已取消。')).toBeInTheDocument()
  })

  it('shows an alert and keeps the live job when cancelling fails', async () => {
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'story_doctor', status: 'running', progress: 0.4 })
    )
    const cancel = vi.fn<UiApi['jobs']['cancel']>(async () => {
      throw new Error('取消失败原因')
    })
    renderPage({ runs: vi.fn(async () => []), jobsGet, cancel })

    fireEvent.change(await screen.findByLabelText(FORM_LABEL), {
      target: { value: '无法取消' }
    })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))
    fireEvent.click(await screen.findByRole('button', { name: '取消生成' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('无法取消生成')
    expect(alert).toHaveTextContent('取消失败原因')
    expect(screen.getByRole('button', { name: '取消生成' })).toBeEnabled()
    expect(screen.queryByText('提案生成已取消。')).not.toBeInTheDocument()
  })

  it('does not show the cancel button before a job starts or after it completes', async () => {
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'story_doctor', status: 'done' })
    )
    renderPage({ runs: vi.fn(async () => []), jobsGet })

    await screen.findByLabelText(FORM_LABEL)
    expect(screen.queryByRole('button', { name: '取消生成' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(FORM_LABEL), { target: { value: '很快完成' } })
    fireEvent.click(screen.getByRole('button', { name: SUBMIT_LABEL }))

    await waitFor(() => expect(jobsGet).toHaveBeenCalled())
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '取消生成' })).not.toBeInTheDocument()
    )
    expect(screen.getByRole('button', { name: SUBMIT_LABEL })).toBeEnabled()
  })
})

describe('StoryDoctorPage batch actions', () => {
  it('shows checkboxes only for proposed runs and toggles selection with select-all', async () => {
    const runs = vi.fn<UiApi['storyDoctor']['runs']>(async () => [
      makeRun({ id: 'run-1', message: '待处理一', status: 'proposed', createdAt: daysAgo(1) }),
      makeRun({ id: 'run-2', message: '已应用二', status: 'applied', createdAt: daysAgo(2) }),
      makeRun({ id: 'run-3', message: '待处理三', status: 'proposed', createdAt: daysAgo(3) })
    ])
    renderPage({ runs })

    await screen.findByLabelText(FORM_LABEL)
    const checkbox1 = screen.getByRole('checkbox', { name: '选择提案：待处理一' })
    const checkbox3 = screen.getByRole('checkbox', { name: '选择提案：待处理三' })
    expect(screen.queryByRole('checkbox', { name: '选择提案：已应用二' })).not.toBeInTheDocument()
    const selectAll = screen.getByRole('checkbox', { name: '全选待处理提案' })
    expect(screen.getByRole('group', { name: '批量操作' })).toBeInTheDocument()
    expect(screen.getByText('已选 0 项')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '批量应用' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '批量拒绝' })).toBeDisabled()

    fireEvent.click(checkbox1)
    expect(checkbox1).toBeChecked()
    expect(screen.getByText('已选 1 项')).toBeInTheDocument()
    expect(selectAll).not.toBeChecked()
    expect(screen.getByRole('button', { name: '批量应用' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '批量拒绝' })).toBeEnabled()

    fireEvent.click(selectAll)
    expect(selectAll).toBeChecked()
    expect(checkbox1).toBeChecked()
    expect(checkbox3).toBeChecked()
    expect(screen.getByText('已选 2 项')).toBeInTheDocument()

    fireEvent.click(selectAll)
    expect(selectAll).not.toBeChecked()
    expect(checkbox1).not.toBeChecked()
    expect(checkbox3).not.toBeChecked()
    expect(screen.getByText('已选 0 项')).toBeInTheDocument()
  })

  it('hides batch controls when there are no proposed runs', async () => {
    renderPage({
      runs: vi.fn(async () => [
        makeRun({ id: 'run-1', message: '已应用', status: 'applied', createdAt: daysAgo(1) })
      ])
    })

    await screen.findByLabelText(FORM_LABEL)
    expect(screen.queryByRole('group', { name: '批量操作' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '批量应用' })).not.toBeInTheDocument()
  })

  it('batch-applies selected runs after inline confirmation and refreshes runs and detail', async () => {
    let currentRuns = [
      makeRun({ id: 'run-1', message: '待处理一', status: 'proposed', createdAt: daysAgo(1) }),
      makeRun({ id: 'run-2', message: '待处理二', status: 'proposed', createdAt: daysAgo(2) })
    ]
    let applied = false
    const runs = vi.fn<UiApi['storyDoctor']['runs']>(async () => currentRuns)
    const get = vi.fn<UiApi['storyDoctor']['get']>(async ({ runId }) =>
      makeDetail({ id: runId, status: applied ? 'applied' : 'proposed' })
    )
    const batch = vi.fn<UiApi['storyDoctor']['batch']>(async ({ runIds, action }) => {
      expect(action).toBe('apply')
      applied = true
      currentRuns = currentRuns.map((run) =>
        runIds.includes(run.id) ? { ...run, status: 'applied', resolvedAt: daysAgo(0) } : run
      )
      return currentRuns
    })
    renderPage({ runs, get, batch })

    await screen.findByLabelText(FORM_LABEL)
    fireEvent.click(screen.getByRole('button', { name: /待处理一/ }))
    await screen.findByRole('button', { name: '应用修正' })
    fireEvent.click(screen.getByRole('checkbox', { name: '选择提案：待处理一' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '选择提案：待处理二' }))
    expect(screen.getByText('已选 2 项')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '批量应用' }))
    expect(
      screen.getByText('确认应用选中的 2 条提案？将按顺序写入事实账本。')
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(
      screen.queryByText('确认应用选中的 2 条提案？将按顺序写入事实账本。')
    ).not.toBeInTheDocument()
    expect(batch).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '批量应用' }))
    fireEvent.click(screen.getByRole('button', { name: '确认批量应用' }))

    await waitFor(() =>
      expect(batch).toHaveBeenCalledWith({ runIds: ['run-1', 'run-2'], action: 'apply' })
    )
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: '选择提案：待处理一' })).not.toBeInTheDocument()
    )
    expect(screen.queryByRole('group', { name: '批量操作' })).not.toBeInTheDocument()
    expect(
      screen.queryByText('确认应用选中的 2 条提案？将按顺序写入事实账本。')
    ).not.toBeInTheDocument()
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '应用修正' })).not.toBeInTheDocument()
    )
    const history = screen.getByRole('list', { name: '历史提案列表' })
    expect(within(history).getAllByText('已应用')).toHaveLength(2)
  })

  it('batch-rejects selected runs after inline confirmation', async () => {
    let currentRuns = [
      makeRun({ id: 'run-1', message: '待处理一', status: 'proposed', createdAt: daysAgo(1) }),
      makeRun({ id: 'run-2', message: '待处理二', status: 'proposed', createdAt: daysAgo(2) })
    ]
    const runs = vi.fn<UiApi['storyDoctor']['runs']>(async () => currentRuns)
    const batch = vi.fn<UiApi['storyDoctor']['batch']>(async ({ runIds }) => {
      currentRuns = currentRuns.map((run) =>
        runIds.includes(run.id) ? { ...run, status: 'rejected', resolvedAt: daysAgo(0) } : run
      )
      return currentRuns
    })
    renderPage({ runs, batch })

    await screen.findByLabelText(FORM_LABEL)
    fireEvent.click(screen.getByRole('checkbox', { name: '选择提案：待处理一' }))
    fireEvent.click(screen.getByRole('button', { name: '批量拒绝' }))
    expect(screen.getByText('确认拒绝选中的 1 条提案？')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('确认拒绝选中的 1 条提案？')).not.toBeInTheDocument()
    expect(batch).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '批量拒绝' }))
    fireEvent.click(screen.getByRole('button', { name: '确认批量拒绝' }))

    await waitFor(() => expect(batch).toHaveBeenCalledWith({ runIds: ['run-1'], action: 'reject' }))
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: '选择提案：待处理一' })).not.toBeInTheDocument()
    )
    expect(screen.getByRole('checkbox', { name: '选择提案：待处理二' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: '选择提案：待处理二' })).not.toBeChecked()
    expect(screen.getByText('已选 0 项')).toBeInTheDocument()
    const history = screen.getByRole('list', { name: '历史提案列表' })
    expect(within(history).getByText('已拒绝')).toBeInTheDocument()
  })

  it('shows a batch apply failure alert and keeps the selection', async () => {
    const batch = vi.fn<UiApi['storyDoctor']['batch']>(async () => {
      throw new Error('应用失败原因')
    })
    renderPage({
      runs: vi.fn(async () => [
        makeRun({ id: 'run-1', message: '待处理一', status: 'proposed', createdAt: daysAgo(1) })
      ]),
      batch
    })

    await screen.findByLabelText(FORM_LABEL)
    fireEvent.click(screen.getByRole('checkbox', { name: '选择提案：待处理一' }))
    fireEvent.click(screen.getByRole('button', { name: '批量应用' }))
    fireEvent.click(screen.getByRole('button', { name: '确认批量应用' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('批量应用失败')
    expect(alert).toHaveTextContent('应用失败原因')
    expect(batch).toHaveBeenCalledWith({ runIds: ['run-1'], action: 'apply' })
    expect(screen.getByRole('checkbox', { name: '选择提案：待处理一' })).toBeChecked()
    expect(screen.queryByText('确认应用选中的 1 条提案？将按顺序写入事实账本。')).not.toBeInTheDocument()
  })

  it('disables batch controls while pending and re-enables them after a failed batch', async () => {
    let rejectBatch: (error: Error) => void = () => {}
    const batch = vi.fn<UiApi['storyDoctor']['batch']>(
      () =>
        new Promise((_, reject) => {
          rejectBatch = reject
        })
    )
    renderPage({
      runs: vi.fn(async () => [
        makeRun({ id: 'run-1', message: '待处理一', status: 'proposed', createdAt: daysAgo(1) }),
        makeRun({ id: 'run-2', message: '待处理二', status: 'proposed', createdAt: daysAgo(2) })
      ]),
      batch
    })

    await screen.findByLabelText(FORM_LABEL)
    fireEvent.click(screen.getByRole('checkbox', { name: '选择提案：待处理一' }))
    fireEvent.click(screen.getByRole('button', { name: '批量拒绝' }))
    fireEvent.click(screen.getByRole('button', { name: '确认批量拒绝' }))

    expect(await screen.findByText('正在批量拒绝提案…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '批量应用' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '批量拒绝' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: '选择提案：待处理二' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    expect(screen.getByRole('button', { name: SUBMIT_LABEL })).toBeDisabled()

    await act(async () => {
      rejectBatch(new Error('批量拒绝原因'))
    })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('批量拒绝失败')
    expect(alert).toHaveTextContent('批量拒绝原因')
    expect(screen.queryByText('确认拒绝选中的 1 条提案？')).not.toBeInTheDocument()
    expect(screen.getByText('已选 1 项')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '批量拒绝' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: '选择提案：待处理二' })).toBeEnabled()
    expect(screen.getByRole('button', { name: SUBMIT_LABEL })).toBeEnabled()
  })

  it('prunes selected runs that are no longer proposed after a single action', async () => {
    let applied = false
    const runs = vi.fn<UiApi['storyDoctor']['runs']>(async () => [
      makeRun({
        id: 'run-1',
        message: '待处理一',
        status: applied ? 'applied' : 'proposed',
        createdAt: daysAgo(1)
      }),
      makeRun({ id: 'run-2', message: '待处理二', status: 'proposed', createdAt: daysAgo(2) })
    ])
    const get = vi.fn<UiApi['storyDoctor']['get']>(async ({ runId }) =>
      makeDetail({ id: runId, status: runId === 'run-1' && applied ? 'applied' : 'proposed' })
    )
    const apply = vi.fn<UiApi['storyDoctor']['apply']>(async ({ runId }) => {
      applied = true
      return makeDetail({ id: runId, status: 'applied', proposals: [], impacts: [] })
    })
    renderPage({ runs, get, apply })

    await screen.findByLabelText(FORM_LABEL)
    fireEvent.click(screen.getByRole('checkbox', { name: '选择提案：待处理一' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '选择提案：待处理二' }))
    expect(screen.getByText('已选 2 项')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /待处理一/ }))
    fireEvent.click(await screen.findByRole('button', { name: '应用修正' }))
    await waitFor(() => expect(apply).toHaveBeenCalledWith({ runId: 'run-1' }))

    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: '选择提案：待处理一' })).not.toBeInTheDocument()
    )
    expect(screen.getByText('已选 1 项')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: '选择提案：待处理二' })).toBeChecked()
  })
})
