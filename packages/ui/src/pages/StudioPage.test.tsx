import type { ChapterContextPreview, ChapterListItem, ChapterView } from '@novel-studio/core'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  makeChapter,
  makeChapterContextPreview,
  makeChapterDetail,
  makeChapterRevision,
  makeChapterView,
  makeConsistencyOverview,
  makeImpactItemView,
  makeJob,
  makeStaleChapterView,
  mockApi
} from '../test/mockApi'
import { StudioPage } from './StudioPage'

function defaultChapters(): ChapterListItem[] {
  return [
    makeChapter({
      id: 'chapter-1',
      volumeId: 'v1',
      volumeTitle: '第一卷 雨夜',
      order: 1,
      title: '第一章 雨夜',
      status: 'drafting',
      wordCount: 1200
    }),
    makeChapter({
      id: 'chapter-2',
      volumeId: 'v1',
      volumeTitle: '第一卷 雨夜',
      order: 2,
      title: '第二章 反目',
      status: 'planned',
      wordCount: 0
    }),
    makeChapter({
      id: 'chapter-3',
      volumeId: 'v2',
      volumeTitle: '第二卷 余烬',
      order: 3,
      title: '第三章 余烬',
      status: 'canon',
      wordCount: 3200
    })
  ]
}

function plannedChapters(): ChapterListItem[] {
  return [
    makeChapter({
      id: 'chapter-1',
      volumeId: 'v1',
      volumeTitle: '第一卷 雨夜',
      order: 1,
      title: '第一章 雨夜',
      status: 'planned',
      wordCount: 0
    }),
    makeChapter({
      id: 'chapter-2',
      volumeId: 'v1',
      volumeTitle: '第一卷 雨夜',
      order: 2,
      title: '第二章 反目',
      status: 'planned',
      wordCount: 0
    })
  ]
}

function chapterPreview(
  overrides: Partial<ChapterContextPreview> = {}
): ChapterContextPreview {
  return makeChapterContextPreview({
    sections: [
      {
        id: 'story',
        label: '故事核心',
        content: '雨夜里，失忆的影语者林昼被卷入旧案。',
        estimatedTokens: 120,
        included: true
      },
      {
        id: 'chapter-plan',
        label: '本章计划',
        content:
          '第一章 雨夜\n雨夜，林昼在城门口遇见旧友。\n节拍：\n- 影子开口\n- 铜铃示警',
        estimatedTokens: 80,
        included: true
      },
      {
        id: 'bible',
        label: 'Bible 设定',
        content: '影语只能交换记忆。',
        estimatedTokens: 40,
        included: false
      },
      {
        id: 'entities',
        label: '实体',
        content: '林昼（角色）',
        estimatedTokens: 20,
        included: false
      }
    ],
    totalEstimatedTokens: 200,
    droppedFor: ['Bible 设定', '实体'],
    ...overrides
  })
}

function chapterViewFor(chapterId: string): ChapterView {
  if (chapterId === 'chapter-2') {
    return makeChapterView({
      chapter: makeChapterDetail({
        id: 'chapter-2',
        volumeId: 'v1',
        volumeTitle: '第一卷 雨夜',
        order: 2,
        title: '第二章 反目',
        status: 'planned'
      }),
      plan: {
        id: 'chapter-2',
        title: '第二章 反目',
        summary: '旧友在雨里反目。',
        beats: ['铜铃示警']
      }
    })
  }

  return makeChapterView({
    chapter: makeChapterDetail({
      id: 'chapter-1',
      volumeId: 'v1',
      volumeTitle: '第一卷 雨夜',
      order: 1,
      title: '第一章 雨夜',
      status: 'drafting',
      wordCount: 1200
    }),
    plan: {
      id: 'chapter-1',
      title: '第一章 雨夜',
      summary: '雨夜，林昼在城门口遇见旧友。',
      beats: ['影子开口', '铜铃示警']
    }
  })
}

