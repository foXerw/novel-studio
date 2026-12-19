import type {
  AiRoutingFeature,
  AiSettingsView,
  BudgetOverviewView,
  ModelPriceView,
  ProjectFeatureModelView,
  ProjectProviderView
} from '@novel-studio/core'
import { useEffect, useId, useState } from 'react'
import { BudgetActivityPanel } from '../components/BudgetActivityPanel'
import { AppShell } from '../components/AppShell'
import { Button } from '../components/Button'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { formatCurrency, formatEstimate } from '../lib/format'
import { USAGE_FEATURE_LABELS, formatTokens } from '../lib/usageLabels'

export interface BudgetPageProps {
  api: UiApi
  onBack: () => void
}

type BudgetState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready'
      overview: BudgetOverviewView
      featureModels: ProjectFeatureModelView[]
      settings: AiSettingsView
      prices: ModelPriceView[]
      projectProvider: ProjectProviderView
    }

type ProjectModelInputs = Partial<Record<AiRoutingFeature, string>>
type ProjectModelErrors = Partial<Record<AiRoutingFeature, string>>

interface ModelActionError {
  title: string
  message: string
}

function inputsFromProjectModels(rows: ProjectFeatureModelView[]): ProjectModelInputs {
  const inputs: ProjectModelInputs = {}
  for (const row of rows) {
    inputs[row.feature] = row.projectModel ?? ''
  }
  return inputs
}

const MAX_BUDGET_AMOUNT = 1_000_000_000
const MAX_TOKEN_LIMIT = 1_000_000_000
const BUDGET_INVALID_MESSAGE = '预算金额必须是 0 到 1000000000 之间的数字'
const TOKEN_LIMIT_INVALID_MESSAGE = 'Token 上限必须是 0 到 1000000000 之间的整数'

function parseBudgetInput(raw: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return { ok: true, value: null }
  }
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value < 0 || value > MAX_BUDGET_AMOUNT) {
    return { ok: false }
  }
  return { ok: true, value }
}

function parseTokenLimitInput(raw: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return { ok: true, value: null }
  }
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false }
  }
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value) || value > MAX_TOKEN_LIMIT) {
    return { ok: false }
  }
  return { ok: true, value }
}

function statusText(overview: BudgetOverviewView): string {
  if (!overview.overBudget && !overview.overTokenLimit) return '预算内'
  const parts: string[] = []
  if (overview.overBudget) parts.push('已超出预算')
  if (overview.overTokenLimit) parts.push('已超出 Token 上限')
  const base = parts.join('，')
  return overview.enforcement === 'block' ? `${base}，新的 AI 调用将被阻止` : base
}

/**
 * M11 cost and budget page for the active project: month-to-date estimated
 * spend, effective limit and over-budget status, per-feature cost rows, and
 * the project-specific monthly budget override (blank follows the global limit).
 */
