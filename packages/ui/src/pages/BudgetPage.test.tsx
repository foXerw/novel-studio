import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { BudgetOverviewView } from '@novel-studio/core'
import { describe, expect, it, vi } from 'vitest'
import type { UiApi } from '../lib/api'
import { makeBudgetFeatureCost, makeBudgetOverviewView, mockApi } from '../test/mockApi'
import { BudgetPage } from './BudgetPage'

interface RenderBudgetOptions {
  getOverview?: UiApi['budget']['getOverview']
  saveProject?: UiApi['budget']['saveProject']
}

function renderBudget(options: RenderBudgetOptions = {}) {
  const api = mockApi({
    budget: {
      getOverview: options.getOverview ?? (async () => makeBudgetOverviewView()),
      saveProject: options.saveProject
    }
  })
  const onBack = vi.fn()
  render(<BudgetPage api={api} onBack={onBack} />)
  return { api, onBack }
}

const OVERVIEW: BudgetOverviewView = makeBudgetOverviewView({
  month: '2026-12',
  projectSpent: 12.5,
  globalSpent: 30,
  projectLimitOverride: null,
  globalMonthlyLimit: 50,
  effectiveLimit: 50,
  enforcement: 'warn',
  overBudget: false,
  unpricedCalls: 0,
  byFeature: [
    makeBudgetFeatureCost({
      feature: 'blueprint',
      inputTokens: 50,
      outputTokens: 60,
      cachedTokens: 0,
      costEstimate: 0
    }),
    makeBudgetFeatureCost({
      feature: 'generation',
      inputTokens: 1000,
      outputTokens: 2000,
      cachedTokens: 300,
      costEstimate: 5.8
    })
  ]
})

