import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError, type AiProviderInput, type AiSettingsInput } from '@novel-studio/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { MemorySecretStore } from '../secrets/memorySecretStore'
import type { SecretStore } from '../secrets/secretStore'
import { FakeAiProvider } from './providers/fake'
import { AiSettingsService } from './settings'
import type { AiGenerationResult, AiProvider, AiProviderConfig } from './types'

const RAW_KEY = 'sk-1234567890abcd'

function providerInput(overrides: Partial<AiProviderInput> = {}): AiProviderInput {
  return {
    id: 'p1',
    name: 'DeepSeek',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: RAW_KEY,
    defaultModel: 'deepseek-chat',
    ...overrides
  }
}

function settingsInput(overrides: Partial<AiProviderInput> = {}): AiSettingsInput {
  return { provider: providerInput(overrides) }
}

function createStubProvider(connection: () => Promise<void>): AiProvider {
  return {
    async generateObject<T>(): Promise<AiGenerationResult<T>> {
      throw new AppError('INTERNAL', '测试桩不提供生成能力')
    },
    testConnection: connection
  }
}

interface SettingsFixture {
  dir: string
  library: SqliteDatabase
  secrets: SecretStore
  service: AiSettingsService
  factoryCalls: Array<{ config: AiProviderConfig; secret: string }>
}

/** Secret store whose reads fail (e.g. corrupt ciphertext) but writes work. */
class UnreadableSecretStore implements SecretStore {
  readonly inner = new MemorySecretStore()

  async get(): Promise<string | null> {
    throw new AppError('INTERNAL', '无法解密已保存的 API Key，请重新输入')
  }

  async set(key: string, value: string): Promise<void> {
    await this.inner.set(key, value)
  }

  async delete(key: string): Promise<void> {
    await this.inner.delete(key)
  }
}

function createFixture(
  provider: AiProvider = new FakeAiProvider(),
  secrets: SecretStore = new MemorySecretStore()
): SettingsFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-ai-settings-'))
  const library = openSqlite(join(dir, 'library.db'))
  applyLibraryMigrations(library)
  const factoryCalls: Array<{ config: AiProviderConfig; secret: string }> = []
  const service = new AiSettingsService({
    library,
    secretStore: secrets,
    providerFactory: (config, secret) => {
      factoryCalls.push({ config, secret })
      return provider
    }
  })
  return { dir, library, secrets, service, factoryCalls }
}

