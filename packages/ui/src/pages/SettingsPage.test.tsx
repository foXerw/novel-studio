import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AiSettingsView } from '@novel-studio/core'
import { describe, expect, it, vi } from 'vitest'
import type { UiApi } from '../lib/api'
import { makeProviderView, makeSettingsView, mockApi } from '../test/mockApi'
import { SettingsPage } from './SettingsPage'

const savedProvider = makeProviderView({
  id: 'p1',
  name: '我的服务',
  baseUrl: 'https://api.example.com/v1',
  defaultModel: 'gpt-4o-mini',
  hasKey: true,
  keyMask: 'sk-…abcd'
})

const savedSettings = makeSettingsView({
  providers: [savedProvider],
  defaultProviderId: 'p1'
})

const pendingSettings = () => new Promise<AiSettingsView>(() => {})

interface RenderSettingsOptions {
  getSettings?: UiApi['ai']['getSettings']
  saveSettings?: UiApi['ai']['saveSettings']
  clearKey?: UiApi['ai']['clearKey']
  testConnection?: UiApi['ai']['testConnection']
}

function renderSettings(options: RenderSettingsOptions = {}) {
  const api = mockApi({
    ai: {
      getSettings: options.getSettings ?? (async () => makeSettingsView()),
      saveSettings: options.saveSettings,
      clearKey: options.clearKey,
      testConnection: options.testConnection
    }
  })
  const onBack = vi.fn()

  render(<SettingsPage api={api} onBack={onBack} />)

  return { api, onBack }
}

function fillNewProviderForm() {
  fireEvent.change(screen.getByLabelText('服务商名称'), { target: { value: '我的服务' } })
  fireEvent.change(screen.getByLabelText('协议'), { target: { value: 'anthropic' } })
  fireEvent.change(screen.getByLabelText('Base URL'), {
    target: { value: 'https://api.anthropic.com/v1' }
  })
  fireEvent.change(screen.getByLabelText('API Key'), {
    target: { value: 'sk-ant-test-123456' }
  })
  fireEvent.change(screen.getByLabelText('默认模型'), { target: { value: 'claude-sonnet-4-5' } })
}