describe('BudgetPage', () => {
  it('shows a loading state while the overview loads', () => {
    renderBudget({ getOverview: () => new Promise<BudgetOverviewView>(() => {}) })

    const status = screen.getByText('正在载入成本与预算…')
    expect(status).toBeInTheDocument()
    expect(status.closest('[aria-busy="true"]')).not.toBeNull()
  })

  it('shows a Chinese load error and retries', async () => {
    const getOverview = vi.fn<UiApi['budget']['getOverview']>()
    getOverview
      .mockRejectedValueOnce(new Error('数据库不可用'))
      .mockResolvedValueOnce(makeBudgetOverviewView())

    renderBudget({ getOverview })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('成本载入失败')
    expect(alert).toHaveTextContent('数据库不可用')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByRole('heading', { level: 1, name: '成本与预算' })).toBeInTheDocument()
    expect(await screen.findByText('本月（2026-12）')).toBeInTheDocument()
    expect(getOverview).toHaveBeenCalledTimes(2)
  })

  it('renders the header and navigates back to the studio', () => {
    const { onBack } = renderBudget()

    expect(screen.getByRole('heading', { level: 1, name: '成本与预算' })).toBeInTheDocument()
    expect(screen.getByText('成本')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('renders monthly totals, effective limit, and in-budget status', async () => {
    renderBudget({ getOverview: async () => OVERVIEW })

    expect(await screen.findByText('本月（2026-12）')).toBeInTheDocument()
    expect(screen.getByText('项目本月花费 ¥12.50')).toBeInTheDocument()
    expect(screen.getByText('有效预算 ¥50.00')).toBeInTheDocument()
    expect(screen.getByText('全局本月花费 ¥30.00')).toBeInTheDocument()
    expect(screen.getByText('超预算处理：提醒模式')).toBeInTheDocument()
    expect(screen.getByText('预算内')).toBeInTheDocument()
    expect(
      screen.queryByText(/次调用未设置模型价格，未计入花费估算/)
    ).not.toBeInTheDocument()
  })

  it('shows the over-budget status and unpriced hint in warn mode', async () => {
    renderBudget({
      getOverview: async () =>
        makeBudgetOverviewView({
          projectSpent: 12.5,
          globalMonthlyLimit: 10,
          effectiveLimit: 10,
          enforcement: 'warn',
          overBudget: true,
          unpricedCalls: 2
        })
    })

    expect(await screen.findByText('已超出预算')).toBeInTheDocument()
    expect(screen.getByText('超预算处理：提醒模式')).toBeInTheDocument()
    expect(
      screen.getByText('有 2 次调用未设置模型价格，未计入花费估算。')
    ).toBeInTheDocument()
  })

  it('explains that new AI calls are blocked when over budget in block mode', async () => {
    renderBudget({
      getOverview: async () =>
        makeBudgetOverviewView({
          projectSpent: 25,
          projectLimitOverride: 20,
          globalMonthlyLimit: 50,
          effectiveLimit: 20,
          enforcement: 'block',
          overBudget: true
        })
    })

    expect(await screen.findByText('已超出预算，新的 AI 调用将被阻止')).toBeInTheDocument()
    expect(screen.getByText('超预算处理：阻断模式')).toBeInTheDocument()
    expect(screen.getByText('有效预算 ¥20.00')).toBeInTheDocument()
  })

  it('shows 未设置预算 when no effective limit exists', async () => {
    renderBudget({
      getOverview: async () =>
        makeBudgetOverviewView({ projectSpent: 0, effectiveLimit: null, overBudget: false })
    })

    expect(await screen.findByText('有效预算 未设置预算')).toBeInTheDocument()
    expect(screen.getByText('预算内')).toBeInTheDocument()
  })

  it('renders per-feature token and cost rows', async () => {
    renderBudget({ getOverview: async () => OVERVIEW })
    await screen.findByText('本月（2026-12）')

    const features = screen.getByRole('heading', { name: '按功能花费' }).closest('section')!
    expect(within(features).getByText('蓝图')).toBeInTheDocument()
    expect(within(features).getByText('生成')).toBeInTheDocument()
    expect(within(features).getByText('输入 50 · 输出 60 · 缓存 0 tokens')).toBeInTheDocument()
    expect(
      within(features).getByText('输入 1,000 · 输出 2,000 · 缓存 300 tokens')
    ).toBeInTheDocument()
    expect(within(features).getByText('¥0.00')).toBeInTheDocument()
    expect(within(features).getByText('¥5.80')).toBeInTheDocument()
  })

  it('shows an empty state when there is no usage this month', async () => {
    renderBudget({ getOverview: async () => makeBudgetOverviewView({ byFeature: [] }) })

    expect(await screen.findByText('本月还没有 AI 用量记录。')).toBeInTheDocument()
  })

  it('saves a blank project budget as null (follow the global budget)', async () => {
    const saveProject = vi.fn<UiApi['budget']['saveProject']>(async ({ monthlyLimit }) =>
      makeBudgetOverviewView({
        projectLimitOverride: monthlyLimit,
        effectiveLimit: monthlyLimit
      })
    )
    renderBudget({ saveProject })
    await screen.findByText('本月（2026-12）')

    expect(screen.getByLabelText('项目月度预算（元）')).toHaveValue('')
    expect(screen.getByText('当前全局预算未设置限制。 项目预算留空时跟随全局预算。')).toBeInTheDocument()
    expect(screen.getByText('模型价格与全局预算可在书库“设置”中修改。')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '保存项目预算' }))
    await waitFor(() => expect(saveProject).toHaveBeenCalledWith({ monthlyLimit: null }))
    expect(await screen.findByText('项目预算已保存')).toBeInTheDocument()
  })

  it('rejects invalid project budget input without calling the API', async () => {
    const saveProject = vi.fn<UiApi['budget']['saveProject']>()
    renderBudget({ saveProject })
    await screen.findByText('本月（2026-12）')

    const input = screen.getByLabelText('项目月度预算（元）')
    fireEvent.change(input, { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: '保存项目预算' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent('预算金额必须是 0 到 1000000000 之间的数字')
    expect(saveProject).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '-1' } })
    fireEvent.click(screen.getByRole('button', { name: '保存项目预算' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      '预算金额必须是 0 到 1000000000 之间的数字'
    )
    expect(saveProject).not.toHaveBeenCalled()
  })

  it('saves a numeric project budget and adopts the returned overview', async () => {
    const saveProject = vi.fn<UiApi['budget']['saveProject']>(async ({ monthlyLimit }) =>
      makeBudgetOverviewView({
        globalMonthlyLimit: 100,
        globalSpent: 30,
        projectLimitOverride: monthlyLimit,
        effectiveLimit: monthlyLimit,
        projectSpent: 12.5,
        enforcement: 'block'
      })
    )
    renderBudget({ getOverview: async () => makeBudgetOverviewView({ globalMonthlyLimit: 100 }), saveProject })
    await screen.findByText('本月（2026-12）')
    expect(screen.getByText('当前全局预算为每月 ¥100.00。 项目预算留空时跟随全局预算。')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('项目月度预算（元）'), { target: { value: ' 25.5 ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存项目预算' }))

    await waitFor(() => expect(saveProject).toHaveBeenCalledWith({ monthlyLimit: 25.5 }))
    expect(await screen.findByText('项目预算已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('项目月度预算（元）')).toHaveValue('25.5')
    expect(screen.getByText('有效预算 ¥25.50')).toBeInTheDocument()
    expect(screen.getByText('超预算处理：阻断模式')).toBeInTheDocument()
  })

  it('shows the API error alert when saving the project budget fails', async () => {
    const saveProject = vi.fn<UiApi['budget']['saveProject']>(async () => {
      throw new Error('预算保存失败原因')
    })
    renderBudget({ saveProject })
    await screen.findByText('本月（2026-12）')
    fireEvent.change(screen.getByLabelText('项目月度预算（元）'), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: '保存项目预算' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent('预算保存失败原因')
  })

  it('disables the save button while saving', async () => {
    const pending = new Promise<BudgetOverviewView>(() => {})
    const saveProject = vi.fn<UiApi['budget']['saveProject']>(async () => pending)
    renderBudget({ saveProject })
    await screen.findByText('本月（2026-12）')
    fireEvent.click(screen.getByRole('button', { name: '保存项目预算' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled()
    )
  })
})
