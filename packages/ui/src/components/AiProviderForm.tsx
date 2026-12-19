import { AI_PROTOCOLS, type AiProtocol } from '@novel-studio/core'
import { useId } from 'react'
import { Button } from './Button'

export interface AiProviderFormValues {
  id: string
  name: string
  protocol: AiProtocol
  baseUrl: string
  apiKey: string
  defaultModel: string
}

/** Editable fields only; the provider id is never changed by the form. */
export type AiProviderFormPatch = Partial<Omit<AiProviderFormValues, 'id'>>
export type AiProviderFormField = keyof AiProviderFormPatch
export type AiProviderFormErrors = Partial<Record<AiProviderFormField, string>>

export interface AiProviderFormProps {
  values: AiProviderFormValues
  errors: AiProviderFormErrors
  hasKey: boolean
  keyMask: string | null
  hasSavedProvider: boolean
  saving: boolean
  testing: boolean
  clearing: boolean
  confirmingClear: boolean
  saveDisabled: boolean
  testDisabled: boolean
  clearDisabled: boolean
  onChange: (patch: AiProviderFormPatch) => void
  onSubmit: () => void
  onTest: () => void
  onRequestClear: () => void
  onCancelClear: () => void
  onConfirmClear: () => void
}

const PROTOCOL_LABELS: Record<AiProtocol, string> = {
  openai_compatible: 'OpenAI 兼容',
  anthropic: 'Anthropic'
}

/**
 * AI provider editor. The API key field always starts empty: a saved key is
 * represented only by `hasKey` + `keyMask`, never by the plaintext or the mask
 * in the input value.
 */
