import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AiSettingsView } from '@novel-studio/core'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  makeFeatureModelList,
  makeGlobalBudgetView,
  makeModelPriceView,
  makeProviderView,
  makeSettingsView,
  mockApi
} from '../test/mockApi'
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
  deleteProvider?: UiApi['ai']['deleteProvider']
  setDefaultProvider?: UiApi['ai']['setDefaultProvider']
  setProviderEnabled?: UiApi['ai']['setProviderEnabled']
  getFeatureModels?: UiApi['ai']['getFeatureModels']
  setFeatureModel?: UiApi['ai']['setFeatureModel']
  getPricing?: UiApi['cost']['getPricing']
  savePrice?: UiApi['cost']['savePrice']
  deletePrice?: UiApi['cost']['deletePrice']
  getGlobal?: UiApi['budget']['getGlobal']
  setGlobal?: UiApi['budget']['setGlobal']
  getRetryPolicy?: UiApi['ai']['getRetryPolicy']
  setRetryPolicy?: UiApi['ai']['setRetryPolicy']
  getL1ContextBudget?: UiApi['ai']['getL1ContextBudget']
  setL1ContextBudget?: UiApi['ai']['setL1ContextBudget']
}

function renderSettings(options: RenderSettingsOptions = {}) {
  const api = mockApi({
    ai: {
      getSettings: options.getSettings ?? (async () => makeSettingsView()),
      saveSettings: options.saveSettings,
      clearKey: options.clearKey,
      testConnection: options.testConnection,
      deleteProvider: options.deleteProvider,
      setDefaultProvider: options.setDefaultProvider,
      setProviderEnabled: options.setProviderEnabled,
      getFeatureModels: options.getFeatureModels,
      setFeatureModel: options.setFeatureModel,
      getRetryPolicy: options.getRetryPolicy,
      setRetryPolicy: options.setRetryPolicy,
      getL1ContextBudget: options.getL1ContextBudget,
      setL1ContextBudget: options.setL1ContextBudget
    },
    cost: {
      getPricing: options.getPricing,
      savePrice: options.savePrice,
      deletePrice: options.deletePrice
    },
    budget: {
      getGlobal: options.getGlobal,
      setGlobal: options.setGlobal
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
    expect(screen.getByRole('button', { name: '检查模型列表' })).toBeDisabled()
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

  it('discloses the destination and prompts before either paid probe is sent', async () => {
    const testConnection = vi.fn<UiApi['ai']['testConnection']>(async () => ({ ok: true, message: '验证通过' }))
    renderSettings({ getSettings: async () => savedSettings, testConnection })
    const summary = await screen.findByText('测试已保存模型的生成能力（可能产生费用）')
    fireEvent.click(summary)
    const disclosure = summary.closest('details')!
    expect(disclosure).toHaveTextContent('我的服务（https://api.example.com/v1）')
    expect(disclosure).toHaveTextContent('gpt-4o-mini')
    expect(disclosure).toHaveTextContent('请只回复 OK')
    expect(disclosure).toHaveTextContent('请只返回 {"ok":true}')
    expect(testConnection).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '发送生成测试' }))
    await screen.findByText('验证通过')
    expect(testConnection).toHaveBeenCalledWith({ providerId: 'p1', mode: 'generation' })
    fireEvent.click(screen.getByRole('button', { name: '发送结构化测试' }))
    await screen.findByText('验证通过')
    expect(testConnection).toHaveBeenCalledWith({ providerId: 'p1', mode: 'structured' })
  })

  it('saves and clears the library cap independently of project defaults', async () => {
    const setGlobal = vi.fn<UiApi['budget']['setGlobal']>(async input => input)
    renderSettings({ setGlobal })
    const cap = await screen.findByLabelText('全书库月度上限（元）')
    fireEvent.change(cap, { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: '保存预算' }))
    await screen.findByText('全书库上限与项目默认预算已保存')
    expect(setGlobal).toHaveBeenCalledWith(expect.objectContaining({ libraryMonthlyLimit: 10, monthlyLimit: null }))
    fireEvent.change(cap, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '保存预算' }))
    await screen.findByText('全书库上限与项目默认预算已保存')
    expect(setGlobal).toHaveBeenLastCalledWith(expect.objectContaining({ libraryMonthlyLimit: null }))
  })

  it('tests the saved connection and shows the Chinese success message', async () => {
    const testConnection = vi.fn<UiApi['ai']['testConnection']>(async () => ({
      ok: true,
      message: '连接成功'
    }))

    renderSettings({ getSettings: async () => savedSettings, testConnection })
    await screen.findByText('已保存 · sk-…abcd')

    fireEvent.click(screen.getByRole('button', { name: '检查模型列表' }))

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

    fireEvent.click(screen.getByRole('button', { name: '检查模型列表' }))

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
    const button = screen.getByRole('button', { name: '检查模型列表' })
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

describe('SettingsPage M11 sections', () => {
  const providerOne = makeProviderView({
    id: 'p1',
    name: '服务商一',
    hasKey: true,
    keyMask: 'sk-…abcd'
  })
  const providerTwo = makeProviderView({
    id: 'p2',
    name: '服务商二',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-5',
    enabled: true,
    hasKey: true,
    keyMask: 'sk-…wxyz'
  })
  const twoProviders = makeSettingsView({
    providers: [providerOne, providerTwo],
    defaultProviderId: 'p1'
  })

  function section(title: string): HTMLElement {
    const heading = screen.getByRole('heading', { name: title })
    const element = heading.closest('section')
    if (element === null) throw new Error(`missing section for ${title}`)
    return element
  }

  function providerRow(sectionElement: HTMLElement, name: string): HTMLElement {
    const item = within(sectionElement).getByText(name).closest('li')
    if (item === null) throw new Error(`missing provider row for ${name}`)
    return item
  }

  it('loads providers, prices, and the global budget together', async () => {
    const getPricing = vi.fn<UiApi['cost']['getPricing']>(async () => [
      makeModelPriceView({
        model: 'deepseek-chat',
        inputPerMillion: 2,
        outputPerMillion: 8,
        cachedInputPerMillion: 1
      }),
      makeModelPriceView({
        model: 'local-model',
        inputPerMillion: 0,
        outputPerMillion: 0,
        cachedInputPerMillion: null
      })
    ])
    const getGlobal = vi.fn<UiApi['budget']['getGlobal']>(async () =>
      makeGlobalBudgetView({ monthlyLimit: 50, monthlyTokenLimit: 250_000, enforcement: 'block' })
    )

    renderSettings({
      getSettings: async () =>
        makeSettingsView({
          providers: [providerOne, { ...providerTwo, enabled: false, hasKey: false, keyMask: null }],
          defaultProviderId: 'p1'
        }),
      getPricing,
      getGlobal
    })

    await screen.findByRole('heading', { name: '服务商列表' })
    expect(getPricing).toHaveBeenCalledTimes(1)
    expect(getGlobal).toHaveBeenCalledTimes(1)

    const providers = section('服务商列表')
    const rowOne = providerRow(providers, '服务商一')
    expect(within(rowOne).getByText('默认')).toBeInTheDocument()
    expect(within(rowOne).getByText('Key：sk-…abcd')).toBeInTheDocument()
    const rowTwo = providerRow(providers, '服务商二')
    expect(within(rowTwo).getByText('已停用')).toBeInTheDocument()
    expect(within(rowTwo).getByText('Key：未保存 Key')).toBeInTheDocument()
    expect(within(rowTwo).getByText(/OpenAI|Anthropic/)).toHaveTextContent('Anthropic')

    const pricing = section('价格档位')
    expect(within(pricing).getByText('deepseek-chat')).toBeInTheDocument()
    expect(
      within(pricing).getByText('输入 ¥2 / 百万 · 输出 ¥8 / 百万 · 缓存输入 ¥1 / 百万')
    ).toBeInTheDocument()
    expect(
      within(pricing).getByText('输入 ¥0 / 百万 · 输出 ¥0 / 百万')
    ).toBeInTheDocument()

    expect(screen.getByLabelText('项目默认月度预算（元）')).toHaveValue('50')
    expect(screen.getByLabelText('项目默认月度 Token 上限（tokens）')).toHaveValue('250000')
    expect(screen.getByLabelText('超预算处理')).toHaveValue('block')
  })

  it('switches the form when editing a provider and resets it for a new provider', async () => {
    renderSettings({ getSettings: async () => twoProviders })
    await screen.findByRole('heading', { name: '服务商列表' })
    expect(screen.getByLabelText('服务商名称')).toHaveValue('服务商一')

    const providers = section('服务商列表')
    fireEvent.click(within(providerRow(providers, '服务商二')).getByRole('button', { name: '编辑' }))
    expect(screen.getByLabelText('服务商名称')).toHaveValue('服务商二')
    expect(screen.getByLabelText('协议')).toHaveValue('anthropic')
    expect(screen.getByLabelText('Base URL')).toHaveValue('https://api.anthropic.com')
    expect(screen.getByLabelText('默认模型')).toHaveValue('claude-sonnet-4-5')
    expect(screen.getByLabelText('API Key')).toHaveValue('')
    expect(screen.getByText('已保存 · sk-…wxyz')).toBeInTheDocument()

    fireEvent.click(within(providers).getByRole('button', { name: '新增服务商' }))
    expect(screen.getByLabelText('服务商名称')).toHaveValue('默认服务')
    expect(screen.getByLabelText('Base URL')).toHaveValue('')
    expect(screen.getByLabelText('API Key')).toHaveValue('')
    expect(screen.getByLabelText('默认模型')).toHaveValue('')
    expect(screen.queryByText('已保存 · sk-…wxyz')).not.toBeInTheDocument()
  })

  it('sets the default provider and updates badges', async () => {
    const setDefaultProvider = vi.fn<UiApi['ai']['setDefaultProvider']>(async ({ providerId }) =>
      makeSettingsView({ providers: [providerOne, providerTwo], defaultProviderId: providerId })
    )
    renderSettings({ getSettings: async () => twoProviders, setDefaultProvider })
    await screen.findByRole('heading', { name: '服务商列表' })

    const providers = section('服务商列表')
    const rowOne = providerRow(providers, '服务商一')
    const rowTwo = providerRow(providers, '服务商二')
    expect(within(rowOne).getByRole('button', { name: '设为默认' })).toBeDisabled()
    expect(within(rowOne).getByRole('button', { name: '停用' })).toBeDisabled()

    fireEvent.click(within(rowTwo).getByRole('button', { name: '设为默认' }))

    await waitFor(() => expect(setDefaultProvider).toHaveBeenCalledWith({ providerId: 'p2' }))
    expect(await screen.findByText('已设为默认')).toBeInTheDocument()
    expect(within(rowTwo).getByText('默认')).toBeInTheDocument()
    expect(within(rowOne).queryByText('默认')).not.toBeInTheDocument()
    expect(within(rowTwo).getByRole('button', { name: '设为默认' })).toBeDisabled()
  })

  it('disables and re-enables a non-default provider', async () => {
    const setProviderEnabled = vi.fn<UiApi['ai']['setProviderEnabled']>(
      async ({ providerId, enabled }) =>
        makeSettingsView({
          providers: [
            providerOne,
            { ...providerTwo, id: providerId, enabled }
          ],
          defaultProviderId: 'p1'
        })
    )
    renderSettings({ getSettings: async () => twoProviders, setProviderEnabled })
    await screen.findByRole('heading', { name: '服务商列表' })
    const providers = section('服务商列表')

    fireEvent.click(within(providerRow(providers, '服务商二')).getByRole('button', { name: '停用' }))
    await waitFor(() =>
      expect(setProviderEnabled).toHaveBeenCalledWith({ providerId: 'p2', enabled: false })
    )
    expect(await screen.findByText('已停用服务商')).toBeInTheDocument()
    const disabledRow = providerRow(providers, '服务商二')
    expect(within(disabledRow).getByText('已停用')).toBeInTheDocument()
    expect(within(disabledRow).getByRole('button', { name: '设为默认' })).toBeDisabled()

    fireEvent.click(within(disabledRow).getByRole('button', { name: '启用' }))
    await waitFor(() =>
      expect(setProviderEnabled).toHaveBeenLastCalledWith({ providerId: 'p2', enabled: true })
    )
    expect(await screen.findByText('已启用服务商')).toBeInTheDocument()
    expect(within(providerRow(providers, '服务商二')).queryByText('已停用')).not.toBeInTheDocument()
  })

  it('confirms provider deletion inline and switches the form off the deleted provider', async () => {
    const deleteProvider = vi.fn<UiApi['ai']['deleteProvider']>(async ({ providerId }) =>
      providerId === 'p2'
        ? makeSettingsView({ providers: [providerOne], defaultProviderId: 'p1' })
        : makeSettingsView({ providers: [providerTwo], defaultProviderId: 'p2' })
    )
    renderSettings({ getSettings: async () => twoProviders, deleteProvider })
    await screen.findByRole('heading', { name: '服务商列表' })
    const providers = section('服务商列表')

    fireEvent.click(within(providerRow(providers, '服务商二')).getByRole('button', { name: '删除' }))
    expect(within(providers).getByText('确认删除服务商？')).toBeInTheDocument()
    expect(deleteProvider).not.toHaveBeenCalled()
    fireEvent.click(within(providers).getByRole('button', { name: '取消' }))
    expect(within(providers).queryByText('确认删除服务商？')).not.toBeInTheDocument()
    expect(deleteProvider).not.toHaveBeenCalled()

    fireEvent.click(within(providerRow(providers, '服务商二')).getByRole('button', { name: '删除' }))
    fireEvent.click(within(providers).getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(deleteProvider).toHaveBeenCalledWith({ providerId: 'p2' }))
    expect(await screen.findByText('已删除服务商')).toBeInTheDocument()
    expect(within(providers).queryByText('服务商二')).not.toBeInTheDocument()
    // The edited provider (p1) is untouched.
    expect(screen.getByLabelText('服务商名称')).toHaveValue('服务商一')

    fireEvent.click(within(providerRow(providers, '服务商一')).getByRole('button', { name: '删除' }))
    fireEvent.click(within(providers).getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(deleteProvider).toHaveBeenLastCalledWith({ providerId: 'p1' }))
    await waitFor(() => expect(screen.getByLabelText('服务商名称')).toHaveValue('服务商二'))
    expect(screen.queryByText('已保存 · sk-…abcd')).not.toBeInTheDocument()
  })

  it('shows provider action errors in the alert region', async () => {
    const setDefaultProvider = vi.fn<UiApi['ai']['setDefaultProvider']>(async () => {
      throw new Error('服务商不存在')
    })
    renderSettings({ getSettings: async () => twoProviders, setDefaultProvider })
    await screen.findByRole('heading', { name: '服务商列表' })
    const providers = section('服务商列表')
    fireEvent.click(within(providerRow(providers, '服务商二')).getByRole('button', { name: '设为默认' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('操作失败')
    expect(alert).toHaveTextContent('设为默认失败：服务商不存在')
  })

  it('disables provider actions while one is running', async () => {
    const pending = new Promise<AiSettingsView>(() => {})
    const setDefaultProvider = vi.fn<UiApi['ai']['setDefaultProvider']>(async () => pending)
    renderSettings({ getSettings: async () => twoProviders, setDefaultProvider })
    await screen.findByRole('heading', { name: '服务商列表' })
    const providers = section('服务商列表')
    fireEvent.click(within(providerRow(providers, '服务商二')).getByRole('button', { name: '设为默认' }))

    await waitFor(() =>
      expect(within(providers).getByRole('button', { name: '新增服务商' })).toBeDisabled()
    )
    expect(within(providerRow(providers, '服务商一')).getByRole('button', { name: '编辑' })).toBeDisabled()
    expect(within(providerRow(providers, '服务商二')).getByRole('button', { name: '删除' })).toBeDisabled()
  })

  it('edits and deletes a model price with inline confirmation', async () => {
    const prices = [
      makeModelPriceView({
        model: 'deepseek-chat',
        inputPerMillion: 2,
        outputPerMillion: 8,
        cachedInputPerMillion: 1
      }),
      makeModelPriceView({
        model: 'qwen-max',
        inputPerMillion: 2.4,
        outputPerMillion: 9.6,
        cachedInputPerMillion: null
      })
    ]
    const deletePrice = vi.fn<UiApi['cost']['deletePrice']>(async ({ model }) =>
      prices.filter((price) => price.model !== model)
    )
    renderSettings({ getPricing: async () => prices, deletePrice })
    await screen.findByRole('heading', { name: '价格档位' })
    const pricing = section('价格档位')

    const rows = within(pricing).getAllByRole('listitem')
    fireEvent.click(within(rows[0]!).getByRole('button', { name: '编辑' }))
    expect(screen.getByLabelText('模型名称')).toHaveValue('deepseek-chat')
    expect(screen.getByLabelText('输入价格（元 / 百万 tokens）')).toHaveValue('2')
    expect(screen.getByLabelText('输出价格（元 / 百万 tokens）')).toHaveValue('8')
    expect(screen.getByLabelText('缓存输入价格（元 / 百万 tokens，可选）')).toHaveValue('1')

    fireEvent.click(within(rows[1]!).getByRole('button', { name: '删除' }))
    expect(within(pricing).getByText('确认删除价格？')).toBeInTheDocument()
    expect(deletePrice).not.toHaveBeenCalled()
    fireEvent.click(within(pricing).getByRole('button', { name: '取消' }))
    expect(deletePrice).not.toHaveBeenCalled()

    fireEvent.click(within(rows[1]!).getByRole('button', { name: '删除' }))
    fireEvent.click(within(pricing).getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(deletePrice).toHaveBeenCalledWith({ model: 'qwen-max' }))
    expect(await screen.findByText('价格已删除')).toBeInTheDocument()
    expect(within(pricing).queryByText('qwen-max')).not.toBeInTheDocument()
    expect(within(pricing).getByText('deepseek-chat')).toBeInTheDocument()
  })

  it('validates and saves model prices, including optional cached price', async () => {
    const savePrice = vi.fn<UiApi['cost']['savePrice']>(async (input) => [
      makeModelPriceView({
        model: input.model,
        inputPerMillion: input.inputPerMillion,
        outputPerMillion: input.outputPerMillion,
        cachedInputPerMillion: input.cachedInputPerMillion ?? null
      })
    ])
    renderSettings({ savePrice })
    await screen.findByRole('heading', { name: '价格档位' })
    expect(screen.getByText('还没有配置模型价格。')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '保存价格' }))
    expect(await screen.findByText('请输入模型名称')).toBeInTheDocument()
    expect(
      screen.getAllByText('价格无效：请输入 0 到 1000000 之间的数字').length
    ).toBeGreaterThanOrEqual(2)
    expect(savePrice).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('模型名称'), { target: { value: ' deepseek-chat ' } })
    fireEvent.change(screen.getByLabelText('输入价格（元 / 百万 tokens）'), {
      target: { value: 'abc' }
    })
    fireEvent.change(screen.getByLabelText('输出价格（元 / 百万 tokens）'), {
      target: { value: '1000000.01' }
    })
    fireEvent.change(screen.getByLabelText('缓存输入价格（元 / 百万 tokens，可选）'), {
      target: { value: '-1' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存价格' }))
    expect(savePrice).not.toHaveBeenCalled()
    expect(
      screen.getAllByText('价格无效：请输入 0 到 1000000 之间的数字').length
    ).toBeGreaterThanOrEqual(3)

    fireEvent.change(screen.getByLabelText('输入价格（元 / 百万 tokens）'), {
      target: { value: '2' }
    })
    fireEvent.change(screen.getByLabelText('输出价格（元 / 百万 tokens）'), {
      target: { value: '8' }
    })
    fireEvent.change(screen.getByLabelText('缓存输入价格（元 / 百万 tokens，可选）'), {
      target: { value: '' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存价格' }))

    await waitFor(() =>
      expect(savePrice).toHaveBeenCalledWith({
        model: 'deepseek-chat',
        inputPerMillion: 2,
        outputPerMillion: 8,
        cachedInputPerMillion: null
      })
    )
    expect(await screen.findByText('价格已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('模型名称')).toHaveValue('')
    expect(screen.queryByText('还没有配置模型价格。')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('模型名称'), { target: { value: 'qwen-max' } })
    fireEvent.change(screen.getByLabelText('输入价格（元 / 百万 tokens）'), {
      target: { value: '2.4' }
    })
    fireEvent.change(screen.getByLabelText('输出价格（元 / 百万 tokens）'), {
      target: { value: '9.6' }
    })
    fireEvent.change(screen.getByLabelText('缓存输入价格（元 / 百万 tokens，可选）'), {
      target: { value: '1.2' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存价格' }))
    await waitFor(() =>
      expect(savePrice).toHaveBeenLastCalledWith({
        model: 'qwen-max',
        inputPerMillion: 2.4,
        outputPerMillion: 9.6,
        cachedInputPerMillion: 1.2
      })
    )
  })

  it('reports pricing API errors and busy states', async () => {
    const savePrice = vi.fn<UiApi['cost']['savePrice']>(async () => {
      throw new Error('价格保存失败原因')
    })
    renderSettings({ savePrice })
    await screen.findByRole('heading', { name: '价格档位' })
    fireEvent.change(screen.getByLabelText('模型名称'), { target: { value: 'm' } })
    fireEvent.change(screen.getByLabelText('输入价格（元 / 百万 tokens）'), {
      target: { value: '1' }
    })
    fireEvent.change(screen.getByLabelText('输出价格（元 / 百万 tokens）'), {
      target: { value: '2' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存价格' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存价格失败')
    expect(alert).toHaveTextContent('价格保存失败原因')
    // The typed values survive the error.
    expect(screen.getByLabelText('模型名称')).toHaveValue('m')
    cleanup()

    const deletePrice = vi.fn<UiApi['cost']['deletePrice']>(async () => {
      throw new Error('价格删除失败原因')
    })
    renderSettings({
      getPricing: async () => [makeModelPriceView({ model: 'm' })],
      deletePrice
    })
    await screen.findByText('m')
    const pricing = section('价格档位')
    fireEvent.click(within(pricing).getByRole('button', { name: '删除' }))
    fireEvent.click(within(pricing).getByRole('button', { name: '确认删除' }))
    const deleteAlert = await screen.findByRole('alert')
    expect(deleteAlert).toHaveTextContent('删除价格失败')
    expect(deleteAlert).toHaveTextContent('价格删除失败原因')
  })

  it('shows a busy state while saving a price', async () => {
    const pending = new Promise<ReturnType<UiApi['cost']['getPricing']> extends Promise<infer T> ? T : never>(() => {})
    const savePrice = vi.fn<UiApi['cost']['savePrice']>(async () => pending)
    renderSettings({ savePrice })
    await screen.findByRole('heading', { name: '价格档位' })
    fireEvent.change(screen.getByLabelText('模型名称'), { target: { value: 'm' } })
    fireEvent.change(screen.getByLabelText('输入价格（元 / 百万 tokens）'), {
      target: { value: '1' }
    })
    fireEvent.change(screen.getByLabelText('输出价格（元 / 百万 tokens）'), {
      target: { value: '2' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存价格' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled()
    )
  })

  it('validates and saves the global budget and token limit', async () => {
    const setGlobal = vi.fn<UiApi['budget']['setGlobal']>(async (input) =>
      makeGlobalBudgetView({
        monthlyLimit: input.monthlyLimit,
        monthlyTokenLimit: input.monthlyTokenLimit,
        enforcement: input.enforcement
      })
    )
    renderSettings({ setGlobal })
    await screen.findByRole('heading', { name: '项目默认预算' })
    expect(screen.getByLabelText('项目默认月度预算（元）')).toHaveValue('')
    expect(screen.getByLabelText('项目默认月度 Token 上限（tokens）')).toHaveValue('')
    expect(screen.getByLabelText('超预算处理')).toHaveValue('warn')

    fireEvent.click(screen.getByRole('button', { name: '保存预算' }))
    await waitFor(() =>
      expect(setGlobal).toHaveBeenCalledWith({
        monthlyLimit: null,
        monthlyTokenLimit: null,
        enforcement: 'warn'
      })
    )
    expect(await screen.findByText('全书库上限与项目默认预算已保存')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('项目默认月度预算（元）'), { target: { value: '-5' } })
    fireEvent.click(screen.getByRole('button', { name: '保存预算' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('预算金额必须是 0 到 1000000000 之间的数字')
    expect(setGlobal).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByLabelText('项目默认月度预算（元）'), { target: { value: '50' } })
    for (const invalidToken of ['1.5', '-1', '1000000001', 'abc']) {
      fireEvent.change(screen.getByLabelText('项目默认月度 Token 上限（tokens）'), {
        target: { value: invalidToken }
      })
      fireEvent.click(screen.getByRole('button', { name: '保存预算' }))
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Token 上限必须是 0 到 1000000000 之间的整数'
        )
      )
      expect(setGlobal).toHaveBeenCalledTimes(1)
    }

    fireEvent.change(screen.getByLabelText('项目默认月度 Token 上限（tokens）'), {
      target: { value: ' 250000 ' }
    })
    fireEvent.change(screen.getByLabelText('超预算处理'), { target: { value: 'block' } })
    fireEvent.click(screen.getByRole('button', { name: '保存预算' }))
    await waitFor(() =>
      expect(setGlobal).toHaveBeenLastCalledWith({
        monthlyLimit: 50,
        monthlyTokenLimit: 250000,
        enforcement: 'block'
      })
    )
    expect(await screen.findByText('全书库上限与项目默认预算已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('项目默认月度预算（元）')).toHaveValue('50')
    expect(screen.getByLabelText('项目默认月度 Token 上限（tokens）')).toHaveValue('250000')
    expect(screen.getByLabelText('超预算处理')).toHaveValue('block')
  })

  it('reports global budget API errors and busy state', async () => {
    const setGlobal = vi.fn<UiApi['budget']['setGlobal']>(async () => {
      throw new Error('预算保存失败原因')
    })
    renderSettings({ setGlobal })
    await screen.findByRole('heading', { name: '项目默认预算' })
    fireEvent.change(screen.getByLabelText('项目默认月度预算（元）'), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: '保存预算' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent('预算保存失败原因')
    cleanup()

    const pending = new Promise<ReturnType<UiApi['budget']['getGlobal']> extends Promise<infer T> ? T : never>(() => {})
    const hangingSetGlobal = vi.fn<UiApi['budget']['setGlobal']>(async () => pending)
    renderSettings({ setGlobal: hangingSetGlobal })
    const saveBudget = await screen.findByRole('button', { name: '保存预算' })
    fireEvent.click(saveBudget)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled()
    )
  })
})

describe('SettingsPage M12 feature model routing', () => {
  const defaultProvider = makeProviderView({
    id: 'p1',
    name: '我的服务',
    defaultModel: 'gpt-4o-mini',
    hasKey: true,
    keyMask: 'sk-…abcd'
  })
  const routingSettings = makeSettingsView({
    providers: [defaultProvider],
    defaultProviderId: 'p1'
  })
  const routingPrices = [
    makeModelPriceView({
      model: 'gpt-4o-mini',
      inputPerMillion: 1,
      outputPerMillion: 4,
      cachedInputPerMillion: null
    }),
    makeModelPriceView({
      model: 'deepseek-chat',
      inputPerMillion: 2,
      outputPerMillion: 8,
      cachedInputPerMillion: 1
    }),
    makeModelPriceView({
      model: 'gen-model',
      inputPerMillion: 3,
      outputPerMillion: 6,
      cachedInputPerMillion: null
    })
  ]

  function featureRow(label: string): HTMLElement {
    const input = screen.getByLabelText(label)
    const item = input.closest('li')
    if (item === null) throw new Error(`missing feature row for ${label}`)
    return item
  }

  it('renders all eight feature rows with effective model and price hints', async () => {
    const getFeatureModels = vi.fn<UiApi['ai']['getFeatureModels']>(async () =>
      makeFeatureModelList({ generation: 'deepseek-chat', impact: 'unpriced-model' })
    )
    renderSettings({
      getSettings: async () => routingSettings,
      getPricing: async () => routingPrices,
      getFeatureModels
    })

    await screen.findByRole('heading', { name: '按功能模型覆盖' })
    expect(getFeatureModels).toHaveBeenCalledTimes(1)

    const labels = [
      '蓝图模型',
      '生成模型',
      '抽取模型',
      'L1 审阅模型',
      'L2 审阅模型',
      'L3 审阅模型',
      '影响分析模型',
      '故事医生模型'
    ]
    const inputs = labels.map((label) => screen.getByLabelText(label))
    expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual([
      '',
      'deepseek-chat',
      '',
      '',
      '',
      '',
      'unpriced-model',
      ''
    ])
    for (const input of inputs) {
      expect(input).toHaveAttribute('placeholder', '留空使用默认模型')
    }

    const blueprintRow = featureRow('蓝图模型')
    expect(within(blueprintRow).getByText('生效模型：gpt-4o-mini')).toBeInTheDocument()
    expect(
      within(blueprintRow).getByText('输入 ¥1 / 百万 · 输出 ¥4 / 百万')
    ).toBeInTheDocument()
    expect(within(blueprintRow).getByRole('button', { name: '清除' })).toBeDisabled()

    const generationRow = featureRow('生成模型')
    expect(within(generationRow).getByText('生效模型：deepseek-chat')).toBeInTheDocument()
    expect(
      within(generationRow).getByText('输入 ¥2 / 百万 · 输出 ¥8 / 百万 · 缓存输入 ¥1 / 百万')
    ).toBeInTheDocument()
    expect(within(generationRow).getByRole('button', { name: '清除' })).toBeEnabled()

    const impactRow = featureRow('影响分析模型')
    expect(within(impactRow).getByText('生效模型：unpriced-model')).toBeInTheDocument()
    expect(within(impactRow).getByText('未配置价格档位')).toBeInTheDocument()
  })

  it('saves a trimmed feature override and updates the effective model and price hint', async () => {
    const setFeatureModel = vi.fn<UiApi['ai']['setFeatureModel']>(async (input) =>
      makeFeatureModelList({ [input.feature]: input.model })
    )
    renderSettings({
      getSettings: async () => routingSettings,
      getPricing: async () => routingPrices,
      getFeatureModels: async () => makeFeatureModelList(),
      setFeatureModel
    })
    await screen.findByRole('heading', { name: '按功能模型覆盖' })

    const row = featureRow('生成模型')
    fireEvent.change(within(row).getByLabelText('生成模型'), {
      target: { value: '  gen-model  ' }
    })
    fireEvent.click(within(row).getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(setFeatureModel).toHaveBeenCalledWith({ feature: 'generation', model: 'gen-model' })
    )
    expect(await screen.findByText('功能模型已保存')).toBeInTheDocument()
    expect(within(row).getByLabelText('生成模型')).toHaveValue('gen-model')
    expect(within(row).getByText('生效模型：gen-model')).toBeInTheDocument()
    expect(
      within(row).getByText('输入 ¥3 / 百万 · 输出 ¥6 / 百万')
    ).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: '清除' })).toBeEnabled()
  })

  it('validates blank and oversized model names before calling the API', async () => {
    const setFeatureModel = vi.fn<UiApi['ai']['setFeatureModel']>()
    renderSettings({
      getSettings: async () => routingSettings,
      getFeatureModels: async () => makeFeatureModelList(),
      setFeatureModel
    })
    await screen.findByRole('heading', { name: '按功能模型覆盖' })
    const row = featureRow('蓝图模型')

    fireEvent.click(within(row).getByRole('button', { name: '保存' }))
    expect(within(row).getByText('请输入模型名称')).toBeInTheDocument()
    expect(setFeatureModel).not.toHaveBeenCalled()

    fireEvent.change(within(row).getByLabelText('蓝图模型'), {
      target: { value: 'x'.repeat(101) }
    })
    fireEvent.click(within(row).getByRole('button', { name: '保存' }))
    expect(within(row).getByText('模型名称不能超过 100 字')).toBeInTheDocument()
    expect(within(row).queryByText('请输入模型名称')).not.toBeInTheDocument()
    expect(setFeatureModel).not.toHaveBeenCalled()
  })

  it('clears an override with null and restores the provider default model', async () => {
    const setFeatureModel = vi.fn<UiApi['ai']['setFeatureModel']>(async () =>
      makeFeatureModelList()
    )
    renderSettings({
      getSettings: async () => routingSettings,
      getPricing: async () => routingPrices,
      getFeatureModels: async () => makeFeatureModelList({ generation: 'gen-model' }),
      setFeatureModel
    })
    await screen.findByRole('heading', { name: '按功能模型覆盖' })
    const row = featureRow('生成模型')
    expect(within(row).getByText('生效模型：gen-model')).toBeInTheDocument()

    fireEvent.click(within(row).getByRole('button', { name: '清除' }))

    await waitFor(() =>
      expect(setFeatureModel).toHaveBeenCalledWith({ feature: 'generation', model: null })
    )
    expect(await screen.findByText('已恢复默认模型')).toBeInTheDocument()
    expect(within(row).getByLabelText('生成模型')).toHaveValue('')
    expect(within(row).getByText('生效模型：gpt-4o-mini')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: '清除' })).toBeDisabled()
  })

  it('shows save and clear API errors and busy states', async () => {
    const setFeatureModel = vi.fn<UiApi['ai']['setFeatureModel']>(async () => {
      throw new Error('模型保存失败原因')
    })
    renderSettings({
      getSettings: async () => routingSettings,
      getFeatureModels: async () => makeFeatureModelList(),
      setFeatureModel
    })
    await screen.findByRole('heading', { name: '按功能模型覆盖' })
    const row = featureRow('生成模型')
    fireEvent.change(within(row).getByLabelText('生成模型'), {
      target: { value: 'gen-model' }
    })
    fireEvent.click(within(row).getByRole('button', { name: '保存' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('操作失败')
    expect(alert).toHaveTextContent('保存模型失败：模型保存失败原因')
    // The typed value survives the error.
    expect(within(row).getByLabelText('生成模型')).toHaveValue('gen-model')
    cleanup()

    const clearModel = vi.fn<UiApi['ai']['setFeatureModel']>(async () => {
      throw new Error('模型清除失败原因')
    })
    renderSettings({
      getSettings: async () => routingSettings,
      getFeatureModels: async () => makeFeatureModelList({ generation: 'gen-model' }),
      setFeatureModel: clearModel
    })
    await screen.findByRole('heading', { name: '按功能模型覆盖' })
    const clearRow = featureRow('生成模型')
    fireEvent.click(within(clearRow).getByRole('button', { name: '清除' }))
    const clearAlert = await screen.findByRole('alert')
    expect(clearAlert).toHaveTextContent('操作失败')
    expect(clearAlert).toHaveTextContent('清除模型失败：模型清除失败原因')
    cleanup()

    const pending = new Promise<ReturnType<UiApi['ai']['getFeatureModels']> extends Promise<infer T> ? T : never>(() => {})
    const hanging = vi.fn<UiApi['ai']['setFeatureModel']>(async () => pending)
    renderSettings({
      getSettings: async () => routingSettings,
      getFeatureModels: async () => makeFeatureModelList(),
      setFeatureModel: hanging
    })
    await screen.findByRole('heading', { name: '按功能模型覆盖' })
    const busyRow = featureRow('生成模型')
    fireEvent.change(within(busyRow).getByLabelText('生成模型'), {
      target: { value: 'gen-model' }
    })
    fireEvent.click(within(busyRow).getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(within(busyRow).getByRole('button', { name: '保存中…' })).toBeDisabled()
    )
    expect(within(busyRow).getByRole('button', { name: '清除' })).toBeDisabled()
    expect(within(busyRow).getByLabelText('生成模型')).toBeDisabled()
  })
})

describe('SettingsPage M19 AI retry policy', () => {
  it('loads the retry policy, validates locally, and saves a valid retry count', async () => {
    let resolveSave!: (value: { maxRetries: number }) => void
    const pending = new Promise<{ maxRetries: number }>((resolve) => {
      resolveSave = resolve
    })
    const getRetryPolicy = vi.fn<UiApi['ai']['getRetryPolicy']>(async () => ({ maxRetries: 2 }))
    const setRetryPolicy = vi.fn<UiApi['ai']['setRetryPolicy']>(() => pending)
    renderSettings({ getRetryPolicy, setRetryPolicy })

    expect(await screen.findByRole('heading', { name: 'AI 调用重试' })).toBeInTheDocument()
    const input = screen.getByLabelText('失败重试次数')
    expect(input).toHaveValue('2')
    const saveButton = screen.getByRole('button', { name: '保存重试策略' })

    for (const invalid of ['-1', '6', '1.5', 'abc', '']) {
      fireEvent.change(input, { target: { value: invalid } })
      fireEvent.click(saveButton)
      expect(await screen.findByRole('alert')).toHaveTextContent('请输入 0 到 5 之间的整数')
    }
    expect(setRetryPolicy).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: ' 4 ' } })
    fireEvent.click(saveButton)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled()
    )
    expect(setRetryPolicy).toHaveBeenCalledWith({ maxRetries: 4 })

    resolveSave({ maxRetries: 4 })
    expect(await screen.findByText('重试策略已保存')).toBeInTheDocument()
    expect(input).toHaveValue('4')
    expect(screen.getByRole('button', { name: '保存重试策略' })).toBeEnabled()
    expect(getRetryPolicy).toHaveBeenCalledTimes(1)
  })

  it('shows retry policy save errors through the shared alert', async () => {
    const setRetryPolicy = vi.fn<UiApi['ai']['setRetryPolicy']>(async () => {
      throw new UiError('INTERNAL', '存储不可写')
    })
    renderSettings({ setRetryPolicy })
    await screen.findByRole('heading', { name: 'AI 调用重试' })
    fireEvent.change(screen.getByLabelText('失败重试次数'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: '保存重试策略' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent('存储不可写')
    expect(screen.getByRole('button', { name: '保存重试策略' })).toBeEnabled()
    expect(screen.getByLabelText('失败重试次数')).toHaveValue('1')
  })
})

describe('SettingsPage M35 L1 context budget', () => {
  it('loads the L1 context budget, validates locally, and saves a valid budget', async () => {
    let resolveSave!: (value: { budgetTokens: number }) => void
    const pending = new Promise<{ budgetTokens: number }>((resolve) => {
      resolveSave = resolve
    })
    const getL1ContextBudget = vi.fn<UiApi['ai']['getL1ContextBudget']>(async () => ({
      budgetTokens: 24000
    }))
    const setL1ContextBudget = vi.fn<UiApi['ai']['setL1ContextBudget']>(() => pending)
    renderSettings({ getL1ContextBudget, setL1ContextBudget })

    expect(await screen.findByRole('heading', { name: 'L1 审阅上下文预算' })).toBeInTheDocument()
    const input = screen.getByLabelText('L1 上下文预算（tokens）')
    expect(input).toHaveValue('24000')
    const saveButton = screen.getByRole('button', { name: '保存上下文预算' })

    for (const invalid of ['999', '100001', '1.5', 'abc', '']) {
      fireEvent.change(input, { target: { value: invalid } })
      fireEvent.click(saveButton)
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent(
          'L1 上下文预算必须是 1000 到 100000 之间的整数'
        )
      )
    }
    expect(setL1ContextBudget).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: ' 32000 ' } })
    fireEvent.click(saveButton)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled()
    )
    expect(setL1ContextBudget).toHaveBeenCalledWith({ budgetTokens: 32000 })

    resolveSave({ budgetTokens: 32000 })
    expect(await screen.findByText('L1 上下文预算已保存')).toBeInTheDocument()
    expect(input).toHaveValue('32000')
    expect(screen.getByRole('button', { name: '保存上下文预算' })).toBeEnabled()
    expect(getL1ContextBudget).toHaveBeenCalledTimes(1)
  })

  it('shows L1 context budget save errors through the shared alert', async () => {
    const setL1ContextBudget = vi.fn<UiApi['ai']['setL1ContextBudget']>(async () => {
      throw new UiError('INTERNAL', '存储不可写')
    })
    renderSettings({ setL1ContextBudget })
    await screen.findByRole('heading', { name: 'L1 审阅上下文预算' })
    fireEvent.change(screen.getByLabelText('L1 上下文预算（tokens）'), {
      target: { value: '20000' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存上下文预算' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent('存储不可写')
    expect(screen.getByRole('button', { name: '保存上下文预算' })).toBeEnabled()
    expect(screen.getByLabelText('L1 上下文预算（tokens）')).toHaveValue('20000')
  })
})