function dispose(fixture: SettingsFixture): void {
  fixture.library.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

describe('AiSettingsService', () => {
  let fixture: SettingsFixture

  beforeEach(() => {
    fixture = createFixture()
  })

  afterEach(() => {
    dispose(fixture)
  })

  function replaceFixture(provider: AiProvider): void {
    dispose(fixture)
    fixture = createFixture(provider)
  }

  function replaceFixtureWithStore(secretStore: SecretStore): void {
    dispose(fixture)
    fixture = createFixture(new FakeAiProvider(), secretStore)
  }

  it('stores the key only in the secret store and returns a masked view', async () => {
    await fixture.service.save(settingsInput())

    const view = await fixture.service.getView()
    expect(view.providers).toHaveLength(1)
    expect(view.providers[0]).toMatchObject({
      id: 'p1',
      name: 'DeepSeek',
      protocol: 'openai_compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      defaultModel: 'deepseek-chat',
      enabled: true,
      hasKey: true,
      keyMask: 'sk-…abcd'
    })
    expect(view.defaultProviderId).toBe('p1')

    expect(await fixture.secrets.get('ai:p1')).toBe(RAW_KEY)
    expect(JSON.stringify(view)).not.toContain(RAW_KEY)
    expect(JSON.stringify(view)).not.toContain('1234567890')

    const providerRow = fixture.library
      .prepare<[string], Record<string, unknown>>('SELECT * FROM ai_providers WHERE id = ?')
      .get('p1')
    expect(providerRow?.key_ref).toBe('ai:p1')
    expect(JSON.stringify(providerRow)).not.toContain(RAW_KEY)

    const setting = fixture.library
      .prepare<[string], { value_json: string }>(
        'SELECT value_json FROM app_settings WHERE key = ?'
      )
      .get('ai.defaultProviderId')
    expect(setting).toBeDefined()
    expect(JSON.parse(setting?.value_json ?? 'null')).toBe('p1')
  })

  it('masks short keys without exposing them', async () => {
    await fixture.service.save(settingsInput({ id: 'short', apiKey: 'abc123' }))

    const view = await fixture.service.getView()
    expect(view.providers[0]).toMatchObject({ id: 'short', hasKey: true, keyMask: '••••' })
    expect(JSON.stringify(view)).not.toContain('abc123')
  })

  it('fully masks a 12-character key', async () => {
    await fixture.service.save(settingsInput({ id: 'medium', apiKey: 'abcdefghijkl' }))

    const view = await fixture.service.getView()
    expect(view.providers[0]).toMatchObject({ id: 'medium', hasKey: true, keyMask: '••••' })
    expect(JSON.stringify(view)).not.toContain('abcdefghijkl')
  })

  it('does not reject getView when a stored key cannot be read', async () => {
    replaceFixtureWithStore(new UnreadableSecretStore())
    const now = '2026-01-01T00:00:00.000Z'
    fixture.library
      .prepare<
        [string, string, string, string, string, string, string, string]
      >(
        `INSERT INTO ai_providers (
           id, name, protocol, base_url, default_model, key_ref, enabled, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        'p1',
        'DeepSeek',
        'openai_compatible',
        'https://api.deepseek.com/v1',
        'deepseek-chat',
        'ai:p1',
        now,
        now
      )

    const view = await fixture.service.getView()

    expect(view.providers).toHaveLength(1)
    expect(view.providers[0]).toMatchObject({ id: 'p1', hasKey: false, keyMask: null })
    expect(JSON.stringify(view)).not.toContain(RAW_KEY)
  })

  it('saves a replacement key even when the previous key cannot be read', async () => {
    const secrets = new UnreadableSecretStore()
    replaceFixtureWithStore(secrets)

    const view = await fixture.service.save(settingsInput())

    expect(view.providers).toHaveLength(1)
    expect(await secrets.inner.get('ai:p1')).toBe(RAW_KEY)
    const providerRow = fixture.library
      .prepare<[string], { key_ref: string | null }>(
        'SELECT key_ref FROM ai_providers WHERE id = ?'
      )
      .get('p1')
    expect(providerRow?.key_ref).toBe('ai:p1')
  })

  it('clears a key and reports hasKey false', async () => {
    await fixture.service.save(settingsInput())
    const view = await fixture.service.clearKey('p1')

    expect(view.providers[0]).toMatchObject({ hasKey: false, keyMask: null })
    expect(await fixture.secrets.get('ai:p1')).toBeNull()

    const providerRow = fixture.library
      .prepare<[string], { key_ref: string | null }>(
        'SELECT key_ref FROM ai_providers WHERE id = ?'
      )
      .get('p1')
    expect(providerRow?.key_ref).toBeNull()
  })

  it('rejects an invalid base URL or empty key with INVALID_INPUT', async () => {
    await expect(
      fixture.service.save(settingsInput({ baseUrl: 'not-a-url' }))
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(fixture.service.save(settingsInput({ apiKey: '' }))).rejects.toMatchObject({
      code: 'INVALID_INPUT'
    })

    expect(await fixture.secrets.get('ai:p1')).toBeNull()
    expect(await fixture.service.getView()).toEqual({
      providers: [],
      defaultProviderId: null
    })
  })

  it('upserts an existing provider without duplicating it', async () => {
    await fixture.service.save(settingsInput())
    const view = await fixture.service.save(
      settingsInput({ name: 'DeepSeek 2', defaultModel: 'deepseek-reasoner' })
    )

    expect(view.providers).toHaveLength(1)
    expect(view.providers[0]).toMatchObject({
      id: 'p1',
      name: 'DeepSeek 2',
      defaultModel: 'deepseek-reasoner',
      hasKey: true
    })
  })

  it('uses the explicit default provider when several exist', async () => {
    await fixture.service.save(settingsInput())
    await fixture.service.save({
      provider: providerInput({ id: 'p2', name: 'Anthropic', protocol: 'anthropic' }),
      defaultProviderId: 'p2'
    })

    const view = await fixture.service.getView()
    expect(view.providers.map((provider) => provider.id)).toEqual(['p1', 'p2'])
    expect(view.defaultProviderId).toBe('p2')
  })

  it('resolve throws AI_NOT_CONFIGURED when nothing is configured', async () => {
    await expect(fixture.service.resolve()).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED'
    })
  })

  it('resolve throws AI_NOT_CONFIGURED when the provider key is missing', async () => {
    await fixture.service.save(settingsInput())
    await fixture.service.clearKey('p1')

    await expect(fixture.service.resolve('p1')).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED'
    })
  })

  it('resolve builds the default provider and honors a model override', async () => {
    const fake = new FakeAiProvider()
    replaceFixture(fake)

    await fixture.service.save(settingsInput())

    const resolved = await fixture.service.resolve()
    expect(resolved.provider).toBe(fake)
    expect(resolved.providerId).toBe('p1')
    expect(resolved.model).toBe('deepseek-chat')
    expect(fixture.factoryCalls).toEqual([
      {
        config: {
          id: 'p1',
          name: 'DeepSeek',
          protocol: 'openai_compatible',
          baseUrl: 'https://api.deepseek.com/v1',
          defaultModel: 'deepseek-chat'
        },
        secret: RAW_KEY
      }
    ])

    const overridden = await fixture.service.resolve(undefined, 'deepseek-reasoner')
    expect(overridden.model).toBe('deepseek-reasoner')
  })

  it('testConnection returns a success message with Chinese copy', async () => {
    await fixture.service.save(settingsInput())

    await expect(fixture.service.testConnection('p1')).resolves.toEqual({
      ok: true,
      message: '连接成功'
    })
  })

  it('testConnection maps auth and timeout errors to Chinese messages', async () => {
    replaceFixture(
      createStubProvider(async () => {
        throw new AppError('AI_HTTP_401', '认证失败（HTTP 401）')
      })
    )
    await fixture.service.save(settingsInput())
    await expect(fixture.service.testConnection('p1')).resolves.toEqual({
      ok: false,
      message: '认证失败：API Key 无效或已过期'
    })

    replaceFixture(
      createStubProvider(async () => {
        throw new AppError('AI_HTTP_TIMEOUT', '请求超时')
      })
    )
    await fixture.service.save(settingsInput())
    await expect(fixture.service.testConnection('p1')).resolves.toEqual({
      ok: false,
      message: '连接超时，请检查网络或 Base URL'
    })
  })

  it('testConnection reports a missing key without calling the provider', async () => {
    await fixture.service.save(settingsInput())
    await fixture.service.clearKey('p1')

    await expect(fixture.service.testConnection('p1')).resolves.toEqual({
      ok: false,
      message: '服务商未配置 API Key'
    })
    expect(fixture.factoryCalls).toHaveLength(0)
  })
})

/** Secret store whose deletes fail, to prove a failed secret removal aborts deletion. */
class FailingDeleteSecretStore implements SecretStore {
  readonly inner = new MemorySecretStore()

  async get(key: string): Promise<string | null> {
    return this.inner.get(key)
  }

  async set(key: string, value: string): Promise<void> {
    await this.inner.set(key, value)
  }

  async delete(): Promise<void> {
    throw new AppError('INTERNAL', '无法删除密钥')
  }
}

describe('AiSettingsService provider lifecycle', () => {
  let fixture: SettingsFixture

  beforeEach(() => {
    fixture = createFixture()
  })

  afterEach(() => {
    dispose(fixture)
  })

  async function saveDefaults(): Promise<void> {
    await fixture.service.save(settingsInput())
    await fixture.service.save({
      provider: providerInput({ id: 'p2', name: 'Anthropic', protocol: 'anthropic', apiKey: 'sk-222222222222' }),
      defaultProviderId: 'p1'
    })
    await fixture.service.save({
      provider: providerInput({ id: 'p3', name: 'Local', baseUrl: 'http://localhost:11434/v1', apiKey: 'sk-333333333333' }),
      defaultProviderId: 'p1'
    })
  }

  it('deletes a non-default provider and its stored secret', async () => {
    await saveDefaults()

    const view = await fixture.service.deleteProvider('p2')

    expect(view.providers.map((provider) => provider.id)).toEqual(['p1', 'p3'])
    expect(view.defaultProviderId).toBe('p1')
    expect(await fixture.secrets.get('ai:p2')).toBeNull()
    expect(await fixture.secrets.get('ai:p1')).toBe(RAW_KEY)
  })

  it('reassigns the default to the oldest remaining provider, then clears it', async () => {
    await saveDefaults()

    const afterFirst = await fixture.service.deleteProvider('p1')
    expect(afterFirst.defaultProviderId).toBe('p2')
    expect(afterFirst.providers.map((provider) => provider.id)).toEqual(['p2', 'p3'])
    expect(await fixture.secrets.get('ai:p1')).toBeNull()

    const afterSecond = await fixture.service.deleteProvider('p2')
    expect(afterSecond.defaultProviderId).toBe('p3')

    const afterLast = await fixture.service.deleteProvider('p3')
    expect(afterLast).toEqual({ providers: [], defaultProviderId: null })
    await expect(fixture.service.resolve()).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' })
  })

  it('rejects deleting a missing provider with NOT_FOUND', async () => {
    await expect(fixture.service.deleteProvider('missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'AI 服务商不存在'
    })
  })

  it('keeps the row and default intact when deleting the secret fails', async () => {
    const secrets = new FailingDeleteSecretStore()
    const failDir = mkdtempSync(join(tmpdir(), 'novel-studio-ai-settings-fail-'))
    const library = openSqlite(join(failDir, 'library.db'))
    applyLibraryMigrations(library)
    const service = new AiSettingsService({ library, secretStore: secrets })
    try {
      await service.save(settingsInput())
      await expect(service.deleteProvider('p1')).rejects.toMatchObject({
        message: '无法删除密钥'
      })
      const view = await service.getView()
      expect(view.providers.map((provider) => provider.id)).toEqual(['p1'])
      expect(view.defaultProviderId).toBe('p1')
      expect(await secrets.get('ai:p1')).toBe(RAW_KEY)
    } finally {
      library.close()
      rmSync(failDir, { recursive: true, force: true })
    }
  })

  it('switches the default provider and rejects missing or disabled ones', async () => {
    await saveDefaults()

    const view = await fixture.service.setDefaultProvider('p3')
    expect(view.defaultProviderId).toBe('p3')

    await expect(fixture.service.setDefaultProvider('missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'AI 服务商不存在'
    })

    await fixture.service.setProviderEnabled('p2', false)
    await expect(fixture.service.setDefaultProvider('p2')).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: '已停用的服务商不能设为默认'
    })
    expect((await fixture.service.getView()).defaultProviderId).toBe('p3')
  })

  it('enables and disables non-default providers and protects the default', async () => {
    await saveDefaults()

    const disabled = await fixture.service.setProviderEnabled('p2', false)
    expect(disabled.providers.find((provider) => provider.id === 'p2')).toMatchObject({
      enabled: false,
      hasKey: true
    })
    expect(disabled.defaultProviderId).toBe('p1')

    const enabled = await fixture.service.setProviderEnabled('p2', true)
    expect(enabled.providers.find((provider) => provider.id === 'p2')?.enabled).toBe(true)

    await expect(fixture.service.setProviderEnabled('p1', false)).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: '默认服务商不能停用，请先将其他服务商设为默认'
    })
    expect((await fixture.service.getView()).providers.find((p) => p.id === 'p1')?.enabled).toBe(true)

    await expect(fixture.service.setProviderEnabled('missing', false)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'AI 服务商不存在'
    })
  })

  it('updates updated_at when enabling or disabling a provider', async () => {
    await fixture.service.save(settingsInput())
    await fixture.service.save({
      provider: providerInput({ id: 'p2', name: 'Anthropic', protocol: 'anthropic' }),
      defaultProviderId: 'p1'
    })
    fixture.library
      .prepare('UPDATE ai_providers SET updated_at = ? WHERE id = ?')
      .run('2000-01-01T00:00:00.000Z', 'p2')

    await fixture.service.setProviderEnabled('p2', false)

    const row = fixture.library
      .prepare<[string], { updated_at: string }>('SELECT updated_at FROM ai_providers WHERE id = ?')
      .get('p2')
    expect(row?.updated_at).not.toBe('2000-01-01T00:00:00.000Z')
    expect(Number.isFinite(Date.parse(row?.updated_at ?? ''))).toBe(true)
  })

  it('resolve rejects disabled providers with a typed message', async () => {
    await saveDefaults()
    await fixture.service.setProviderEnabled('p2', false)

    await expect(fixture.service.resolve('p2')).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
      message: 'AI 服务商已停用，请启用或选择其它默认服务商'
    })

    // The default provider still resolves normally.
    await expect(fixture.service.resolve()).resolves.toMatchObject({ providerId: 'p1' })

    // A default that was disabled out-of-band is rejected too.
    fixture.library.prepare('UPDATE ai_providers SET enabled = 0 WHERE id = ?').run('p1')
    await expect(fixture.service.resolve()).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
      message: 'AI 服务商已停用，请启用或选择其它默认服务商'
    })
  })

  it('saving a disabled provider with a fresh key re-enables it', async () => {
    await saveDefaults()
    await fixture.service.setProviderEnabled('p2', false)

    const view = await fixture.service.save({
      provider: providerInput({
        id: 'p2',
        name: 'Anthropic',
        protocol: 'anthropic',
        apiKey: 'sk-new-key-999999'
      }),
      defaultProviderId: 'p1'
    })

    expect(view.providers.find((provider) => provider.id === 'p2')).toMatchObject({
      enabled: true,
      keyMask: 'sk-…9999'
    })
    await expect(fixture.service.resolve('p2')).resolves.toMatchObject({ providerId: 'p2' })
  })
})

describe('AiSettingsService feature model overrides', () => {
  let fixture: SettingsFixture

  beforeEach(() => {
    fixture = createFixture()
  })

  afterEach(() => {
    dispose(fixture)
  })

  const ROUTING_ORDER = [
    'blueprint',
    'generation',
    'extraction',
    'review_l1',
    'review_l2',
    'review_l3',
    'impact',
    'story_doctor'
  ] as const

  function allNull(): Array<{ feature: string; model: null }> {
    return ROUTING_ORDER.map((feature) => ({ feature, model: null }))
  }

  it('returns every routing feature in canonical order with null models by default', async () => {
    expect(await fixture.service.getFeatureModels()).toEqual(allNull())
  })

  it('stores trimmed overrides sparsely and persists them across instances', async () => {
    const updated = await fixture.service.setFeatureModel({
      feature: 'generation',
      model: '  gen-model  '
    })
    expect(updated).toEqual(
      allNull().map((row) => (row.feature === 'generation' ? { feature: 'generation', model: 'gen-model' } : row))
    )

    await fixture.service.setFeatureModel({ feature: 'extraction', model: 'cheap-model' })
    const all = await fixture.service.getFeatureModels()
    expect(all.find((row) => row.feature === 'generation')).toEqual({
      feature: 'generation',
      model: 'gen-model'
    })
    expect(all.find((row) => row.feature === 'extraction')).toEqual({
      feature: 'extraction',
      model: 'cheap-model'
    })
    expect(all).toHaveLength(8)

    const raw = fixture.library
      .prepare<[string], { value_json: string; updated_at: string }>(
        'SELECT value_json, updated_at FROM app_settings WHERE key = ?'
      )
      .get('ai.featureModels')
    expect(JSON.parse(raw?.value_json ?? 'null')).toEqual({
      generation: 'gen-model',
      extraction: 'cheap-model'
    })
    expect(Number.isFinite(Date.parse(raw?.updated_at ?? ''))).toBe(true)

    const fresh = new AiSettingsService({
      library: fixture.library,
      secretStore: fixture.secrets
    })
    expect((await fresh.getFeatureModels()).filter((row) => row.model !== null)).toEqual([
      { feature: 'generation', model: 'gen-model' },
      { feature: 'extraction', model: 'cheap-model' }
    ])
  })

  it('updates an existing override and clears it with null', async () => {
    await fixture.service.setFeatureModel({ feature: 'review_l1', model: 'fast-model' })
    await fixture.service.setFeatureModel({ feature: 'review_l1', model: 'better-model' })
    expect(
      (await fixture.service.getFeatureModels()).find((row) => row.feature === 'review_l1')
    ).toEqual({ feature: 'review_l1', model: 'better-model' })

    const cleared = await fixture.service.setFeatureModel({ feature: 'review_l1', model: null })
    expect(cleared).toEqual(allNull())
    const raw = fixture.library
      .prepare<[string], { value_json: string }>(
        'SELECT value_json FROM app_settings WHERE key = ?'
      )
      .get('ai.featureModels')
    expect(raw).toBeDefined()
    expect(JSON.parse(raw?.value_json ?? 'null')).toEqual({})
  })

  it('reads corrupt or partially invalid stored overrides as absent', async () => {
    const setRaw = (valueJson: string): void => {
      fixture.library
        .prepare<[string, string, string]>(
          `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET
             value_json = excluded.value_json,
             updated_at = excluded.updated_at`
        )
        .run('ai.featureModels', valueJson, '2026-01-01T00:00:00.000Z')
    }

    setRaw('{not json')
    expect(await fixture.service.getFeatureModels()).toEqual(allNull())

    setRaw(JSON.stringify(['generation', 'gen-model']))
    expect(await fixture.service.getFeatureModels()).toEqual(allNull())

    setRaw(
      JSON.stringify({
        generation: '  gen-model  ',
        blueprint: '   ',
        extraction: 5,
        review_l1: 'x'.repeat(101),
        unknown_feature: 'm',
        impact: 'impact-model'
      })
    )
    expect(await fixture.service.getFeatureModels()).toEqual(
      allNull().map((row) => {
        if (row.feature === 'generation') return { feature: 'generation', model: 'gen-model' }
        if (row.feature === 'impact') return { feature: 'impact', model: 'impact-model' }
        return row
      })
    )
  })

  it('rejects invalid features and model names without writing', async () => {
    const invalidFeatures = ['plan', 'other', 'unknown', '', 1]
    for (const feature of invalidFeatures) {
      try {
        await fixture.service.setFeatureModel({
          feature,
          model: 'm'
        } as unknown as { feature: 'blueprint'; model: string | null })
        expect.unreachable('setFeatureModel should have thrown')
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe('AI 功能无效')
      }
    }
    const invalidModels: unknown[] = ['', '   ', 'x'.repeat(101), 5]
    for (const model of invalidModels) {
      try {
        await fixture.service.setFeatureModel({
          feature: 'blueprint',
          model
        } as unknown as { feature: 'blueprint'; model: string | null })
        expect.unreachable('setFeatureModel should have thrown')
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe('模型名称不能为空且不超过 100 字')
      }
    }
    expect(await fixture.service.getFeatureModels()).toEqual(allNull())
    expect(
      fixture.library
        .prepare<[string], { value_json: string }>(
          'SELECT value_json FROM app_settings WHERE key = ?'
        )
        .get('ai.featureModels')
    ).toBeUndefined()
  })

  it('resolves overrides per feature and falls back to the provider default model', async () => {
    await fixture.service.save(settingsInput())
    await fixture.service.setFeatureModel({ feature: 'generation', model: 'gen-model' })

    await expect(fixture.service.resolveForFeature('generation')).resolves.toMatchObject({
      providerId: 'p1',
      model: 'gen-model'
    })
    await expect(fixture.service.resolveForFeature('blueprint')).resolves.toMatchObject({
      providerId: 'p1',
      model: 'deepseek-chat'
    })

    // Explicit resolve calls are not affected by stored overrides.
    await expect(fixture.service.resolve()).resolves.toMatchObject({ model: 'deepseek-chat' })
    await expect(fixture.service.resolve(undefined, 'explicit-model')).resolves.toMatchObject({
      model: 'explicit-model'
    })

    await fixture.service.setFeatureModel({ feature: 'generation', model: null })
    await expect(fixture.service.resolveForFeature('generation')).resolves.toMatchObject({
      model: 'deepseek-chat'
    })
  })

  it('keeps missing, keyless, and disabled provider errors for feature resolution', async () => {
    await expect(fixture.service.resolveForFeature('generation')).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED'
    })

    await fixture.service.save(settingsInput())
    await fixture.service.save({
      provider: providerInput({ id: 'p2', name: 'Second', protocol: 'anthropic' }),
      defaultProviderId: 'p1'
    })
    await fixture.service.setFeatureModel({ feature: 'generation', model: 'gen-model' })
    await fixture.service.clearKey('p1')
    await expect(fixture.service.resolveForFeature('generation')).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
      message: 'AI 服务商未配置 API Key'
    })

    await fixture.service.save(settingsInput())
    await fixture.service.save({
      provider: providerInput({ id: 'p2', name: 'Second', protocol: 'anthropic' }),
      defaultProviderId: 'p1'
    })
    await fixture.service.setProviderEnabled('p2', false)
    await fixture.service.setDefaultProvider('p2').catch(() => undefined)
    // Directly disable the default to prove resolveForFeature reuses the disabled check.
    fixture.library.prepare('UPDATE ai_providers SET enabled = 0 WHERE id = ?').run('p1')
    await expect(fixture.service.resolveForFeature('generation')).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
      message: 'AI 服务商已停用，请启用或选择其它默认服务商'
    })
  })
})

describe('AiSettingsService project feature model overrides', () => {
  let fixture: SettingsFixture
  let projectDb: SqliteDatabase

  const ROUTING_ORDER = [
    'blueprint',
    'generation',
    'extraction',
    'review_l1',
    'review_l2',
    'review_l3',
    'impact',
    'story_doctor'
  ] as const

  function allNull(globalModels: Partial<Record<(typeof ROUTING_ORDER)[number], string>> = {}) {
    return ROUTING_ORDER.map((feature) => ({
      feature,
      globalModel: globalModels[feature] ?? null,
      projectModel: null
    }))
  }

  function setProjectSettings(value: string | null): void {
    projectDb
      .prepare('UPDATE project SET ai_settings_json = ?, updated_at = ?')
      .run(value, '2000-01-01T00:00:00.000Z')
  }

  function readProjectSettings(): { raw: string | null; updatedAt: string | null } {
    const row = projectDb
      .prepare<[], { ai_settings_json: string | null; updated_at: string }>(
        'SELECT ai_settings_json, updated_at FROM project LIMIT 1'
      )
      .get()
    return { raw: row?.ai_settings_json ?? null, updatedAt: row?.updated_at ?? null }
  }

  beforeEach(() => {
    fixture = createFixture()
    projectDb = openSqlite(join(fixture.dir, 'project.db'))
    applyProjectMigrations(projectDb)
    projectDb
      .prepare('INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('project-1', '测试项目', '2026-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z')
  })

  afterEach(() => {
    projectDb.close()
    dispose(fixture)
  })

  it('returns every routing feature with global and project models null by default', async () => {
    expect(await fixture.service.getProjectFeatureModels(projectDb)).toEqual(allNull())

    setProjectSettings(JSON.stringify({ budget: { monthlyLimit: 10 } }))
    expect(await fixture.service.getProjectFeatureModels(projectDb)).toEqual(allNull())
  })

  it('reflects global overrides alongside the project rows', async () => {
    await fixture.service.setFeatureModel({ feature: 'blueprint', model: 'global-bp' })

    expect(await fixture.service.getProjectFeatureModels(projectDb)).toEqual(
      allNull({ blueprint: 'global-bp' })
    )
  })

  it('stores trimmed project overrides while preserving other project settings', async () => {
    setProjectSettings(JSON.stringify({ budget: { monthlyLimit: 25 }, note: 'keep' }))

    const saved = await fixture.service.setProjectFeatureModel(projectDb, {
      feature: 'blueprint',
      model: '  project-bp  '
    })
    expect(saved).toEqual(
      allNull().map((row) =>
        row.feature === 'blueprint' ? { ...row, projectModel: 'project-bp' } : row
      )
    )
    expect(JSON.parse(readProjectSettings().raw ?? 'null')).toEqual({
      budget: { monthlyLimit: 25 },
      note: 'keep',
      modelOverrides: { blueprint: 'project-bp' }
    })
    expect(readProjectSettings().updatedAt).not.toBe('2000-01-01T00:00:00.000Z')
    expect(Number.isFinite(Date.parse(readProjectSettings().updatedAt ?? ''))).toBe(true)

    const fresh = new AiSettingsService({
      library: fixture.library,
      secretStore: fixture.secrets
    })
    expect(
      (await fresh.getProjectFeatureModels(projectDb)).find((row) => row.feature === 'blueprint')
    ).toEqual({ feature: 'blueprint', globalModel: null, projectModel: 'project-bp' })

    await fixture.service.setProjectFeatureModel(projectDb, {
      feature: 'generation',
      model: 'project-gen'
    })
    await fixture.service.setProjectFeatureModel(projectDb, {
      feature: 'blueprint',
      model: null
    })
    expect(JSON.parse(readProjectSettings().raw ?? 'null')).toEqual({
      budget: { monthlyLimit: 25 },
      note: 'keep',
      modelOverrides: { generation: 'project-gen' }
    })
    await fixture.service.setProjectFeatureModel(projectDb, {
      feature: 'generation',
      model: null
    })
    expect(JSON.parse(readProjectSettings().raw ?? 'null')).toEqual({
      budget: { monthlyLimit: 25 },
      note: 'keep'
    })
    expect(await fixture.service.getProjectFeatureModels(projectDb)).toEqual(allNull())
  })

  it('treats corrupt or partially invalid stored overrides as absent', async () => {
    setProjectSettings('not json')
    expect(await fixture.service.getProjectFeatureModels(projectDb)).toEqual(allNull())

    setProjectSettings(JSON.stringify({ modelOverrides: ['generation'] }))
    expect(await fixture.service.getProjectFeatureModels(projectDb)).toEqual(allNull())

    setProjectSettings(
      JSON.stringify({
        modelOverrides: {
          generation: '  project-gen  ',
          blueprint: '   ',
          extraction: 5,
          review_l1: 'x'.repeat(101),
          unknown_feature: 'm',
          review_l2: 'project-review'
        }
      })
    )
    expect(await fixture.service.getProjectFeatureModels(projectDb)).toEqual(
      allNull().map((row) => {
        if (row.feature === 'generation') return { ...row, projectModel: 'project-gen' }
        if (row.feature === 'review_l2') return { ...row, projectModel: 'project-review' }
        return row
      })
    )

    // Writing over corrupt JSON starts from a clean object.
    setProjectSettings('{broken')
    await fixture.service.setProjectFeatureModel(projectDb, {
      feature: 'impact',
      model: 'impact-project'
    })
    expect(JSON.parse(readProjectSettings().raw ?? 'null')).toEqual({
      modelOverrides: { impact: 'impact-project' }
    })
  })

  it('rejects invalid features and model names without touching project settings', async () => {
    setProjectSettings(JSON.stringify({ budget: { monthlyLimit: 5 } }))
    const before = readProjectSettings()

    for (const feature of ['plan', 'other', 'unknown', '', 1]) {
      try {
        await fixture.service.setProjectFeatureModel(projectDb, {
          feature,
          model: 'm'
        } as unknown as { feature: 'blueprint'; model: string | null })
        expect.unreachable('setProjectFeatureModel should have thrown')
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe('AI 功能无效')
      }
    }
    for (const model of ['', '   ', 'x'.repeat(101), 5]) {
      try {
        await fixture.service.setProjectFeatureModel(projectDb, {
          feature: 'blueprint',
          model
        } as unknown as { feature: 'blueprint'; model: string | null })
        expect.unreachable('setProjectFeatureModel should have thrown')
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe('INVALID_INPUT')
        expect((error as AppError).message).toBe('模型名称不能为空且不超过 100 字')
      }
    }
    expect(readProjectSettings()).toEqual(before)
  })

  it('resolves project override, then global override, then provider default model', async () => {
    await fixture.service.save(settingsInput())
    await fixture.service.setFeatureModel({ feature: 'blueprint', model: 'global-bp' })
    await fixture.service.setFeatureModel({ feature: 'generation', model: 'global-gen' })
    await fixture.service.setProjectFeatureModel(projectDb, {
      feature: 'blueprint',
      model: 'project-bp'
    })

    await expect(
      fixture.service.resolveForFeature('blueprint', projectDb)
    ).resolves.toMatchObject({ providerId: 'p1', model: 'project-bp' })
    await expect(
      fixture.service.resolveForFeature('generation', projectDb)
    ).resolves.toMatchObject({ model: 'global-gen' })
    await expect(
      fixture.service.resolveForFeature('extraction', projectDb)
    ).resolves.toMatchObject({ model: 'deepseek-chat' })

    // Without a project database the M12 global behavior is unchanged.
    await expect(fixture.service.resolveForFeature('blueprint')).resolves.toMatchObject({
      model: 'global-bp'
    })

    await fixture.service.setProjectFeatureModel(projectDb, {
      feature: 'blueprint',
      model: null
    })
    await expect(
      fixture.service.resolveForFeature('blueprint', projectDb)
    ).resolves.toMatchObject({ model: 'global-bp' })

    await fixture.service.setFeatureModel({ feature: 'blueprint', model: null })
    await expect(
      fixture.service.resolveForFeature('blueprint', projectDb)
    ).resolves.toMatchObject({ model: 'deepseek-chat' })

    // Explicit resolve calls remain unaffected by stored overrides.
    await expect(fixture.service.resolve(undefined, 'explicit-model')).resolves.toMatchObject({
      model: 'explicit-model'
    })
  })

  it('keeps provider errors for project-resolved calls', async () => {
    await fixture.service.save(settingsInput())
    await fixture.service.setProjectFeatureModel(projectDb, {
      feature: 'generation',
      model: 'project-gen'
    })
    await fixture.service.clearKey('p1')
    await expect(
      fixture.service.resolveForFeature('generation', projectDb)
    ).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED', message: 'AI 服务商未配置 API Key' })
  })

  it('keeps global rows and no-op writes when the project row is missing', async () => {
    await fixture.service.setFeatureModel({ feature: 'impact', model: 'global-impact' })
    projectDb.prepare('DELETE FROM project').run()

    expect(await fixture.service.getProjectFeatureModels(projectDb)).toEqual(
      allNull({ impact: 'global-impact' })
    )
    await expect(
      fixture.service.setProjectFeatureModel(projectDb, {
        feature: 'impact',
        model: 'project-impact'
      })
    ).resolves.toEqual(allNull({ impact: 'global-impact' }))
  })
})

describe('AiSettingsService retry policy', () => {
  let fixture: SettingsFixture

  beforeEach(() => {
    fixture = createFixture()
  })

  afterEach(() => {
    dispose(fixture)
  })

  it('defaults to zero retries and persists an integer policy in app_settings', () => {
    expect(fixture.service.getRetryPolicy()).toEqual({ maxRetries: 0 })
    expect(fixture.service.getMaxRetries()).toBe(0)

    expect(fixture.service.setRetryPolicy({ maxRetries: 3 })).toEqual({ maxRetries: 3 })
    expect(fixture.service.getRetryPolicy()).toEqual({ maxRetries: 3 })
    expect(fixture.service.getMaxRetries()).toBe(3)
    expect(
      fixture.library
        .prepare<[], { value_json: string }>(
          "SELECT value_json FROM app_settings WHERE key = 'ai.retryPolicy'"
        )
        .get()
    ).toEqual({ value_json: '{"maxRetries":3}' })

    const fresh = new AiSettingsService({
      library: fixture.library,
      secretStore: fixture.secrets
    })
    expect(fresh.getRetryPolicy()).toEqual({ maxRetries: 3 })

    expect(fixture.service.setRetryPolicy({ maxRetries: 0 })).toEqual({ maxRetries: 0 })
    expect(fixture.service.setRetryPolicy({ maxRetries: 5 })).toEqual({ maxRetries: 5 })
  })

  it('rejects non-integer or out-of-range retry counts with a typed error', () => {
    for (const invalid of [-1, 6, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      let error: unknown
      try {
        fixture.service.setRetryPolicy({ maxRetries: invalid })
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('INVALID_INPUT')
      expect((error as AppError).message).toBe('重试次数必须是 0 到 5 之间的整数')
    }
    expect(fixture.service.getRetryPolicy()).toEqual({ maxRetries: 0 })
  })

  it('falls back to the default when the stored value is malformed', () => {
    for (const raw of ['"oops"', '{"maxRetries":-1}', '{"maxRetries":6}', '{"maxRetries":2.5}', 'null', '{}']) {
      fixture.library
        .prepare<[string]>(
          `INSERT INTO app_settings (key, value_json, updated_at) VALUES ('ai.retryPolicy', ?, '2026-12-18T00:00:00.000Z')
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
        )
        .run(raw)
      expect(fixture.service.getRetryPolicy()).toEqual({ maxRetries: 0 })
      expect(fixture.service.getMaxRetries()).toBe(0)
    }
  })
})

