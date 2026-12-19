import {
  newId,
  type AiConnectionTestResult,
  type AiFeatureModelView,
  type AiProtocol,
  type AiProviderView,
  type AiRetryPolicyView,
  type AiSettingsInput,
  type AiSettingsView,
  type BudgetEnforcement,
  type L1ContextBudgetView,
  type GlobalBudgetView,
  type ModelPriceView
} from '@novel-studio/core'
import { useEffect, useId, useState } from 'react'
import {
  AiProviderForm,
  type AiProviderFormErrors,
  type AiProviderFormPatch,
  type AiProviderFormValues
} from '../components/AiProviderForm'
import { BudgetActivityPanel } from '../components/BudgetActivityPanel'
import { AppShell } from '../components/AppShell'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { USAGE_FEATURE_LABELS } from '../lib/usageLabels'

export interface SettingsPageProps {
  api: UiApi
  onBack: () => void
}

type SettingsLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready'
      settings: AiSettingsView
      prices: ModelPriceView[]
      globalBudget: GlobalBudgetView
      featureModels: AiFeatureModelView[]
      retryPolicy: AiRetryPolicyView
      l1ContextBudget: L1ContextBudgetView
    }

type ReadyLoad = Extract<SettingsLoad, { status: 'ready' }>

interface ActionError {
  title: string
  message: string
}

interface PriceFormValues {
  model: string
  input: string
  output: string
  cached: string
}

interface PriceFormErrors {
  model?: string
  input?: string
  output?: string
  cached?: string
}

type ProviderActionKind = 'default' | 'toggle' | 'delete'

const MAX_MODEL_PRICE = 1_000_000
const MAX_BUDGET_AMOUNT = 1_000_000_000
const PRICE_INVALID_MESSAGE = '价格无效：请输入 0 到 1000000 之间的数字'
const BUDGET_INVALID_MESSAGE = '预算金额必须是 0 到 1000000000 之间的数字'
const MAX_TOKEN_LIMIT = 1_000_000_000
const TOKEN_LIMIT_INVALID_MESSAGE = 'Token 上限必须是 0 到 1000000000 之间的整数'
const RETRY_INPUT_INVALID_MESSAGE = '请输入 0 到 5 之间的整数'
const L1_BUDGET_INVALID_MESSAGE = 'L1 上下文预算必须是 1000 到 100000 之间的整数'
const L1_BUDGET_MIN = 1000
const L1_BUDGET_MAX = 100_000
const PROTOCOL_LABELS: Record<AiProtocol, string> = {
  openai_compatible: 'OpenAI 兼容',
  anthropic: 'Anthropic'
}

function createDefaultForm(): AiProviderFormValues {
  return {
    id: newId(),
    name: '默认服务',
    protocol: 'openai_compatible',
    baseUrl: '',
    apiKey: '',
    defaultModel: ''
  }
}

function createPriceForm(): PriceFormValues {
  return { model: '', input: '', output: '', cached: '' }
}

type FeatureModelInputs = Partial<Record<AiFeatureModelView['feature'], string>>
type FeatureModelErrors = Partial<Record<AiFeatureModelView['feature'], string>>

function inputsFromFeatureModels(rows: AiFeatureModelView[]): FeatureModelInputs {
  const inputs: FeatureModelInputs = {}
  for (const row of rows) {
    inputs[row.feature] = row.model ?? ''
  }
  return inputs
}

function formFromProvider(provider: AiProviderView): AiProviderFormValues {
  return {
    id: provider.id,
    name: provider.name,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    apiKey: '',
    defaultModel: provider.defaultModel
  }
}

function pickProvider(settings: AiSettingsView): AiProviderView | null {
  return (
    settings.providers.find((provider) => provider.id === settings.defaultProviderId) ??
    settings.providers[0] ??
    null
  )
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function validateForm(values: AiProviderFormValues, hasKey: boolean): AiProviderFormErrors {
  const errors: AiProviderFormErrors = {}

  if (values.name.trim().length === 0) {
    errors.name = '请输入服务商名称'
  }

  const baseUrl = values.baseUrl.trim()
  if (baseUrl.length === 0) {
    errors.baseUrl = '请输入 Base URL'
  } else if (!isHttpUrl(baseUrl)) {
    errors.baseUrl = 'Base URL 必须是有效的 http 或 https 地址'
  }

  if (values.apiKey.trim().length === 0) {
    errors.apiKey = hasKey ? '更改配置需要重新输入 API Key' : '请输入 API Key'
  }

  if (values.defaultModel.trim().length === 0) {
    errors.defaultModel = '请输入默认模型'
  }

  return errors
}

/** Parses a non-negative number bounded by `max`; blank or invalid returns null. */
function parseBoundedNumber(raw: string, max: number): number | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return null
  }
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value < 0 || value > max) {
    return null
  }
  return value
}

/** Parses an optional integer token limit in [0, MAX_TOKEN_LIMIT]. */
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

/**
 * Global AI settings: provider list + editor, model price tiers (CNY per
 * million tokens), and the global monthly budget. Reads only masked provider
 * views and requires a freshly typed key whenever a provider already has one,
 * because the main process never returns stored plaintext keys.
 */
