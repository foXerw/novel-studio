import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { BudgetOverviewView } from '@novel-studio/core'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  makeBudgetFeatureCost,
  makeBudgetOverviewView,
  makeModelPriceView,
  makeProjectFeatureModelList,
  makeProviderView,
  makeSettingsView,
  mockApi
} from '../test/mockApi'
import { BudgetPage } from './BudgetPage'

interface RenderBudgetOptions {
  getOverview?: UiApi['budget']['getOverview']
  saveProject?: UiApi['budget']['saveProject']
  getProjectFeatureModels?: UiApi['ai']['getProjectFeatureModels']
  setProjectFeatureModel?: UiApi['ai']['setProjectFeatureModel']
  getSettings?: UiApi['ai']['getSettings']
  getPricing?: UiApi['cost']['getPricing']
  getProjectProvider?: UiApi['ai']['getProjectProvider']
  setProjectProvider?: UiApi['ai']['setProjectProvider']
}

function renderBudget(options: RenderBudgetOptions = {}) {
  const api = mockApi({
    budget: {
      getOverview: options.getOverview ?? (async () => makeBudgetOverviewView()),
      saveProject: options.saveProject
    },
    ai: {
      getSettings: options.getSettings,
      getProjectFeatureModels: options.getProjectFeatureModels,
      setProjectFeatureModel: options.setProjectFeatureModel,
      getProjectProvider: options.getProjectProvider,
      setProjectProvider: options.setProjectProvider
    },
    cost: {
      getPricing: options.getPricing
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
  tokensUsed: 40_000,
  projectTokenLimitOverride: null,
  globalMonthlyTokenLimit: 1_000_000,
  effectiveTokenLimit: 1_000_000,
  enforcement: 'warn',
  overBudget: false,
  overTokenLimit: false,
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
    expect(screen.getByText('项目本月已计价估算 ¥12.50')).toBeInTheDocument()
    expect(screen.getByText('有效预算 ¥50.00')).toBeInTheDocument()
    expect(screen.getByText('全书库本月已计价估算 ¥30.00')).toBeInTheDocument()
    expect(screen.getByText('本月 Token 使用 40,000')).toBeInTheDocument()
    expect(screen.getByText('有效 Token 上限 1,000,000')).toBeInTheDocument()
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
    expect(screen.getByText('有效 Token 上限 未设置 Token 上限')).toBeInTheDocument()
    expect(screen.getByText('预算内')).toBeInTheDocument()
  })

  it('shows over-token-limit status in warn and block modes and when both limits are exceeded', async () => {
    renderBudget({
      getOverview: async () =>
        makeBudgetOverviewView({
          tokensUsed: 1500,
          effectiveTokenLimit: 1000,
          overTokenLimit: true,
          enforcement: 'warn'
        })
    })
    expect(await screen.findByText('已超出 Token 上限')).toBeInTheDocument()
    expect(screen.getByText('本月 Token 使用 1,500')).toBeInTheDocument()
    expect(screen.getByText('有效 Token 上限 1,000')).toBeInTheDocument()
    cleanup()

    renderBudget({
      getOverview: async () =>
        makeBudgetOverviewView({
          tokensUsed: 1500,
          effectiveTokenLimit: 1000,
          overTokenLimit: true,
          enforcement: 'block'
        })
    })
    expect(await screen.findByText('已超出 Token 上限，新的 AI 调用将被阻止')).toBeInTheDocument()
    cleanup()

    renderBudget({
      getOverview: async () =>
        makeBudgetOverviewView({
          projectSpent: 12.5,
          effectiveLimit: 10,
          overBudget: true,
          tokensUsed: 1500,
          effectiveTokenLimit: 1000,
          overTokenLimit: true,
          enforcement: 'warn'
        })
    })
    expect(await screen.findByText('已超出预算，已超出 Token 上限')).toBeInTheDocument()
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

  it('distinguishes held estimates and missing usage from reported tokens', async () => {
    const activity = vi.fn<UiApi['budget']['activity']>(async () => ({
      month: '2026-12', spent: 0, unpriced: 0, limit: 10, held: 6,
      attempts: [{
        id: '1', createdAt: '2026-12-08T08:00:00Z', feature: 'generation', providerId: 'p',
        model: 'm', kind: '首次请求', outcome: 'timeout', projectName: '甲', quote: 6,
        inputTokens: null, outputTokens: null, cachedTokens: null, cost: null, held: 6
      }]
    }))
    render(<BudgetPage api={mockApi({ budget: { activity } })} onBack={vi.fn()} />)
    const summary = await screen.findByText('当前项目最近 50 次请求')
    fireEvent.click(summary)
    expect(activity).toHaveBeenCalledWith({ scope: 'project' })
    const details = summary.closest('details')!
    expect(details).toHaveTextContent('超时')
    expect(details).toHaveTextContent('用量未知')
    expect(details).toHaveTextContent('预留 ¥6')
    expect(details).not.toHaveTextContent('¥0')
  })

  it('labels unpriced calls instead of displaying them as free', async () => {
    renderBudget({ getOverview: async () => makeBudgetOverviewView({
      unpricedCalls: 1, projectSpent: 0,
      byFeature: [makeBudgetFeatureCost({ inputTokens: 10, costEstimate: 0, unpricedCalls: 1 })]
    }) })
    expect(await screen.findByText('项目本月已计价估算 无法估价')).toBeInTheDocument()
    expect(screen.getByText('无法估价')).toBeInTheDocument()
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
    expect(screen.getByLabelText('项目月度 Token 上限（tokens）')).toHaveValue('')
    expect(screen.getByText('当前项目默认预算未设置限制。 项目预算留空时跟随项目默认预算。')).toBeInTheDocument()
    expect(screen.getByText('当前项目默认 Token 上限未设置，项目 Token 上限留空时跟随默认值。')).toBeInTheDocument()
    expect(screen.getByText('模型价格与项目默认预算可在书库“设置”中修改。')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '保存项目预算' }))
    await waitFor(() =>
      expect(saveProject).toHaveBeenCalledWith({ monthlyLimit: null, monthlyTokenLimit: null })
    )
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

    fireEvent.change(input, { target: { value: '' } })
    const tokenInput = screen.getByLabelText('项目月度 Token 上限（tokens）')
    for (const invalidToken of ['1.5', '-1', '1000000001', 'abc']) {
      fireEvent.change(tokenInput, { target: { value: invalidToken } })
      fireEvent.click(screen.getByRole('button', { name: '保存项目预算' }))
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Token 上限必须是 0 到 1000000000 之间的整数'
        )
      )
      expect(saveProject).not.toHaveBeenCalled()
    }
  })

  it('saves a numeric project budget and token limit and adopts the returned overview', async () => {
    const saveProject = vi.fn<UiApi['budget']['saveProject']>(async ({ monthlyLimit, monthlyTokenLimit }) =>
      makeBudgetOverviewView({
        globalMonthlyLimit: 100,
        globalMonthlyTokenLimit: 500_000,
        globalSpent: 30,
        projectLimitOverride: monthlyLimit,
        effectiveLimit: monthlyLimit,
        projectTokenLimitOverride: monthlyTokenLimit,
        effectiveTokenLimit: monthlyTokenLimit,
        tokensUsed: 12_000,
        projectSpent: 12.5,
        enforcement: 'block'
      })
    )
    renderBudget({
      getOverview: async () =>
        makeBudgetOverviewView({ globalMonthlyLimit: 100, globalMonthlyTokenLimit: 500_000 }),
      saveProject
    })
    await screen.findByText('本月（2026-12）')
    expect(screen.getByText('当前项目默认预算为每月 ¥100.00。 项目预算留空时跟随项目默认预算。')).toBeInTheDocument()
    expect(
      screen.getByText('当前项目默认 Token 上限为每月 500,000 tokens，项目 Token 上限留空时跟随默认值。')
    ).toBeInTheDocument()
    expect(screen.getByLabelText('项目月度 Token 上限（tokens）')).toHaveValue('')

    fireEvent.change(screen.getByLabelText('项目月度预算（元）'), { target: { value: ' 25.5 ' } })
    fireEvent.change(screen.getByLabelText('项目月度 Token 上限（tokens）'), {
      target: { value: ' 30000 ' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存项目预算' }))

    await waitFor(() =>
      expect(saveProject).toHaveBeenCalledWith({ monthlyLimit: 25.5, monthlyTokenLimit: 30000 })
    )
    expect(await screen.findByText('项目预算已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('项目月度预算（元）')).toHaveValue('25.5')
    expect(screen.getByLabelText('项目月度 Token 上限（tokens）')).toHaveValue('30000')
    expect(screen.getByText('有效预算 ¥25.50')).toBeInTheDocument()
    expect(screen.getByText('有效 Token 上限 30,000')).toBeInTheDocument()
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

describe('BudgetPage project model overrides', () => {
  const settings = makeSettingsView({
    providers: [
      makeProviderView({
        id: 'p1',
        name: '默认服务',
        defaultModel: 'gpt-4o-mini',
        hasKey: true,
        keyMask: 'sk-…abcd'
      })
    ],
    defaultProviderId: 'p1'
  })
  const prices = [
    makeModelPriceView({
      model: 'gpt-4o-mini',
      inputPerMillion: 1,
      outputPerMillion: 4,
      cachedInputPerMillion: null
    }),
    makeModelPriceView({
      model: 'global-model',
      inputPerMillion: 2,
      outputPerMillion: 8,
      cachedInputPerMillion: 1
    }),
    makeModelPriceView({
      model: 'project-model',
      inputPerMillion: 3,
      outputPerMillion: 6,
      cachedInputPerMillion: null
    })
  ]

  function modelRow(label: string): HTMLElement {
    const input = screen.getByLabelText(label)
    const item = input.closest('li')
    if (item === null) throw new Error(`missing project model row for ${label}`)
    return item
  }

  it('renders eight project model rows with global, effective, and price hints', async () => {
    const getProjectFeatureModels = vi.fn<UiApi['ai']['getProjectFeatureModels']>(
      async () =>
        makeProjectFeatureModelList({
          blueprint: { globalModel: 'global-model', projectModel: 'project-model' },
          generation: { globalModel: 'global-model' },
          impact: { projectModel: 'unpriced-model' }
        })
    )
    renderBudget({
      getSettings: async () => settings,
      getPricing: async () => prices,
      getProjectFeatureModels
    })

    await screen.findByRole('heading', { name: '项目模型覆盖' })
    expect(getProjectFeatureModels).toHaveBeenCalledTimes(1)

    const labels = [
      '蓝图项目模型',
      '生成项目模型',
      '抽取项目模型',
      'L1 审阅项目模型',
      'L2 审阅项目模型',
      'L3 审阅项目模型',
      '影响分析项目模型',
      '故事医生项目模型'
    ]
    const inputs = labels.map((label) => screen.getByLabelText(label))
    expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual([
      'project-model',
      '',
      '',
      '',
      '',
      '',
      'unpriced-model',
      ''
    ])
    for (const input of inputs) {
      expect(input).toHaveAttribute('placeholder', '留空跟随全局/默认模型')
    }

    const blueprintRow = modelRow('蓝图项目模型')
    expect(within(blueprintRow).getByText('全局模型：global-model')).toBeInTheDocument()
    expect(within(blueprintRow).getByText('生效模型：project-model')).toBeInTheDocument()
    expect(
      within(blueprintRow).getByText('输入 ¥3 / 百万 · 输出 ¥6 / 百万')
    ).toBeInTheDocument()
    expect(within(blueprintRow).getByRole('button', { name: '清除' })).toBeEnabled()

    const generationRow = modelRow('生成项目模型')
    expect(within(generationRow).getByText('全局模型：global-model')).toBeInTheDocument()
    expect(within(generationRow).getByText('生效模型：global-model')).toBeInTheDocument()
    expect(
      within(generationRow).getByText('输入 ¥2 / 百万 · 输出 ¥8 / 百万 · 缓存输入 ¥1 / 百万')
    ).toBeInTheDocument()
    expect(within(generationRow).getByRole('button', { name: '清除' })).toBeDisabled()

    const extractionRow = modelRow('抽取项目模型')
    expect(within(extractionRow).getByText('全局模型：未设置')).toBeInTheDocument()
    expect(within(extractionRow).getByText('生效模型：gpt-4o-mini')).toBeInTheDocument()
    expect(
      within(extractionRow).getByText('输入 ¥1 / 百万 · 输出 ¥4 / 百万')
    ).toBeInTheDocument()

    const impactRow = modelRow('影响分析项目模型')
    expect(within(impactRow).getByText('生效模型：unpriced-model')).toBeInTheDocument()
    expect(within(impactRow).getByText('未配置价格档位')).toBeInTheDocument()
  })

  it('saves a trimmed project override and updates the effective model and price hint', async () => {
    const setProjectFeatureModel = vi.fn<UiApi['ai']['setProjectFeatureModel']>(
      async (input) =>
        makeProjectFeatureModelList({
          blueprint: {
            globalModel: 'global-model',
            projectModel: input.feature === 'blueprint' ? input.model : null
          }
        })
    )
    renderBudget({
      getSettings: async () => settings,
      getPricing: async () => prices,
      getProjectFeatureModels: async () =>
        makeProjectFeatureModelList({ blueprint: { globalModel: 'global-model' } }),
      setProjectFeatureModel
    })
    await screen.findByRole('heading', { name: '项目模型覆盖' })

    const row = modelRow('蓝图项目模型')
    expect(within(row).getByText('生效模型：global-model')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: '清除' })).toBeDisabled()

    fireEvent.change(within(row).getByLabelText('蓝图项目模型'), {
      target: { value: '  project-model  ' }
    })
    fireEvent.click(within(row).getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(setProjectFeatureModel).toHaveBeenCalledWith({
        feature: 'blueprint',
        model: 'project-model'
      })
    )
    expect(await screen.findByText('项目模型已保存')).toBeInTheDocument()
    expect(within(row).getByLabelText('蓝图项目模型')).toHaveValue('project-model')
    expect(within(row).getByText('全局模型：global-model')).toBeInTheDocument()
    expect(within(row).getByText('生效模型：project-model')).toBeInTheDocument()
    expect(within(row).getByText('输入 ¥3 / 百万 · 输出 ¥6 / 百万')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: '清除' })).toBeEnabled()
  })

  it('clears a project override and falls back to the global model', async () => {
    const setProjectFeatureModel = vi.fn<UiApi['ai']['setProjectFeatureModel']>(
      async () =>
        makeProjectFeatureModelList({ blueprint: { globalModel: 'global-model' } })
    )
    renderBudget({
      getSettings: async () => settings,
      getPricing: async () => prices,
      getProjectFeatureModels: async () =>
        makeProjectFeatureModelList({
          blueprint: { globalModel: 'global-model', projectModel: 'project-model' }
        }),
      setProjectFeatureModel
    })
    await screen.findByRole('heading', { name: '项目模型覆盖' })
    const row = modelRow('蓝图项目模型')
    expect(within(row).getByText('生效模型：project-model')).toBeInTheDocument()

    fireEvent.click(within(row).getByRole('button', { name: '清除' }))

    await waitFor(() =>
      expect(setProjectFeatureModel).toHaveBeenCalledWith({ feature: 'blueprint', model: null })
    )
    expect(await screen.findByText('已恢复全局/默认模型')).toBeInTheDocument()
    expect(within(row).getByLabelText('蓝图项目模型')).toHaveValue('')
    expect(within(row).getByText('生效模型：global-model')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: '清除' })).toBeDisabled()
  })

  it('validates blank and oversized project model names before calling the API', async () => {
    const setProjectFeatureModel = vi.fn<UiApi['ai']['setProjectFeatureModel']>()
    renderBudget({
      getSettings: async () => settings,
      getProjectFeatureModels: async () => makeProjectFeatureModelList(),
      setProjectFeatureModel
    })
    await screen.findByRole('heading', { name: '项目模型覆盖' })
    const row = modelRow('生成项目模型')

    fireEvent.click(within(row).getByRole('button', { name: '保存' }))
    expect(within(row).getByText('请输入模型名称')).toBeInTheDocument()
    expect(setProjectFeatureModel).not.toHaveBeenCalled()

    fireEvent.change(within(row).getByLabelText('生成项目模型'), {
      target: { value: 'x'.repeat(101) }
    })
    fireEvent.click(within(row).getByRole('button', { name: '保存' }))
    expect(within(row).getByText('模型名称不能超过 100 字')).toBeInTheDocument()
    expect(within(row).queryByText('请输入模型名称')).not.toBeInTheDocument()
    expect(setProjectFeatureModel).not.toHaveBeenCalled()
  })

  it('shows save and clear API errors while keeping the typed value', async () => {
    const setProjectFeatureModel = vi.fn<UiApi['ai']['setProjectFeatureModel']>(async () => {
      throw new Error('项目模型保存失败原因')
    })
    renderBudget({
      getSettings: async () => settings,
      getProjectFeatureModels: async () => makeProjectFeatureModelList(),
      setProjectFeatureModel
    })
    await screen.findByRole('heading', { name: '项目模型覆盖' })
    const row = modelRow('生成项目模型')
    fireEvent.change(within(row).getByLabelText('生成项目模型'), {
      target: { value: 'project-gen' }
    })
    fireEvent.click(within(row).getByRole('button', { name: '保存' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('操作失败')
    expect(alert).toHaveTextContent('保存模型失败：项目模型保存失败原因')
    expect(within(row).getByLabelText('生成项目模型')).toHaveValue('project-gen')
    cleanup()

    const clearProjectModel = vi.fn<UiApi['ai']['setProjectFeatureModel']>(async () => {
      throw new Error('项目模型清除失败原因')
    })
    renderBudget({
      getSettings: async () => settings,
      getProjectFeatureModels: async () =>
        makeProjectFeatureModelList({ generation: { projectModel: 'project-gen' } }),
      setProjectFeatureModel: clearProjectModel
    })
    await screen.findByRole('heading', { name: '项目模型覆盖' })
    const clearRow = modelRow('生成项目模型')
    fireEvent.click(within(clearRow).getByRole('button', { name: '清除' }))
    const clearAlert = await screen.findByRole('alert')
    expect(clearAlert).toHaveTextContent('操作失败')
    expect(clearAlert).toHaveTextContent('清除模型失败：项目模型清除失败原因')
  })

  it('disables the row controls while saving and restores them afterwards', async () => {
    let resolveSave!: (value: ReturnType<typeof makeProjectFeatureModelList>) => void
    const pending = new Promise<ReturnType<typeof makeProjectFeatureModelList>>((resolve) => {
      resolveSave = resolve
    })
    const setProjectFeatureModel = vi.fn<UiApi['ai']['setProjectFeatureModel']>(async () => pending)
    renderBudget({
      getSettings: async () => settings,
      getProjectFeatureModels: async () => makeProjectFeatureModelList(),
      setProjectFeatureModel
    })
    await screen.findByRole('heading', { name: '项目模型覆盖' })
    const row = modelRow('生成项目模型')
    fireEvent.change(within(row).getByLabelText('生成项目模型'), {
      target: { value: 'project-gen' }
    })
    fireEvent.click(within(row).getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(within(row).getByRole('button', { name: '保存中…' })).toBeDisabled()
    )
    expect(within(row).getByRole('button', { name: '清除' })).toBeDisabled()
    expect(within(row).getByLabelText('生成项目模型')).toBeDisabled()
    const otherRow = modelRow('蓝图项目模型')
    expect(within(otherRow).getByRole('button', { name: '保存' })).toBeDisabled()

    resolveSave(makeProjectFeatureModelList({ generation: { projectModel: 'project-gen' } }))
    await waitFor(() =>
      expect(within(row).getByRole('button', { name: '保存' })).toBeEnabled()
    )
    expect(await screen.findByText('项目模型已保存')).toBeInTheDocument()
  })

  it('shows 未配置 when no override, global model, or provider default exists', async () => {
    renderBudget({
      getSettings: async () => makeSettingsView(),
      getProjectFeatureModels: async () => makeProjectFeatureModelList()
    })
    await screen.findByRole('heading', { name: '项目模型覆盖' })
    const row = modelRow('抽取项目模型')
    expect(within(row).getByText('全局模型：未设置')).toBeInTheDocument()
    expect(within(row).getByText('生效模型：未配置')).toBeInTheDocument()
    expect(within(row).queryByText('未配置价格档位')).not.toBeInTheDocument()
  })
})

describe('BudgetPage M26 project provider', () => {
  const settings = makeSettingsView({
    providers: [
      makeProviderView({
        id: 'p1',
        name: '服务一',
        defaultModel: 'model-p1',
        hasKey: true,
        keyMask: 'sk-…1111'
      }),
      makeProviderView({
        id: 'p2',
        name: '服务二',
        defaultModel: 'model-p2',
        hasKey: true,
        keyMask: 'sk-…2222'
      }),
      makeProviderView({
        id: 'p3',
        name: '已停服务',
        defaultModel: 'model-p3',
        enabled: false,
        hasKey: true,
        keyMask: 'sk-…3333'
      })
    ],
    defaultProviderId: 'p1'
  })

  it('loads and saves the project provider selection and clears back to the global default', async () => {
    let resolveSave!: (value: { projectProviderId: string | null; effectiveProviderId: string | null }) => void
    const pending = new Promise<{ projectProviderId: string | null; effectiveProviderId: string | null }>(
      (resolve) => {
        resolveSave = resolve
      }
    )
    const getProjectProvider = vi.fn<UiApi['ai']['getProjectProvider']>(async () => ({
      projectProviderId: null,
      effectiveProviderId: 'p1'
    }))
    const setProjectProvider = vi
      .fn<UiApi['ai']['setProjectProvider']>()
      .mockReturnValueOnce(pending)
      .mockImplementationOnce(async (input) => ({
        projectProviderId: input.providerId,
        effectiveProviderId: input.providerId ?? 'p1'
      }))
    renderBudget({ getSettings: async () => settings, getProjectProvider, setProjectProvider })

    expect(await screen.findByRole('heading', { name: '项目服务商' })).toBeInTheDocument()
    expect(getProjectProvider).toHaveBeenCalledTimes(1)
    const select = screen.getByLabelText('项目 AI 服务商')
    expect(select).toHaveValue('')
    expect(within(select).getByRole('option', { name: '跟随全局默认（服务一）' })).toBeInTheDocument()
    expect(within(select).getByRole('option', { name: '服务二' })).toBeInTheDocument()
    expect(within(select).getByRole('option', { name: '已停服务（已停用）' })).toBeInTheDocument()
    expect(screen.getByText('当前生效服务商：服务一')).toBeInTheDocument()

    fireEvent.change(select, { target: { value: 'p2' } })
    const saveButton = screen.getByRole('button', { name: '保存项目服务商' })
    fireEvent.click(saveButton)

    expect(setProjectProvider).toHaveBeenCalledWith({ providerId: 'p2' })
    expect(saveButton).toBeDisabled()
    expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled()
    expect(screen.getByLabelText('项目 AI 服务商')).toBeDisabled()

    resolveSave({ projectProviderId: 'p2', effectiveProviderId: 'p2' })
    expect(await screen.findByText('项目服务商已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('项目 AI 服务商')).toHaveValue('p2')
    expect(screen.getByLabelText('项目 AI 服务商')).toBeEnabled()
    expect(screen.getByText('当前生效服务商：服务二')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('项目 AI 服务商'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '保存项目服务商' }))
    await waitFor(() => expect(setProjectProvider).toHaveBeenLastCalledWith({ providerId: null }))
    expect(await screen.findByText('项目服务商已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('项目 AI 服务商')).toHaveValue('')
    expect(screen.getByText('当前生效服务商：服务一')).toBeInTheDocument()
  })

  it('shows a project provider save error and keeps the page usable', async () => {
    const setProjectProvider = vi.fn<UiApi['ai']['setProjectProvider']>(async () => {
      throw new UiError('NOT_FOUND', 'AI 服务商不存在')
    })
    renderBudget({
      getSettings: async () => settings,
      getProjectProvider: async () => ({ projectProviderId: 'p2', effectiveProviderId: 'p2' }),
      setProjectProvider
    })

    await screen.findByRole('heading', { name: '项目服务商' })
    const select = screen.getByLabelText('项目 AI 服务商')
    expect(select).toHaveValue('p2')
    expect(screen.getByText('当前生效服务商：服务二')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '保存项目服务商' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent('AI 服务商不存在')
    expect(screen.getByRole('button', { name: '保存项目服务商' })).toBeEnabled()
    expect(screen.getByLabelText('项目 AI 服务商')).toHaveValue('p2')
  })
})
