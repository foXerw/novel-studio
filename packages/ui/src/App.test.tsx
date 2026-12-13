import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App'
import {
  makeAnchor,
  makeBlueprintView,
  makePlanItem,
  makeProject,
  mockApi
} from './test/mockApi'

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

  it('opens a project through the API and shows the blueprint review', async () => {
    const open = vi.fn(async () => makeProject())

    render(<App api={mockApi({ list: async () => [makeProject()], open })} />)

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))

    await waitFor(() => expect(open).toHaveBeenCalledWith({ projectId: 'p1' }))
    expect(await screen.findByText('还没有蓝图')).toBeInTheDocument()
  })

  it('returns to the library with a success banner after the blueprint is approved', async () => {
    const open = vi.fn(async () => makeProject())
    const get = async () =>
      makeBlueprintView({
        anchors: [
          makeAnchor({
            id: 'a1',
            title: '雨夜相遇',
            hardness: 'must',
            approvedAt: '2026-01-02T00:00:00.000Z'
          })
        ],
        planItems: [makePlanItem({ id: 'v1', title: '第一卷 · 雨夜', status: 'proposed' })]
      })
    const approve = vi.fn(async () =>
      makeBlueprintView({
        anchors: [
          makeAnchor({
            id: 'a1',
            title: '雨夜相遇',
            hardness: 'must',
            approvedAt: '2026-01-02T00:00:00.000Z'
          })
        ],
        planItems: [makePlanItem({ id: 'v1', title: '第一卷 · 雨夜', status: 'approved' })]
      })
    )

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          open,
          blueprint: { get, approve }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    fireEvent.click(await screen.findByRole('button', { name: '批准蓝图' }))

    expect(await screen.findByText('蓝图已批准')).toBeInTheDocument()
    expect(approve).toHaveBeenCalledTimes(1)
    expect(
      await screen.findByRole('button', { name: '打开《测试项目》' })
    ).toBeInTheDocument()
  })

  it('shows a Chinese banner when opening a project fails', async () => {
    const open = vi.fn(async () => {
      throw new Error('项目文件夹不存在')
    })

    render(<App api={mockApi({ list: async () => [makeProject()], open })} />)

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('无法打开项目：项目文件夹不存在')
    expect(screen.queryByRole('heading', { name: '蓝图审阅' })).not.toBeInTheDocument()
  })
})