describe('SettingsPage', () => {
  it('shows a loading state while settings load', () => {
    renderSettings({ getSettings: pendingSettings })

    expect(screen.getByText('正在载入 AI 设置…')).toBeInTheDocument()
    expect(screen.getByText('正在载入 AI 设置…').closest('[aria-busy="true"]')).not.toBeNull()
  })

  it('shows a Chinese load error and retries', async () => {
    const getSettings = vi.fn<UiApi['ai']['getSettings']>()
    getSettings
      .mockRejectedValueOnce(new Error('数据库不可用'))
      .mockResolvedValueOnce(savedSettings)

    renderSettings({ getSettings })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('AI 设置载入失败')
    expect(alert).toHaveTextContent('数据库不可用')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByText('已保存 · sk-…abcd')).toBeInTheDocument()
    expect(getSettings).toHaveBeenCalledTimes(2)
  })

  it('shows the 先配置 AI empty state with sensible default form values', async () => {
    const { onBack } = renderSettings()

    expect(await screen.findByText('先配置 AI')).toBeInTheDocument()
    expect(screen.getByLabelText('服务商名称')).toHaveValue('默认服务')
    expect(screen.getByLabelText('协议')).toHaveValue('openai_compatible')
    expect(screen.getByLabelText('Base URL')).toHaveValue('')
    expect(screen.getByLabelText('API Key')).toHaveValue('')
    expect(screen.getByLabelText('默认模型')).toHaveValue('')
    expect(screen.getByText(/Ollama/)).toHaveTextContent('OpenAI 兼容')
    expect(screen.getByRole('button', { name: '测试连接' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '清除密钥' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '返回书库' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('saves a new provider with the typed payload and clears the key field', async () => {
    const saveSettings = vi.fn<UiApi['ai']['saveSettings']>(async (input) => ({
      providers: [
        makeProviderView({
          id: input.provider.id,
          name: input.provider.name,
          protocol: input.provider.protocol,
          baseUrl: input.provider.baseUrl,
          defaultModel: input.provider.defaultModel,
          hasKey: true,
          keyMask: 'sk-…6789'
        })
      ],
      defaultProviderId: input.defaultProviderId ?? input.provider.id
    }))

    renderSettings({ saveSettings })
    await screen.findByText('先配置 AI')
    fillNewProviderForm()

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))

    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1))
    const input = saveSettings.mock.calls[0]![0]
    expect(input.provider).toEqual({
      id: expect.any(String),
      name: '我的服务',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'sk-ant-test-123456',
      defaultModel: 'claude-sonnet-4-5'
    })
    expect(input.defaultProviderId).toBe(input.provider.id)

    expect(await screen.findByText('AI 服务已保存')).toBeInTheDocument()
    expect(await screen.findByText('已保存 · sk-…6789')).toBeInTheDocument()
    expect(screen.getByLabelText('API Key')).toHaveValue('')
    expect(document.body.textContent).not.toContain('sk-ant-test-123456')
  })

  it('shows the saved key mask and never renders or submits the plaintext', async () => {
    const saveSettings = vi.fn<UiApi['ai']['saveSettings']>(async (input) => ({
      providers: [
        makeProviderView({
          ...savedProvider,
          keyMask: input.provider.apiKey.slice(0, 3) + '…' + input.provider.apiKey.slice(-4)
        })
      ],
      defaultProviderId: input.defaultProviderId ?? input.provider.id
    }))

    renderSettings({ getSettings: async () => savedSettings, saveSettings })

    expect(await screen.findByText('已保存 · sk-…abcd')).toBeInTheDocument()
    expect(screen.getByText(/更改或保存配置需要重新输入 API Key/)).toBeInTheDocument()

    const keyInput = screen.getByLabelText('API Key')
    expect(keyInput).toHaveValue('')
    expect(keyInput).toHaveAttribute('type', 'password')
    expect(screen.queryByDisplayValue('sk-…abcd')).not.toBeInTheDocument()

    const saveButton = screen.getByRole('button', { name: '保存设置' })
    expect(saveButton).toBeDisabled()

    fireEvent.change(keyInput, { target: { value: 'sk-renewed-secret-9876' } })
    expect(saveButton).toBeEnabled()

    fireEvent.click(saveButton)

    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1))
    expect(saveSettings.mock.calls[0]![0].provider.apiKey).toBe('sk-renewed-secret-9876')
    expect(saveSettings.mock.calls[0]![0].provider.apiKey).not.toBe('sk-…abcd')
    expect(await screen.findByText('已保存 · sk-…9876')).toBeInTheDocument()
    expect(screen.getByLabelText('API Key')).toHaveValue('')
    expect(document.body.textContent).not.toContain('sk-renewed-secret-9876')
  })

  it('tests the saved connection and shows the Chinese success message', async () => {
    const testConnection = vi.fn<UiApi['ai']['testConnection']>(async () => ({
      ok: true,
      message: '连接成功'
    }))

    renderSettings({ getSettings: async () => savedSettings, testConnection })
    await screen.findByText('已保存 · sk-…abcd')

    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))

    expect(await screen.findByText('连接成功')).toBeInTheDocument()
    expect(testConnection).toHaveBeenCalledWith({ providerId: 'p1' })
  })

  it('shows the Chinese failure message from a connection test', async () => {
    const testConnection = vi.fn<UiApi['ai']['testConnection']>(async () => ({
      ok: false,
      message: '认证失败：API Key 无效或已过期'
    }))

    renderSettings({ getSettings: async () => savedSettings, testConnection })
    await screen.findByText('已保存 · sk-…abcd')

    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))

    expect(await screen.findByText('认证失败：API Key 无效或已过期')).toBeInTheDocument()
    expect(screen.getByText('连接异常')).toBeInTheDocument()
  })

  it('disables the connection test when the provider has no saved key', async () => {
    const testConnection = vi.fn<UiApi['ai']['testConnection']>()
    const keylessSettings = makeSettingsView({
      providers: [makeProviderView({ hasKey: false, keyMask: null })],
      defaultProviderId: 'p1'
    })

    renderSettings({ getSettings: async () => keylessSettings, testConnection })

    expect(await screen.findByText('尚未保存 API Key')).toBeInTheDocument()
    const button = screen.getByRole('button', { name: '测试连接' })
    expect(button).toBeDisabled()

    fireEvent.click(button)
    expect(testConnection).not.toHaveBeenCalled()
  })

  it('asks for inline confirmation before clearing the key, then updates the view', async () => {
    const clearKey = vi.fn<UiApi['ai']['clearKey']>(async ({ providerId }) =>
      makeSettingsView({
        providers: [makeProviderView({ ...savedProvider, hasKey: false, keyMask: null })],
        defaultProviderId: providerId
      })
    )
    const confirmSpy = vi.spyOn(window, 'confirm')

    renderSettings({ getSettings: async () => savedSettings, clearKey })
    await screen.findByText('已保存 · sk-…abcd')

    fireEvent.click(screen.getByRole('button', { name: '清除密钥' }))

    expect(screen.getByText(/确定要清除已保存的 API Key 吗/)).toBeInTheDocument()
    expect(clearKey).not.toHaveBeenCalled()
    expect(confirmSpy).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText(/确定要清除已保存的 API Key 吗/)).not.toBeInTheDocument()
    expect(clearKey).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '清除密钥' }))
    fireEvent.click(screen.getByRole('button', { name: '确认清除' }))

    await waitFor(() => expect(clearKey).toHaveBeenCalledWith({ providerId: 'p1' }))
    expect(await screen.findByText('API Key 已清除')).toBeInTheDocument()
    expect(await screen.findByText('尚未保存 API Key')).toBeInTheDocument()
    expect(screen.queryByText('已保存 · sk-…abcd')).not.toBeInTheDocument()
    expect(screen.getByLabelText('API Key')).toHaveValue('')

    confirmSpy.mockRestore()
  })

  it('shows field errors for an invalid URL and missing key/model', async () => {
    const saveSettings = vi.fn<UiApi['ai']['saveSettings']>()

    renderSettings({ saveSettings })
    await screen.findByText('先配置 AI')

    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'not-a-url' } })
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))

    expect(await screen.findByText('Base URL 必须是有效的 http 或 https 地址')).toBeInTheDocument()
    expect(screen.getByText('请输入 API Key')).toBeInTheDocument()
    expect(screen.getByText('请输入默认模型')).toBeInTheDocument()
    expect(saveSettings).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Base URL'), {
      target: { value: 'ftp://example.com' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    expect(screen.getByText('Base URL 必须是有效的 http 或 https 地址')).toBeInTheDocument()
    expect(saveSettings).not.toHaveBeenCalled()
  })

  it('preserves an existing default provider id when saving', async () => {
    const first = makeProviderView({
      id: 'p1',
      name: '第一个服务',
      hasKey: true,
      keyMask: 'sk-…yyyy'
    })
    const second = makeProviderView({
      id: 'p2',
      name: '第二个服务',
      hasKey: true,
      keyMask: 'sk-…zzzz'
    })
    const saveSettings = vi.fn<UiApi['ai']['saveSettings']>(async (input) =>
      makeSettingsView({
        providers: [first, second],
        defaultProviderId: input.defaultProviderId ?? input.provider.id
      })
    )

    renderSettings({
      getSettings: async () =>
        makeSettingsView({ providers: [first, second], defaultProviderId: 'p2' }),
      saveSettings
    })
    await screen.findByText('已保存 · sk-…zzzz')

    fireEvent.change(screen.getByLabelText('API Key'), {
      target: { value: 'sk-p2-renewed-5678' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))

    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1))
    const input = saveSettings.mock.calls[0]![0]
    expect(input.provider.id).toBe('p2')
    expect(input.defaultProviderId).toBe('p2')
  })
})