export function BudgetPage({ api, onBack }: BudgetPageProps) {
  const baseId = useId()
  const overrideInputId = `${baseId}-override`
  const tokenOverrideInputId = `${baseId}-token-override`

  const [state, setState] = useState<BudgetState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [overrideInput, setOverrideInput] = useState('')
  const [tokenOverrideInput, setTokenOverrideInput] = useState('')
  const [overrideSaving, setOverrideSaving] = useState(false)
  const [overrideSuccess, setOverrideSuccess] = useState<string | null>(null)
  const [overrideError, setOverrideError] = useState<string | null>(null)

  const [modelInputs, setModelInputs] = useState<ProjectModelInputs>({})
  const [modelErrors, setModelErrors] = useState<ProjectModelErrors>({})
  const [pendingModelFeature, setPendingModelFeature] = useState<AiRoutingFeature | null>(null)
  const [modelSuccess, setModelSuccess] = useState<string | null>(null)
  const [modelActionError, setModelActionError] = useState<ModelActionError | null>(null)

  const [providerInput, setProviderInput] = useState('')
  const [providerSaving, setProviderSaving] = useState(false)
  const [providerSuccess, setProviderSuccess] = useState<string | null>(null)
  const [providerError, setProviderError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setState({ status: 'loading' })

    Promise.all([
      api.budget.getOverview(),
      api.ai.getProjectFeatureModels(),
      api.ai.getSettings(),
      api.cost.getPricing(),
      api.ai.getProjectProvider()
    ])
      .then(([overview, featureModels, settings, prices, projectProvider]) => {
        if (!active) return
        setState({ status: 'ready', overview, featureModels, settings, prices, projectProvider })
        setOverrideInput(
          overview.projectLimitOverride === null ? '' : String(overview.projectLimitOverride)
        )
        setTokenOverrideInput(
          overview.projectTokenLimitOverride === null
            ? ''
            : String(overview.projectTokenLimitOverride)
        )
        setModelInputs(inputsFromProjectModels(featureModels))
        setModelErrors({})
        setPendingModelFeature(null)
        setProviderInput(projectProvider.projectProviderId ?? '')
        setProviderSuccess(null)
        setProviderError(null)
        setProviderSaving(false)
      })
      .catch((error: unknown) => {
        if (!active) return
        setState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, attempt])

  const overview = state.status === 'ready' ? state.overview : null
  const featureModels = state.status === 'ready' ? state.featureModels : []
  const settings = state.status === 'ready' ? state.settings : null
  const prices = state.status === 'ready' ? state.prices : []
  const projectProvider = state.status === 'ready' ? state.projectProvider : null
  const defaultProvider =
    settings === null
      ? null
      : (settings.providers.find((item) => item.id === settings.defaultProviderId) ??
        settings.providers[0] ??
        null)
  const defaultModel = defaultProvider?.defaultModel ?? null
  const providerNameById = (id: string | null): string => {
    if (id === null) return '未配置'
    return settings?.providers.find((item) => item.id === id)?.name ?? id
  }
  const effectiveProviderName = providerNameById(projectProvider?.effectiveProviderId ?? null)
  const globalDefaultName = providerNameById(settings?.defaultProviderId ?? defaultProvider?.id ?? null)

  async function handleSaveProjectProvider() {
    if (providerSaving || state.status !== 'ready') return
    setProviderSuccess(null)
    setProviderError(null)
    setProviderSaving(true)
    try {
      const next = await api.ai.setProjectProvider({
        providerId: providerInput === '' ? null : providerInput
      })
      setState((current) =>
        current.status === 'ready' ? { ...current, projectProvider: next } : current
      )
      setProviderInput(next.projectProviderId ?? '')
      setProviderSuccess('项目服务商已保存')
    } catch (error) {
      setProviderError(errorMessage(error))
    } finally {
      setProviderSaving(false)
    }
  }

  async function handleSaveOverride() {
    if (overrideSaving || state.status !== 'ready') return
    setOverrideSuccess(null)
    setOverrideError(null)
    const parsed = parseBudgetInput(overrideInput)
    if (!parsed.ok) {
      setOverrideError(BUDGET_INVALID_MESSAGE)
      return
    }
    const parsedToken = parseTokenLimitInput(tokenOverrideInput)
    if (!parsedToken.ok) {
      setOverrideError(TOKEN_LIMIT_INVALID_MESSAGE)
      return
    }
    setOverrideSaving(true)
    try {
      const next = await api.budget.saveProject({
        monthlyLimit: parsed.value,
        monthlyTokenLimit: parsedToken.value
      })
      setState((current) =>
        current.status === 'ready' ? { ...current, overview: next } : current
      )
      setOverrideInput(
        next.projectLimitOverride === null ? '' : String(next.projectLimitOverride)
      )
      setTokenOverrideInput(
        next.projectTokenLimitOverride === null
          ? ''
          : String(next.projectTokenLimitOverride)
      )
      setOverrideSuccess('项目预算已保存')
    } catch (error) {
      setOverrideError(errorMessage(error))
    } finally {
      setOverrideSaving(false)
    }
  }

  function handleModelInputChange(feature: AiRoutingFeature, value: string) {
    setModelInputs((current) => ({ ...current, [feature]: value }))
    setModelErrors((current) => {
      if (current[feature] === undefined) return current
      const next = { ...current }
      delete next[feature]
      return next
    })
    setModelSuccess(null)
    setModelActionError(null)
  }

  function handleSaveProjectModel(feature: AiRoutingFeature) {
    if (state.status !== 'ready' || pendingModelFeature !== null) return

    const trimmed = (modelInputs[feature] ?? '').trim()
    let rowError: string | undefined
    if (trimmed.length === 0) {
      rowError = '请输入模型名称'
    } else if (trimmed.length > 100) {
      rowError = '模型名称不能超过 100 字'
    }
    if (rowError !== undefined) {
      setModelErrors((current) => ({ ...current, [feature]: rowError }))
      setModelSuccess(null)
      setModelActionError(null)
      return
    }

    setModelErrors((current) => {
      const next = { ...current }
      delete next[feature]
      return next
    })
    setModelSuccess(null)
    setModelActionError(null)
    setPendingModelFeature(feature)
    api.ai
      .setProjectFeatureModel({ feature, model: trimmed })
      .then((rows) => {
        setState((current) =>
          current.status === 'ready' ? { ...current, featureModels: rows } : current
        )
        setModelInputs(inputsFromProjectModels(rows))
        setModelSuccess('项目模型已保存')
      })
      .catch((error: unknown) => {
        setModelActionError({
          title: '操作失败',
          message: `保存模型失败：${errorMessage(error)}`
        })
      })
      .finally(() => {
        setPendingModelFeature(null)
      })
  }

  function handleClearProjectModel(feature: AiRoutingFeature) {
    if (state.status !== 'ready' || pendingModelFeature !== null) return

    setModelErrors((current) => {
      const next = { ...current }
      delete next[feature]
      return next
    })
    setModelSuccess(null)
    setModelActionError(null)
    setPendingModelFeature(feature)
    api.ai
      .setProjectFeatureModel({ feature, model: null })
      .then((rows) => {
        setState((current) =>
          current.status === 'ready' ? { ...current, featureModels: rows } : current
        )
        setModelInputs(inputsFromProjectModels(rows))
        setModelSuccess('已恢复全局/默认模型')
      })
      .catch((error: unknown) => {
        setModelActionError({
          title: '操作失败',
          message: `清除模型失败：${errorMessage(error)}`
        })
      })
      .finally(() => {
        setPendingModelFeature(null)
      })
  }

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="成本与预算"
          actions={
            <Button variant="ghost" onClick={onBack}>
              返回工作室
            </Button>
          }
        />
      }
      statusbar={<Statusbar>成本与预算 · 按月（UTC）估算花费</Statusbar>}
    >
      <div className="budget-page">
        <header className="import-head">
          <p className="eyebrow">成本</p>
          <h1 className="import-title">成本与预算</h1>
          <p className="import-subtitle">
            查看当前项目本月的 AI 估算花费与预算状态，并为项目单独设置月度预算。
          </p>
        </header>

        {state.status === 'loading' ? (
          <section className="budget-loading" aria-busy="true">
            <p role="status">正在载入成本与预算…</p>
          </section>
        ) : null}

        {state.status === 'error' ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-body">
              <strong>成本载入失败</strong>
              <p>{state.message}</p>
            </div>
            <Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : null}

        {overview !== null ? (
          <>
            <section className="import-card" aria-label="月度概览">
              <div className="backup-section-head">
                <h2 className="import-section-title">本月概览</h2>
                <p className="budget-month">本月（{overview.month}）</p>
              </div>

              <div className="budget-stats">
                <p className="budget-stat">
                  项目本月已计价估算 {overview.byFeature.length || overview.projectSpent
                    ? formatEstimate(overview.projectSpent, overview.unpricedCalls) : '暂无已计价支出'}
                </p>
                <p className="budget-stat">
                  有效预算{' '}
                  {overview.effectiveLimit === null
                    ? '未设置预算'
                    : formatCurrency(overview.effectiveLimit)}
                </p>
                <p className="budget-stat">
                  全书库本月已计价估算 {overview.globalSpent ? formatEstimate(overview.globalSpent) : '暂无已计价支出'}
                </p>
                <p className="budget-stat">{`本月 Token 使用 ${formatTokens(overview.tokensUsed)}`}</p>
                <p className="budget-stat">
                  有效 Token 上限{' '}
                  {overview.effectiveTokenLimit === null
                    ? '未设置 Token 上限'
                    : formatTokens(overview.effectiveTokenLimit)}
                </p>
                <p className="budget-stat">
                  超预算处理：{overview.enforcement === 'block' ? '阻断模式' : '提醒模式'}
                </p>
              </div>

              <p
                className={`budget-status${
                  overview.overBudget || overview.overTokenLimit
                    ? ' budget-status-over'
                    : ' budget-status-ok'
                }`}
                role="status"
              >
                {statusText(overview)}
              </p>

              {overview.unpricedCalls > 0 ? (
                <p className="import-hint-text">
                  有 {overview.unpricedCalls} 次调用未设置模型价格，未计入花费估算。
                </p>
              ) : null}
            </section>

            <BudgetActivityPanel api={api} scope="project" />

            <section className="import-card" aria-label="按功能花费">
              <div className="backup-section-head">
                <h2 className="import-section-title">按功能花费</h2>
              </div>
              {overview.byFeature.length === 0 ? (
                <p className="editor-hint">本月还没有 AI 用量记录。</p>
              ) : (
                <ul className="budget-feature-list">
                  {overview.byFeature.map((row) => (
                    <li key={row.feature} className="budget-feature-row">
                      <span className="budget-feature-label">
                        {USAGE_FEATURE_LABELS[row.feature]}
                      </span>
                      <span className="budget-feature-tokens">
                        输入 {formatTokens(row.inputTokens)} · 输出 {formatTokens(row.outputTokens)} ·
                        缓存 {formatTokens(row.cachedTokens)} tokens
                      </span>
                      <span className="budget-feature-cost">
                        {formatEstimate(row.costEstimate, row.unpricedCalls)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="import-card" aria-label="项目预算">
              <div className="backup-section-head">
                <h2 className="import-section-title">项目预算</h2>
                <p className="import-hint-text">
                  {overview.globalMonthlyLimit === null
                    ? '当前项目默认预算未设置限制。 项目预算留空时跟随项目默认预算。'
                    : `当前项目默认预算为每月 ${formatCurrency(
                        overview.globalMonthlyLimit
                      )}。 项目预算留空时跟随项目默认预算。`}
                </p>
                <p className="import-hint-text">
                  {overview.globalMonthlyTokenLimit === null
                    ? '当前项目默认 Token 上限未设置，项目 Token 上限留空时跟随默认值。'
                    : `当前项目默认 Token 上限为每月 ${formatTokens(
                        overview.globalMonthlyTokenLimit
                      )} tokens，项目 Token 上限留空时跟随默认值。`}
                </p>
              </div>

              {overrideSuccess !== null ? (
                <p className="backup-success" role="status">
                  {overrideSuccess}
                </p>
              ) : null}
              {overrideError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>保存失败</strong>
                    <p>{overrideError}</p>
                  </div>
                </div>
              ) : null}

              <div className="import-field">
                <label className="import-label" htmlFor={overrideInputId}>
                  项目月度预算（元）
                </label>
                <div className="import-path-row">
                  <input
                    id={overrideInputId}
                    className="import-input budget-override-input"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="留空跟随项目默认预算"
                    value={overrideInput}
                    disabled={overrideSaving}
                    onChange={(event) => {
                      setOverrideInput(event.target.value)
                      setOverrideSuccess(null)
                      setOverrideError(null)
                    }}
                  />
                </div>
              </div>
              <div className="import-field">
                <label className="import-label" htmlFor={tokenOverrideInputId}>
                  项目月度 Token 上限（tokens）
                </label>
                <div className="import-path-row">
                  <input
                    id={tokenOverrideInputId}
                    className="import-input budget-override-input"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="留空跟随项目默认上限"
                    value={tokenOverrideInput}
                    disabled={overrideSaving}
                    onChange={(event) => {
                      setTokenOverrideInput(event.target.value)
                      setOverrideSuccess(null)
                      setOverrideError(null)
                    }}
                  />
                  <Button
                    onClick={() => {
                      void handleSaveOverride()
                    }}
                    disabled={overrideSaving}
                  >
                    {overrideSaving ? '保存中…' : '保存项目预算'}
                  </Button>
                </div>
                <p className="import-hint-text">模型价格与项目默认预算可在书库“设置”中修改。</p>
              </div>
            </section>

            <section className="import-card" aria-labelledby={`${baseId}-project-provider-title`}>
              <div className="backup-section-head">
                <h2 id={`${baseId}-project-provider-title`} className="import-section-title">
                  项目服务商
                </h2>
                <p className="import-hint-text">
                  为当前项目指定 AI 服务商；留空跟随全局默认服务商。模型覆盖（全局与项目模型覆盖）仍优先生效。
                </p>
              </div>
              <div className="import-field">
                <label className="import-label" htmlFor={`${baseId}-project-provider`}>
                  项目 AI 服务商
                </label>
                <div className="import-path-row">
                  <select
                    id={`${baseId}-project-provider`}
                    className="settings-select"
                    value={providerInput}
                    disabled={providerSaving}
                    onChange={(event) => {
                      setProviderInput(event.target.value)
                      setProviderSuccess(null)
                      setProviderError(null)
                    }}
                  >
                    <option value="">{`跟随全局默认（${globalDefaultName}）`}</option>
                    {(settings?.providers ?? []).map((item) => (
                      <option key={item.id} value={item.id}>
                        {`${item.name}${item.enabled ? '' : '（已停用）'}${item.hasKey ? '' : '（未配置 Key）'}`}
                      </option>
                    ))}
                  </select>
                  <Button
                    onClick={() => {
                      void handleSaveProjectProvider()
                    }}
                    disabled={providerSaving}
                  >
                    {providerSaving ? '保存中…' : '保存项目服务商'}
                  </Button>
                </div>
                <p className="import-hint-text">{`当前生效服务商：${effectiveProviderName}`}</p>
                {providerSuccess !== null ? (
                  <p className="backup-success" role="status">
                    {providerSuccess}
                  </p>
                ) : null}
                {providerError !== null ? (
                  <div className="alert alert-danger" role="alert">
                    <div className="alert-body">
                      <strong>保存失败</strong>
                      <p>{providerError}</p>
                    </div>
                  </div>
                ) : null}
              </div>
            </section>

            <section className="import-card" aria-labelledby={`${baseId}-project-models-title`}>
              <div className="backup-section-head">
                <h2
                  id={`${baseId}-project-models-title`}
                  className="import-section-title"
                >
                  项目模型覆盖
                </h2>
                <p className="import-hint-text">
                  项目覆盖优先于全局按功能覆盖与服务商默认模型；清除后回退到全局/默认模型。
                </p>
              </div>

              {modelSuccess !== null ? (
                <p className="backup-success" role="status">
                  {modelSuccess}
                </p>
              ) : null}
              {modelActionError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>{modelActionError.title}</strong>
                    <p>{modelActionError.message}</p>
                  </div>
                </div>
              ) : null}

              <ul className="settings-list">
                {featureModels.map((row) => {
                  const label = USAGE_FEATURE_LABELS[row.feature]
                  const inputId = `${baseId}-project-model-${row.feature}`
                  const effective = row.projectModel ?? row.globalModel ?? defaultModel
                  const price =
                    effective === null
                      ? null
                      : (prices.find((candidate) => candidate.model === effective) ?? null)
                  const rowBusy = pendingModelFeature !== null
                  const isPending = pendingModelFeature === row.feature
                  const rowError = modelErrors[row.feature]
                  return (
                    <li key={row.feature} className="settings-list-item">
                      <div className="settings-list-main">
                        <div className="settings-list-title">
                          <strong>{label}</strong>
                        </div>
                        <p className="settings-list-meta">
                          全局模型：{row.globalModel ?? '未设置'}
                        </p>
                        <p className="settings-list-meta">生效模型：{effective ?? '未配置'}</p>
                        {effective !== null ? (
                          <p className="settings-list-meta">
                            {price === null
                              ? '未配置价格档位'
                              : `输入 ¥${price.inputPerMillion} / 百万 · 输出 ¥${price.outputPerMillion} / 百万${
                                  price.cachedInputPerMillion !== null
                                    ? ` · 缓存输入 ¥${price.cachedInputPerMillion} / 百万`
                                    : ''
                                }`}
                          </p>
                        ) : null}
                      </div>
                      <div className="settings-feature-form">
                        <label className="settings-label" htmlFor={inputId}>
                          {label}项目模型
                        </label>
                        <div className="settings-feature-row">
                          <input
                            id={inputId}
                            className="settings-input"
                            placeholder="留空跟随全局/默认模型"
                            autoComplete="off"
                            spellCheck={false}
                            value={modelInputs[row.feature] ?? ''}
                            disabled={rowBusy}
                            aria-invalid={rowError ? true : undefined}
                            onChange={(event) =>
                              handleModelInputChange(row.feature, event.target.value)
                            }
                          />
                          <Button
                            size="sm"
                            onClick={() => handleSaveProjectModel(row.feature)}
                            disabled={rowBusy}
                          >
                            {isPending ? '保存中…' : '保存'}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleClearProjectModel(row.feature)}
                            disabled={rowBusy || row.projectModel === null}
                          >
                            清除
                          </Button>
                        </div>
                        {rowError ? <p className="settings-field-error">{rowError}</p> : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          </>
        ) : null}
      </div>
    </AppShell>
  )
}