interface RenderStudioOptions {
  append?: UiApi['chapters']['append']
  chapters?: ChapterListItem[]
  preview?: ChapterContextPreview
  previewError?: string
  previewContext?: UiApi['chapters']['previewContext']
  chapterView?: ChapterView
  chapterViewError?: string
  get?: UiApi['chapters']['get']
  generate?: UiApi['chapters']['generate']
  jobsGet?: UiApi['jobs']['get']
  cancel?: UiApi['jobs']['cancel']
  onConsistency?: () => void
  onReviews?: () => void
  onStyle?: () => void
  onStoryDoctor?: () => void
  onBackups?: () => void
  onBudget?: () => void
  overview?: UiApi['consistency']['overview']
}

function renderStudio(options: RenderStudioOptions = {}) {
  const onOpenChapter = vi.fn()
  const onBlueprint = vi.fn()
  const onBack = vi.fn()
  const generate =
    options.generate ?? vi.fn(async () => makeJob({ id: 'job-1', type: 'generation' }))
  const jobsGet =
    options.jobsGet ??
    (async () => makeJob({ id: 'job-1', type: 'generation', status: 'running', progress: 0.4 }))
  const cancel: UiApi['jobs']['cancel'] =
    options.cancel ??
    vi.fn(async ({ jobId }: { jobId: string }) =>
      makeJob({ id: jobId, status: 'cancelled' })
    )
  const previewError = options.previewError
  const chapterViewError = options.chapterViewError
  const get: UiApi['chapters']['get'] =
    options.get ??
    (async ({ chapterId }: { chapterId: string }) => {
      if (chapterViewError !== undefined) {
        throw new UiError('CHAPTER_FAILED', chapterViewError)
      }
      return options.chapterView ?? chapterViewFor(chapterId)
    })

  const api = mockApi({
    chapters: {
      append: options.append,
      list: async () => [...(options.chapters ?? defaultChapters())],
      get,
      previewContext:
        options.previewContext ??
        (previewError === undefined
          ? async () => options.preview ?? chapterPreview()
          : async () => {
              throw new UiError('PREVIEW_FAILED', previewError)
            }),
      generate
    },
    jobs: { get: jobsGet, cancel },
    ...(options.overview !== undefined ? { consistency: { overview: options.overview } } : {})
  })

  render(
    <StudioPage
      api={api}
      onOpenChapter={onOpenChapter}
      onBlueprint={onBlueprint}
      onBack={onBack}
      onConsistency={options.onConsistency}
      onReviews={options.onReviews}
      onStyle={options.onStyle}
      onStoryDoctor={options.onStoryDoctor}
      onBackups={options.onBackups}
      onBudget={options.onBudget}
    />
  )

  return { onOpenChapter, onBlueprint, onBack, generate, cancel }
}

