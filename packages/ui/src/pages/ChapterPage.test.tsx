import {
  countCharacters,
  type AnalysisStatus,
  type ChapterAnalysisView,
  type ChapterRevisionView,
  type ChapterView,
  type ImpactPreview,
  type L0Issue
} from '@novel-studio/core'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  daysAgo,
  makeChapterAnalysisView,
  makeChapterDetail,
  makeChapterReviewView,
  makeChapterRevision,
  makeChapterView,
  makeImpactPreview,
  makeJob,
  makeReviewIssueView,
  mockApi
} from '../test/mockApi'
import { ChapterPage } from './ChapterPage'

const DRAFT_CONTENT = '雨夜，钟声停了。'
const CANON_CONTENT = '定稿正文。'

const PLAN = {
  id: 'chapter-1',
  title: '第一章 雨夜',
  summary: '雨夜里，林昼在城门口遇见旧友。',
  beats: ['影子开口', '铜铃示警']
}

const BLOCKER_ISSUE: L0Issue = {
  severity: 'blocker',
  category: 'timeline',
  title: '死亡时间冲突',
  description: '林昼在死亡之后仍然行动。',
  suggestion: '调整事件顺序。',
  anchorQuote: '林昼推门而入。',
  dedupKey: 'l0:timeline:dead-actor',
  targetType: 'event',
  targetId: 'event-1'
}

const FORESHADOW_ISSUE: L0Issue = {
  severity: 'medium',
  category: 'foreshadow',
  title: '伏笔逾期',
  description: '铜铃伏笔超过应回收章节。',
  suggestion: '补充回收场景。',
  anchorQuote: null,
  dedupKey: 'l0:foreshadow:overdue',
  targetType: 'foreshadow',
  targetId: null
}

function draftView(
  content: string = DRAFT_CONTENT,
  analysisStatus: AnalysisStatus = 'ready',
  analysisError: string | null = null
): ChapterView {
  return makeChapterView({
    chapter: makeChapterDetail({
      id: 'chapter-1',
      title: '第一章 雨夜',
      status: 'drafting',
      wordCount: countCharacters(content)
    }),
    plan: PLAN,
    revision: makeChapterRevision({
      id: 'rev-1',
      chapterId: 'chapter-1',
      content,
      status: 'draft',
      wordCount: countCharacters(content),
      analysisStatus,
      analysisError
    }),
    summary: '林昼遇见旧友，铜铃示警。'
  })
}

function canonView(): ChapterView {
  return makeChapterView({
    chapter: makeChapterDetail({
      id: 'chapter-1',
      title: '第一章 雨夜',
      status: 'canon',
      canonRevisionId: 'rev-1',
      wordCount: countCharacters(CANON_CONTENT)
    }),
    plan: PLAN,
    revision: makeChapterRevision({
      id: 'rev-1',
      chapterId: 'chapter-1',
      content: CANON_CONTENT,
      status: 'canon',
      analysisStatus: 'ready'
    }),
    summary: '林昼遇见旧友，铜铃示警。'
  })
}

function revisionDraftView(
  content: string = '修订草稿正文。',
  analysisStatus: AnalysisStatus = 'ready'
): ChapterView {
  return makeChapterView({
    chapter: makeChapterDetail({
      id: 'chapter-1',
      title: '第一章 雨夜',
      status: 'drafting',
      canonRevisionId: 'rev-1',
      wordCount: countCharacters(content)
    }),
    plan: PLAN,
    revision: makeChapterRevision({
      id: 'rev-2',
      chapterId: 'chapter-1',
      revisionNo: 2,
      parentRevisionId: 'rev-1',
      rootRevisionId: 'rev-1',
      content,
      status: 'draft',
      wordCount: countCharacters(content),
      analysisStatus
    }),
    summary: '林昼遇见旧友，铜铃示警。'
  })
}

function canonHistoryView(): ChapterView {
  return makeChapterView({
    chapter: makeChapterDetail({
      id: 'chapter-1',
      title: '第一章 雨夜',
      status: 'canon',
      canonRevisionId: 'rev-canon',
      wordCount: countCharacters(CANON_CONTENT)
    }),
    plan: PLAN,
    revision: makeChapterRevision({
      id: 'rev-canon',
      chapterId: 'chapter-1',
      revisionNo: 2,
      content: CANON_CONTENT,
      status: 'canon',
      wordCount: countCharacters(CANON_CONTENT),
      analysisStatus: 'ready'
    }),
    summary: '林昼遇见旧友，铜铃示警。'
  })
}

function historyRevisions(): ChapterRevisionView[] {
  return [
    makeChapterRevision({
      id: 'rev-3',
      chapterId: 'chapter-1',
      revisionNo: 3,
      content: '最新草稿。',
      status: 'draft',
      source: 'ai',
      model: 'gpt-4o',
      wordCount: 42,
      analysisStatus: 'none',
      createdAt: daysAgo(1)
    }),
    makeChapterRevision({
      id: 'rev-canon',
      chapterId: 'chapter-1',
      revisionNo: 2,
      content: CANON_CONTENT,
      status: 'canon',
      source: 'human',
      model: null,
      wordCount: 120,
      analysisStatus: 'ready',
      createdAt: daysAgo(2)
    }),
    makeChapterRevision({
      id: 'rev-1',
      chapterId: 'chapter-1',
      revisionNo: 1,
      content: '更早的正文。',
      status: 'superseded',
      source: 'ai',
      model: 'gpt-4o-mini',
      wordCount: 88,
      analysisStatus: 'none',
      createdAt: daysAgo(3)
    })
  ]
}

const ROLLED_BACK_CONTENT = '回滚后的历史正文。'

function rolledBackView(): ChapterView {
  return makeChapterView({
    chapter: makeChapterDetail({
      id: 'chapter-1',
      title: '第一章 雨夜',
      status: 'drafting',
      canonRevisionId: 'rev-canon',
      wordCount: countCharacters(ROLLED_BACK_CONTENT)
    }),
    plan: PLAN,
    revision: makeChapterRevision({
      id: 'rev-rollback',
      chapterId: 'chapter-1',
      revisionNo: 3,
      parentRevisionId: 'rev-canon',
      rootRevisionId: 'rev-canon',
      content: ROLLED_BACK_CONTENT,
      status: 'draft',
      source: 'human',
      wordCount: countCharacters(ROLLED_BACK_CONTENT),
      analysisStatus: 'none',
      diffSummary: '回滚自第 1 版'
    }),
    summary: '林昼遇见旧友，铜铃示警。'
  })
}

function historyPanel(): HTMLElement {
  return screen.getByTestId('chapter-history')
}

/**
 * Invokes the React onClick handler directly. Disabled buttons swallow real
 * clicks, so this is the only deterministic way to exercise the same-tick
 * race where the previous render still showed 定稿 as enabled while the
 * editor refs already hold a dirty body.
 */
function invokeReactClick(element: HTMLElement): void {
  const propsKey = Object.keys(element).find((key) => key.startsWith('__reactProps$'))
  if (propsKey === undefined) throw new Error('React props are unavailable')
  const props = (element as unknown as Record<string, { onClick?: () => void }>)[propsKey]
  props?.onClick?.()
}

/** A complete analysis view, ready with no issues unless overridden. */
function readyAnalysis(overrides: Partial<ChapterAnalysisView> = {}): ChapterAnalysisView {
  return makeChapterAnalysisView({
    chapterId: 'chapter-1',
    revisionId: 'rev-1',
    status: 'ready',
    candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 },
    issues: [],
    chapterTime: null,
    ...overrides
  })
}

interface RenderEditorOptions {
  canon?: boolean
  view?: ChapterView
  get?: UiApi['chapters']['get']
  generationJobId?: string
  updateSummary?: UiApi['chapters']['updateSummary']
  updateDraft?: UiApi['chapters']['updateDraft']
  commit?: UiApi['chapters']['commit']
  analysis?: UiApi['chapters']['analysis']
  analyze?: UiApi['chapters']['analyze']
  review?: UiApi['chapters']['review']
  runReview?: UiApi['chapters']['runReview']
  startRevision?: UiApi['chapters']['startRevision']
  previewImpact?: UiApi['chapters']['previewImpact']
  revisions?: UiApi['chapters']['revisions']
  rollback?: UiApi['chapters']['rollback']
  jobsGet?: UiApi['jobs']['get']
  jobsCancel?: UiApi['jobs']['cancel']
}

function renderEditor(options: RenderEditorOptions = {}) {
  const view = options.view ?? (options.canon === true ? canonView() : draftView())
  const get = options.get ?? (async () => view)
  const defaultAnalysis =
    view.revision === null ? null : readyAnalysis({ revisionId: view.revision.id })
  const analysis = vi.fn<UiApi['chapters']['analysis']>(
    options.analysis ?? (async () => defaultAnalysis)
  )
  const updateDraft = vi.fn<UiApi['chapters']['updateDraft']>(
    options.updateDraft ?? (async (input) => draftView(input.content, 'stale'))
  )
  const commit = vi.fn<UiApi['chapters']['commit']>(
    options.commit ?? (async () => canonView())
  )
  const analyze = vi.fn<UiApi['chapters']['analyze']>(
    options.analyze ??
      (async () => makeJob({ id: 'job-analysis', type: 'extraction', status: 'queued' }))
  )
  const startRevision = vi.fn<UiApi['chapters']['startRevision']>(
    options.startRevision ??
      (async (input) =>
        makeChapterView({
          chapter: makeChapterDetail({
            id: input.chapterId,
            title: '第一章 雨夜',
            status: 'drafting',
            canonRevisionId: 'rev-1',
            wordCount: countCharacters(DRAFT_CONTENT)
          }),
          plan: PLAN,
          revision: makeChapterRevision({
            id: 'rev-2',
            chapterId: input.chapterId,
            revisionNo: 2,
            parentRevisionId: 'rev-1',
            rootRevisionId: 'rev-1',
            content: DRAFT_CONTENT,
            status: 'draft',
            wordCount: countCharacters(DRAFT_CONTENT),
            analysisStatus: 'none'
          }),
          summary: '林昼遇见旧友，铜铃示警。'
        }))
  )
  const previewImpact = vi.fn<UiApi['chapters']['previewImpact']>(
    options.previewImpact ??
      (async (input) =>
        makeImpactPreview({ chapterId: input.chapterId, revisionId: input.revisionId }))
  )
  const revisions = vi.fn<UiApi['chapters']['revisions']>(
    options.revisions ?? (async () => [])
  )
  const rollback = vi.fn<UiApi['chapters']['rollback']>(
    options.rollback ??
      (async (input) =>
        makeChapterView({
          chapter: makeChapterDetail({
            id: input.chapterId,
            title: '第一章 雨夜',
            status: 'drafting',
            wordCount: countCharacters('回滚正文。')
          }),
          plan: PLAN,
          revision: makeChapterRevision({
            id: 'rev-rollback',
            chapterId: input.chapterId,
            revisionNo: 2,
            content: '回滚正文。',
            status: 'draft',
            wordCount: countCharacters('回滚正文。'),
            analysisStatus: 'none'
          }),
          summary: '林昼遇见旧友，铜铃示警。'
        }))
  )
  const api = mockApi({
    chapters: {
      get,
      updateDraft,
      updateSummary: options.updateSummary,
      commit,
      analysis,
      analyze,
      review: options.review,
      runReview: options.runReview,
      startRevision,
      previewImpact,
      revisions,
      rollback
    },
    jobs: {
      ...(options.jobsGet !== undefined ? { get: options.jobsGet } : {}),
      ...(options.jobsCancel !== undefined ? { cancel: options.jobsCancel } : {})
    }
  })
  const onBack = vi.fn()

  const result = render(<ChapterPage api={api} generationJobId={options.generationJobId} chapterId="chapter-1" onBack={onBack} />)

  return {
    api,
    get,
    updateDraft,
    commit,
    analysis,
    analyze,
    startRevision,
    previewImpact,
    revisions,
    rollback,
    onBack,
    unmount: result.unmount
  }
}

