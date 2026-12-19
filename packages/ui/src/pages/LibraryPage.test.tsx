import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { UiApi } from '../lib/api'
import { daysAgo, makeProject, mockApi, pendingList } from '../test/mockApi'
import { LibraryPage } from './LibraryPage'

const EMPTY_COPY = '你脑子里那个故事，可以从一句话开始'

const twoProjects = [
  makeProject({
    id: 'p1',
    name: '长夜行',
    genre: '仙侠',
    chapterCount: 8,
    canonChapterCount: 3,
    canonWordCount: 5678,
    wordCount: 12_345,
    lastOpenedAt: daysAgo(3)
  }),
  makeProject({
    id: 'p2',
    name: '春山慢',
    genre: '言情',
    wordCount: 980,
    status: 'archived',
    lastOpenedAt: daysAgo(1)
  })
]

interface RenderOptions {
  api?: UiApi
  onNew?: () => void
  onOpen?: (projectId: string) => void
  onSettings?: () => void
  onImport?: () => void
}

function renderLibrary(options: RenderOptions = {}) {
  const onNew = options.onNew ?? vi.fn()
  const onOpen = options.onOpen ?? vi.fn()
  const onSettings = options.onSettings ?? vi.fn()

  render(
    <LibraryPage
      api={options.api ?? mockApi()}
      onNew={onNew}
      onOpen={onOpen}
      onSettings={onSettings}
      onImport={options.onImport}
    />
  )

  return { onNew, onOpen, onSettings, onImport: options.onImport }
}

describe('LibraryPage', () => {
  it('shows the empty state when there are no projects', async () => {
    renderLibrary({ api: mockApi({ list: async () => [] }) })

    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建第一个故事' })).toBeInTheDocument()
  })

  it('renders two projects with their names and last-opened times', async () => {
    renderLibrary({ api: mockApi({ list: async () => twoProjects }) })

    expect(await screen.findByText('长夜行')).toBeInTheDocument()
    expect(screen.getByText(/目录 8 章 · 当前稿（含草稿）/)).toBeInTheDocument()
    expect(screen.getByText('已定稿 3 章 · 5678 字')).toBeInTheDocument()
    expect(screen.getByText('打开项目后更新定稿统计')).toBeInTheDocument()
    expect(screen.getByText('春山慢')).toBeInTheDocument()
    expect(screen.getByText(/3 天前/)).toBeInTheDocument()
    expect(screen.getByText(/昨天/)).toBeInTheDocument()
    expect(screen.getByText('共 2 个故事 · 数据保存在本机')).toBeInTheDocument()
  })

  it('calls onNew when the new-story button is clicked', async () => {
    const { onNew } = renderLibrary({ api: mockApi({ list: async () => [twoProjects[0]!] }) })

    await screen.findByText('长夜行')
    fireEvent.click(screen.getByRole('button', { name: '新建故事' }))

    expect(onNew).toHaveBeenCalledTimes(1)
  })

  it('calls onOpen with the project id when a card is clicked', async () => {
    const onOpen = vi.fn()
    renderLibrary({ api: mockApi({ list: async () => [twoProjects[0]!] }), onOpen })

    fireEvent.click(await screen.findByRole('button', { name: '打开《长夜行》' }))

    expect(onOpen).toHaveBeenCalledWith('p1')
  })

  it('calls onSettings when the settings button is clicked', async () => {
    const onSettings = vi.fn()
    renderLibrary({ api: mockApi({ list: async () => [] }), onSettings })

    await screen.findByText(EMPTY_COPY)
    fireEvent.click(screen.getByRole('button', { name: '设置' }))

    expect(onSettings).toHaveBeenCalledTimes(1)
  })

  it('hides the import button when onImport is not provided', async () => {
    renderLibrary({ api: mockApi({ list: async () => [] }) })

    await screen.findByText(EMPTY_COPY)
    expect(screen.queryByRole('button', { name: '导入' })).not.toBeInTheDocument()
  })

  it('shows the import button between new story and settings and calls onImport', async () => {
    const onImport = vi.fn()
    const { onImport: returned } = renderLibrary({
      api: mockApi({ list: async () => [twoProjects[0]!] }),
      onImport
    })
    expect(returned).toBe(onImport)

    await screen.findByText('长夜行')
    const buttons = screen.getAllByRole('button').map((button) => button.textContent)
    expect(buttons.indexOf('新建故事')).toBeLessThan(buttons.indexOf('导入'))
    expect(buttons.indexOf('导入')).toBeLessThan(buttons.indexOf('设置'))

    fireEvent.click(screen.getByRole('button', { name: '导入' }))
    expect(onImport).toHaveBeenCalledTimes(1)
  })

  it('shows a loading skeleton while the project list is pending', () => {
    renderLibrary({ api: mockApi({ list: pendingList }) })

    expect(screen.getByTestId('library-loading')).toBeInTheDocument()
    expect(screen.getByText('正在载入书库…')).toBeInTheDocument()
  })

  it('shows a Chinese error banner and retries the list', async () => {
    const list = vi.fn<UiApi['projects']['list']>()
    list.mockRejectedValueOnce(new Error('磁盘不可用'))
    list.mockResolvedValueOnce([twoProjects[0]!])

    renderLibrary({ api: mockApi({ list }) })

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('书库载入失败')
    expect(banner).toHaveTextContent('磁盘不可用')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByText('长夜行')).toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(2)
  })
})