describe('StudioPage', () => {
  it('can add the first chapter even if the approved plan only has a volume', async () => {
    const append = vi.fn(async () => plannedChapters().slice(0, 1))
    renderStudio({ chapters: [], append })
    fireEvent.click(await screen.findByRole('button', { name: '追加章节' }))
    fireEvent.change(screen.getByLabelText('章节标题'), { target: { value: '第一章 雨夜' } })
    fireEvent.click(screen.getByRole('button', { name: '批准并追加' }))
    expect(append).toHaveBeenCalledWith({ title: '第一章 雨夜', summary: '' })
    expect(await screen.findByRole('button', { name: '生成本章' })).toBeInTheDocument()
  })

  it('loads chapters, shows the approved beats, and opens a chapter', async () => {
    const { onOpenChapter } = renderStudio()

    expect(await screen.findByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()
    expect(await screen.findByText('影子开口')).toBeInTheDocument()
    expect(screen.getByText('铜铃示警')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '打开草稿' }))
    expect(onOpenChapter).toHaveBeenCalledWith('chapter-1')
  })

  it('shows context counts and starts generation for a planned chapter', async () => {
    const { generate } = renderStudio({ chapters: plannedChapters() })

    expect(await screen.findByText(/上下文约/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '生成本章' }))
    await waitFor(() => expect(generate).toHaveBeenCalledWith({ chapterId: 'chapter-1' }))
  })

  it('shows an empty state that routes to blueprint review', async () => {
    const { onBlueprint } = renderStudio({ chapters: [] })

    fireEvent.click(await screen.findByRole('button', { name: '去审阅蓝图' }))
    expect(onBlueprint).toHaveBeenCalled()
  })

  it('groups chapters by volume and reloads the preview when the selection changes', async () => {
    const previewContext = vi.fn(
      async ({ chapterId }: { chapterId: string }) =>
        chapterPreview({
          sections: [
            {
              id: 'chapter-plan',
              label: '本章计划',
              content:
                chapterId === 'chapter-2'
                  ? '第二章 反目\n旧友在雨里反目。\n节拍：\n- 铜铃示警'
                  : '第一章 雨夜\n雨夜，林昼在城门口遇见旧友。\n节拍：\n- 影子开口',
              estimatedTokens: 20,
              included: true
            }
          ],
          totalEstimatedTokens: 20,
          droppedFor: []
        })
    )
    const { generate } = renderStudio({ previewContext })

    expect(await screen.findByRole('heading', { name: '第一卷 雨夜' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '第二卷 余烬' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /第二章 反目/ }))
    await waitFor(() => expect(previewContext).toHaveBeenCalledWith({ chapterId: 'chapter-2' }))
    expect(await screen.findByText('旧友在雨里反目。')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '生成本章' }))
    await waitFor(() => expect(generate).toHaveBeenCalledWith({ chapterId: 'chapter-2' }))
  })

  it('renders the typed plan instead of parsing the context preview text', async () => {
    renderStudio({
      preview: chapterPreview({
        sections: [
          {
            id: 'chapter-plan',
            label: '本章计划',
            content: '伪造计划\n- 不应出现的节拍',
            estimatedTokens: 10,
            included: true
          }
        ],
        totalEstimatedTokens: 10,
        droppedFor: []
      })
    })

    expect(await screen.findByText('影子开口')).toBeInTheDocument()
    expect(screen.getByText('铜铃示警')).toBeInTheDocument()
    expect(screen.queryByText('伪造计划')).not.toBeInTheDocument()
    expect(screen.queryByText('不应出现的节拍')).not.toBeInTheDocument()
  })

  it('loads and retries the typed plan independently of the context preview', async () => {
    const get = vi
      .fn<UiApi['chapters']['get']>()
      .mockRejectedValueOnce(new UiError('CHAPTER_FAILED', '计划读取失败'))
      .mockResolvedValueOnce(chapterViewFor('chapter-1'))
    renderStudio({ get })

    expect(await screen.findByText('计划读取失败')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('影子开口')).toBeInTheDocument()
  })

  it('keeps generation available when the typed plan fails to load', async () => {
    const { generate } = renderStudio({
      chapters: plannedChapters(),
      chapterViewError: '计划读取失败'
    })

    expect(await screen.findByText('计划读取失败')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '生成本章' }))
    await waitFor(() => expect(generate).toHaveBeenCalledWith({ chapterId: 'chapter-1' }))
  })

  it('selects the last canon chapter when every chapter is canon', async () => {
    const chapters = [
      makeChapter({ id: 'canon-1', order: 1, title: '第一章 定稿', status: 'canon' }),
      makeChapter({ id: 'canon-2', order: 2, title: '第二章 定稿', status: 'canon' })
    ]
    const { onOpenChapter } = renderStudio({ chapters })

    fireEvent.click(await screen.findByRole('button', { name: '打开定稿' }))
    expect(onOpenChapter).toHaveBeenCalledWith('canon-2')
  })

  it('keeps the context preview collapsed until expanded', async () => {
    renderStudio()

    expect(await screen.findByText(/上下文约 200 tokens/)).toBeInTheDocument()
    expect(screen.getByText('总预算 12,000 tokens')).toBeInTheDocument()
    expect(screen.queryByText('故事核心')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /上下文约/ }))

    expect(screen.getByText('故事核心')).toBeInTheDocument()
    expect(screen.getByText('约 120 tokens')).toBeInTheDocument()
    expect(screen.getByText('已丢弃：Bible 设定、实体')).toBeInTheDocument()
  })

  it('shows the over-budget label as a notice, not a dropped section', async () => {
    renderStudio({
      preview: chapterPreview({
        sections: [
          {
            id: 'story',
            label: '故事核心',
            content: '必要内容仍然超预算。',
            estimatedTokens: 15000,
            included: true
          },
          {
            id: 'entities',
            label: '实体',
            content: '林昼（角色）',
            estimatedTokens: 40,
            included: false
          }
        ],
        totalEstimatedTokens: 15000,
        droppedFor: ['实体', '预算仍超出']
      })
    })

    fireEvent.click(await screen.findByRole('button', { name: /上下文约/ }))

    expect(screen.getByText('已丢弃：实体')).toBeInTheDocument()
    expect(screen.getByText(/预算仍超出/)).toBeInTheDocument()
    expect(screen.queryByText('已丢弃：实体、预算仍超出')).not.toBeInTheDocument()
  })

  it('omits a blank instruction from the generate payload', async () => {
    const { generate } = renderStudio({ chapters: plannedChapters() })
    const input = await screen.findByLabelText('本章指令（可选）')
    fireEvent.change(input, { target: { value: '   ' } })

    fireEvent.click(screen.getByRole('button', { name: '生成本章' }))
    await waitFor(() => expect(generate).toHaveBeenCalledWith({ chapterId: 'chapter-1' }))
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('sends a trimmed instruction when provided', async () => {
    const { generate } = renderStudio({ chapters: plannedChapters() })
    fireEvent.change(await screen.findByLabelText('本章指令（可选）'), {
      target: { value: '  节奏快一点  ' }
    })

    fireEvent.click(screen.getByRole('button', { name: '生成本章' }))
    await waitFor(() =>
      expect(generate).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        instruction: '节奏快一点'
      })
    )
  })

  it('passes a debounced instruction to the context preview and refreshes the totals', async () => {
    const previewContext = vi.fn<UiApi['chapters']['previewContext']>(async (input) => {
      if (input.instruction === undefined) return chapterPreview()
      return chapterPreview({
        sections: [
          ...chapterPreview().sections,
          {
            id: 'instruction',
            label: '作者指令',
            content: input.instruction,
            estimatedTokens: 10,
            included: true
          }
        ],
        totalEstimatedTokens: 210
      })
    })
    renderStudio({ previewContext })

    await waitFor(() => expect(previewContext).toHaveBeenCalledWith({ chapterId: 'chapter-1' }))

    const input = await screen.findByLabelText('本章指令（可选）')
    fireEvent.change(input, { target: { value: '  节奏快一点  ' } })

    await waitFor(
      () =>
        expect(previewContext).toHaveBeenLastCalledWith({
          chapterId: 'chapter-1',
          instruction: '节奏快一点'
        }),
      { timeout: 1500 }
    )
    expect(await screen.findByText(/上下文约 210 tokens/)).toBeInTheDocument()

    // A blank instruction is omitted again, matching the generate payload.
    fireEvent.change(input, { target: { value: '   ' } })
    await waitFor(
      () => expect(previewContext).toHaveBeenLastCalledWith({ chapterId: 'chapter-1' }),
      { timeout: 1500 }
    )
    expect(await screen.findByText(/上下文约 200 tokens/)).toBeInTheDocument()
  })

  it('opens the saved manuscript while its generation job is still analyzing', async () => {
    const jobsGet = vi.fn(async () =>
      makeJob({ id: 'job-1', type: 'generation', status: 'running', progress: 0.6 })
    )
    const { onOpenChapter, generate } = renderStudio({ chapters: plannedChapters(), jobsGet })
    fireEvent.click(await screen.findByRole('button', { name: '生成本章' }))
    await waitFor(() => expect(onOpenChapter).toHaveBeenCalledWith('chapter-1', 'job-1'))
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('opens the chapter when generation finishes', async () => {
    const jobsGet = vi.fn(async () =>
      makeJob({ id: 'job-1', type: 'generation', status: 'done' })
    )
    const { onOpenChapter } = renderStudio({ chapters: plannedChapters(), jobsGet })

    fireEvent.click(await screen.findByRole('button', { name: '生成本章' }))
    await waitFor(() => expect(onOpenChapter).toHaveBeenCalledWith('chapter-1'))
  })

  it('offers cancel while a generation job is live', async () => {
    const cancel = vi.fn(async ({ jobId }: { jobId: string }) =>
      makeJob({ id: jobId, status: 'cancelled' })
    )
    renderStudio({ chapters: plannedChapters(), cancel })

    fireEvent.click(await screen.findByRole('button', { name: '生成本章' }))
    fireEvent.click(await screen.findByRole('button', { name: '取消生成' }))

    await waitFor(() => expect(cancel).toHaveBeenCalledWith({ jobId: 'job-1' }))
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '取消生成' })).not.toBeInTheDocument()
    )
  })

  it('requires an explicit new generation for the displayed draft and warns about cost', async () => {
    const chapterView = chapterViewFor('chapter-1')
    chapterView.revision = makeChapterRevision({ id: 'saved' })
    const { generate } = renderStudio({ chapterView })
    fireEvent.click(await screen.findByText('重新生成正文'))
    expect(screen.getByText(/可能产生额外费用/)).toBeInTheDocument()
    expect(generate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '确认重新生成' }))
    expect(generate).toHaveBeenCalledWith({ chapterId: 'chapter-1', regenerateRevisionId: 'saved' })
  })

  it('opens the persisted draft after analysis fails without offering a second generation', async () => {
    const chapters = plannedChapters()
    const { generate, onOpenChapter } = renderStudio({
      chapters,
      jobsGet: async () => {
        chapters[0] = defaultChapters()[0]!
        return makeJob({ id: 'job-1', type: 'generation', status: 'error', error: '抽取失败' })
      }
    })
    fireEvent.click(await screen.findByRole('button', { name: '生成本章' }))
    fireEvent.click(await screen.findByRole('button', { name: '打开草稿' }))
    expect(onOpenChapter).toHaveBeenCalledWith('chapter-1')
    expect(screen.queryByRole('button', { name: '重试生成' })).toBeNull()
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('shows the typed job error and retries without cancelling a terminal job', async () => {
    const generate = vi
      .fn<UiApi['chapters']['generate']>()
      .mockResolvedValueOnce(makeJob({ id: 'job-1', type: 'generation' }))
      .mockResolvedValueOnce(makeJob({ id: 'job-2', type: 'generation' }))
    const jobsGet = vi.fn(async ({ jobId }: { jobId: string }) =>
      jobId === 'job-1'
        ? makeJob({ id: 'job-1', type: 'generation', status: 'error', error: 'AI 服务额度不足' })
        : makeJob({ id: 'job-2', type: 'generation', status: 'running' })
    )
    const { cancel } = renderStudio({ chapters: plannedChapters(), generate, jobsGet })

    fireEvent.click(await screen.findByRole('button', { name: '生成本章' }))
    expect(await screen.findByText('AI 服务额度不足')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重试生成' }))
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2))
    expect(generate).toHaveBeenLastCalledWith({ chapterId: 'chapter-1' })
    expect(cancel).not.toHaveBeenCalled()
  })

  it('clears a terminal job error when the selection changes and shows a fresh start error', async () => {
    const generate = vi
      .fn<UiApi['chapters']['generate']>()
      .mockResolvedValueOnce(makeJob({ id: 'job-1', type: 'generation' }))
      .mockRejectedValueOnce(new UiError('INTERNAL', '生成服务不可用'))
    const jobsGet = vi.fn(async () =>
      makeJob({ id: 'job-1', type: 'generation', status: 'error', error: 'AI 服务额度不足' })
    )
    renderStudio({ chapters: plannedChapters(), generate, jobsGet })

    fireEvent.click(await screen.findByRole('button', { name: '生成本章' }))
    expect(await screen.findByText('AI 服务额度不足')).toBeInTheDocument()

    // The old chapter's banner must not follow the selection.
    fireEvent.click(screen.getByRole('button', { name: /第二章 反目/ }))
    await waitFor(() => expect(screen.queryByText('AI 服务额度不足')).not.toBeInTheDocument())

    // A failed start for the new chapter is visible instead of masked by it.
    fireEvent.click(await screen.findByRole('button', { name: '生成本章' }))
    expect(await screen.findByText(/生成服务不可用/)).toBeInTheDocument()
  })

  it('does not restart generation after a failed poll if the draft was already persisted', async () => {
    const chapters = plannedChapters()
    const { generate } = renderStudio({
      chapters,
      jobsGet: async () => { throw new UiError('IPC_ERROR', '读取失败') },
      cancel: async () => {
        chapters[0] = defaultChapters()[0]!
        return makeJob({ id: 'job-1', status: 'cancelled' })
      }
    })
    fireEvent.click(await screen.findByRole('button', { name: '生成本章' }))
    fireEvent.click(await screen.findByRole('button', { name: '重试生成' }))
    expect(await screen.findByRole('button', { name: '打开草稿' })).toBeInTheDocument()
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('cancels the old job before restarting after a poll failure', async () => {
    const generate = vi
      .fn<UiApi['chapters']['generate']>()
      .mockResolvedValueOnce(makeJob({ id: 'job-1', type: 'generation' }))
      .mockResolvedValueOnce(makeJob({ id: 'job-2', type: 'generation' }))
    const jobsGet = vi.fn(async () => {
      throw new UiError('IPC_ERROR', '无法读取任务状态')
    })
    const cancel = vi.fn(async ({ jobId }: { jobId: string }) =>
      makeJob({ id: jobId, status: 'cancelled' })
    )
    renderStudio({ chapters: plannedChapters(), generate, jobsGet, cancel })

    fireEvent.click(await screen.findByRole('button', { name: '生成本章' }))
    expect(await screen.findByText('无法读取任务状态')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重试生成' }))
    await waitFor(() => expect(cancel).toHaveBeenCalledWith({ jobId: 'job-1' }))
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2))
  })

  it('keeps the plan, chapter list, and generation usable when the context preview fails', async () => {
    const { generate } = renderStudio({
      chapters: plannedChapters(),
      previewError: '上下文服务不可用'
    })

    expect(await screen.findByText('上下文服务不可用')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()
    expect(await screen.findByText('影子开口')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '生成本章' }))
    await waitFor(() => expect(generate).toHaveBeenCalledWith({ chapterId: 'chapter-1' }))
  })

  it('shows the consistency rail entry only when a handler is provided and invokes it', async () => {
    const onConsistency = vi.fn()
    renderStudio({ onConsistency })

    const entry = await screen.findByRole('button', { name: '一致性' })
    fireEvent.click(entry)
    expect(onConsistency).toHaveBeenCalledTimes(1)
  })

  it('omits the consistency rail entry without a handler', async () => {
    renderStudio()

    expect(await screen.findByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '一致性' })).not.toBeInTheDocument()
  })

  it('shows the review inbox rail entry only when a handler is provided and invokes it', async () => {
    const onReviews = vi.fn()
    renderStudio({ onReviews })

    const entry = await screen.findByRole('button', { name: '审阅' })
    fireEvent.click(entry)
    expect(onReviews).toHaveBeenCalledTimes(1)
  })

  it('omits the review inbox rail entry without a handler', async () => {
    renderStudio()

    expect(await screen.findByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '审阅' })).not.toBeInTheDocument()
  })

  it('shows the style profile rail entry only when a handler is provided and invokes it', async () => {
    const onStyle = vi.fn()
    renderStudio({ onStyle })

    const entry = await screen.findByRole('button', { name: '文风' })
    fireEvent.click(entry)
    expect(onStyle).toHaveBeenCalledTimes(1)
  })

  it('omits the style profile rail entry without a handler', async () => {
    renderStudio()

    expect(await screen.findByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '文风' })).not.toBeInTheDocument()
  })

  it('shows the story doctor rail entry only when a handler is provided and invokes it', async () => {
    const onStoryDoctor = vi.fn()
    renderStudio({ onStoryDoctor })

    const entry = await screen.findByRole('button', { name: '故事医生' })
    fireEvent.click(entry)
    expect(onStoryDoctor).toHaveBeenCalledTimes(1)
  })

  it('omits the story doctor rail entry without a handler', async () => {
    renderStudio()

    expect(await screen.findByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '故事医生' })).not.toBeInTheDocument()
  })

  it('shows the backup rail entry only when a handler is provided and invokes it', async () => {
    const onBackups = vi.fn()
    renderStudio({ onBackups })

    const entry = await screen.findByRole('button', { name: '备份' })
    fireEvent.click(entry)
    expect(onBackups).toHaveBeenCalledTimes(1)
  })

  it('omits the backup rail entry without a handler', async () => {
    renderStudio()

    expect(await screen.findByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '备份' })).not.toBeInTheDocument()
  })

  it('shows the budget rail entry only when a handler is provided and invokes it', async () => {
    const onBudget = vi.fn()
    renderStudio({ onBudget })

    const entry = await screen.findByRole('button', { name: '成本' })
    fireEvent.click(entry)
    expect(onBudget).toHaveBeenCalledTimes(1)
  })

  it('omits the budget rail entry without a handler', async () => {
    renderStudio()

    expect(await screen.findByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '成本' })).not.toBeInTheDocument()
  })

  it('marks stale chapters and shows the pending consistency debt indicator', async () => {
    const overview = vi.fn<UiApi['consistency']['overview']>(async () =>
      makeConsistencyOverview({
        ledgerVersion: 2,
        staleChapters: [
          makeStaleChapterView({
            chapterId: 'chapter-2',
            order: 2,
            title: '第二章 反目',
            pendingImpacts: 1,
            maxSeverity: 'high'
          })
        ],
        impactItems: [
          makeImpactItemView({ id: 'impact-1', status: 'pending' }),
          makeImpactItemView({ id: 'impact-2', status: 'pending' }),
          makeImpactItemView({ id: 'impact-3', status: 'applied' })
        ]
      })
    )
    renderStudio({ overview })

    expect(await screen.findByText('一致性债 2')).toBeInTheDocument()
    const staleChapter = screen.getByRole('button', { name: /第二章 反目/ })
    expect(within(staleChapter).getByText('待修复')).toBeInTheDocument()
    const freshChapter = screen.getByRole('button', { name: /第一章 雨夜/ })
    expect(within(freshChapter).queryByText('待修复')).not.toBeInTheDocument()
  })

  it('hides the consistency debt indicator when no impact is pending', async () => {
    const overview = vi.fn<UiApi['consistency']['overview']>(async () =>
      makeConsistencyOverview({
        impactItems: [makeImpactItemView({ id: 'impact-1', status: 'applied' })]
      })
    )
    renderStudio({ overview })

    await screen.findByRole('button', { name: /第一章 雨夜/ })
    await waitFor(() => expect(overview).toHaveBeenCalledTimes(1))
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByText(/一致性债/)).not.toBeInTheDocument()
  })

  it('ignores a failed consistency overview without breaking the studio', async () => {
    const overview = vi.fn<UiApi['consistency']['overview']>(async () => {
      throw new UiError('IPC_ERROR', '概览读取失败')
    })
    renderStudio({ overview, onConsistency: vi.fn() })

    expect(await screen.findByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()
    await waitFor(() => expect(overview).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('概览读取失败')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(await screen.findByText('影子开口')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '一致性' })).toBeInTheDocument()
  })

  it('provides typed chapters defaults in mockApi', async () => {
    const api = mockApi()

    await expect(api.chapters.list()).resolves.toEqual([])
    const preview = await api.chapters.previewContext({ chapterId: 'chapter-1' })
    expect(preview.budgetTokens).toBe(12000)
    const view = await api.chapters.get({ chapterId: 'chapter-1' })
    expect(view.chapter.id).toBe('chapter-1')
    const job = await api.chapters.generate({ chapterId: 'chapter-1' })
    expect(job.type).toBe('generation')
  })
})