describe('ChapterPage', () => {
  it('loads a draft, autosaves after edits, and shows the saved state', async () => {
    const { updateDraft } = renderEditor()

    const textarea = await screen.findByLabelText('正文')
    expect(textarea).toHaveValue(DRAFT_CONTENT)

    fireEvent.change(textarea, { target: { value: '人工改过的正文。' } })

    await waitFor(
      () =>
        expect(updateDraft).toHaveBeenCalledWith({
          chapterId: 'chapter-1',
          revisionId: 'rev-1',
          content: '人工改过的正文。'
        }),
      { timeout: 1500 }
    )
    expect(await screen.findByText('已保存')).toBeInTheDocument()
  })

  it('commits a saved ready draft and renders canon read-only', async () => {
    const { updateDraft, commit } = renderEditor()

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '定稿' }))

    await waitFor(() =>
      expect(commit).toHaveBeenCalledWith({ chapterId: 'chapter-1', revisionId: 'rev-1' })
    )
    expect(updateDraft).not.toHaveBeenCalled()
    expect(await screen.findByText('已定稿')).toBeInTheDocument()
    expect(screen.getByLabelText('正文')).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: '定稿' })).not.toBeInTheDocument()
  })

  it('disables commit with a visible reason while the body is dirty', async () => {
    renderEditor()

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('正文'), {
      target: { value: '尚未保存的改动。' }
    })

    expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
    expect(screen.getByText('定稿已禁用')).toBeInTheDocument()
    expect(
      screen.getByText('正文有未保存修改，请先保存并重新分析。')
    ).toBeInTheDocument()
  })

  it('flushes a same-tick dirty edit before commit when the analysis stays ready', async () => {
    const updateDraft = vi.fn<UiApi['chapters']['updateDraft']>(async (input) =>
      draftView(input.content, 'ready')
    )
    const commit = vi.fn<UiApi['chapters']['commit']>(async () => canonView())
    renderEditor({ updateDraft, commit })

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    const commitButton = screen.getByRole('button', { name: '定稿' })
    expect(commitButton).toBeEnabled()

    // The edit disables the button, but the handler still owns the defensive
    // flush path for a same-tick click that raced the disabled state.
    fireEvent.change(screen.getByLabelText('正文'), {
      target: { value: '定稿前的新正文。' }
    })
    await act(async () => {
      invokeReactClick(commitButton)
    })

    await waitFor(() =>
      expect(updateDraft).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        revisionId: 'rev-1',
        content: '定稿前的新正文。'
      })
    )
    await waitFor(() =>
      expect(commit).toHaveBeenCalledWith({ chapterId: 'chapter-1', revisionId: 'rev-1' })
    )
    expect(updateDraft.mock.invocationCallOrder[0]).toBeLessThan(
      commit.mock.invocationCallOrder[0]!
    )
    expect(await screen.findByText('已定稿')).toBeInTheDocument()
  })

  it('does not commit when the pre-commit flush marks the analysis stale', async () => {
    const updateDraft = vi.fn<UiApi['chapters']['updateDraft']>(async (input) =>
      draftView(input.content, 'stale')
    )
    const commit = vi.fn<UiApi['chapters']['commit']>(async () => canonView())
    renderEditor({ updateDraft, commit })

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    const commitButton = screen.getByRole('button', { name: '定稿' })
    expect(commitButton).toBeEnabled()

    fireEvent.change(screen.getByLabelText('正文'), {
      target: { value: '会让分析过期的正文。' }
    })
    await act(async () => {
      invokeReactClick(commitButton)
    })

    await waitFor(() =>
      expect(updateDraft).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        revisionId: 'rev-1',
        content: '会让分析过期的正文。'
      })
    )
    expect(await screen.findByText('无法定稿')).toBeInTheDocument()
    expect(
      screen.getByText('正文已保存，分析已过期；请重新分析后再定稿。')
    ).toBeInTheDocument()
    expect(await screen.findByText('已过期')).toBeInTheDocument()
    expect(commit).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
    expect(screen.getByLabelText('正文')).not.toHaveAttribute('readonly')
  })

  it('does not autosave or commit a canon chapter', async () => {
    const { updateDraft, commit } = renderEditor({ canon: true })

    const textarea = await screen.findByLabelText('正文')
    expect(textarea).toHaveAttribute('readonly')
    expect(textarea).toHaveValue(CANON_CONTENT)
    expect(screen.queryByRole('button', { name: '定稿' })).not.toBeInTheDocument()

    fireEvent.change(textarea, { target: { value: '不应保存的改动。' } })
    await new Promise((resolve) => setTimeout(resolve, 700))

    expect(updateDraft).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
  })

  it('shows the typed error and reloads canon when a late save is rejected', async () => {
    const get = vi
      .fn<UiApi['chapters']['get']>()
      .mockResolvedValueOnce(draftView())
      .mockResolvedValueOnce(canonView())
    const updateDraft = vi.fn<UiApi['chapters']['updateDraft']>(async () => {
      throw new UiError('INVALID_INPUT', '已定稿章节不能修改')
    })
    const commit = vi.fn<UiApi['chapters']['commit']>(async () => canonView())

    renderEditor({ get, updateDraft, commit })

    fireEvent.change(await screen.findByLabelText('正文'), {
      target: { value: '迟到的自动保存。' }
    })

    expect(
      await screen.findByText('已定稿章节不能修改', {}, { timeout: 1500 })
    ).toBeInTheDocument()
    expect(screen.getByText('保存失败')).toBeInTheDocument()
    expect(await screen.findByText('已定稿')).toBeInTheDocument()
    expect(screen.getByLabelText('正文')).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: '定稿' })).not.toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(2)
    expect(updateDraft).toHaveBeenCalledTimes(1)
    expect(commit).not.toHaveBeenCalled()
  })

  it('shows an empty state and no commit when there is no draft revision', async () => {
    const view = makeChapterView({
      chapter: makeChapterDetail({
        id: 'chapter-1',
        title: '第一章 雨夜',
        status: 'planned'
      }),
      plan: PLAN,
      revision: null
    })
    const { updateDraft, commit } = renderEditor({ view })

    expect(await screen.findByText('本章还没有草稿')).toBeInTheDocument()
    expect(screen.queryByLabelText('正文')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '定稿' })).not.toBeInTheDocument()
    expect(updateDraft).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
  })

  it('disables commit for an empty body and for unsaved edits', async () => {
    renderEditor({ view: draftView('  \n ') })

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    const textarea = await screen.findByLabelText('正文')
    const commitButton = screen.getByRole('button', { name: '定稿' })
    expect(commitButton).toBeDisabled()
    expect(screen.getByText('正文为空，不能定稿；先写一点正文。')).toBeInTheDocument()

    fireEvent.change(textarea, { target: { value: '一句正文。' } })

    // The empty-body hint clears, but the new text is unsaved and its analysis
    // is out of date, so 定稿 stays closed until save + re-analysis.
    expect(commitButton).toBeDisabled()
    expect(screen.queryByText('正文为空，不能定稿；先写一点正文。')).not.toBeInTheDocument()
    expect(
      screen.getByText('正文有未保存修改，请先保存并重新分析。')
    ).toBeInTheDocument()
  })

  it('counts characters live with the core counter', async () => {
    renderEditor()

    const textarea = await screen.findByLabelText('正文')
    fireEvent.change(textarea, { target: { value: '你 好\n世界' } })

    expect(screen.getByText('字数 4')).toBeInTheDocument()
  })

  it('ignores a stale autosave response after a newer edit', async () => {
    let resolveFirst: ((view: ChapterView) => void) | undefined
    const firstPending = new Promise<ChapterView>((resolve) => {
      resolveFirst = resolve
    })
    const updateDraft = vi.fn<UiApi['chapters']['updateDraft']>()
    updateDraft
      .mockImplementationOnce(async () => firstPending)
      .mockImplementation(async (input) => draftView(input.content))

    renderEditor({ updateDraft })

    const textarea = await screen.findByLabelText('正文')
    fireEvent.change(textarea, { target: { value: '第一次修改。' } })
    await waitFor(() => expect(updateDraft).toHaveBeenCalledTimes(1), { timeout: 1500 })

    fireEvent.change(textarea, { target: { value: '第二次修改。' } })
    await act(async () => {
      resolveFirst?.(draftView('第一次修改。'))
    })
    expect(screen.queryByText('已保存')).not.toBeInTheDocument()

    await waitFor(
      () =>
        expect(updateDraft).toHaveBeenLastCalledWith({
          chapterId: 'chapter-1',
          revisionId: 'rev-1',
          content: '第二次修改。'
        }),
      { timeout: 1500 }
    )
    expect(await screen.findByText('已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('正文')).toHaveValue('第二次修改。')
  })

  it('flushes the last keystroke on unload and prevents closing on a rejected write', async () => {
    const { api } = renderEditor()
    const editor = await screen.findByLabelText('正文')
    const save = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    api.saveBeforeUnload = save
    const unload = () => fireEvent(window, new Event('beforeunload', { cancelable: true }))
    expect(unload()).toBe(true)
    expect(save).not.toHaveBeenCalled()
    fireEvent.change(editor, { target: { value: '最后一个字' } })
    expect(unload()).toBe(false)
    expect(save).toHaveBeenCalledWith({ chapterId: 'chapter-1', revisionId: 'rev-1', content: '最后一个字' })
    expect(editor).toHaveValue('最后一个字')
    expect(unload()).toBe(true)
  })

  it('saves immediately with Ctrl+S without leaving the chapter', async () => {
    const { updateDraft, onBack } = renderEditor()
    fireEvent.change(await screen.findByLabelText('正文'), { target: { value: '手动保存' } })
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    expect(updateDraft).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('已保存')).toBeInTheDocument()
    expect(onBack).not.toHaveBeenCalled()
  })

  it('flushes pending edits before returning to the studio', async () => {
    const { updateDraft, onBack } = renderEditor()

    const textarea = await screen.findByLabelText('正文')
    fireEvent.change(textarea, { target: { value: '返回前的改动。' } })
    // Dirty immediately during the debounce window.
    expect(screen.getByText('未保存')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))

    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1))
    expect(updateDraft).toHaveBeenCalledWith({
      chapterId: 'chapter-1',
      revisionId: 'rev-1',
      content: '返回前的改动。'
    })
    expect(updateDraft.mock.invocationCallOrder[0]).toBeLessThan(
      onBack.mock.invocationCallOrder[0]!
    )
  })

  it('stays on the page and shows the typed error when the final flush fails', async () => {
    const updateDraft = vi.fn<UiApi['chapters']['updateDraft']>(async () => {
      throw new UiError('INTERNAL', '数据库写入失败')
    })
    const { onBack } = renderEditor({ updateDraft })

    const textarea = await screen.findByLabelText('正文')
    fireEvent.change(textarea, { target: { value: '未能保存的改动。' } })
    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))

    expect(await screen.findByText('数据库写入失败')).toBeInTheDocument()
    expect(screen.getByText('保存失败')).toBeInTheDocument()
    expect(onBack).not.toHaveBeenCalled()
    expect(screen.getByLabelText('正文')).not.toHaveAttribute('readonly')
  })

  it('returns directly for a read-only canon chapter', async () => {
    const { updateDraft, onBack } = renderEditor({ canon: true })

    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))

    expect(onBack).toHaveBeenCalledTimes(1)
    expect(updateDraft).not.toHaveBeenCalled()
  })

  it('does not stay stuck at 保存中 when an old response arrives after reverting', async () => {
    let resolveFirst: ((view: ChapterView) => void) | undefined
    const firstPending = new Promise<ChapterView>((resolve) => {
      resolveFirst = resolve
    })
    const updateDraft = vi.fn<UiApi['chapters']['updateDraft']>()
    updateDraft
      .mockImplementationOnce(async () => firstPending)
      .mockImplementation(async (input) => draftView(input.content))

    renderEditor({ updateDraft })

    const textarea = await screen.findByLabelText('正文')
    fireEvent.change(textarea, { target: { value: '第一次修改。' } })
    await waitFor(() => expect(updateDraft).toHaveBeenCalledTimes(1), { timeout: 1500 })

    // Revert to the text that was last saved while the first write is in flight.
    fireEvent.change(textarea, { target: { value: DRAFT_CONTENT } })
    await act(async () => {
      resolveFirst?.(draftView('第一次修改。'))
    })

    expect(screen.queryByText('保存中')).not.toBeInTheDocument()
    expect(screen.getByText('未保存')).toBeInTheDocument()

    await waitFor(
      () =>
        expect(updateDraft).toHaveBeenLastCalledWith({
          chapterId: 'chapter-1',
          revisionId: 'rev-1',
          content: DRAFT_CONTENT
        }),
      { timeout: 1500 }
    )
    expect(await screen.findByText('已保存')).toBeInTheDocument()
  })

  it('reloads analysis counts after a successful commit', async () => {
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(
        readyAnalysis({
          candidates: { total: 2, pending: 2, accepted: 0, rejected: 0 }
        })
      )
      .mockResolvedValueOnce(
        readyAnalysis({
          candidates: { total: 2, pending: 1, accepted: 1, rejected: 0 }
        })
      )
    renderEditor({ analysis })

    expect(await screen.findByText('待确认 2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '定稿' }))

    expect(await screen.findByText('已接受 1')).toBeInTheDocument()
    expect(screen.getByText('待确认 1')).toBeInTheDocument()
    expect(analysis).toHaveBeenCalledTimes(2)
  })

  it('refreshes the review inspector after a successful commit', async () => {
    const review = vi.fn<UiApi['chapters']['review']>(async () =>
      makeChapterReviewView()
    )
    renderEditor({ review })

    expect(await screen.findByText('本章审阅')).toBeInTheDocument()
    expect(review).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '定稿' }))

    // Commit resolves candidates in the same revision; the inspector re-reads
    // so accepted rows no longer render as 待确认.
    await waitFor(() => expect(review).toHaveBeenCalledTimes(2))
  })

  it('keeps the draft editable when commit fails', async () => {
    const commit = vi.fn<UiApi['chapters']['commit']>(async () => {
      throw new UiError('INTERNAL', '数据库写入失败')
    })
    renderEditor({ commit })

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '定稿' }))

    expect(await screen.findByText('数据库写入失败')).toBeInTheDocument()
    expect(screen.getByLabelText('正文')).not.toHaveAttribute('readonly')
    // The body was already saved and analyzed, so the failed commit does not
    // invalidate the analysis and the author can retry.
    expect(screen.getByText('就绪')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeEnabled()
  })

  it('renders analysis status, candidate counts, story time, and L0 issue details', async () => {
    const analysis = readyAnalysis({
      candidates: { total: 4, pending: 2, accepted: 1, rejected: 1 },
      chapterTime: { label: '第一夜', startTick: 10, endTick: 20 },
      issues: [BLOCKER_ISSUE, FORESHADOW_ISSUE]
    })
    renderEditor({ analysis: async () => analysis })

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    expect(screen.getByText('待确认 2')).toBeInTheDocument()
    expect(screen.getByText('已接受 1')).toBeInTheDocument()
    expect(screen.getByText('已拒绝 1')).toBeInTheDocument()
    expect(screen.getByText('第一夜')).toBeInTheDocument()
    expect(screen.getByText('L0 问题 2')).toBeInTheDocument()
    expect(screen.getByText('硬冲突')).toBeInTheDocument()
    expect(screen.getByText('阻断定稿')).toBeInTheDocument()
    expect(screen.getByText('时间线')).toBeInTheDocument()
    expect(screen.getByText('死亡时间冲突')).toBeInTheDocument()
    expect(screen.getByText('调整事件顺序。')).toBeInTheDocument()
    expect(screen.getByText('林昼推门而入。')).toBeInTheDocument()
    expect(screen.getByText('伏笔')).toBeInTheDocument()
    expect(screen.getByText('伏笔逾期')).toBeInTheDocument()
    expect(screen.getByText('补充回收场景。')).toBeInTheDocument()
  })

  it('collapses and expands the analysis panel', async () => {
    renderEditor()

    expect(await screen.findByText('L0 问题 0')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '收起' }))

    expect(screen.queryByText('L0 问题 0')).not.toBeInTheDocument()
    expect(screen.getByText('就绪')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '展开' }))
    expect(await screen.findByText('L0 问题 0')).toBeInTheDocument()
  })

  it('lets authors edit and cancel analysis after automatic draft handoff', async () => {
    const jobsCancel = vi.fn(async () => makeJob({ id: 'live', status: 'cancelled' }))
    renderEditor({
      view: draftView(DRAFT_CONTENT, 'running'),
      generationJobId: 'live',
      jobsGet: async () => makeJob({ id: 'live', type: 'generation', status: 'running', progress: 0.6 }),
      jobsCancel
    })
    expect(await screen.findByText(/正文已保存，正在分析/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('正文'), { target: { value: '改后' } })
    fireEvent.click(screen.getByRole('button', { name: '取消分析' }))
    await waitFor(() => expect(jobsCancel).toHaveBeenCalledWith({ jobId: 'live' }))
    expect(screen.getByLabelText('正文')).toHaveValue('改后')
  })

  it('saves an author correction without regenerating or mutating the chapter', async () => {
    const updateSummary = vi.fn(async () => ({ ...draftView(), summary: '阿棠接过钥匙。' }))
    const { updateDraft, analyze } = renderEditor({ updateSummary })
    fireEvent.click(await screen.findByRole('button', { name: '修改摘要' }))
    expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('修订摘要'), { target: { value: '阿棠接过钥匙。' } })
    fireEvent.click(screen.getByRole('button', { name: '保存摘要' }))
    expect(await screen.findByText('阿棠接过钥匙。', { selector: 'p' })).toBeInTheDocument()
    expect(updateSummary).toHaveBeenCalledWith({
      chapterId: 'chapter-1', revisionId: 'rev-1', expectedContent: DRAFT_CONTENT,
      expectedSummary: draftView().summary, summary: '阿棠接过钥匙。'
    })
    expect(updateDraft).not.toHaveBeenCalled()
    expect(analyze).not.toHaveBeenCalled()
  })

  it('explains an empty analysis after filtering without declaring continuity verified', async () => {
    renderEditor({ analysis: async () => readyAnalysis({
      quality: { extracted: 9, badQuote: 5, badReference: 4, badRole: 0 },
      candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 }
    }) })
    expect(await screen.findByText('提取 9 条，过滤 9 条，审阅列表 0 条')).toBeInTheDocument()
    expect(screen.getByText(/没有可审阅的记录/)).toBeInTheDocument()
    expect(screen.queryByText(/L0 校验通过/)).not.toBeInTheDocument()
  })

  it('enables commit when analysis is ready with no blockers and a summary exists', async () => {
    renderEditor()

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeEnabled()
    expect(screen.queryByText('定稿已禁用')).not.toBeInTheDocument()
  })

  it('shows 未分析 and disables commit when no analysis exists', async () => {
    renderEditor({ view: draftView(DRAFT_CONTENT, 'none'), analysis: async () => null })

    expect(await screen.findByText('未分析')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
    expect(screen.getByText('本章尚未分析，无法定稿。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新分析' })).toBeInTheDocument()
  })

  it.each<[AnalysisStatus, string, string]>([
    ['none', '未分析', '本章尚未分析，无法定稿。'],
    ['running', '分析中', '本章正在分析，完成后才能定稿。'],
    ['stale', '已过期', '正文已修改，分析已过期；请重新分析后再定稿。'],
    ['error', '失败', '本章分析失败，请重新分析后再定稿。']
  ])(
    'disables commit and shows the reason for %s analysis',
    async (status, label, reason) => {
      renderEditor({
        view: draftView(DRAFT_CONTENT, status),
        analysis: async () => readyAnalysis({ status })
      })

      expect(await screen.findByText(label)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
      expect(screen.getByText('定稿已禁用')).toBeInTheDocument()
      expect(screen.getByText(reason)).toBeInTheDocument()
      if (status !== 'running') {
        expect(screen.getByRole('button', { name: '重新分析' })).toBeInTheDocument()
      } else {
        expect(screen.queryByRole('button', { name: '重新分析' })).not.toBeInTheDocument()
      }
    }
  )

  it('blocks commit when a ready analysis has an L0 blocker', async () => {
    renderEditor({ analysis: async () => readyAnalysis({ issues: [BLOCKER_ISSUE] }) })

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
    expect(screen.getByText('存在 1 个硬冲突，解决后才能定稿。')).toBeInTheDocument()
    expect(screen.getByText('阻断定稿')).toBeInTheDocument()
  })

  it('disables commit when the chapter has no summary', async () => {
    const view: ChapterView = { ...draftView(), summary: null }
    renderEditor({ view })

    expect(await screen.findByText('就绪')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
    expect(screen.getByText('本章还没有摘要，无法定稿。')).toBeInTheDocument()
  })

  it('keeps the draft editable and autosaving when analysis cannot be loaded', async () => {
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockRejectedValueOnce(new UiError('INTERNAL', '分析服务不可用'))
      .mockResolvedValueOnce(readyAnalysis())
    const { updateDraft } = renderEditor({ analysis })

    const textarea = await screen.findByLabelText('正文')
    expect(await screen.findByText('分析读取失败')).toBeInTheDocument()
    expect(screen.getByText('分析服务不可用')).toBeInTheDocument()
    expect(screen.getByText('分析状态读取失败，重试后才能定稿。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
    expect(textarea).not.toHaveAttribute('readonly')

    fireEvent.click(screen.getByRole('button', { name: '重试读取' }))
    expect(await screen.findByText('就绪')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeEnabled()

    fireEvent.change(textarea, { target: { value: '分析恢复后继续写。' } })
    await waitFor(
      () =>
        expect(updateDraft).toHaveBeenCalledWith({
          chapterId: 'chapter-1',
          revisionId: 'rev-1',
          content: '分析恢复后继续写。'
        }),
      { timeout: 1500 }
    )
    expect(await screen.findByText('已过期')).toBeInTheDocument()
    expect(screen.getByLabelText('正文')).not.toHaveAttribute('readonly')
  })

  it('polls a remote running analysis until it becomes ready', async () => {
    const runningView = draftView(DRAFT_CONTENT, 'running')
    const readyView = draftView(DRAFT_CONTENT, 'ready')
    const get = vi
      .fn<UiApi['chapters']['get']>()
      .mockResolvedValueOnce(runningView)
      .mockResolvedValueOnce(readyView)
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(readyAnalysis({ status: 'running' }))
      .mockResolvedValueOnce(readyAnalysis({ status: 'ready' }))
      .mockResolvedValue(readyAnalysis({ status: 'ready' }))
    renderEditor({ view: runningView, get, analysis })

    expect(await screen.findByText('分析中')).toBeInTheDocument()
    expect(await screen.findByText('就绪', {}, { timeout: 2500 })).toBeInTheDocument()
    expect(analysis).toHaveBeenCalledTimes(3)
    expect(get).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: '定稿' })).toBeEnabled()
  }, 5000)

  it('stops polling a remote analysis when it fails and shows the error text', async () => {
    const runningView = draftView(DRAFT_CONTENT, 'running')
    const errorView = draftView(DRAFT_CONTENT, 'error', 'AI 服务超时，请重试')
    const failedAnalysis = readyAnalysis({ status: 'error' })
    const get = vi
      .fn<UiApi['chapters']['get']>()
      .mockResolvedValueOnce(runningView)
      .mockResolvedValueOnce(errorView)
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(readyAnalysis({ status: 'running' }))
      .mockResolvedValue(failedAnalysis)
    renderEditor({ view: runningView, get, analysis })

    expect(await screen.findByText('分析中')).toBeInTheDocument()
    expect(await screen.findByText('失败', {}, { timeout: 2500 })).toBeInTheDocument()
    expect(screen.getByText('AI 服务超时，请重试')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新分析' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
  }, 5000)

  it('marks analysis stale after autosave and offers reanalysis', async () => {
    const { updateDraft } = renderEditor()

    const textarea = await screen.findByLabelText('正文')
    expect(await screen.findByText('就绪')).toBeInTheDocument()

    fireEvent.change(textarea, { target: { value: '改写后的正文。' } })
    await waitFor(() => expect(updateDraft).toHaveBeenCalled(), { timeout: 1500 })

    expect(await screen.findByText('已过期')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
    expect(screen.getByText('正文已修改，分析已过期；请重新分析后再定稿。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新分析' })).toBeInTheDocument()
  })

  it('reanalyzes the draft, polls the job, and reloads analysis and chapter', async () => {
    const stale = readyAnalysis({
      status: 'stale',
      candidates: { total: 1, pending: 1, accepted: 0, rejected: 0 }
    })
    const fresh = readyAnalysis({
      status: 'ready',
      candidates: { total: 2, pending: 0, accepted: 2, rejected: 0 }
    })
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(stale)
      .mockResolvedValueOnce(fresh)
    const get = vi
      .fn<UiApi['chapters']['get']>()
      .mockResolvedValueOnce(draftView(DRAFT_CONTENT, 'stale'))
      .mockResolvedValueOnce(draftView(DRAFT_CONTENT, 'ready'))
    const jobsGet = vi
      .fn<UiApi['jobs']['get']>()
      .mockResolvedValueOnce(
        makeJob({ id: 'job-analysis', type: 'extraction', status: 'running', progress: 0.5 })
      )
      .mockResolvedValueOnce(
        makeJob({
          id: 'job-analysis',
          type: 'extraction',
          status: 'done',
          progress: 1,
          outputJson: JSON.stringify({ chapterId: 'chapter-1', revisionId: 'rev-1' })
        })
      )
    const analyze = vi.fn<UiApi['chapters']['analyze']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'queued' })
    )
    const review = vi.fn<UiApi['chapters']['review']>(async () => makeChapterReviewView())

    renderEditor({ get, analysis, analyze, jobsGet, review })

    expect(await screen.findByText('已过期')).toBeInTheDocument()
    expect(await screen.findByText('本章审阅')).toBeInTheDocument()
    expect(review).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))

    await waitFor(() =>
      expect(analyze).toHaveBeenCalledWith({ chapterId: 'chapter-1', revisionId: 'rev-1' })
    )
    expect(await screen.findByText('分析中')).toBeInTheDocument()
    expect(await screen.findByText('就绪', {}, { timeout: 2500 })).toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(2)
    expect(analysis).toHaveBeenCalledTimes(2)
    // Re-analysis keeps the revision id but replaces the candidate working set;
    // the inspector must re-read it.
    await waitFor(() => expect(review).toHaveBeenCalledTimes(2))
    expect(screen.getByText('待确认 0')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeEnabled()
  })

  it('flushes unsaved content before starting a reanalysis', async () => {
    const updateDraft = vi.fn<UiApi['chapters']['updateDraft']>(async (input) =>
      draftView(input.content, 'stale')
    )
    const get = vi
      .fn<UiApi['chapters']['get']>()
      .mockResolvedValueOnce(draftView(DRAFT_CONTENT, 'stale'))
      .mockResolvedValueOnce(draftView('重新分析前的新正文。', 'ready'))
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(readyAnalysis({ status: 'stale' }))
      .mockResolvedValue(readyAnalysis())
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'done' })
    )
    const analyze = vi.fn<UiApi['chapters']['analyze']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'queued' })
    )

    renderEditor({
      get,
      updateDraft,
      analysis,
      analyze,
      jobsGet
    })

    const textarea = await screen.findByLabelText('正文')
    expect(await screen.findByText('已过期')).toBeInTheDocument()

    fireEvent.change(textarea, { target: { value: '重新分析前的新正文。' } })
    expect(screen.getByText('未保存')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))

    await waitFor(() =>
      expect(updateDraft).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        revisionId: 'rev-1',
        content: '重新分析前的新正文。'
      })
    )
    await waitFor(() =>
      expect(analyze).toHaveBeenCalledWith({ chapterId: 'chapter-1', revisionId: 'rev-1' })
    )
    expect(updateDraft.mock.invocationCallOrder[0]).toBeLessThan(
      analyze.mock.invocationCallOrder[0]!
    )
    expect(await screen.findByText('就绪', {}, { timeout: 2500 })).toBeInTheDocument()
  })

  it('lets a stale reloaded chapter override a ready analysis response', async () => {
    const get = vi
      .fn<UiApi['chapters']['get']>()
      .mockResolvedValueOnce(draftView(DRAFT_CONTENT, 'stale'))
      .mockResolvedValueOnce(draftView(DRAFT_CONTENT, 'stale'))
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(readyAnalysis({ status: 'stale' }))
      .mockResolvedValueOnce(readyAnalysis({ status: 'ready' }))
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'done' })
    )
    const analyze = vi.fn<UiApi['chapters']['analyze']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'queued' })
    )

    renderEditor({
      get,
      analysis,
      analyze,
      jobsGet
    })

    expect(await screen.findByText('已过期')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))
    expect(await screen.findByText('分析中')).toBeInTheDocument()

    await waitFor(() => expect(analysis).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('已过期')).toBeInTheDocument()
    expect(screen.queryByText('就绪')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled()
  })

  it('does not start a reanalysis when the pre-analysis flush fails', async () => {
    const updateDraft = vi.fn<UiApi['chapters']['updateDraft']>(async () => {
      throw new UiError('INTERNAL', '数据库写入失败')
    })
    const analysis = vi.fn<UiApi['chapters']['analysis']>(async () =>
      readyAnalysis({ status: 'stale' })
    )
    const analyze = vi.fn<UiApi['chapters']['analyze']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'queued' })
    )

    renderEditor({
      view: draftView(DRAFT_CONTENT, 'stale'),
      updateDraft,
      analysis,
      analyze
    })

    const textarea = await screen.findByLabelText('正文')
    expect(await screen.findByText('已过期')).toBeInTheDocument()

    fireEvent.change(textarea, { target: { value: '无法保存的改动。' } })
    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))

    expect(await screen.findByText('数据库写入失败')).toBeInTheDocument()
    expect(screen.getByText('保存失败')).toBeInTheDocument()
    expect(analyze).not.toHaveBeenCalled()
    expect(screen.getByLabelText('正文')).not.toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: '重新分析' })).toBeEnabled()
  })

  it('shows an analysis job failure and allows retrying', async () => {
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(readyAnalysis({ status: 'stale' }))
      .mockResolvedValueOnce(readyAnalysis({ status: 'error' }))
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async () =>
      makeJob({
        id: 'job-analysis',
        type: 'extraction',
        status: 'error',
        error: '模型超时'
      })
    )
    const analyze = vi.fn<UiApi['chapters']['analyze']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'queued' })
    )

    renderEditor({
      view: draftView(DRAFT_CONTENT, 'stale'),
      analysis,
      analyze,
      jobsGet
    })

    expect(await screen.findByText('已过期')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))

    expect(await screen.findByText('重新分析失败')).toBeInTheDocument()
    expect(screen.getByText('模型超时')).toBeInTheDocument()
    expect(await screen.findByText('失败')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新分析' })).toBeEnabled()
  })

  it('cancels a running analysis job safely and allows retrying', async () => {
    const analysis = vi.fn<UiApi['chapters']['analysis']>(async () =>
      readyAnalysis({ status: 'stale' })
    )
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'running', progress: 0.4 })
    )
    const jobsCancel = vi.fn<UiApi['jobs']['cancel']>(async ({ jobId }) =>
      makeJob({ id: jobId, type: 'extraction', status: 'cancelled' })
    )
    const analyze = vi.fn<UiApi['chapters']['analyze']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'queued' })
    )

    renderEditor({
      view: draftView(DRAFT_CONTENT, 'stale'),
      analysis,
      analyze,
      jobsGet,
      jobsCancel
    })

    expect(await screen.findByText('已过期')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))
    expect(await screen.findByText('分析中')).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: '取消分析' }))

    await waitFor(() =>
      expect(jobsCancel).toHaveBeenCalledWith({ jobId: 'job-analysis' })
    )
    expect(await screen.findByText('已过期')).toBeInTheDocument()
    expect(screen.queryByText('分析中')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新分析' })).toBeEnabled()
    expect(analyze).toHaveBeenCalledTimes(1)
  })

  it('renders the chapter review inspector in the editor aside', async () => {
    const review = vi.fn<UiApi['chapters']['review']>(async () =>
      makeChapterReviewView({
        issues: [
          makeReviewIssueView({
            title: '审阅发现的问题',
            layer: 'L1',
            severity: 'low'
          })
        ]
      })
    )

    renderEditor({ review })

    expect(await screen.findByText('本章审阅')).toBeInTheDocument()
    expect(await screen.findByText('审阅发现的问题')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '本章审阅' }).closest('aside')
    ).toHaveClass('editor-aside')
    expect(review).toHaveBeenCalledWith({ chapterId: 'chapter-1' })
  })

  it('starts a revision from canon, adopts the drafting view, and refreshes analysis and review', async () => {
    let resolveStart: ((view: ChapterView) => void) | undefined
    const startedPending = new Promise<ChapterView>((resolve) => {
      resolveStart = resolve
    })
    const nextView = revisionDraftView('修订草稿正文。', 'ready')
    const startRevision = vi.fn<UiApi['chapters']['startRevision']>(
      async () => startedPending
    )
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(readyAnalysis({ revisionId: 'rev-1' }))
      .mockResolvedValueOnce(readyAnalysis({ revisionId: 'rev-2' }))
    const review = vi.fn<UiApi['chapters']['review']>(async () =>
      makeChapterReviewView()
    )

    renderEditor({ canon: true, startRevision, analysis, review })

    const textarea = await screen.findByLabelText('正文')
    expect(textarea).toHaveAttribute('readonly')
    expect(textarea).toHaveValue(CANON_CONTENT)
    expect(screen.queryByRole('button', { name: '定稿' })).not.toBeInTheDocument()

    const startButton = screen.getByRole('button', { name: '修订本章' })
    fireEvent.click(startButton)

    await waitFor(() =>
      expect(startRevision).toHaveBeenCalledWith({ chapterId: 'chapter-1' })
    )
    expect(startButton).toBeDisabled()

    await act(async () => {
      resolveStart?.(nextView)
    })

    await waitFor(() =>
      expect(screen.getByLabelText('正文')).toHaveValue('修订草稿正文。')
    )
    expect(screen.getByLabelText('正文')).not.toHaveAttribute('readonly')
    expect(screen.getByText('草稿')).toBeInTheDocument()
    expect(screen.getByText('已保存')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '修订本章' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeInTheDocument()
    await waitFor(() => expect(analysis).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(review).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('就绪')).toBeInTheDocument()
  })

  it('shows a typed error when starting a revision fails and keeps canon read-only', async () => {
    const startRevision = vi.fn<UiApi['chapters']['startRevision']>(async () => {
      throw new UiError('INVALID_INPUT', '章节状态已变化')
    })

    renderEditor({ canon: true, startRevision })

    const textarea = await screen.findByLabelText('正文')
    expect(textarea).toHaveAttribute('readonly')

    fireEvent.click(screen.getByRole('button', { name: '修订本章' }))

    expect(await screen.findByText('无法开始修订')).toBeInTheDocument()
    expect(screen.getByText('章节状态已变化')).toBeInTheDocument()
    expect(screen.getByLabelText('正文')).toHaveAttribute('readonly')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '修订本章' })).toBeEnabled()
    )
    expect(screen.queryByRole('button', { name: '定稿' })).not.toBeInTheDocument()
  })

  it('offers preview impact only for a draft revision based on canon', async () => {
    const first = renderEditor()
    await screen.findByLabelText('正文')
    expect(screen.queryByRole('button', { name: '预览影响' })).not.toBeInTheDocument()
    first.unmount()

    const canon = renderEditor({ canon: true })
    await screen.findByLabelText('正文')
    expect(screen.queryByRole('button', { name: '预览影响' })).not.toBeInTheDocument()
    canon.unmount()

    renderEditor({ view: revisionDraftView() })
    await screen.findByLabelText('正文')
    expect(screen.getByRole('button', { name: '预览影响' })).toBeInTheDocument()
  })

  it('previews impact in the aside with summary and downstream items', async () => {
    let resolvePreview: ((preview: ImpactPreview) => void) | undefined
    const pending = new Promise<ImpactPreview>((resolve) => {
      resolvePreview = resolve
    })
    const previewImpact = vi.fn<UiApi['chapters']['previewImpact']>(
      async () => pending
    )

    renderEditor({ view: revisionDraftView(), previewImpact })

    await screen.findByLabelText('正文')
    const previewButton = screen.getByRole('button', { name: '预览影响' })
    fireEvent.click(previewButton)

    await waitFor(() =>
      expect(previewImpact).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        revisionId: 'rev-2'
      })
    )
    expect(previewButton).toBeDisabled()
    expect(screen.getByText('正在预览影响…')).toBeInTheDocument()

    const preview = makeImpactPreview({
      chapterId: 'chapter-1',
      revisionId: 'rev-2',
      summary: '本次修订影响 1 个下游章节。',
      items: [
        {
          targetChapterId: 'chapter-2',
          targetChapterTitle: '第二章 无光之城',
          targetChapterOrder: 2,
          severity: 'blocker',
          reason: '上游移除了「灵视」能力。',
          suggestedFix: '修订第 2 章以消除依赖。',
          evidence: []
        }
      ]
    })
    await act(async () => {
      resolvePreview?.(preview)
    })

    expect(await screen.findByText('本次修订影响 1 个下游章节。')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '影响预览' }).closest('aside')
    ).toHaveClass('editor-aside')
    expect(screen.getByText('第 2 章 · 第二章 无光之城')).toBeInTheDocument()
    expect(screen.getByText('硬冲突')).toBeInTheDocument()
    expect(screen.getByText('原因：上游移除了「灵视」能力。')).toBeInTheDocument()
    expect(screen.getByText('建议：修订第 2 章以消除依赖。')).toBeInTheDocument()
    expect(previewButton).toBeEnabled()
    // Preview is advisory and never blocks committing.
    expect(screen.getByRole('button', { name: '定稿' })).toBeEnabled()
  })

  it('shows the empty preview message when no downstream chapters are affected', async () => {
    const previewImpact = vi.fn<UiApi['chapters']['previewImpact']>(async () =>
      makeImpactPreview({
        chapterId: 'chapter-1',
        revisionId: 'rev-2',
        summary: '预览摘要：没有影响。',
        items: []
      })
    )

    renderEditor({ view: revisionDraftView(), previewImpact })

    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '预览影响' }))

    expect(await screen.findByText('预览摘要：没有影响。')).toBeInTheDocument()
    expect(screen.getByText('未发现受影响的下游章节。')).toBeInTheDocument()
  })

  it('shows a typed preview error and keeps the editor usable', async () => {
    const previewImpact = vi.fn<UiApi['chapters']['previewImpact']>(async () => {
      throw new UiError('INTERNAL', '影响分析服务不可用')
    })

    renderEditor({ view: revisionDraftView(), previewImpact })

    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '预览影响' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('影响预览失败')
    expect(screen.getByText('影响分析服务不可用')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '预览影响' })).toBeEnabled()
    expect(screen.getByLabelText('正文')).not.toHaveAttribute('readonly')
    fireEvent.change(screen.getByLabelText('正文'), {
      target: { value: '继续编辑。' }
    })
    expect(screen.getByLabelText('正文')).toHaveValue('继续编辑。')
  })

  it('clears the impact preview when the revision changes', async () => {
    const staleView = revisionDraftView('旧修订正文。', 'stale')
    const freshView = makeChapterView({
      chapter: makeChapterDetail({
        id: 'chapter-1',
        title: '第一章 雨夜',
        status: 'drafting',
        canonRevisionId: 'rev-1',
        wordCount: countCharacters('新修订正文。')
      }),
      plan: PLAN,
      revision: makeChapterRevision({
        id: 'rev-3',
        chapterId: 'chapter-1',
        revisionNo: 3,
        parentRevisionId: 'rev-1',
        rootRevisionId: 'rev-1',
        content: '新修订正文。',
        status: 'draft',
        wordCount: countCharacters('新修订正文。'),
        analysisStatus: 'ready'
      }),
      summary: '林昼遇见旧友，铜铃示警。'
    })
    const get = vi
      .fn<UiApi['chapters']['get']>()
      .mockResolvedValueOnce(staleView)
      .mockResolvedValueOnce(freshView)
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(readyAnalysis({ revisionId: 'rev-2', status: 'stale' }))
      .mockResolvedValue(readyAnalysis({ revisionId: 'rev-3', status: 'ready' }))
    const jobsGet = vi.fn<UiApi['jobs']['get']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'done' })
    )
    const analyze = vi.fn<UiApi['chapters']['analyze']>(async () =>
      makeJob({ id: 'job-analysis', type: 'extraction', status: 'queued' })
    )
    const previewImpact = vi.fn<UiApi['chapters']['previewImpact']>(async () =>
      makeImpactPreview({
        chapterId: 'chapter-1',
        revisionId: 'rev-2',
        summary: '预览摘要：待清理。',
        items: []
      })
    )

    renderEditor({
      view: staleView,
      get,
      analysis,
      analyze,
      jobsGet,
      previewImpact
    })

    expect(await screen.findByText('已过期')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '预览影响' }))
    expect(await screen.findByText('预览摘要：待清理。')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重新分析' }))

    await waitFor(() =>
      expect(analyze).toHaveBeenCalledWith({
        chapterId: 'chapter-1',
        revisionId: 'rev-2'
      })
    )
    await waitFor(
      () => expect(screen.getByLabelText('正文')).toHaveValue('新修订正文。'),
      { timeout: 2500 }
    )
    await waitFor(() =>
      expect(screen.queryByText('预览摘要：待清理。')).not.toBeInTheDocument()
    )
    expect(screen.queryByRole('heading', { name: '影响预览' })).not.toBeInTheDocument()
  })

  it('opens version history, renders revisions, and keeps state across close and reopen', async () => {
    let resolveRevisions: ((revisions: ChapterRevisionView[]) => void) | undefined
    const pendingRevisions = new Promise<ChapterRevisionView[]>((resolve) => {
      resolveRevisions = resolve
    })
    const revisions = vi.fn<UiApi['chapters']['revisions']>(async () => pendingRevisions)

    renderEditor({ view: canonHistoryView(), revisions })
    await screen.findByLabelText('正文')

    const toggle = screen.getByRole('button', { name: '版本历史' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('heading', { name: '版本历史' })).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(revisions).toHaveBeenCalledWith({ chapterId: 'chapter-1' })
    expect(screen.getByText('正在载入版本历史…')).toBeInTheDocument()

    await act(async () => {
      resolveRevisions?.(historyRevisions())
    })

    const panel = historyPanel()
    expect(await within(panel).findByText('第 3 版')).toBeInTheDocument()
    expect(within(panel).queryByText('只有已定稿章节可以回滚')).not.toBeInTheDocument()

    const rows = within(panel).getAllByRole('listitem')
    expect(rows).toHaveLength(3)
    expect(rows[0]!).toHaveTextContent('第 3 版')
    expect(rows[0]!).toHaveTextContent('草稿')
    expect(rows[0]!).toHaveTextContent('AI 生成')
    expect(rows[0]!).toHaveTextContent('gpt-4o')
    expect(rows[0]!).toHaveTextContent('42 字')
    expect(rows[0]!).toHaveTextContent('创建于 昨天')
    expect(rows[0]!).not.toHaveTextContent('当前版本')
    expect(within(rows[0]!).queryByRole('button', { name: '回滚到此版本' })).toBeNull()

    expect(rows[1]!).toHaveTextContent('第 2 版')
    expect(rows[1]!).toHaveTextContent('定稿')
    expect(rows[1]!).toHaveTextContent('人工')
    expect(rows[1]!).toHaveTextContent('120 字')
    expect(rows[1]!).toHaveTextContent('创建于 2 天前')
    expect(within(rows[1]!).getByText('当前版本')).toBeInTheDocument()
    expect(within(rows[1]!).queryByRole('button', { name: '回滚到此版本' })).toBeNull()

    expect(rows[2]!).toHaveTextContent('第 1 版')
    expect(rows[2]!).toHaveTextContent('历史')
    expect(rows[2]!).toHaveTextContent('gpt-4o-mini')
    expect(rows[2]!).toHaveTextContent('88 字')
    expect(rows[2]!).toHaveTextContent('创建于 3 天前')
    expect(within(rows[2]!).queryByText('当前版本')).toBeNull()
    expect(
      within(rows[2]!).getByRole('button', { name: '回滚到此版本' })
    ).toBeEnabled()

    // Closing hides the panel but retains the loaded list; reopening does not refetch.
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('chapter-history')).not.toBeInTheDocument()
    expect(revisions).toHaveBeenCalledTimes(1)

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(historyPanel()).getByText('第 1 版')).toBeInTheDocument()
    expect(screen.queryByText('正在载入版本历史…')).not.toBeInTheDocument()
    expect(revisions).toHaveBeenCalledTimes(1)
  })

  it('shows a revision history load error and retries', async () => {
    const revisions = vi
      .fn<UiApi['chapters']['revisions']>()
      .mockRejectedValueOnce(new UiError('INTERNAL', '版本列表不可用'))
      .mockResolvedValueOnce([
        makeChapterRevision({
          id: 'rev-canon',
          chapterId: 'chapter-1',
          revisionNo: 2,
          content: CANON_CONTENT,
          status: 'canon',
          wordCount: countCharacters(CANON_CONTENT),
          analysisStatus: 'ready'
        })
      ])

    renderEditor({ view: canonHistoryView(), revisions })
    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))

    const panel = historyPanel()
    expect(await within(panel).findByText('版本列表不可用')).toBeInTheDocument()
    expect(within(panel).getByRole('alert')).toHaveTextContent('版本历史载入失败')
    expect(revisions).toHaveBeenCalledTimes(1)

    fireEvent.click(within(panel).getByRole('button', { name: '重试' }))

    expect(revisions).toHaveBeenCalledTimes(2)
    expect(revisions).toHaveBeenLastCalledWith({ chapterId: 'chapter-1' })
    expect(await within(panel).findByText('第 2 版')).toBeInTheDocument()
    expect(within(panel).getByText('当前版本')).toBeInTheDocument()
    expect(within(panel).queryByText('版本列表不可用')).not.toBeInTheDocument()
  })

  it('shows the empty revision history message', async () => {
    const revisions = vi.fn<UiApi['chapters']['revisions']>(async () => [])

    renderEditor({ view: canonHistoryView(), revisions })
    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))

    const panel = historyPanel()
    expect(await within(panel).findByText('还没有版本记录。')).toBeInTheDocument()
    expect(within(panel).queryByRole('listitem')).not.toBeInTheDocument()
    expect(revisions).toHaveBeenCalledWith({ chapterId: 'chapter-1' })
  })

  it('shows the non-canon rollback hint and disables superseded rollback', async () => {
    const revisions = vi.fn<UiApi['chapters']['revisions']>(async () => [
      makeChapterRevision({
        id: 'rev-2',
        chapterId: 'chapter-1',
        revisionNo: 2,
        content: '修订草稿正文。',
        status: 'draft',
        source: 'ai',
        model: 'gpt-4o',
        wordCount: countCharacters('修订草稿正文。'),
        analysisStatus: 'ready'
      }),
      makeChapterRevision({
        id: 'rev-1',
        chapterId: 'chapter-1',
        revisionNo: 1,
        content: CANON_CONTENT,
        status: 'superseded',
        source: 'ai',
        wordCount: 120,
        analysisStatus: 'none'
      })
    ])
    const { rollback } = renderEditor({
      view: revisionDraftView(),
      revisions
    })

    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))

    const panel = historyPanel()
    expect(await within(panel).findByText('第 2 版')).toBeInTheDocument()
    expect(within(panel).getByText('只有已定稿章节可以回滚')).toBeInTheDocument()

    const rows = within(panel).getAllByRole('listitem')
    expect(within(rows[0]!).getByText('当前版本')).toBeInTheDocument()
    expect(within(rows[0]!).queryByRole('button', { name: '回滚到此版本' })).toBeNull()

    const rollbackButton = within(rows[1]!).getByRole('button', { name: '回滚到此版本' })
    expect(rollbackButton).toBeDisabled()
    fireEvent.click(rollbackButton)
    expect(rollback).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '确认回滚' })).not.toBeInTheDocument()
  })

  it('rolls back to a superseded revision after confirmation and adopts the new draft', async () => {
    let resolveRollback: ((view: ChapterView) => void) | undefined
    const pendingRollback = new Promise<ChapterView>((resolve) => {
      resolveRollback = resolve
    })
    const initialRevisions = [
      makeChapterRevision({
        id: 'rev-canon',
        chapterId: 'chapter-1',
        revisionNo: 2,
        content: CANON_CONTENT,
        status: 'canon',
        source: 'human',
        wordCount: countCharacters(CANON_CONTENT),
        analysisStatus: 'ready',
        createdAt: daysAgo(1)
      }),
      makeChapterRevision({
        id: 'rev-1',
        chapterId: 'chapter-1',
        revisionNo: 1,
        content: '旧正文。',
        status: 'superseded',
        source: 'ai',
        model: 'gpt-4o-mini',
        wordCount: 88,
        analysisStatus: 'none',
        createdAt: daysAgo(2)
      })
    ]
    const updatedRevisions = [
      makeChapterRevision({
        id: 'rev-rollback',
        chapterId: 'chapter-1',
        revisionNo: 3,
        content: ROLLED_BACK_CONTENT,
        status: 'draft',
        source: 'human',
        wordCount: countCharacters(ROLLED_BACK_CONTENT),
        analysisStatus: 'none',
        createdAt: daysAgo(0)
      }),
      ...initialRevisions
    ]
    const revisions = vi
      .fn<UiApi['chapters']['revisions']>()
      .mockResolvedValueOnce(initialRevisions)
      .mockResolvedValueOnce(updatedRevisions)
    const rollback = vi.fn<UiApi['chapters']['rollback']>(async () => pendingRollback)
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(readyAnalysis({ revisionId: 'rev-canon' }))
      .mockResolvedValue(readyAnalysis({ revisionId: 'rev-rollback', status: 'none' }))
    const review = vi.fn<UiApi['chapters']['review']>(async () => makeChapterReviewView())

    const { updateDraft } = renderEditor({
      view: canonHistoryView(),
      revisions,
      rollback,
      analysis,
      review
    })

    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))

    const panel = historyPanel()
    expect(await within(panel).findByText('第 1 版')).toBeInTheDocument()
    const supersededRow = within(panel).getByText('第 1 版').closest('li')
    expect(supersededRow).not.toBeNull()
    expect(within(supersededRow!).getByText('历史')).toBeInTheDocument()

    const rollbackButton = within(supersededRow!).getByRole('button', {
      name: '回滚到此版本'
    })
    expect(rollbackButton).toBeEnabled()
    expect(within(panel).queryByText('只有已定稿章节可以回滚')).not.toBeInTheDocument()

    fireEvent.click(rollbackButton)
    expect(rollback).not.toHaveBeenCalled()
    expect(within(panel).getByRole('button', { name: '确认回滚' })).toBeEnabled()

    fireEvent.click(within(panel).getByRole('button', { name: '取消' }))
    expect(within(panel).queryByRole('button', { name: '确认回滚' })).not.toBeInTheDocument()
    expect(rollback).not.toHaveBeenCalled()

    fireEvent.click(
      within(within(panel).getByText('第 1 版').closest('li')!).getByRole('button', {
        name: '回滚到此版本'
      })
    )
    const confirmButton = within(panel).getByRole('button', { name: '确认回滚' })
    fireEvent.click(confirmButton)

    expect(rollback).toHaveBeenCalledWith({ chapterId: 'chapter-1', revisionId: 'rev-1' })
    expect(confirmButton).toBeDisabled()
    expect(within(panel).getByRole('button', { name: '取消' })).toBeDisabled()
    expect(within(panel).getByText('正在回滚…')).toBeInTheDocument()

    // Even a same-tick direct handler invocation must not start a second rollback.
    await act(async () => {
      invokeReactClick(confirmButton)
    })
    expect(rollback).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveRollback?.(rolledBackView())
    })

    await waitFor(() =>
      expect(screen.getByLabelText('正文')).toHaveValue(ROLLED_BACK_CONTENT)
    )
    const textarea = screen.getByLabelText('正文')
    expect(textarea).not.toHaveAttribute('readonly')
    expect(
      screen.getByText('已创建回滚草稿：使用历史版本正文，请分析后定稿。')
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '确认回滚' })).not.toBeInTheDocument()

    const header = screen
      .getByRole('heading', { level: 1, name: '第一章 雨夜' })
      .closest('header')
    expect(header).not.toBeNull()
    expect(within(header!).getByText('草稿')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '修订本章' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '定稿' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: '定稿' })).toBeDisabled())

    await waitFor(() => expect(revisions).toHaveBeenCalledTimes(2))
    expect(await within(historyPanel()).findByText('第 3 版')).toBeInTheDocument()
    const updatedRows = within(historyPanel()).getAllByRole('listitem')
    expect(within(updatedRows[0]!).getByText('当前版本')).toBeInTheDocument()
    expect(within(updatedRows[0]!).getByText('草稿')).toBeInTheDocument()
    expect(within(historyPanel()).getByText('只有已定稿章节可以回滚')).toBeInTheDocument()

    await waitFor(() => expect(analysis).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(review).toHaveBeenCalledTimes(2))

    // Adopting the rollback view must not schedule an autosave of the server body.
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(updateDraft).not.toHaveBeenCalled()
  })

  it('shows a rollback error and keeps the page usable', async () => {
    const revisions = vi.fn<UiApi['chapters']['revisions']>(async () => [
      makeChapterRevision({
        id: 'rev-canon',
        chapterId: 'chapter-1',
        revisionNo: 2,
        content: CANON_CONTENT,
        status: 'canon',
        wordCount: countCharacters(CANON_CONTENT),
        analysisStatus: 'ready'
      }),
      makeChapterRevision({
        id: 'rev-1',
        chapterId: 'chapter-1',
        revisionNo: 1,
        content: '旧正文。',
        status: 'superseded',
        wordCount: 88,
        analysisStatus: 'none'
      })
    ])
    const rollback = vi.fn<UiApi['chapters']['rollback']>(async () => {
      throw new UiError('INVALID_INPUT', '章节状态已变化')
    })

    renderEditor({ view: canonHistoryView(), revisions, rollback })
    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))

    const panel = historyPanel()
    expect(await within(panel).findByText('第 1 版')).toBeInTheDocument()
    const supersededRow = within(panel).getByText('第 1 版').closest('li')!
    fireEvent.click(
      within(supersededRow).getByRole('button', { name: '回滚到此版本' })
    )
    fireEvent.click(within(panel).getByRole('button', { name: '确认回滚' }))

    expect(await screen.findByText('回滚失败')).toBeInTheDocument()
    expect(screen.getByText('章节状态已变化')).toBeInTheDocument()
    expect(rollback).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(within(historyPanel()).getByRole('button', { name: '确认回滚' })).toBeEnabled()
    )

    const textarea = screen.getByLabelText('正文')
    expect(textarea).toHaveAttribute('readonly')
    expect(textarea).toHaveValue(CANON_CONTENT)
    expect(screen.getByRole('button', { name: '修订本章' })).toBeEnabled()
    expect(
      screen.queryByText('已创建回滚草稿：使用历史版本正文，请分析后定稿。')
    ).not.toBeInTheDocument()

    fireEvent.click(within(historyPanel()).getByRole('button', { name: '取消' }))
    expect(
      within(historyPanel()).queryByRole('button', { name: '确认回滚' })
    ).not.toBeInTheDocument()
    expect(
      within(historyPanel()).getByRole('button', { name: '回滚到此版本' })
    ).toBeEnabled()
  })

  it('refreshes version history when the current revision changes after commit', async () => {
    const draftRevision = makeChapterRevision({
      id: 'rev-1',
      chapterId: 'chapter-1',
      revisionNo: 1,
      content: DRAFT_CONTENT,
      status: 'draft',
      source: 'ai',
      model: 'gpt-4o',
      wordCount: countCharacters(DRAFT_CONTENT),
      analysisStatus: 'ready'
    })
    const canonRevision = makeChapterRevision({
      id: 'rev-1',
      chapterId: 'chapter-1',
      revisionNo: 1,
      content: DRAFT_CONTENT,
      status: 'canon',
      source: 'ai',
      model: 'gpt-4o',
      wordCount: countCharacters(DRAFT_CONTENT),
      analysisStatus: 'ready'
    })
    const revisions = vi
      .fn<UiApi['chapters']['revisions']>()
      .mockResolvedValueOnce([draftRevision])
      .mockResolvedValueOnce([canonRevision])

    renderEditor({ view: draftView(), revisions })
    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))

    const panel = historyPanel()
    expect(await within(panel).findByText('第 1 版')).toBeInTheDocument()
    expect(within(panel).getByText('草稿')).toBeInTheDocument()
    expect(within(panel).getByText('当前版本')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '定稿' }))

    await waitFor(() => expect(revisions).toHaveBeenCalledTimes(2))
    expect(await within(historyPanel()).findByText('定稿')).toBeInTheDocument()
    expect(within(historyPanel()).getByText('第 1 版')).toBeInTheDocument()
    expect(within(historyPanel()).getByText('当前版本')).toBeInTheDocument()
    expect(within(historyPanel()).queryByText('草稿')).not.toBeInTheDocument()
  })

  it('resets version history when the chapter id changes', async () => {
    const chapter2 = makeChapterView({
      chapter: makeChapterDetail({
        id: 'chapter-2',
        order: 2,
        title: '第二章 回声',
        status: 'drafting',
        wordCount: countCharacters('第二章正文。')
      }),
      plan: { ...PLAN, id: 'chapter-2', title: '第二章 回声' },
      revision: makeChapterRevision({
        id: 'rev-2-1',
        chapterId: 'chapter-2',
        revisionNo: 1,
        content: '第二章正文。',
        status: 'draft',
        source: 'ai',
        wordCount: countCharacters('第二章正文。'),
        analysisStatus: 'ready'
      }),
      summary: null
    })
    const revisions = vi.fn<UiApi['chapters']['revisions']>(async ({ chapterId }) =>
      chapterId === 'chapter-1'
        ? [
            makeChapterRevision({
              id: 'rev-canon',
              chapterId: 'chapter-1',
              revisionNo: 2,
              content: CANON_CONTENT,
              status: 'canon',
              wordCount: countCharacters(CANON_CONTENT),
              analysisStatus: 'ready'
            })
          ]
        : [
            makeChapterRevision({
              id: 'rev-2-1',
              chapterId: 'chapter-2',
              revisionNo: 1,
              content: '第二章正文。',
              status: 'draft',
              wordCount: countCharacters('第二章正文。'),
              analysisStatus: 'ready'
            })
          ]
    )
    const api = mockApi({
      chapters: {
        get: async ({ chapterId }) => (chapterId === 'chapter-1' ? canonHistoryView() : chapter2),
        revisions
      }
    })
    const onBack = vi.fn()

    const { rerender } = render(
      <ChapterPage api={api} chapterId="chapter-1" onBack={onBack} />
    )
    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))
    expect(await within(historyPanel()).findByText('第 2 版')).toBeInTheDocument()

    rerender(<ChapterPage api={api} chapterId="chapter-2" onBack={onBack} />)

    await waitFor(() =>
      expect(screen.getByLabelText('正文')).toHaveValue('第二章正文。')
    )
    expect(screen.queryByTestId('chapter-history')).not.toBeInTheDocument()
    expect(screen.queryByText('第 2 版')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))
    expect(await within(historyPanel()).findByText('第 1 版')).toBeInTheDocument()
    expect(revisions).toHaveBeenLastCalledWith({ chapterId: 'chapter-2' })
    expect(screen.queryByText('第 2 版')).not.toBeInTheDocument()
  })

  function historyViewWithContent(
    content: string,
    id: string = 'rev-current',
    revisionNo: number = 2
  ): ChapterView {
    return makeChapterView({
      chapter: makeChapterDetail({
        id: 'chapter-1',
        title: '第一章 雨夜',
        status: 'canon',
        canonRevisionId: id,
        wordCount: countCharacters(content)
      }),
      plan: PLAN,
      revision: makeChapterRevision({
        id,
        chapterId: 'chapter-1',
        revisionNo,
        content,
        status: 'canon',
        wordCount: countCharacters(content),
        analysisStatus: 'ready'
      }),
      summary: '林昼遇见旧友，铜铃示警。'
    })
  }

  it('shows an inline diff between the current revision and a historical revision', async () => {
    const currentContent = '第一行。\n第二行。\n第三行。'
    const historicalContent = '第一行。\n旧的第二行。\n第三行。\n新增的第四行。'
    const revisions = vi.fn<UiApi['chapters']['revisions']>(async () => [
      makeChapterRevision({
        id: 'rev-current',
        chapterId: 'chapter-1',
        revisionNo: 2,
        content: currentContent,
        status: 'canon',
        wordCount: countCharacters(currentContent),
        analysisStatus: 'ready'
      }),
      makeChapterRevision({
        id: 'rev-1',
        chapterId: 'chapter-1',
        revisionNo: 1,
        content: historicalContent,
        status: 'superseded',
        wordCount: countCharacters(historicalContent),
        analysisStatus: 'none'
      })
    ])

    renderEditor({ view: historyViewWithContent(currentContent), revisions })
    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))

    const panel = historyPanel()
    expect(await within(panel).findByText('第 1 版')).toBeInTheDocument()
    const rows = within(panel).getAllByRole('listitem')
    const historicalRow = rows[1]!
    const toggle = within(historicalRow).getByRole('button', { name: '查看差异' })
    expect(toggle).toBeEnabled()

    fireEvent.click(toggle)

    const region = within(panel).getByRole('region', { name: '版本差异：第 1 版' })
    expect(within(region).getByText('版本差异（当前版本 → 第 1 版）')).toBeInTheDocument()
    expect(within(region).getByText('+2 行 / -1 行')).toBeInTheDocument()
    expect(within(historicalRow).getByRole('button', { name: '收起差异' })).toBeInTheDocument()

    const list = within(region).getByRole('list', { name: '差异行' })
    const diffRows = within(list).getAllByRole('listitem')
    expect(diffRows).toHaveLength(5)
    expect(diffRows[0]!.className).toBe('editor-history-diff-line editor-history-diff-same')
    expect(diffRows[0]!).toHaveTextContent('第一行。')
    expect(diffRows[1]!.className).toBe('editor-history-diff-line editor-history-diff-removed')
    expect(diffRows[1]!).toHaveTextContent('-第二行。')
    expect(diffRows[2]!.className).toBe('editor-history-diff-line editor-history-diff-added')
    expect(diffRows[2]!).toHaveTextContent('+旧的第二行。')
    expect(diffRows[3]!.className).toBe('editor-history-diff-line editor-history-diff-same')
    expect(diffRows[3]!).toHaveTextContent('第三行。')
    expect(diffRows[4]!.className).toBe('editor-history-diff-line editor-history-diff-added')
    expect(diffRows[4]!).toHaveTextContent('+新增的第四行。')

    // The diff is scoped to the selected historical revision only.
    expect(
      within(panel).queryByRole('region', { name: '版本差异：第 2 版' })
    ).not.toBeInTheDocument()
  })

  it('toggles diffs closed, hides the diff action on the current revision, and switches revisions', async () => {
    const currentContent = '当前正文。'
    const revisions = vi.fn<UiApi['chapters']['revisions']>(async () => [
      makeChapterRevision({
        id: 'rev-3',
        chapterId: 'chapter-1',
        revisionNo: 3,
        content: '第三版正文。',
        status: 'draft',
        source: 'ai',
        model: 'gpt-4o',
        wordCount: countCharacters('第三版正文。'),
        analysisStatus: 'none'
      }),
      makeChapterRevision({
        id: 'rev-current',
        chapterId: 'chapter-1',
        revisionNo: 2,
        content: currentContent,
        status: 'canon',
        source: 'human',
        model: null,
        wordCount: countCharacters(currentContent),
        analysisStatus: 'ready'
      }),
      makeChapterRevision({
        id: 'rev-1',
        chapterId: 'chapter-1',
        revisionNo: 1,
        content: '第一版正文。',
        status: 'superseded',
        source: 'ai',
        model: 'gpt-4o-mini',
        wordCount: countCharacters('第一版正文。'),
        analysisStatus: 'none'
      })
    ])

    renderEditor({ view: historyViewWithContent(currentContent, 'rev-current'), revisions })
    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))

    const panel = historyPanel()
    expect(await within(panel).findByText('第 1 版')).toBeInTheDocument()
    const rows = within(panel).getAllByRole('listitem')
    expect(rows).toHaveLength(3)

    // The current revision (第 2 版) has no diff action.
    expect(within(rows[1]!).queryByRole('button', { name: '查看差异' })).not.toBeInTheDocument()
    expect(within(rows[1]!).queryByRole('button', { name: '收起差异' })).not.toBeInTheDocument()

    fireEvent.click(within(rows[0]!).getByRole('button', { name: '查看差异' }))
    expect(within(panel).getByRole('region', { name: '版本差异：第 3 版' })).toBeInTheDocument()
    expect(within(rows[0]!).getByRole('button', { name: '收起差异' })).toBeInTheDocument()

    // Opening another revision's diff switches the open region.
    fireEvent.click(within(rows[2]!).getByRole('button', { name: '查看差异' }))
    expect(
      within(panel).queryByRole('region', { name: '版本差异：第 3 版' })
    ).not.toBeInTheDocument()
    expect(within(panel).getByRole('region', { name: '版本差异：第 1 版' })).toBeInTheDocument()
    expect(within(rows[0]!).getByRole('button', { name: '查看差异' })).toBeInTheDocument()

    // Activating the open revision's toggle collapses the diff.
    fireEvent.click(within(rows[2]!).getByRole('button', { name: '收起差异' }))
    expect(within(panel).queryByRole('region')).not.toBeInTheDocument()
    expect(within(rows[2]!).getByRole('button', { name: '查看差异' })).toBeInTheDocument()
  })

  it('resets the open diff when the chapter id changes', async () => {
    const chapter2 = makeChapterView({
      chapter: makeChapterDetail({
        id: 'chapter-2',
        order: 2,
        title: '第二章 回声',
        status: 'drafting',
        wordCount: countCharacters('第二章正文。')
      }),
      plan: { ...PLAN, id: 'chapter-2', title: '第二章 回声' },
      revision: makeChapterRevision({
        id: 'rev-2-2',
        chapterId: 'chapter-2',
        revisionNo: 2,
        content: '第二章正文。',
        status: 'draft',
        source: 'ai',
        wordCount: countCharacters('第二章正文。'),
        analysisStatus: 'ready'
      }),
      summary: null
    })
    const revisions = vi.fn<UiApi['chapters']['revisions']>(async ({ chapterId }) =>
      chapterId === 'chapter-1'
        ? [
            makeChapterRevision({
              id: 'rev-canon',
              chapterId: 'chapter-1',
              revisionNo: 2,
              content: '第一章当前正文。',
              status: 'canon',
              wordCount: countCharacters('第一章当前正文。'),
              analysisStatus: 'ready'
            }),
            makeChapterRevision({
              id: 'rev-1',
              chapterId: 'chapter-1',
              revisionNo: 1,
              content: '第一章旧正文。',
              status: 'superseded',
              wordCount: countCharacters('第一章旧正文。'),
              analysisStatus: 'none'
            })
          ]
        : [
            makeChapterRevision({
              id: 'rev-2-2',
              chapterId: 'chapter-2',
              revisionNo: 2,
              content: '第二章正文。',
              status: 'draft',
              source: 'ai',
              wordCount: countCharacters('第二章正文。'),
              analysisStatus: 'ready'
            }),
            makeChapterRevision({
              id: 'rev-2-1',
              chapterId: 'chapter-2',
              revisionNo: 1,
              content: '第二章旧正文。',
              status: 'superseded',
              source: 'ai',
              wordCount: countCharacters('第二章旧正文。'),
              analysisStatus: 'none'
            })
          ]
    )
    const api = mockApi({
      chapters: {
        get: async ({ chapterId }) =>
          chapterId === 'chapter-1' ? historyViewWithContent('第一章当前正文。', 'rev-canon') : chapter2,
        revisions
      }
    })
    const onBack = vi.fn()

    const { rerender } = render(
      <ChapterPage api={api} chapterId="chapter-1" onBack={onBack} />
    )
    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))
    const panel = historyPanel()
    expect(await within(panel).findByText('第 1 版')).toBeInTheDocument()
    const rows = within(panel).getAllByRole('listitem')
    fireEvent.click(within(rows[1]!).getByRole('button', { name: '查看差异' }))
    expect(within(panel).getByRole('region', { name: '版本差异：第 1 版' })).toBeInTheDocument()

    rerender(<ChapterPage api={api} chapterId="chapter-2" onBack={onBack} />)

    await waitFor(() =>
      expect(screen.getByLabelText('正文')).toHaveValue('第二章正文。')
    )
    expect(screen.queryByTestId('chapter-history')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))
    const nextPanel = historyPanel()
    expect(await within(nextPanel).findByText('第 1 版')).toBeInTheDocument()
    const nextRows = within(nextPanel).getAllByRole('listitem')
    expect(within(nextRows[1]!).getByRole('button', { name: '查看差异' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /版本差异/ })).not.toBeInTheDocument()
  })

  it('clears the open diff when version history reloads after a rollback', async () => {
    const initialRevisions = [
      makeChapterRevision({
        id: 'rev-canon',
        chapterId: 'chapter-1',
        revisionNo: 2,
        content: '当前定稿。',
        status: 'canon',
        source: 'human',
        wordCount: countCharacters('当前定稿。'),
        analysisStatus: 'ready'
      }),
      makeChapterRevision({
        id: 'rev-1',
        chapterId: 'chapter-1',
        revisionNo: 1,
        content: '历史正文。',
        status: 'superseded',
        source: 'ai',
        model: 'gpt-4o-mini',
        wordCount: countCharacters('历史正文。'),
        analysisStatus: 'none'
      })
    ]
    const updatedRevisions = [
      makeChapterRevision({
        id: 'rev-rollback',
        chapterId: 'chapter-1',
        revisionNo: 3,
        content: '历史正文。',
        status: 'draft',
        source: 'human',
        wordCount: countCharacters('历史正文。'),
        analysisStatus: 'none',
        diffSummary: '回滚自第 1 版'
      }),
      ...initialRevisions
    ]
    let resolveRollback: ((view: ChapterView) => void) | undefined
    const pendingRollback = new Promise<ChapterView>((resolve) => {
      resolveRollback = resolve
    })
    const rolledBackView = makeChapterView({
      chapter: makeChapterDetail({
        id: 'chapter-1',
        title: '第一章 雨夜',
        status: 'drafting',
        canonRevisionId: 'rev-canon',
        wordCount: countCharacters('历史正文。')
      }),
      plan: PLAN,
      revision: makeChapterRevision({
        id: 'rev-rollback',
        chapterId: 'chapter-1',
        revisionNo: 3,
        parentRevisionId: 'rev-canon',
        rootRevisionId: 'rev-canon',
        content: '历史正文。',
        status: 'draft',
        source: 'human',
        wordCount: countCharacters('历史正文。'),
        analysisStatus: 'none',
        diffSummary: '回滚自第 1 版'
      }),
      summary: '林昼遇见旧友，铜铃示警。'
    })
    const revisions = vi
      .fn<UiApi['chapters']['revisions']>()
      .mockResolvedValueOnce(initialRevisions)
      .mockResolvedValueOnce(updatedRevisions)
    const rollback = vi.fn<UiApi['chapters']['rollback']>(async () => pendingRollback)
    const analysis = vi
      .fn<UiApi['chapters']['analysis']>()
      .mockResolvedValueOnce(readyAnalysis({ revisionId: 'rev-canon' }))
      .mockResolvedValue(readyAnalysis({ revisionId: 'rev-rollback', status: 'none' }))
    const review = vi.fn<UiApi['chapters']['review']>(async () => makeChapterReviewView())

    renderEditor({
      view: historyViewWithContent('当前定稿。', 'rev-canon'),
      revisions,
      rollback,
      analysis,
      review
    })

    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))

    const panel = historyPanel()
    expect(await within(panel).findByText('第 1 版')).toBeInTheDocument()
    const rows = within(panel).getAllByRole('listitem')
    const supersededRow = rows[1]!
    fireEvent.click(within(supersededRow).getByRole('button', { name: '查看差异' }))
    expect(within(supersededRow).getByRole('region', { name: '版本差异：第 1 版' })).toBeInTheDocument()

    fireEvent.click(within(supersededRow).getByRole('button', { name: '回滚到此版本' }))
    fireEvent.click(within(panel).getByRole('button', { name: '确认回滚' }))

    // A rollback in flight disables the diff toggle until history reloads.
    expect(within(supersededRow).getByRole('button', { name: '收起差异' })).toBeDisabled()

    await act(async () => {
      resolveRollback?.(rolledBackView)
    })

    await waitFor(() => expect(revisions).toHaveBeenCalledTimes(2))
    expect(await within(historyPanel()).findByText('第 3 版')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /版本差异/ })).not.toBeInTheDocument()
  })

  it('shows the identical-content message when a historical revision matches the current one', async () => {
    const content = '同样的正文。'
    const revisions = vi.fn<UiApi['chapters']['revisions']>(async () => [
      makeChapterRevision({
        id: 'rev-canon',
        chapterId: 'chapter-1',
        revisionNo: 2,
        content,
        status: 'canon',
        wordCount: countCharacters(content),
        analysisStatus: 'ready'
      }),
      makeChapterRevision({
        id: 'rev-1',
        chapterId: 'chapter-1',
        revisionNo: 1,
        content,
        status: 'superseded',
        wordCount: countCharacters(content),
        analysisStatus: 'none'
      })
    ])

    renderEditor({ view: historyViewWithContent(content, 'rev-canon'), revisions })
    await screen.findByLabelText('正文')
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }))

    const panel = historyPanel()
    expect(await within(panel).findByText('第 1 版')).toBeInTheDocument()
    const rows = within(panel).getAllByRole('listitem')
    fireEvent.click(within(rows[1]!).getByRole('button', { name: '查看差异' }))

    const region = within(panel).getByRole('region', { name: '版本差异：第 1 版' })
    expect(within(region).getByText('版本差异（当前版本 → 第 1 版）')).toBeInTheDocument()
    expect(within(region).getByText('+0 行 / -0 行')).toBeInTheDocument()
    expect(within(region).getByText('两个版本内容相同。')).toBeInTheDocument()
    expect(within(region).queryByRole('list', { name: '差异行' })).not.toBeInTheDocument()
  })
})