export function AiProviderForm({
  values,
  errors,
  hasKey,
  keyMask,
  hasSavedProvider,
  saving,
  testing,
  clearing,
  confirmingClear,
  saveDisabled,
  testDisabled,
  clearDisabled,
  onChange,
  onSubmit,
  onTest,
  onRequestClear,
  onCancelClear,
  onConfirmClear
}: AiProviderFormProps) {
  const baseId = useId()
  const ids = {
    name: `${baseId}-name`,
    protocol: `${baseId}-protocol`,
    baseUrl: `${baseId}-base-url`,
    apiKey: `${baseId}-api-key`,
    defaultModel: `${baseId}-default-model`,
    title: `${baseId}-title`
  }

  function fieldErrorId(field: AiProviderFormField): string {
    return `${baseId}-${field}-error`
  }

  const keyDescriptionIds = errors.apiKey
    ? `${baseId}-api-key-status ${fieldErrorId('apiKey')}`
    : `${baseId}-api-key-status`

  return (
    <form
      className="settings-card"
      aria-labelledby={ids.title}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <h2 id={ids.title} className="settings-card-title">
        服务商
      </h2>

      <div className="settings-fields">
        <div className="settings-field">
          <label className="settings-label" htmlFor={ids.name}>
            服务商名称
          </label>
          <input
            id={ids.name}
            className="settings-input"
            value={values.name}
            autoComplete="off"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? fieldErrorId('name') : undefined}
            onChange={(event) => onChange({ name: event.target.value })}
          />
          {errors.name ? (
            <p className="settings-field-error" id={fieldErrorId('name')}>
              {errors.name}
            </p>
          ) : null}
        </div>

        <div className="settings-field">
          <label className="settings-label" htmlFor={ids.protocol}>
            协议
          </label>
          <select
            id={ids.protocol}
            className="settings-select"
            value={values.protocol}
            onChange={(event) => onChange({ protocol: event.target.value as AiProtocol })}
          >
            {AI_PROTOCOLS.map((protocol) => (
              <option key={protocol} value={protocol}>
                {PROTOCOL_LABELS[protocol]}
              </option>
            ))}
          </select>
        </div>

        <div className="settings-field settings-field-wide">
          <label className="settings-label" htmlFor={ids.baseUrl}>
            Base URL
          </label>
          <input
            id={ids.baseUrl}
            className="settings-input"
            type="url"
            inputMode="url"
            placeholder="https://api.example.com/v1"
            spellCheck={false}
            autoComplete="off"
            value={values.baseUrl}
            aria-invalid={errors.baseUrl ? true : undefined}
            aria-describedby={errors.baseUrl ? fieldErrorId('baseUrl') : undefined}
            onChange={(event) => onChange({ baseUrl: event.target.value })}
          />
          {errors.baseUrl ? (
            <p className="settings-field-error" id={fieldErrorId('baseUrl')}>
              {errors.baseUrl}
            </p>
          ) : null}
        </div>

        <div className="settings-field settings-field-wide">
          <label className="settings-label" htmlFor={ids.apiKey}>
            API Key
          </label>
          <input
            id={ids.apiKey}
            className="settings-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={hasKey ? '输入新的 API Key' : '输入 API Key'}
            value={values.apiKey}
            aria-invalid={errors.apiKey ? true : undefined}
            aria-describedby={keyDescriptionIds}
            onChange={(event) => onChange({ apiKey: event.target.value })}
          />
          {errors.apiKey ? (
            <p className="settings-field-error" id={fieldErrorId('apiKey')}>
              {errors.apiKey}
            </p>
          ) : null}
          {hasKey && keyMask ? (
            <>
              <p className="settings-key-status" id={`${baseId}-api-key-status`}>
                已保存 · {keyMask}
              </p>
              <p className="settings-hint">
                更改或保存配置需要重新输入 API Key；如需移除请使用「清除密钥」。
              </p>
            </>
          ) : hasSavedProvider ? (
            <p className="settings-hint" id={`${baseId}-api-key-status`}>
              尚未保存 API Key
            </p>
          ) : (
            <p className="settings-hint" id={`${baseId}-api-key-status`}>
              API Key 只保存在本机；保存后仅显示掩码。
            </p>
          )}
        </div>

        <div className="settings-field settings-field-wide">
          <label className="settings-label" htmlFor={ids.defaultModel}>
            默认模型
          </label>
          <input
            id={ids.defaultModel}
            className="settings-input"
            placeholder="gpt-4o-mini"
            spellCheck={false}
            autoComplete="off"
            value={values.defaultModel}
            aria-invalid={errors.defaultModel ? true : undefined}
            aria-describedby={errors.defaultModel ? fieldErrorId('defaultModel') : undefined}
            onChange={(event) => onChange({ defaultModel: event.target.value })}
          />
          {errors.defaultModel ? (
            <p className="settings-field-error" id={fieldErrorId('defaultModel')}>
              {errors.defaultModel}
            </p>
          ) : null}
        </div>
      </div>

      <p className="settings-note">
        本地模型（如 Ollama）也使用 OpenAI 兼容协议，请在 Base URL 填写本地服务地址，例如
        http://localhost:11434/v1。
      </p>

      <div className="settings-actions">
        <Button variant="primary" type="submit" disabled={saveDisabled}>
          {saving ? '保存中…' : '保存设置'}
        </Button>
        <Button onClick={onTest} disabled={testDisabled}>
          {testing ? '测试中…' : '检查模型列表'}
        </Button>
        <Button variant="ghost" onClick={onRequestClear} disabled={clearDisabled}>
          {clearing ? '清除中…' : '清除密钥'}
        </Button>
      </div>

      {confirmingClear ? (
        <div className="settings-confirm" role="group" aria-label="清除 API Key 确认">
          <p>确定要清除已保存的 API Key 吗？清除后需要重新输入才能保存。</p>
          <div className="settings-confirm-actions">
            <Button size="sm" onClick={onConfirmClear} disabled={clearing}>
              {clearing ? '清除中…' : '确认清除'}
            </Button>
            <Button size="sm" variant="ghost" onClick={onCancelClear} disabled={clearing}>
              取消
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  )
}
