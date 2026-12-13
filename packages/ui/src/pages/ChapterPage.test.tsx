import { countCharacters, type ChapterView } from '@novel-studio/core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  makeChapterDetail,
  makeChapterRevision,
  makeChapterView,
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

function draftView(content: string = DRAFT_CONTENT): ChapterView {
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
      wordCount: countCharacters(content)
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
      status: 'canon'
    }),
    summary: '林昼遇见旧友，铜铃示警。'
  })
}

interface RenderEditorOptions {
  canon?: boolean
  view?: ChapterView
  get?: UiApi['chapters']['get']
  updateDraft?: UiApi['chapters']['updateDraft']
  commit?: UiApi['chapters']['commit']
}

function renderEditor(options: RenderEditorOptions = {}) {
  const get =
    options.get ??
    (async () => options.view ?? (options.canon === true ? canonView() : draftView()))
  const updateDraft = vi.fn<UiApi['chapters']['updateDraft']>(
    options.updateDraft ?? (async (input) => draftView(input.content))
  )
  const commit = vi.fn<UiApi['chapters']['commit']>(
    options.commit ?? (async () => canonView())
  )
  const api = mockApi({ chapters: { get, updateDraft, commit } })
  const onBack = vi.fn()

  render(<ChapterPage api={api} chapterId="chapter-1" onBack={onBack} />)

  return { api, get, updateDraft, commit, onBack }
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

  it('flushes unsaved content before commit and then renders canon read-only', async () => {
    const { updateDraft, commit } = renderEditor()

    fireEvent.change(await screen.findByLabelText('正文'), {
      target: { value: '定稿正文。' }
    })
    fireEvent.click(screen.getByRole('button', { name: '定稿' }))

    await waitFor(() => expect(updateDraft).toHaveBeenCalled())
    await waitFor(() =>
      expect(commit).toHaveBeenCalledWith({ chapterId: 'chapter-1', revisionId: 'rev-1' })
    )
    expect(updateDraft.mock.invocationCallOrder[0]).toBeLessThan(
      commit.mock.invocationCallOrder[0]
    )
    expect(await screen.findByText('已定稿')).toBeInTheDocument()
    expect(screen.getByLabelText('正文')).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: '定稿' })).not.toBeInTheDocument()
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

  it('disables commit for an empty body and re-enables it after typing', async () => {
    renderEditor({ view: draftView('  \n ') })

    const textarea = await screen.findByLabelText('正文')
    const commitButton = screen.getByRole('button', { name: '定稿' })
    expect(commitButton).toBeDisabled()
    expect(screen.getByText('正文为空，不能定稿；先写一点正文。')).toBeInTheDocument()

    fireEvent.change(textarea, { target: { value: '一句正文。' } })

    expect(commitButton).toBeEnabled()
    expect(screen.queryByText('正文为空，不能定稿；先写一点正文。')).not.toBeInTheDocument()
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

  it('keeps the draft editable when commit fails', async () => {
    const commit = vi.fn<UiApi['chapters']['commit']>(async () => {
      throw new UiError('INTERNAL', '数据库写入失败')
    })
    renderEditor({ commit })

    fireEvent.change(await screen.findByLabelText('正文'), {
      target: { value: '待定稿正文。' }
    })
    fireEvent.click(screen.getByRole('button', { name: '定稿' }))

    expect(await screen.findByText('数据库写入失败')).toBeInTheDocument()
    expect(screen.getByLabelText('正文')).not.toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: '定稿' })).toBeEnabled()
  })
})
