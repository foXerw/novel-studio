import type { ManuscriptPreviewView, ProjectSummary } from '@novel-studio/core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import { makeManuscriptPreviewView, makeProject, mockApi } from '../test/mockApi'
import { ImportPage } from './ImportPage'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface RenderOptions {
  api?: UiApi
  onBack?: () => void
  onImported?: (projectId: string) => void
}

function renderImport(options: RenderOptions = {}) {
  const onBack = options.onBack ?? vi.fn()
  const onImported = options.onImported ?? vi.fn()
  render(<ImportPage api={options.api ?? mockApi()} onBack={onBack} onImported={onImported} />)
  return { onBack, onImported }
}

const defaultPreview = makeManuscriptPreviewView()

describe('ImportPage', () => {
  it('renders the manuscript mode by default with header, tabs, and back action', () => {
    const { onBack } = renderImport()

    expect(screen.getByRole('heading', { level: 1, name: '导入手稿或项目' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '导入手稿' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: '导入项目文件夹' })).toHaveAttribute(
      'aria-selected',
      'false'
    )
    expect(screen.getByLabelText('手稿文件或文件夹路径')).toBeInTheDocument()
    expect(screen.getByLabelText('手稿文件或文件夹路径')).toHaveAttribute('maxLength', '4096')
    expect(screen.queryByLabelText('项目文件夹路径')).not.toBeInTheDocument()
    expect(screen.getByLabelText('项目标题')).toHaveValue('')
    expect(screen.getByLabelText('项目标题')).toHaveAttribute('maxLength', '100')
    expect(screen.getByLabelText('类型（可选）')).toHaveValue('')
    expect(screen.getByLabelText('类型（可选）')).toHaveAttribute('maxLength', '50')
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '返回书库' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('mentions DOCX manuscripts in the hint and path placeholder', () => {
    renderImport()

    expect(
      screen.getByText('支持 Markdown、纯文本或 DOCX 手稿；选择文件夹时按文件名中的数字排序，预览时可以调整章序。')
    ).toBeInTheDocument()
    expect(screen.getByLabelText('手稿文件或文件夹路径')).toHaveAttribute(
      'placeholder',
      '例如：D:/手稿/第一卷.md 或 D:/手稿/第一卷.docx'
    )
  })

  it('switches between manuscript and folder modes while keeping each mode input', () => {
    renderImport()

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: 'D:/手稿.md' }
    })
    fireEvent.click(screen.getByRole('tab', { name: '导入项目文件夹' }))

    expect(screen.getByRole('tab', { name: '导入项目文件夹' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(screen.getByRole('tab', { name: '导入手稿' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.queryByLabelText('手稿文件或文件夹路径')).not.toBeInTheDocument()
    expect(screen.getByLabelText('项目文件夹路径')).toHaveValue('')
    expect(screen.getByLabelText('项目文件夹路径')).toHaveAttribute('maxLength', '4096')

    fireEvent.change(screen.getByLabelText('项目文件夹路径'), {
      target: { value: 'D:/旧项目' }
    })
    fireEvent.click(screen.getByRole('tab', { name: '导入手稿' }))

    expect(screen.getByLabelText('手稿文件或文件夹路径')).toHaveValue('D:/手稿.md')

    fireEvent.click(screen.getByRole('tab', { name: '导入项目文件夹' }))
    expect(screen.getByLabelText('项目文件夹路径')).toHaveValue('D:/旧项目')
  })

  it('sends the confirmed chapter order and preview id for a folder', async () => {
    const previewId = 'a'.repeat(64)
    const importManuscript = vi.fn(async () => makeProject())
    const previewManuscript = async () => makeManuscriptPreviewView({
      sourceKind: 'folder', previewId,
      chapters: [{ title: '甲', wordCount: 1 }, { title: '乙', wordCount: 2 }]
    })
    renderImport({ api: mockApi({ previewManuscript, importManuscript }) })
    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), { target: { value: '/book' } })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    fireEvent.click(await screen.findByRole('button', { name: '上移第 2 章' }))
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('乙')
    fireEvent.click(screen.getByRole('button', { name: '导入手稿' }))
    expect(importManuscript).toHaveBeenCalledWith(expect.objectContaining({ order: [1, 0], previewId }))
  })

  it('validates a blank manuscript path without calling the preview API', () => {
    const previewManuscript = vi.fn<UiApi['projects']['previewManuscript']>()
    renderImport({ api: mockApi({ previewManuscript }) })

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: '   ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))

    expect(screen.getByRole('alert')).toHaveTextContent('请选择手稿文件或文件夹')
    expect(previewManuscript).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeDisabled()
  })

  it('fills the manuscript path from file and folder pickers, clears preview, and ignores cancelled picks', async () => {
    const pickPath = vi.fn<UiApi['app']['pickPath']>()
    const previewManuscript = vi.fn<UiApi['projects']['previewManuscript']>(
      async () => defaultPreview
    )
    renderImport({ api: mockApi({ pickPath, previewManuscript }) })

    pickPath.mockResolvedValueOnce('D:/手稿/长夜.md')
    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))
    await waitFor(() =>
      expect(screen.getByLabelText('手稿文件或文件夹路径')).toHaveValue('D:/手稿/长夜.md')
    )
    expect(pickPath).toHaveBeenNthCalledWith(1, { kind: 'file' })

    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    expect(await screen.findByText('手稿预览')).toBeInTheDocument()

    pickPath.mockResolvedValueOnce('D:/手稿/第二卷')
    fireEvent.click(screen.getByRole('button', { name: '选择文件夹' }))
    await waitFor(() =>
      expect(screen.getByLabelText('手稿文件或文件夹路径')).toHaveValue('D:/手稿/第二卷')
    )
    expect(pickPath).toHaveBeenNthCalledWith(2, { kind: 'folder' })
    expect(screen.queryByText('手稿预览')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeDisabled()

    pickPath.mockResolvedValueOnce(null)
    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))
    await waitFor(() => expect(pickPath).toHaveBeenCalledTimes(3))
    expect(screen.getByLabelText('手稿文件或文件夹路径')).toHaveValue('D:/手稿/第二卷')
    expect(screen.queryByText('手稿预览')).not.toBeInTheDocument()
  })

  it('shows an alert when the picker fails without crashing', async () => {
    const pickPath = vi.fn<UiApi['app']['pickPath']>().mockRejectedValue(new Error('对话框不可用'))
    renderImport({ api: mockApi({ pickPath }) })

    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('无法选择路径')
    expect(alert).toHaveTextContent('对话框不可用')
    expect(screen.getByLabelText('手稿文件或文件夹路径')).toHaveValue('')
  })

  it('trims the manuscript path, shows parsing progress, and renders the preview with title prefill', async () => {
    const pending = deferred<ManuscriptPreviewView>()
    const previewManuscript = vi.fn<UiApi['projects']['previewManuscript']>(() => pending.promise)
    renderImport({ api: mockApi({ previewManuscript }) })

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: '  D:/手稿/长夜行  ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))

    expect(previewManuscript).toHaveBeenCalledWith({ path: 'D:/手稿/长夜行' })
    expect(screen.getByRole('button', { name: '解析手稿' })).toBeDisabled()
    expect(screen.getByText('正在解析手稿…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeDisabled()

    await act(async () => {
      pending.resolve(
        makeManuscriptPreviewView({
          suggestedTitle: '长夜行',
          chapters: [
            { title: '第一章 雨夜', wordCount: 1200 },
            { title: '第二章 城门', wordCount: 800 }
          ],
          totalWords: 2000,
          sourceKind: 'folder'
        })
      )
    })

    expect(screen.getByText('共 2 章 · 约 2000 字')).toBeInTheDocument()
    expect(screen.getByText('第一章 雨夜')).toBeInTheDocument()
    expect(screen.getByText('第二章 城门')).toBeInTheDocument()
    expect(screen.getByText('1200 字')).toBeInTheDocument()
    expect(screen.getByText('800 字')).toBeInTheDocument()
    expect(screen.getByLabelText('项目标题')).toHaveValue('长夜行')
    expect(screen.getByRole('button', { name: '解析手稿' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeEnabled()
  })

  it('shows a parse error alert and leaves the confirm action disabled', async () => {
    const previewManuscript = vi
      .fn<UiApi['projects']['previewManuscript']>()
      .mockRejectedValue(new UiError('INVALID_INPUT', '手稿内容为空'))
    renderImport({ api: mockApi({ previewManuscript }) })

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: 'D:/空.md' }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('解析失败')
    expect(alert).toHaveTextContent('手稿内容为空')
    expect(screen.queryByText('手稿预览')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeDisabled()
    expect(screen.getByLabelText('项目标题')).toHaveValue('')
  })

  it('clears the preview and parse error when the manuscript path changes', async () => {
    const previewManuscript = vi
      .fn<UiApi['projects']['previewManuscript']>()
      .mockRejectedValueOnce(new UiError('INVALID_INPUT', '手稿内容为空'))
      .mockResolvedValueOnce(defaultPreview)
    renderImport({ api: mockApi({ previewManuscript }) })

    const pathInput = screen.getByLabelText('手稿文件或文件夹路径')
    fireEvent.change(pathInput, { target: { value: 'D:/空.md' } })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('手稿内容为空')

    fireEvent.change(pathInput, { target: { value: 'D:/手稿.md' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    expect(await screen.findByText('手稿预览')).toBeInTheDocument()

    fireEvent.change(pathInput, { target: { value: 'D:/另一本.md' } })
    expect(screen.queryByText('手稿预览')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeDisabled()
  })

  it('prefills the suggested title and preserves a manual title edit across later previews', async () => {
    const previewManuscript = vi
      .fn<UiApi['projects']['previewManuscript']>()
      .mockResolvedValueOnce(makeManuscriptPreviewView({ suggestedTitle: '旧标题' }))
      .mockResolvedValueOnce(makeManuscriptPreviewView({ suggestedTitle: '新标题' }))
      .mockResolvedValueOnce(
        makeManuscriptPreviewView({ suggestedTitle: '第三个标题', totalWords: 3333 })
      )
    renderImport({ api: mockApi({ previewManuscript }) })

    const pathInput = screen.getByLabelText('手稿文件或文件夹路径')
    fireEvent.change(pathInput, { target: { value: 'D:/手稿/一.md' } })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    await waitFor(() => expect(screen.getByLabelText('项目标题')).toHaveValue('旧标题'))

    fireEvent.change(pathInput, { target: { value: 'D:/手稿/二.md' } })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    await waitFor(() => expect(screen.getByLabelText('项目标题')).toHaveValue('新标题'))

    fireEvent.change(screen.getByLabelText('项目标题'), {
      target: { value: '我的长夜行' }
    })
    fireEvent.change(pathInput, { target: { value: 'D:/手稿/三.md' } })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))

    expect(await screen.findByText('共 1 章 · 约 3333 字')).toBeInTheDocument()
    expect(screen.getByLabelText('项目标题')).toHaveValue('我的长夜行')
  })

  it('imports with trimmed path, title, and genre and reports the new project id', async () => {
    const previewManuscript = vi.fn<UiApi['projects']['previewManuscript']>(async () =>
      makeManuscriptPreviewView({ suggestedTitle: '长夜行' })
    )
    const importManuscript = vi
      .fn<UiApi['projects']['importManuscript']>()
      .mockResolvedValue(makeProject({ id: 'p-imported' }))
    const { onImported } = renderImport({
      api: mockApi({ previewManuscript, importManuscript })
    })

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: '  D:/手稿.md  ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    expect(await screen.findByText('手稿预览')).toBeInTheDocument()
    expect(screen.getByLabelText('项目标题')).toHaveValue('长夜行')

    fireEvent.change(screen.getByLabelText('项目标题'), {
      target: { value: '  长夜行·终稿  ' }
    })
    fireEvent.change(screen.getByLabelText('类型（可选）'), {
      target: { value: '  仙侠  ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '导入手稿' }))

    await waitFor(() => expect(onImported).toHaveBeenCalledWith('p-imported'))
    expect(importManuscript).toHaveBeenCalledTimes(1)
    expect(importManuscript).toHaveBeenCalledWith({
      path: 'D:/手稿.md',
      title: '长夜行·终稿',
      genre: '仙侠'
    })
  })

  it('omits blank title and genre from the import payload', async () => {
    const previewManuscript = vi.fn<UiApi['projects']['previewManuscript']>(async () =>
      makeManuscriptPreviewView({ suggestedTitle: '默认书名' })
    )
    const importManuscript = vi
      .fn<UiApi['projects']['importManuscript']>()
      .mockResolvedValue(makeProject({ id: 'p-blank' }))
    const { onImported } = renderImport({
      api: mockApi({ previewManuscript, importManuscript })
    })

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: ' D:/手稿.md ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    expect(await screen.findByText('手稿预览')).toBeInTheDocument()
    expect(screen.getByLabelText('项目标题')).toHaveValue('默认书名')

    fireEvent.change(screen.getByLabelText('项目标题'), { target: { value: '   ' } })
    fireEvent.change(screen.getByLabelText('类型（可选）'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '导入手稿' }))

    await waitFor(() => expect(importManuscript).toHaveBeenCalledTimes(1))
    expect(importManuscript).toHaveBeenCalledWith({ path: 'D:/手稿.md' })
    expect(Object.keys(importManuscript.mock.calls[0]![0]!)).toEqual(['path'])
    expect(onImported).toHaveBeenCalledWith('p-blank')
  })

  it('shows an import error, keeps the preview usable, and disables while importing', async () => {
    const pending = deferred<ProjectSummary>()
    const previewManuscript = vi.fn<UiApi['projects']['previewManuscript']>(async () =>
      makeManuscriptPreviewView({ suggestedTitle: '长夜行' })
    )
    const importManuscript = vi
      .fn<UiApi['projects']['importManuscript']>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(makeProject({ id: 'p-retry' }))
    const { onImported } = renderImport({
      api: mockApi({ previewManuscript, importManuscript })
    })

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: 'D:/手稿.md' }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    expect(await screen.findByText('手稿预览')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('项目标题'), {
      target: { value: '我的书' }
    })
    fireEvent.change(screen.getByLabelText('类型（可选）'), {
      target: { value: '悬疑' }
    })

    fireEvent.click(screen.getByRole('button', { name: '导入手稿' }))

    expect(await screen.findByText('正在导入手稿…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeDisabled()
    expect(onImported).not.toHaveBeenCalled()

    await act(async () => {
      pending.reject(new UiError('INTERNAL', '磁盘已满'))
      await Promise.resolve()
    })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('导入失败')
    expect(alert).toHaveTextContent('磁盘已满')
    expect(screen.getByText('手稿预览')).toBeInTheDocument()
    expect(screen.getByLabelText('项目标题')).toHaveValue('我的书')
    expect(screen.getByLabelText('类型（可选）')).toHaveValue('悬疑')
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeEnabled()
    expect(onImported).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '导入手稿' }))
    await waitFor(() => expect(onImported).toHaveBeenCalledWith('p-retry'))
    expect(importManuscript).toHaveBeenCalledTimes(2)
  })

  it('clamps a long suggested title on prefill and imports with the clamped title', async () => {
    const previewManuscript = vi.fn<UiApi['projects']['previewManuscript']>(async () =>
      makeManuscriptPreviewView({ suggestedTitle: '长'.repeat(150) })
    )
    const importManuscript = vi
      .fn<UiApi['projects']['importManuscript']>()
      .mockResolvedValue(makeProject({ id: 'p-long-title' }))
    const { onImported } = renderImport({
      api: mockApi({ previewManuscript, importManuscript })
    })

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: 'D:/手稿.md' }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    expect(await screen.findByText('手稿预览')).toBeInTheDocument()
    expect(screen.getByLabelText('项目标题')).toHaveValue('长'.repeat(100))

    fireEvent.click(screen.getByRole('button', { name: '导入手稿' }))
    await waitFor(() => expect(onImported).toHaveBeenCalledWith('p-long-title'))
    expect(importManuscript).toHaveBeenCalledWith({
      path: 'D:/手稿.md',
      title: '长'.repeat(100)
    })
  })

  it('blocks an over-limit title locally with an inline hint and no import call', async () => {
    const previewManuscript = vi.fn<UiApi['projects']['previewManuscript']>(async () =>
      makeManuscriptPreviewView({ suggestedTitle: '正常标题' })
    )
    const importManuscript = vi.fn<UiApi['projects']['importManuscript']>()
    renderImport({ api: mockApi({ previewManuscript, importManuscript }) })

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: 'D:/手稿.md' }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    expect(await screen.findByText('手稿预览')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('项目标题'), {
      target: { value: '题'.repeat(101) }
    })
    fireEvent.click(screen.getByRole('button', { name: '导入手稿' }))

    expect(screen.getByRole('alert')).toHaveTextContent('项目标题不能超过 100 字')
    expect(screen.getByLabelText('项目标题')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('手稿预览')).toBeInTheDocument()
    expect(importManuscript).not.toHaveBeenCalled()
    expect(screen.queryByText('正在导入手稿…')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeEnabled()
  })

  it('blocks an over-limit genre locally with an inline hint and no import call', async () => {
    const previewManuscript = vi.fn<UiApi['projects']['previewManuscript']>(async () =>
      makeManuscriptPreviewView({ suggestedTitle: '正常标题' })
    )
    const importManuscript = vi.fn<UiApi['projects']['importManuscript']>()
    renderImport({ api: mockApi({ previewManuscript, importManuscript }) })

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: 'D:/手稿.md' }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    expect(await screen.findByText('手稿预览')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('类型（可选）'), {
      target: { value: '类'.repeat(51) }
    })
    fireEvent.click(screen.getByRole('button', { name: '导入手稿' }))

    expect(screen.getByRole('alert')).toHaveTextContent('类型不能超过 50 字')
    expect(screen.getByLabelText('类型（可选）')).toHaveAttribute('aria-invalid', 'true')
    expect(importManuscript).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeEnabled()
  })

  it('blocks over-limit manuscript and folder paths locally without API calls', () => {
    const previewManuscript = vi.fn<UiApi['projects']['previewManuscript']>()
    const importFolder = vi.fn<UiApi['projects']['importFolder']>()
    renderImport({ api: mockApi({ previewManuscript, importFolder }) })
    const longPath = 'a'.repeat(4097)

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: longPath }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))

    expect(screen.getByRole('alert')).toHaveTextContent('路径不能超过 4096 个字符')
    expect(screen.getByLabelText('手稿文件或文件夹路径')).toHaveAttribute(
      'aria-invalid',
      'true'
    )
    expect(previewManuscript).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '导入手稿' })).toBeDisabled()

    fireEvent.click(screen.getByRole('tab', { name: '导入项目文件夹' }))
    fireEvent.change(screen.getByLabelText('项目文件夹路径'), {
      target: { value: longPath }
    })
    fireEvent.click(screen.getByRole('button', { name: '导入项目文件夹' }))

    expect(screen.getByRole('alert')).toHaveTextContent('路径不能超过 4096 个字符')
    expect(screen.getByLabelText('项目文件夹路径')).toHaveAttribute('aria-invalid', 'true')
    expect(importFolder).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '导入项目文件夹' })).toBeEnabled()
  })

  it('validates a blank folder path without calling the folder import API', () => {
    const importFolder = vi.fn<UiApi['projects']['importFolder']>()
    renderImport({ api: mockApi({ importFolder }) })

    fireEvent.click(screen.getByRole('tab', { name: '导入项目文件夹' }))
    fireEvent.change(screen.getByLabelText('项目文件夹路径'), {
      target: { value: '   ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '导入项目文件夹' }))

    expect(screen.getByRole('alert')).toHaveTextContent('请选择项目文件夹')
    expect(importFolder).not.toHaveBeenCalled()
  })

  it('picks a folder, ignores a cancelled pick, and imports the trimmed source path', async () => {
    const pickPath = vi.fn<UiApi['app']['pickPath']>().mockResolvedValueOnce('D:/旧项目')
    const importFolder = vi
      .fn<UiApi['projects']['importFolder']>()
      .mockResolvedValue(makeProject({ id: 'p-old' }))
    const { onImported } = renderImport({ api: mockApi({ pickPath, importFolder }) })

    fireEvent.click(screen.getByRole('tab', { name: '导入项目文件夹' }))
    fireEvent.click(screen.getByRole('button', { name: '选择文件夹' }))
    await waitFor(() => expect(screen.getByLabelText('项目文件夹路径')).toHaveValue('D:/旧项目'))
    expect(pickPath).toHaveBeenNthCalledWith(1, { kind: 'folder' })

    pickPath.mockResolvedValueOnce(null)
    fireEvent.click(screen.getByRole('button', { name: '选择文件夹' }))
    await waitFor(() => expect(pickPath).toHaveBeenCalledTimes(2))
    expect(screen.getByLabelText('项目文件夹路径')).toHaveValue('D:/旧项目')

    fireEvent.change(screen.getByLabelText('项目文件夹路径'), {
      target: { value: '  D:/旧项目  ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '导入项目文件夹' }))

    await waitFor(() => expect(onImported).toHaveBeenCalledWith('p-old'))
    expect(importFolder).toHaveBeenCalledWith({ sourcePath: 'D:/旧项目' })
  })

  it('shows an alert when the folder picker fails', async () => {
    const pickPath = vi
      .fn<UiApi['app']['pickPath']>()
      .mockRejectedValue(new Error('无法打开选择器'))
    renderImport({ api: mockApi({ pickPath }) })

    fireEvent.click(screen.getByRole('tab', { name: '导入项目文件夹' }))
    fireEvent.click(screen.getByRole('button', { name: '选择文件夹' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('无法选择路径')
    expect(alert).toHaveTextContent('无法打开选择器')
    expect(screen.getByLabelText('项目文件夹路径')).toHaveValue('')
  })

  it('shows a folder import error, keeps the form usable, and disables while importing', async () => {
    const pending = deferred<ProjectSummary>()
    const importFolder = vi
      .fn<UiApi['projects']['importFolder']>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(makeProject({ id: 'p-folder' }))
    const { onImported } = renderImport({ api: mockApi({ importFolder }) })

    fireEvent.click(screen.getByRole('tab', { name: '导入项目文件夹' }))
    const folderInput = screen.getByLabelText('项目文件夹路径')
    fireEvent.change(folderInput, { target: { value: '  D:/旧项目  ' } })
    fireEvent.click(screen.getByRole('button', { name: '导入项目文件夹' }))

    expect(await screen.findByText('正在导入项目文件夹…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入项目文件夹' })).toBeDisabled()
    expect(importFolder).toHaveBeenCalledWith({ sourcePath: 'D:/旧项目' })

    await act(async () => {
      pending.reject(new UiError('NOT_FOUND', '项目文件夹不存在'))
      await Promise.resolve()
    })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('导入失败')
    expect(alert).toHaveTextContent('项目文件夹不存在')
    expect(folderInput).toHaveValue('  D:/旧项目  ')
    expect(screen.getByRole('button', { name: '导入项目文件夹' })).toBeEnabled()
    expect(onImported).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '导入项目文件夹' }))
    await waitFor(() => expect(onImported).toHaveBeenCalledWith('p-folder'))
    expect(importFolder).toHaveBeenCalledTimes(2)
  })

  it('switches to archive import mode while keeping each mode input', () => {
    renderImport()

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: 'D:/手稿.md' }
    })
    fireEvent.click(screen.getByRole('tab', { name: '导入项目压缩包' }))

    expect(screen.getByRole('tab', { name: '导入项目压缩包' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(screen.queryByLabelText('手稿文件或文件夹路径')).not.toBeInTheDocument()
    const archiveInput = screen.getByLabelText('项目压缩包路径')
    expect(archiveInput).toHaveValue('')
    expect(archiveInput).toHaveAttribute('maxLength', '4096')
    expect(screen.getByRole('button', { name: '选择文件' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入项目压缩包' })).toBeEnabled()

    fireEvent.change(archiveInput, { target: { value: 'D:/分享/星海.zip' } })
    fireEvent.click(screen.getByRole('tab', { name: '导入手稿' }))
    expect(screen.getByLabelText('手稿文件或文件夹路径')).toHaveValue('D:/手稿.md')

    fireEvent.click(screen.getByRole('tab', { name: '导入项目压缩包' }))
    expect(screen.getByLabelText('项目压缩包路径')).toHaveValue('D:/分享/星海.zip')
  })

  it('validates blank and over-limit archive paths without calling the API', () => {
    const importArchive = vi.fn<UiApi['projects']['importArchive']>()
    renderImport({ api: mockApi({ importArchive }) })

    fireEvent.click(screen.getByRole('tab', { name: '导入项目压缩包' }))
    fireEvent.change(screen.getByLabelText('项目压缩包路径'), {
      target: { value: '   ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '导入项目压缩包' }))
    expect(screen.getByRole('alert')).toHaveTextContent('请选择项目压缩包')
    expect(importArchive).not.toHaveBeenCalled()

    const longPath = 'a'.repeat(4097)
    fireEvent.change(screen.getByLabelText('项目压缩包路径'), {
      target: { value: longPath }
    })
    fireEvent.click(screen.getByRole('button', { name: '导入项目压缩包' }))
    expect(screen.getByRole('alert')).toHaveTextContent('路径不能超过 4096 个字符')
    expect(screen.getByLabelText('项目压缩包路径')).toHaveAttribute('aria-invalid', 'true')
    expect(importArchive).not.toHaveBeenCalled()
  })

  it('picks an archive file, ignores a cancelled pick, and shows picker errors', async () => {
    const pickPath = vi.fn<UiApi['app']['pickPath']>()
    renderImport({ api: mockApi({ pickPath }) })

    fireEvent.click(screen.getByRole('tab', { name: '导入项目压缩包' }))
    pickPath.mockResolvedValueOnce('D:/分享/星海.zip')
    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))
    await waitFor(() =>
      expect(screen.getByLabelText('项目压缩包路径')).toHaveValue('D:/分享/星海.zip')
    )
    expect(pickPath).toHaveBeenNthCalledWith(1, { kind: 'archive' })

    pickPath.mockResolvedValueOnce(null)
    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))
    await waitFor(() => expect(pickPath).toHaveBeenCalledTimes(2))
    expect(screen.getByLabelText('项目压缩包路径')).toHaveValue('D:/分享/星海.zip')

    pickPath.mockRejectedValueOnce(new Error('无法打开选择器'))
    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('无法选择路径')
    expect(alert).toHaveTextContent('无法打开选择器')
  })

  it('imports a trimmed archive path, reports the new project id, and recovers from errors while busy', async () => {
    const pending = deferred<ProjectSummary>()
    const importArchive = vi
      .fn<UiApi['projects']['importArchive']>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(makeProject({ id: 'p-archive' }))
    const { onImported } = renderImport({ api: mockApi({ importArchive }) })

    fireEvent.click(screen.getByRole('tab', { name: '导入项目压缩包' }))
    const input = screen.getByLabelText('项目压缩包路径')
    fireEvent.change(input, { target: { value: '  D:/分享/星海.zip  ' } })
    fireEvent.click(screen.getByRole('button', { name: '导入项目压缩包' }))

    expect(await screen.findByText('正在导入项目压缩包…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入项目压缩包' })).toBeDisabled()
    expect(importArchive).toHaveBeenCalledWith({ path: 'D:/分享/星海.zip' })

    await act(async () => {
      pending.reject(new UiError('INVALID_INPUT', '项目压缩包无效'))
      await Promise.resolve()
    })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('导入失败')
    expect(alert).toHaveTextContent('项目压缩包无效')
    expect(input).toHaveValue('  D:/分享/星海.zip  ')
    expect(screen.getByRole('button', { name: '导入项目压缩包' })).toBeEnabled()
    expect(onImported).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '导入项目压缩包' }))
    await waitFor(() => expect(onImported).toHaveBeenCalledWith('p-archive'))
    expect(importArchive).toHaveBeenCalledTimes(2)
  })

})