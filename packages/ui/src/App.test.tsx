import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { makeProject, mockApi } from './test/mockApi'

const EMPTY_COPY = '你脑子里那个故事，可以从一句话开始'

describe('App', () => {
  it('navigates between the library, new-story placeholder, and AI settings', async () => {
    render(<App api={mockApi()} />)

    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '新建故事' }))
    expect(screen.getByRole('heading', { name: '新建故事' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回书库' }))
    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    expect(await screen.findByRole('heading', { name: 'AI 服务' })).toBeInTheDocument()
    expect(await screen.findByText('先配置 AI')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回书库' }))
    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()
  })

  it('opens a project through the API and shows the blueprint placeholder', async () => {
    const open = vi.fn(async () => makeProject())

    render(<App api={mockApi({ list: async () => [makeProject()], open })} />)

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))

    await waitFor(() => expect(open).toHaveBeenCalledWith({ projectId: 'p1' }))
    expect(await screen.findByRole('heading', { name: '蓝图纸' })).toBeInTheDocument()
  })

  it('shows a Chinese banner when opening a project fails', async () => {
    const open = vi.fn(async () => {
      throw new Error('项目文件夹不存在')
    })

    render(<App api={mockApi({ list: async () => [makeProject()], open })} />)

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('无法打开项目：项目文件夹不存在')
    expect(screen.queryByRole('heading', { name: '蓝图纸' })).not.toBeInTheDocument()
  })
})
