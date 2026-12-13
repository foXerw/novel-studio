import {
  newId,
  type AiConnectionTestResult,
  type AiProviderView,
  type AiSettingsInput,
  type AiSettingsView
} from '@novel-studio/core'
import { useEffect, useState } from 'react'
import {
  AiProviderForm,
  type AiProviderFormErrors,
  type AiProviderFormPatch,
  type AiProviderFormValues
} from '../components/AiProviderForm'
import { AppShell } from '../components/AppShell'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'

export interface SettingsPageProps {
  api: UiApi
  onBack: () => void
}

type SettingsLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; settings: AiSettingsView }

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

/**
 * Global AI settings. Reads only masked provider views and requires a freshly
 * typed key whenever a provider already has one, because the main process
 * never returns stored plaintext keys.
 */
export function SettingsPage({ api, onBack }: SettingsPageProps) {
  const [load, setLoad] = useState<SettingsLoad>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [form, setForm] = useState<AiProviderFormValues>(createDefaultForm)
  const [errors, setErrors] = useState<AiProviderFormErrors>({})
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [confirmingClear, setConfirmingClear] = useState(false)
  const [success, setSuccess] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<AiConnectionTestResult | null>(null)

  useEffect(() => {
    let active = true
    setLoad({ status: 'loading' })

    api.ai
      .getSettings()
      .then((settings) => {
        if (!active) return
        const provider = pickProvider(settings)
        setForm(provider ? formFromProvider(provider) : createDefaultForm())
        setErrors({})
        setSuccess(null)
        setActionError(null)
        setTestResult(null)
        setLoad({ status: 'ready', settings })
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
  const provider = settings?.providers.find((item) => item.id === form.id) ?? null
  const hasKey = provider?.hasKey ?? false
  const hasSavedProvider = provider !== null
  const saveDisabled = saving || (hasKey && form.apiKey.trim().length === 0)
  const testDisabled = testing || provider === null || !provider.hasKey
  const clearDisabled = clearing || provider === null || !provider.hasKey || confirmingClear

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
        setLoad({ status: 'ready', settings: nextSettings })
        setForm((current) => ({ ...current, apiKey: '' }))
        setErrors({})
        setTestResult(null)
        setConfirmingClear(false)
        setSuccess('AI 服务已保存')
      })
      .catch((error: unknown) => {
        setActionError(`保存失败：${errorMessage(error)}`)
      })
      .finally(() => {
        setSaving(false)
      })
  }

  function handleTest() {
    if (provider === null || !provider.hasKey || testing) return

    setTesting(true)
    setTestResult(null)
    setSuccess(null)
    setActionError(null)

    api.ai
      .testConnection({ providerId: provider.id })
      .then((result) => {
        setTestResult(result)
      })
      .catch((error: unknown) => {
        setTestResult({ ok: false, message: `连接测试失败：${errorMessage(error)}` })
      })
      .finally(() => {
        setTesting(false)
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
        setLoad({ status: 'ready', settings: nextSettings })
        setForm((current) => ({ ...current, apiKey: '' }))
        setErrors({})
        setTestResult(null)
        setConfirmingClear(false)
        setSuccess('API Key 已清除')
      })
      .catch((error: unknown) => {
        setActionError(`清除密钥失败：${errorMessage(error)}`)
      })
      .finally(() => {
        setClearing(false)
      })
  }

  const isEmpty = settings !== null && settings.providers.length === 0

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
          <p className="settings-subtitle">Key 只存本机；渲染层永远拿不到明文。</p>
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
                  <strong>操作失败</strong>
                  <p>{actionError}</p>
                </div>
              </div>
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
              onTest={handleTest}
              onRequestClear={handleRequestClear}
              onCancelClear={handleCancelClear}
              onConfirmClear={handleConfirmClear}
            />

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
          </>
        ) : null}
      </div>
    </AppShell>
  )
}