export function SettingsPage({ api, onBack }: SettingsPageProps) {
  const baseId = useId()
  const [load, setLoad] = useState<SettingsLoad>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [form, setForm] = useState<AiProviderFormValues>(createDefaultForm)
  const [errors, setErrors] = useState<AiProviderFormErrors>({})
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [confirmingClear, setConfirmingClear] = useState(false)
  const [success, setSuccess] = useState<string | null>(null)
  const [actionError, setActionError] = useState<ActionError | null>(null)
  const [testResult, setTestResult] = useState<AiConnectionTestResult | null>(null)

  const [pendingProviderAction, setPendingProviderAction] = useState<{
    id: string
    kind: ProviderActionKind
  } | null>(null)
  const [confirmDeleteProviderId, setConfirmDeleteProviderId] = useState<string | null>(null)

  const [featureModelInputs, setFeatureModelInputs] = useState<FeatureModelInputs>({})
  const [featureModelErrors, setFeatureModelErrors] = useState<FeatureModelErrors>({})
  const [pendingFeatureModel, setPendingFeatureModel] = useState<
    AiFeatureModelView['feature'] | null
  >(null)

  const [priceForm, setPriceForm] = useState<PriceFormValues>(createPriceForm)
  const [priceErrors, setPriceErrors] = useState<PriceFormErrors>({})
  const [priceSaving, setPriceSaving] = useState(false)
  const [pendingPriceDelete, setPendingPriceDelete] = useState<string | null>(null)
  const [confirmDeletePriceModel, setConfirmDeletePriceModel] = useState<string | null>(null)

  const [libraryLimit, setLibraryLimit] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [globalLimitInput, setGlobalLimitInput] = useState('')
  const [globalTokenLimitInput, setGlobalTokenLimitInput] = useState('')
  const [globalEnforcement, setGlobalEnforcement] = useState<BudgetEnforcement>('warn')
  const [globalSaving, setGlobalSaving] = useState(false)

  const [retryInput, setRetryInput] = useState('')
  const [retrySaving, setRetrySaving] = useState(false)

  const [l1BudgetInput, setL1BudgetInput] = useState('')
  const [l1BudgetSaving, setL1BudgetSaving] = useState(false)

  useEffect(() => {
    let active = true
    setLoad({ status: 'loading' })

    Promise.all([
      api.ai.getSettings(),
      api.cost.getPricing(),
      api.budget.getGlobal(),
      api.ai.getFeatureModels(),
      api.ai.getRetryPolicy(),
      api.ai.getL1ContextBudget()
    ])
      .then(([settings, prices, globalBudget, featureModels, retryPolicy, l1ContextBudget]) => {
        if (!active) return
        const picked = pickProvider(settings)
        setForm(picked ? formFromProvider(picked) : createDefaultForm())
        setErrors({})
        setSuccess(null)
        setActionError(null)
        setTestResult(null)
        setConfirmingClear(false)
        setConfirmDeleteProviderId(null)
        setFeatureModelInputs(inputsFromFeatureModels(featureModels))
        setFeatureModelErrors({})
        setPendingFeatureModel(null)
        setPriceForm(createPriceForm())
        setPriceErrors({})
        setConfirmDeletePriceModel(null)
        setLibraryLimit(String(globalBudget.libraryMonthlyLimit ?? ''))
        setGlobalLimitInput(
          globalBudget.monthlyLimit === null ? '' : String(globalBudget.monthlyLimit)
        )
        setGlobalTokenLimitInput(
          globalBudget.monthlyTokenLimit === null ? '' : String(globalBudget.monthlyTokenLimit)
        )
        setGlobalEnforcement(globalBudget.enforcement)
        setRetryInput(String(retryPolicy.maxRetries))
        setL1BudgetInput(String(l1ContextBudget.budgetTokens))
        setLoad({
          status: 'ready',
          settings,
          prices,
          globalBudget,
          featureModels,
          retryPolicy,
          l1ContextBudget
        })
      })
      .catch((error: unknown) => {
        if (!active) return
        setLoad({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, attempt])

  const settings = load.status === 'ready' ? load.settings : null
  const prices = load.status === 'ready' ? load.prices : []
  const featureModels = load.status === 'ready' ? load.featureModels : []
  const provider = settings?.providers.find((item) => item.id === form.id) ?? null
  const hasKey = provider?.hasKey ?? false
  const hasSavedProvider = provider !== null
  const saveDisabled = saving || (hasKey && form.apiKey.trim().length === 0)
  const testDisabled = testing || provider === null || !provider.hasKey
  const clearDisabled = clearing || provider === null || !provider.hasKey || confirmingClear
  const providerBusy = pendingProviderAction !== null
  const priceBusy = priceSaving || pendingPriceDelete !== null

  function updateReady(updater: (current: ReadyLoad) => ReadyLoad) {
    setLoad((current) => (current.status === 'ready' ? updater(current) : current))
  }

  function handleChange(patch: AiProviderFormPatch) {
    setForm((current) => ({ ...current, ...patch }))
    setSuccess(null)
    setActionError(null)
    setErrors((current) => {
      const fields = Object.keys(patch) as Array<keyof AiProviderFormPatch>
      if (!fields.some((field) => current[field])) {
        return current
      }
      const next = { ...current }
      for (const field of fields) {
        delete next[field]
      }
      return next
    })
  }

  function handleSubmit() {
    if (load.status !== 'ready' || saving) return

    const nextErrors = validateForm(form, hasKey)
    setErrors(nextErrors)
    setSuccess(null)
    setActionError(null)

    if (Object.keys(nextErrors).length > 0) {
      return
    }

    const input: AiSettingsInput = {
      provider: {
        id: form.id,
        name: form.name.trim(),
        protocol: form.protocol,
        baseUrl: form.baseUrl.trim(),
        apiKey: form.apiKey.trim(),
        defaultModel: form.defaultModel.trim()
      },
      // Keep an existing default; only a brand-new configuration claims it.
      defaultProviderId: load.settings.defaultProviderId ?? form.id
    }

    setSaving(true)
    api.ai
      .saveSettings(input)
      .then((nextSettings) => {
        updateReady((current) => ({ ...current, settings: nextSettings }))
        setForm((current) => ({ ...current, apiKey: '' }))
        setErrors({})
        setTestResult(null)
        setConfirmingClear(false)
        setSuccess('AI 服务已保存')
      })
      .catch((error: unknown) => {
        setActionError({ title: '操作失败', message: `保存失败：${errorMessage(error)}` })
      })
      .finally(() => {
        setSaving(false)
      })
  }

  function handleTest(mode?: 'generation' | 'structured') {
    if (provider === null || !provider.hasKey || testing) return

    setTesting(true)
    setTestResult(null)
    setSuccess(null)
    setActionError(null)

    api.ai
      .testConnection({ providerId: provider.id, ...(mode ? { mode } : {}) })
      .then((result) => {
        setTestResult(result)
      })
      .catch((error: unknown) => {
        setTestResult({ ok: false, message: `连接测试失败：${errorMessage(error)}` })
      })
      .finally(() => {
        setTesting(false)
        if (mode) setRefresh(value => value + 1)
      })
  }

  function handleRequestClear() {
    if (provider === null || !provider.hasKey) return
    setConfirmingClear(true)
    setSuccess(null)
    setActionError(null)
  }

  function handleCancelClear() {
    if (clearing) return
    setConfirmingClear(false)
  }

  function handleConfirmClear() {
    if (provider === null || !provider.hasKey || clearing) return

    setClearing(true)
    setSuccess(null)
    setActionError(null)

    api.ai
      .clearKey({ providerId: provider.id })
      .then((nextSettings) => {
        updateReady((current) => ({ ...current, settings: nextSettings }))
        setForm((current) => ({ ...current, apiKey: '' }))
        setErrors({})
        setTestResult(null)
        setConfirmingClear(false)
        setSuccess('API Key 已清除')
      })
      .catch((error: unknown) => {
        setActionError({ title: '操作失败', message: `清除密钥失败：${errorMessage(error)}` })
      })
      .finally(() => {
        setClearing(false)
      })
  }

  function handleEditProvider(target: AiProviderView) {
    if (providerBusy) return
    setForm(formFromProvider(target))
    setErrors({})
    setSuccess(null)
    setActionError(null)
    setTestResult(null)
    setConfirmingClear(false)
    setConfirmDeleteProviderId(null)
  }

  function handleNewProvider() {
    if (providerBusy) return
    setForm(createDefaultForm())
    setErrors({})
    setSuccess(null)
    setActionError(null)
    setTestResult(null)
    setConfirmingClear(false)
    setConfirmDeleteProviderId(null)
  }

  function handleSetDefault(target: AiProviderView) {
    if (load.status !== 'ready' || providerBusy) return
    setSuccess(null)
    setActionError(null)
    setConfirmDeleteProviderId(null)
    setPendingProviderAction({ id: target.id, kind: 'default' })
    api.ai
      .setDefaultProvider({ providerId: target.id })
      .then((nextSettings) => {
        updateReady((current) => ({ ...current, settings: nextSettings }))
        setSuccess('已设为默认')
      })
      .catch((error: unknown) => {
        setActionError({ title: '操作失败', message: `设为默认失败：${errorMessage(error)}` })
      })
      .finally(() => {
        setPendingProviderAction(null)
      })
  }

  function handleToggleProvider(target: AiProviderView) {
    if (load.status !== 'ready' || providerBusy) return
    const enabled = !target.enabled
    setSuccess(null)
    setActionError(null)
    setConfirmDeleteProviderId(null)
    setPendingProviderAction({ id: target.id, kind: 'toggle' })
    api.ai
      .setProviderEnabled({ providerId: target.id, enabled })
      .then((nextSettings) => {
        updateReady((current) => ({ ...current, settings: nextSettings }))
        setSuccess(enabled ? '已启用服务商' : '已停用服务商')
      })
      .catch((error: unknown) => {
        setActionError({ title: '操作失败', message: `更新失败：${errorMessage(error)}` })
      })
      .finally(() => {
        setPendingProviderAction(null)
      })
  }

  function handleRequestDeleteProvider(providerId: string) {
    if (providerBusy) return
    setConfirmDeleteProviderId(providerId)
    setConfirmDeletePriceModel(null)
    setSuccess(null)
    setActionError(null)
  }

  function handleCancelDeleteProvider() {
    if (pendingProviderAction?.kind === 'delete') return
    setConfirmDeleteProviderId(null)
  }

  function handleConfirmDeleteProvider(providerId: string) {
    if (providerBusy) return
    setSuccess(null)
    setActionError(null)
    setPendingProviderAction({ id: providerId, kind: 'delete' })
    api.ai
      .deleteProvider({ providerId })
      .then((nextSettings) => {
        updateReady((current) => ({ ...current, settings: nextSettings }))
        setConfirmDeleteProviderId(null)
        setTestResult(null)
        setConfirmingClear(false)
        if (form.id === providerId) {
          const nextProvider = pickProvider(nextSettings)
          setForm(nextProvider ? formFromProvider(nextProvider) : createDefaultForm())
          setErrors({})
        }
        setSuccess('已删除服务商')
      })
      .catch((error: unknown) => {
        setActionError({ title: '操作失败', message: `删除失败：${errorMessage(error)}` })
      })
      .finally(() => {
        setPendingProviderAction(null)
      })
  }

  function handleFeatureModelInputChange(feature: AiFeatureModelView['feature'], value: string) {
    setFeatureModelInputs((current) => ({ ...current, [feature]: value }))
    setFeatureModelErrors((current) => {
      if (current[feature] === undefined) return current
      const next = { ...current }
      delete next[feature]
      return next
    })
    setSuccess(null)
    setActionError(null)
  }

  function handleSaveFeatureModel(feature: AiFeatureModelView['feature']) {
    if (load.status !== 'ready' || pendingFeatureModel !== null) return

    const trimmed = (featureModelInputs[feature] ?? '').trim()
    let error: string | undefined
    if (trimmed.length === 0) {
      error = '请输入模型名称'
    } else if (trimmed.length > 100) {
      error = '模型名称不能超过 100 字'
    }
    if (error !== undefined) {
      setFeatureModelErrors((current) => ({ ...current, [feature]: error }))
      setSuccess(null)
      setActionError(null)
      return
    }

    setFeatureModelErrors((current) => {
      const next = { ...current }
      delete next[feature]
      return next
    })
    setSuccess(null)
    setActionError(null)
    setPendingFeatureModel(feature)
    api.ai
      .setFeatureModel({ feature, model: trimmed })
      .then((nextModels) => {
        updateReady((current) => ({ ...current, featureModels: nextModels }))
        setFeatureModelInputs(inputsFromFeatureModels(nextModels))
        setSuccess('功能模型已保存')
      })
      .catch((caught: unknown) => {
        setActionError({ title: '操作失败', message: `保存模型失败：${errorMessage(caught)}` })
      })
      .finally(() => {
        setPendingFeatureModel(null)
      })
  }

  function handleClearFeatureModel(feature: AiFeatureModelView['feature']) {
    if (load.status !== 'ready' || pendingFeatureModel !== null) return

    setFeatureModelErrors((current) => {
      const next = { ...current }
      delete next[feature]
      return next
    })
    setSuccess(null)
    setActionError(null)
    setPendingFeatureModel(feature)
    api.ai
      .setFeatureModel({ feature, model: null })
      .then((nextModels) => {
        updateReady((current) => ({ ...current, featureModels: nextModels }))
        setFeatureModelInputs(inputsFromFeatureModels(nextModels))
        setSuccess('已恢复默认模型')
      })
      .catch((caught: unknown) => {
        setActionError({ title: '操作失败', message: `清除模型失败：${errorMessage(caught)}` })
      })
      .finally(() => {
        setPendingFeatureModel(null)
      })
  }

  function handlePriceFieldChange(field: keyof PriceFormValues, value: string) {
    setPriceForm((current) => ({ ...current, [field]: value }))
    setSuccess(null)
    setActionError(null)
    setPriceErrors((current) => {
      if (current[field] === undefined) return current
      const next = { ...current }
      delete next[field]
      return next
    })
  }

  function handleEditPrice(price: ModelPriceView) {
    if (priceBusy) return
    setPriceForm({
      model: price.model,
      input: String(price.inputPerMillion),
      output: String(price.outputPerMillion),
      cached: price.cachedInputPerMillion === null ? '' : String(price.cachedInputPerMillion)
    })
    setPriceErrors({})
    setConfirmDeletePriceModel(null)
    setConfirmDeleteProviderId(null)
    setSuccess(null)
    setActionError(null)
  }

  function handleSubmitPrice() {
    if (load.status !== 'ready' || priceBusy) return

    const model = priceForm.model.trim()
    const nextErrors: PriceFormErrors = {}
    if (model.length === 0) {
      nextErrors.model = '请输入模型名称'
    } else if (model.length > 100) {
      nextErrors.model = '模型名称不能超过 100 字'
    }
    const input = parseBoundedNumber(priceForm.input, MAX_MODEL_PRICE)
    const output = parseBoundedNumber(priceForm.output, MAX_MODEL_PRICE)
    const cachedRaw = priceForm.cached.trim()
    const cached = cachedRaw.length === 0 ? null : parseBoundedNumber(cachedRaw, MAX_MODEL_PRICE)
    if (input === null) nextErrors.input = PRICE_INVALID_MESSAGE
    if (output === null) nextErrors.output = PRICE_INVALID_MESSAGE
    if (cachedRaw.length > 0 && cached === null) nextErrors.cached = PRICE_INVALID_MESSAGE

    setPriceErrors(nextErrors)
    setSuccess(null)
    setActionError(null)
    if (Object.keys(nextErrors).length > 0 || input === null || output === null) return

    setPriceSaving(true)
    api.cost
      .savePrice({
        model,
        inputPerMillion: input,
        outputPerMillion: output,
        cachedInputPerMillion: cached
      })
      .then((nextPrices) => {
        updateReady((current) => ({ ...current, prices: nextPrices }))
        setPriceForm(createPriceForm())
        setPriceErrors({})
        setSuccess('价格已保存')
      })
      .catch((error: unknown) => {
        setActionError({ title: '保存价格失败', message: errorMessage(error) })
      })
      .finally(() => {
        setPriceSaving(false)
      })
  }

  function handleRequestDeletePrice(model: string) {
    if (priceBusy) return
    setConfirmDeletePriceModel(model)
    setConfirmDeleteProviderId(null)
    setSuccess(null)
    setActionError(null)
  }

  function handleCancelDeletePrice() {
    if (pendingPriceDelete !== null) return
    setConfirmDeletePriceModel(null)
  }

  function handleConfirmDeletePrice(model: string) {
    if (priceBusy) return
    setSuccess(null)
    setActionError(null)
    setPendingPriceDelete(model)
    api.cost
      .deletePrice({ model })
      .then((nextPrices) => {
        updateReady((current) => ({ ...current, prices: nextPrices }))
        setConfirmDeletePriceModel(null)
        if (priceForm.model.trim() === model) {
          setPriceForm(createPriceForm())
          setPriceErrors({})
        }
        setSuccess('价格已删除')
      })
      .catch((error: unknown) => {
        setActionError({ title: '删除价格失败', message: errorMessage(error) })
      })
      .finally(() => {
        setPendingPriceDelete(null)
      })
  }

  function handleSaveGlobalBudget() {
    if (load.status !== 'ready' || globalSaving) return

    let monthlyLimit: number | null = null
    if (globalLimitInput.trim().length > 0) {
      const parsed = parseBoundedNumber(globalLimitInput, MAX_BUDGET_AMOUNT)
      if (parsed === null) {
        setSuccess(null)
        setActionError({ title: '保存失败', message: BUDGET_INVALID_MESSAGE })
        return
      }
      monthlyLimit = parsed
    }

    const libraryMonthlyLimit = libraryLimit.trim() ? parseBoundedNumber(libraryLimit, MAX_BUDGET_AMOUNT) : null
    if (libraryLimit.trim() && libraryMonthlyLimit === null) {
      setSuccess(null)
      setActionError({ title: '保存失败', message: BUDGET_INVALID_MESSAGE })
      return
    }
    const parsedToken = parseTokenLimitInput(globalTokenLimitInput)
    if (!parsedToken.ok) {
      setSuccess(null)
      setActionError({ title: '保存失败', message: TOKEN_LIMIT_INVALID_MESSAGE })
      return
    }

    setSuccess(null)
    setActionError(null)
    setGlobalSaving(true)
    api.budget
      .setGlobal({
        ...(libraryMonthlyLimit !== null || load.globalBudget.libraryMonthlyLimit != null
          ? { libraryMonthlyLimit } : {}),
        monthlyLimit,
        monthlyTokenLimit: parsedToken.value,
        enforcement: globalEnforcement
      })
      .then((nextBudget) => {
        updateReady((current) => ({ ...current, globalBudget: nextBudget }))
        setLibraryLimit(String(nextBudget.libraryMonthlyLimit ?? ''))
        setRefresh(value => value + 1)
        setGlobalLimitInput(nextBudget.monthlyLimit === null ? '' : String(nextBudget.monthlyLimit))
        setGlobalTokenLimitInput(
          nextBudget.monthlyTokenLimit === null ? '' : String(nextBudget.monthlyTokenLimit)
        )
        setGlobalEnforcement(nextBudget.enforcement)
        setSuccess('全书库上限与项目默认预算已保存')
      })
      .catch((error: unknown) => {
        setActionError({ title: '保存失败', message: errorMessage(error) })
      })
      .finally(() => {
        setGlobalSaving(false)
      })
  }

  function handleSaveRetryPolicy() {
    if (load.status !== 'ready' || retrySaving) return
    const trimmed = retryInput.trim()
    if (!/^\d+$/.test(trimmed)) {
      setSuccess(null)
      setActionError({ title: '保存失败', message: RETRY_INPUT_INVALID_MESSAGE })
      return
    }
    const value = Number.parseInt(trimmed, 10)
    if (!Number.isInteger(value) || value < 0 || value > 5) {
      setSuccess(null)
      setActionError({ title: '保存失败', message: RETRY_INPUT_INVALID_MESSAGE })
      return
    }
    setSuccess(null)
    setActionError(null)
    setRetrySaving(true)
    api.ai
      .setRetryPolicy({ maxRetries: value })
      .then((nextPolicy) => {
        updateReady((current) => ({ ...current, retryPolicy: nextPolicy }))
        setRetryInput(String(nextPolicy.maxRetries))
        setSuccess('重试策略已保存')
      })
      .catch((error: unknown) => {
        setActionError({ title: '保存失败', message: errorMessage(error) })
      })
      .finally(() => {
        setRetrySaving(false)
      })
  }

  function handleSaveL1ContextBudget() {
    if (load.status !== 'ready' || l1BudgetSaving) return
    const trimmed = l1BudgetInput.trim()
    if (!/^\d+$/.test(trimmed)) {
      setSuccess(null)
      setActionError({ title: '保存失败', message: L1_BUDGET_INVALID_MESSAGE })
      return
    }
    const value = Number.parseInt(trimmed, 10)
    if (!Number.isInteger(value) || value < L1_BUDGET_MIN || value > L1_BUDGET_MAX) {
      setSuccess(null)
      setActionError({ title: '保存失败', message: L1_BUDGET_INVALID_MESSAGE })
      return
    }
    setSuccess(null)
    setActionError(null)
    setL1BudgetSaving(true)
    api.ai
      .setL1ContextBudget({ budgetTokens: value })
      .then((nextBudget) => {
        updateReady((current) => ({ ...current, l1ContextBudget: nextBudget }))
        setL1BudgetInput(String(nextBudget.budgetTokens))
        setSuccess('L1 上下文预算已保存')
      })
      .catch((error: unknown) => {
        setActionError({ title: '保存失败', message: errorMessage(error) })
      })
      .finally(() => {
        setL1BudgetSaving(false)
      })
  }

  const isEmpty = settings !== null && settings.providers.length === 0
  const defaultProvider =
    settings === null
      ? null
      : (settings.providers.find((item) => item.id === settings.defaultProviderId) ??
        settings.providers[0] ??
        null)
  const defaultFeatureModel = defaultProvider?.defaultModel ?? null
  const providerListId = `${baseId}-provider-list`
  const featureModelTitleId = `${baseId}-feature-models`
  const pricingTitleId = `${baseId}-pricing`
  const budgetTitleId = `${baseId}-budget`
  const priceModelId = `${baseId}-price-model`
  const priceInputId = `${baseId}-price-input`
  const priceOutputId = `${baseId}-price-output`
  const priceCachedId = `${baseId}-price-cached`
  const globalLimitId = `${baseId}-global-limit`
  const globalTokenLimitId = `${baseId}-global-token-limit`
  const globalEnforcementId = `${baseId}-global-enforcement`
  const retryTitleId = `${baseId}-retry`
  const retryInputId = `${baseId}-retry-input`
  const l1BudgetTitleId = `${baseId}-l1-budget`
  const l1BudgetInputId = `${baseId}-l1-budget-input`

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="设置"
          actions={
            <Button variant="ghost" onClick={onBack}>
              返回书库
            </Button>
          }
        />
      }
      statusbar={<Statusbar>设置 · AI 服务 · Key 只存本机</Statusbar>}
    >
      <div className="settings-page">
        <header className="settings-head">
          <p className="eyebrow">设置</p>
          <h1 className="settings-title">AI 服务</h1>
          <p className="settings-subtitle">
            管理多个服务商、模型价格与月度预算；Key 只存本机，渲染层永远拿不到明文。
          </p>
        </header>

        {load.status === 'loading' ? (
          <section className="settings-loading" aria-busy="true">
            <p role="status">正在载入 AI 设置…</p>
          </section>
        ) : null}

        {load.status === 'error' ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-body">
              <strong>AI 设置载入失败</strong>
              <p>{load.message}</p>
            </div>
            <Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : null}

        {load.status === 'ready' ? (
          <>
            {isEmpty ? (
              <EmptyState
                title="先配置 AI"
                description="还没有配置 AI 服务。填写下面的信息，即可开始使用 AI 能力。"
                mark="AI"
              />
            ) : null}

            {success ? (
              <p className="settings-success" role="status">
                {success}
              </p>
            ) : null}

            {actionError ? (
              <div className="alert alert-danger" role="alert">
                <div className="alert-body">
                  <strong>{actionError.title}</strong>
                  <p>{actionError.message}</p>
                </div>
              </div>
            ) : null}

            {settings !== null && settings.providers.length > 0 ? (
              <section
                className="settings-card"
                aria-labelledby={providerListId}
                data-testid="provider-list"
              >
                <div className="settings-card-head">
                  <h2 id={providerListId} className="settings-card-title">
                    服务商列表
                  </h2>
                  <Button
                    size="sm"
                    onClick={handleNewProvider}
                    disabled={providerBusy || saving}
                  >
                    新增服务商
                  </Button>
                </div>
                <ul className="settings-list">
                  {settings.providers.map((item) => {
                    const isDefault = item.id === settings.defaultProviderId
                    const isDeleting =
                      pendingProviderAction?.id === item.id &&
                      pendingProviderAction.kind === 'delete'
                    return (
                      <li key={item.id} className="settings-list-item">
                        <div className="settings-list-main">
                          <div className="settings-list-title">
                            <strong>{item.name}</strong>
                            {isDefault ? (
                              <span className="settings-badge settings-badge-default">默认</span>
                            ) : null}
                            {!item.enabled ? (
                              <span className="settings-badge settings-badge-disabled">已停用</span>
                            ) : null}
                          </div>
                          <p className="settings-list-meta">
                            {PROTOCOL_LABELS[item.protocol]} · {item.baseUrl} · {item.defaultModel}
                          </p>
                          <p className="settings-list-meta">
                            Key：{item.hasKey && item.keyMask ? item.keyMask : '未保存 Key'}
                          </p>
                        </div>
                        <div className="settings-list-actions">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleEditProvider(item)}
                            disabled={providerBusy}
                          >
                            编辑
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => handleSetDefault(item)}
                            disabled={providerBusy || isDefault || !item.enabled}
                          >
                            设为默认
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleToggleProvider(item)}
                            disabled={providerBusy || (item.enabled && isDefault)}
                          >
                            {item.enabled ? '停用' : '启用'}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRequestDeleteProvider(item.id)}
                            disabled={providerBusy}
                          >
                            删除
                          </Button>
                        </div>
                        {confirmDeleteProviderId === item.id ? (
                          <div
                            className="settings-confirm"
                            role="group"
                            aria-label="删除服务商确认"
                          >
                            <p>
                              <strong>确认删除服务商？</strong>
                              删除后已保存的 API Key 也会一并移除。
                            </p>
                            <div className="settings-confirm-actions">
                              <Button
                                size="sm"
                                onClick={() => handleConfirmDeleteProvider(item.id)}
                                disabled={isDeleting}
                              >
                                {isDeleting ? '删除中…' : '确认删除'}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={handleCancelDeleteProvider}
                                disabled={isDeleting}
                              >
                                取消
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ) : null}

            <AiProviderForm
              values={form}
              errors={errors}
              hasKey={hasKey}
              keyMask={provider?.keyMask ?? null}
              hasSavedProvider={hasSavedProvider}
              saving={saving}
              testing={testing}
              clearing={clearing}
              confirmingClear={confirmingClear}
              saveDisabled={saveDisabled}
              testDisabled={testDisabled}
              clearDisabled={clearDisabled}
              onChange={handleChange}
              onSubmit={handleSubmit}
              onTest={() => handleTest()}
              onRequestClear={handleRequestClear}
              onCancelClear={handleCancelClear}
              onConfirmClear={handleConfirmClear}
            />

            <p className="settings-hint">模型列表可访问时，具体模型仍可能无法调用。请按需验证生成和结构化输出。</p>
            {provider ? (
              <details className="settings-card" key={provider.id}>
                <summary>测试已保存模型的生成能力（可能产生费用）</summary>
                <p className="settings-hint">
                  接收方为 {provider.name}（{provider.baseUrl}），模型 {provider.defaultModel}。
                  每次点击发送一条请求，系统文本为“连接测试”，最多输出 64 tokens。
                  不发送书稿或设定。费用计入全书库。
                </p>
                <p>文本生成会发送“请只回复 OK”。结构化输出会发送“请只返回 {'{"ok":true}'}”及对应结构，不做文本回退。</p>
                <div className="settings-actions">
                  <Button disabled={testDisabled || !provider.enabled} onClick={() => handleTest('generation')}>
                    发送生成测试
                  </Button>
                  <Button disabled={testDisabled || !provider.enabled} onClick={() => handleTest('structured')}>
                    发送结构化测试
                  </Button>
                </div>
              </details>
            ) : null}

            {testResult ? (
              <div
                className={`settings-test-result ${
                  testResult.ok ? 'settings-test-ok' : 'settings-test-fail'
                }`}
                role="status"
              >
                <span className="settings-test-label">
                  {testResult.ok ? '连接正常' : '连接异常'}
                </span>
                <span>{testResult.message}</span>
              </div>
            ) : null}

            <section className="settings-card" aria-labelledby={featureModelTitleId}>
              <h2 id={featureModelTitleId} className="settings-card-title">
                按功能模型覆盖
              </h2>
              <p className="settings-hint">
                为不同 AI 功能指定不同模型；清除后使用默认服务商的默认模型。
              </p>
              <ul className="settings-list">
                {featureModels.map((row) => {
                  const label = USAGE_FEATURE_LABELS[row.feature]
                  const inputId = `${baseId}-feature-${row.feature}`
                  const effective = row.model ?? defaultFeatureModel
                  const price =
                    effective === null
                      ? null
                      : (prices.find((candidate) => candidate.model === effective) ?? null)
                  const rowBusy = pendingFeatureModel !== null
                  const isPending = pendingFeatureModel === row.feature
                  const rowError = featureModelErrors[row.feature]
                  return (
                    <li key={row.feature} className="settings-list-item">
                      <div className="settings-list-main">
                        <div className="settings-list-title">
                          <strong>{label}</strong>
                        </div>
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
                          {label}模型
                        </label>
                        <div className="settings-feature-row">
                          <input
                            id={inputId}
                            className="settings-input"
                            placeholder="留空使用默认模型"
                            autoComplete="off"
                            spellCheck={false}
                            value={featureModelInputs[row.feature] ?? ''}
                            disabled={rowBusy}
                            aria-invalid={rowError ? true : undefined}
                            onChange={(event) =>
                              handleFeatureModelInputChange(row.feature, event.target.value)
                            }
                          />
                          <Button
                            size="sm"
                            onClick={() => handleSaveFeatureModel(row.feature)}
                            disabled={rowBusy}
                          >
                            {isPending ? '保存中…' : '保存'}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleClearFeatureModel(row.feature)}
                            disabled={rowBusy || row.model === null}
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

            <section className="settings-card" aria-labelledby={pricingTitleId}>
              <h2 id={pricingTitleId} className="settings-card-title">
                价格档位
              </h2>
              <p className="settings-hint">
                按人民币元 / 百万 tokens 填写。未配置价格的模型仍会记录 token，但不计入花费估算。
              </p>

              {prices.length === 0 ? (
                <p className="settings-hint">还没有配置模型价格。</p>
              ) : (
                <ul className="settings-list">
                  {prices.map((price) => {
                    const isDeleting = pendingPriceDelete === price.model
                    return (
                      <li key={price.model} className="settings-list-item">
                        <div className="settings-list-main">
                          <div className="settings-list-title">
                            <strong>{price.model}</strong>
                          </div>
                          <p className="settings-list-meta">
                            输入 ¥{price.inputPerMillion} / 百万 · 输出 ¥{price.outputPerMillion} /
                            百万
                            {price.cachedInputPerMillion !== null
                              ? ` · 缓存输入 ¥${price.cachedInputPerMillion} / 百万`
                              : ''}
                          </p>
                        </div>
                        <div className="settings-list-actions">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleEditPrice(price)}
                            disabled={priceBusy}
                          >
                            编辑
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRequestDeletePrice(price.model)}
                            disabled={priceBusy}
                          >
                            删除
                          </Button>
                        </div>
                        {confirmDeletePriceModel === price.model ? (
                          <div
                            className="settings-confirm"
                            role="group"
                            aria-label="删除价格确认"
                          >
                            <p>确认删除价格？</p>
                            <div className="settings-confirm-actions">
                              <Button
                                size="sm"
                                onClick={() => handleConfirmDeletePrice(price.model)}
                                disabled={isDeleting}
                              >
                                {isDeleting ? '删除中…' : '确认删除'}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={handleCancelDeletePrice}
                                disabled={isDeleting}
                              >
                                取消
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              )}

              <form
                className="settings-price-form"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault()
                  handleSubmitPrice()
                }}
              >
                <div className="settings-fields">
                  <div className="settings-field settings-field-wide">
                    <label className="settings-label" htmlFor={priceModelId}>
                      模型名称
                    </label>
                    <input
                      id={priceModelId}
                      className="settings-input"
                      placeholder="deepseek-chat"
                      spellCheck={false}
                      autoComplete="off"
                      value={priceForm.model}
                      aria-invalid={priceErrors.model ? true : undefined}
                      onChange={(event) => handlePriceFieldChange('model', event.target.value)}
                    />
                    {priceErrors.model ? (
                      <p className="settings-field-error">{priceErrors.model}</p>
                    ) : null}
                  </div>
                  <div className="settings-field">
                    <label className="settings-label" htmlFor={priceInputId}>
                      输入价格（元 / 百万 tokens）
                    </label>
                    <input
                      id={priceInputId}
                      className="settings-input"
                      inputMode="decimal"
                      placeholder="0"
                      autoComplete="off"
                      value={priceForm.input}
                      aria-invalid={priceErrors.input ? true : undefined}
                      onChange={(event) => handlePriceFieldChange('input', event.target.value)}
                    />
                    {priceErrors.input ? (
                      <p className="settings-field-error">{priceErrors.input}</p>
                    ) : null}
                  </div>
                  <div className="settings-field">
                    <label className="settings-label" htmlFor={priceOutputId}>
                      输出价格（元 / 百万 tokens）
                    </label>
                    <input
                      id={priceOutputId}
                      className="settings-input"
                      inputMode="decimal"
                      placeholder="0"
                      autoComplete="off"
                      value={priceForm.output}
                      aria-invalid={priceErrors.output ? true : undefined}
                      onChange={(event) => handlePriceFieldChange('output', event.target.value)}
                    />
                    {priceErrors.output ? (
                      <p className="settings-field-error">{priceErrors.output}</p>
                    ) : null}
                  </div>
                  <div className="settings-field settings-field-wide">
                    <label className="settings-label" htmlFor={priceCachedId}>
                      缓存输入价格（元 / 百万 tokens，可选）
                    </label>
                    <input
                      id={priceCachedId}
                      className="settings-input"
                      inputMode="decimal"
                      placeholder="留空按输入价格计费"
                      autoComplete="off"
                      value={priceForm.cached}
                      aria-invalid={priceErrors.cached ? true : undefined}
                      onChange={(event) => handlePriceFieldChange('cached', event.target.value)}
                    />
                    {priceErrors.cached ? (
                      <p className="settings-field-error">{priceErrors.cached}</p>
                    ) : null}
                  </div>
                </div>
                <div className="settings-actions">
                  <Button variant="primary" type="submit" disabled={priceBusy}>
                    {priceSaving ? '保存中…' : '保存价格'}
                  </Button>
                </div>
              </form>
            </section>

            <BudgetActivityPanel api={api} scope="library" refresh={refresh} />

            <section className="settings-card" aria-labelledby={budgetTitleId}>
              <h2 id={budgetTitleId} className="settings-card-title">
                月度预算（UTC）
              </h2>
              <h3 className="settings-card-title">全书库上限</h3>
              <div className="settings-field">
                <label className="settings-label" htmlFor={baseId + '-library-limit'}>全书库月度上限（元）</label>
                <input className="settings-input" id={baseId + '-library-limit'} inputMode="decimal"
                  placeholder="留空关闭" value={libraryLimit}
                  onChange={event => {
                    setLibraryLimit(event.target.value)
                    setSuccess(null)
                    setActionError(null)
                  }} />
              </div>
              <p className="settings-hint">
                全书库上限独立生效，含模型测试。按输入字节数、额外开销和最大输出预留，超过余额或模型未定价时禁止发送。
                历史未定价金额无法计入。预留是估算，不能保证服务商最终账单金额。
              </p>
              <h3 className="settings-card-title">项目默认预算</h3>
              <p className="settings-hint">
                每个项目独立统计，可在成本页覆盖默认限额。项目阻断模式会在已用金额或 Token 达到限额后阻止新请求。
              </p>
              <div className="settings-fields">
                <div className="settings-field">
                  <label className="settings-label" htmlFor={globalLimitId}>
                    项目默认月度预算（元）
                  </label>
                  <input
                    id={globalLimitId}
                    className="settings-input"
                    inputMode="decimal"
                    placeholder="留空表示不限制"
                    autoComplete="off"
                    value={globalLimitInput}
                    onChange={(event) => {
                      setGlobalLimitInput(event.target.value)
                      setSuccess(null)
                      setActionError(null)
                    }}
                  />
                </div>
                <div className="settings-field">
                  <label className="settings-label" htmlFor={globalTokenLimitId}>
                    项目默认月度 Token 上限（tokens）
                  </label>
                  <input
                    id={globalTokenLimitId}
                    className="settings-input"
                    inputMode="numeric"
                    placeholder="留空表示不限制"
                    autoComplete="off"
                    value={globalTokenLimitInput}
                    onChange={(event) => {
                      setGlobalTokenLimitInput(event.target.value)
                      setSuccess(null)
                      setActionError(null)
                    }}
                  />
                </div>
                <div className="settings-field">
                  <label className="settings-label" htmlFor={globalEnforcementId}>
                    超预算处理
                  </label>
                  <select
                    id={globalEnforcementId}
                    className="settings-select"
                    value={globalEnforcement}
                    onChange={(event) => {
                      setGlobalEnforcement(event.target.value as BudgetEnforcement)
                      setSuccess(null)
                      setActionError(null)
                    }}
                  >
                    <option value="warn">提醒（允许继续调用并显示警告）</option>
                    <option value="block">阻断（阻止新的 AI 调用）</option>
                  </select>
                </div>
              </div>
              <div className="settings-actions">
                <Button
                  variant="primary"
                  onClick={handleSaveGlobalBudget}
                  disabled={globalSaving}
                >
                  {globalSaving ? '保存中…' : '保存预算'}
                </Button>
              </div>
            </section>

            <section className="settings-card" aria-labelledby={retryTitleId}>
              <h2 id={retryTitleId} className="settings-card-title">
                AI 调用重试
              </h2>
              <p className="settings-hint">
                AI 请求超时、被限流（HTTP 429）或服务暂时不可用（HTTP 5xx）时自动重试，每次重试之间按指数退避等待；0 表示不重试。
              </p>
              <div className="settings-fields">
                <div className="settings-field">
                  <label className="settings-label" htmlFor={retryInputId}>
                    失败重试次数
                  </label>
                  <input
                    id={retryInputId}
                    className="settings-input"
                    inputMode="numeric"
                    autoComplete="off"
                    value={retryInput}
                    onChange={(event) => {
                      setRetryInput(event.target.value)
                      setSuccess(null)
                      setActionError(null)
                    }}
                  />
                </div>
              </div>
              <div className="settings-actions">
                <Button
                  variant="primary"
                  onClick={handleSaveRetryPolicy}
                  disabled={retrySaving}
                >
                  {retrySaving ? '保存中…' : '保存重试策略'}
                </Button>
              </div>
            </section>

            <section className="settings-card" aria-labelledby={l1BudgetTitleId}>
              <h2 id={l1BudgetTitleId} className="settings-card-title">
                L1 审阅上下文预算
              </h2>
              <p className="settings-hint">
                章级（L1）审阅提示词允许的估算 token 预算（1000–100000，默认 16000）。超出预算时按固定顺序裁剪可选上下文（摘要、伏笔、传闻、认知、文风、世界事实、锚点），章节正文与本章规划始终保留。
              </p>
              <div className="settings-fields">
                <div className="settings-field">
                  <label className="settings-label" htmlFor={l1BudgetInputId}>
                    L1 上下文预算（tokens）
                  </label>
                  <input
                    id={l1BudgetInputId}
                    className="settings-input"
                    inputMode="numeric"
                    autoComplete="off"
                    value={l1BudgetInput}
                    onChange={(event) => {
                      setL1BudgetInput(event.target.value)
                      setSuccess(null)
                      setActionError(null)
                    }}
                  />
                </div>
              </div>
              <div className="settings-actions">
                <Button
                  variant="primary"
                  onClick={handleSaveL1ContextBudget}
                  disabled={l1BudgetSaving}
                >
                  {l1BudgetSaving ? '保存中…' : '保存上下文预算'}
                </Button>
              </div>
            </section>
          </>
        ) : null}
      </div>
    </AppShell>
  )
}
