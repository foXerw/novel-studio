import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError, type AiProviderInput, type AiSettingsInput } from '@novel-studio/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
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