describe('AiSettingsService L1 context budget', () => {
  let fixture: SettingsFixture

  beforeEach(() => {
    fixture = createFixture()
  })

  afterEach(() => {
    dispose(fixture)
  })

  it('defaults to 16000 tokens and persists an integer budget in app_settings', () => {
    expect(fixture.service.getL1ContextBudget()).toEqual({ budgetTokens: 16000 })
    expect(fixture.service.getL1ContextBudgetTokens()).toBe(16000)

    expect(fixture.service.setL1ContextBudget({ budgetTokens: 24000 })).toEqual({
      budgetTokens: 24000
    })
    expect(fixture.service.getL1ContextBudget()).toEqual({ budgetTokens: 24000 })
    expect(fixture.service.getL1ContextBudgetTokens()).toBe(24000)
    expect(
      fixture.library
        .prepare<[], { value_json: string }>(
          "SELECT value_json FROM app_settings WHERE key = 'ai.l1ContextBudgetTokens'"
        )
        .get()
    ).toEqual({ value_json: '{"budgetTokens":24000}' })

    const fresh = new AiSettingsService({
      library: fixture.library,
      secretStore: fixture.secrets
    })
    expect(fresh.getL1ContextBudget()).toEqual({ budgetTokens: 24000 })

    expect(fixture.service.setL1ContextBudget({ budgetTokens: 1000 })).toEqual({
      budgetTokens: 1000
    })
    expect(fixture.service.setL1ContextBudget({ budgetTokens: 100000 })).toEqual({
      budgetTokens: 100000
    })
  })

  it('rejects non-integer or out-of-range budgets with a typed error', () => {
    for (const invalid of [999, 100001, 0, -1, 1500.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      let error: unknown
      try {
        fixture.service.setL1ContextBudget({ budgetTokens: invalid })
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('INVALID_INPUT')
      expect((error as AppError).message).toBe('L1 上下文预算必须是 1000 到 100000 之间的整数')
    }
    expect(fixture.service.getL1ContextBudget()).toEqual({ budgetTokens: 16000 })
  })

  it('falls back to the default when the stored value is malformed', () => {
    for (const raw of [
      '"oops"',
      '{"budgetTokens":-1}',
      '{"budgetTokens":100001}',
      '{"budgetTokens":1500.5}',
      '{"budgetTokens":"2000"}',
      'null',
      '{}'
    ]) {
      fixture.library
        .prepare<[string]>(
          `INSERT INTO app_settings (key, value_json, updated_at) VALUES ('ai.l1ContextBudgetTokens', ?, '2026-12-18T00:00:00.000Z')
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
        )
        .run(raw)
      expect(fixture.service.getL1ContextBudget()).toEqual({ budgetTokens: 16000 })
      expect(fixture.service.getL1ContextBudgetTokens()).toBe(16000)
    }
  })
})

describe('AiSettingsService project provider selection', () => {
  let fixture: SettingsFixture
  let projectDb: SqliteDatabase

  function setProjectSettings(value: string | null): void {
    projectDb
      .prepare('UPDATE project SET ai_settings_json = ?, updated_at = ?')
      .run(value, '2000-01-01T00:00:00.000Z')
  }

  function readProjectSettings(): { raw: string | null; updatedAt: string | null } {
    const row = projectDb
      .prepare<[], { ai_settings_json: string | null; updated_at: string }>(
        'SELECT ai_settings_json, updated_at FROM project LIMIT 1'
      )
      .get()
    return { raw: row?.ai_settings_json ?? null, updatedAt: row?.updated_at ?? null }
  }

  beforeEach(async () => {
    fixture = createFixture()
    projectDb = openSqlite(join(fixture.dir, 'project.db'))
    applyProjectMigrations(projectDb)
    projectDb
      .prepare('INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('project-1', '测试项目', '2026-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z')
    await fixture.service.save({
      provider: providerInput({ id: 'p1', name: '服务一', defaultModel: 'model-p1' }),
      defaultProviderId: 'p1'
    })
    await fixture.service.save({
      provider: providerInput({
        id: 'p2',
        name: '服务二',
        apiKey: 'sk-222222222222',
        defaultModel: 'model-p2'
      }),
      defaultProviderId: 'p1'
    })
  })

  afterEach(() => {
    projectDb.close()
    dispose(fixture)
  })

  it('defaults to following the global default provider and persists a project provider', async () => {
    expect(await fixture.service.getProjectProvider(projectDb)).toEqual({
      projectProviderId: null,
      effectiveProviderId: 'p1'
    })

    const saved = await fixture.service.setProjectProvider(projectDb, { providerId: '  p2  ' })
    expect(saved).toEqual({ projectProviderId: 'p2', effectiveProviderId: 'p2' })
    expect(JSON.parse(readProjectSettings().raw ?? 'null')).toEqual({ providerId: 'p2' })
    expect(readProjectSettings().updatedAt).not.toBe('2000-01-01T00:00:00.000Z')
    expect(Number.isFinite(Date.parse(readProjectSettings().updatedAt ?? ''))).toBe(true)

    const fresh = new AiSettingsService({ library: fixture.library, secretStore: fixture.secrets })
    expect(await fresh.getProjectProvider(projectDb)).toEqual({
      projectProviderId: 'p2',
      effectiveProviderId: 'p2'
    })

    const cleared = await fixture.service.setProjectProvider(projectDb, { providerId: null })
    expect(cleared).toEqual({ projectProviderId: null, effectiveProviderId: 'p1' })
    expect(JSON.parse(readProjectSettings().raw ?? 'null')).toEqual({})
  })

  it('preserves budget and model overrides while selecting and clearing a project provider', async () => {
    setProjectSettings(
      JSON.stringify({
        budget: { monthlyLimit: 25 },
        modelOverrides: { blueprint: 'project-bp' },
        note: 'keep'
      })
    )
    await fixture.service.setProjectProvider(projectDb, { providerId: 'p2' })
    expect(JSON.parse(readProjectSettings().raw ?? 'null')).toEqual({
      budget: { monthlyLimit: 25 },
      modelOverrides: { blueprint: 'project-bp' },
      note: 'keep',
      providerId: 'p2'
    })

    await fixture.service.setProjectProvider(projectDb, { providerId: null })
    expect(JSON.parse(readProjectSettings().raw ?? 'null')).toEqual({
      budget: { monthlyLimit: 25 },
      modelOverrides: { blueprint: 'project-bp' },
      note: 'keep'
    })
  })

  it('validates project provider identifiers', async () => {
    for (const invalid of ['', '   ', 'x'.repeat(101)]) {
      let error: unknown
      try {
        await fixture.service.setProjectProvider(projectDb, { providerId: invalid })
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('INVALID_INPUT')
      expect((error as AppError).message).toBe('AI 服务商无效')
    }
    let unknown: unknown
    try {
      await fixture.service.setProjectProvider(projectDb, { providerId: 'missing' })
    } catch (caught) {
      unknown = caught
    }
    expect(unknown).toBeInstanceOf(AppError)
    expect((unknown as AppError).code).toBe('NOT_FOUND')
    expect((unknown as AppError).message).toBe('AI 服务商不存在')
    expect(readProjectSettings().raw).toBeNull()
  })

  it('resolves feature calls through the project provider while keeping model override precedence', async () => {
    await fixture.service.setProjectProvider(projectDb, { providerId: 'p2' })

    await expect(fixture.service.resolveForFeature('blueprint', projectDb)).resolves.toMatchObject(
      { providerId: 'p2', model: 'model-p2' }
    )
    await expect(fixture.service.resolveForFeature('generation')).resolves.toMatchObject({
      providerId: 'p1',
      model: 'model-p1'
    })

    await fixture.service.setFeatureModel({ feature: 'blueprint', model: 'global-bp' })
    await expect(fixture.service.resolveForFeature('blueprint', projectDb)).resolves.toMatchObject(
      { providerId: 'p2', model: 'global-bp' }
    )
    await fixture.service.setProjectFeatureModel(projectDb, {
      feature: 'blueprint',
      model: 'project-bp'
    })
    await expect(fixture.service.resolveForFeature('blueprint', projectDb)).resolves.toMatchObject(
      { providerId: 'p2', model: 'project-bp' }
    )
    await expect(fixture.service.resolve()).resolves.toMatchObject({
      providerId: 'p1',
      model: 'model-p1'
    })

    await fixture.service.setProviderEnabled('p2', false)
    await expect(fixture.service.resolveForFeature('blueprint', projectDb)).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
      message: 'AI 服务商已停用，请启用或选择其它默认服务商'
    })
    await fixture.service.setProviderEnabled('p2', true)
    await fixture.service.deleteProvider('p2')
    await expect(fixture.service.resolveForFeature('blueprint', projectDb)).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
      message: '未找到指定的 AI 服务商'
    })

    await fixture.service.setProjectProvider(projectDb, { providerId: null })
    await expect(fixture.service.resolveForFeature('blueprint', projectDb)).resolves.toMatchObject(
      { providerId: 'p1', model: 'project-bp' }
    )
  })
})
