import {
  AI_ROUTING_FEATURES,
  AiSettingsInputSchema,
  AppError,
  nowIso,
  type AiFeatureModelView,
  type AiProtocol,
  type ProjectFeatureModelView,
  type AiProviderView,
  type AiRoutingFeature,
  type AiSettingsInput,
  type AiSettingsView,
  type SetAiFeatureModelInput,
  type AiRetryPolicyView,
  type SetAiRetryPolicyInput,
  type L1ContextBudgetView,
  type SetL1ContextBudgetInput,
  type ProjectProviderView,
  type SetProjectProviderInput
} from '@novel-studio/core'
import type { SqliteDatabase } from '../db/sqlite'
import type { SecretStore } from '../secrets/secretStore'
import { L1_REVIEW_CONTEXT_BUDGET_TOKENS } from './prompts'
import { createAiProvider } from './providers/factory'
import { errorMessage } from './providers/http'
import {
  MAX_AI_RETRIES,
  RETRY_MAX_RETRIES_INVALID_MESSAGE,
  RETRY_POLICY_SETTING_KEY
} from './retry'
import type { AiProviderConfig, AiResolvedProvider } from './types'

const DEFAULT_PROVIDER_SETTING_KEY = 'ai.defaultProviderId'
export const FEATURE_MODELS_SETTING_KEY = 'ai.featureModels'
export const FEATURE_MODEL_INVALID_MESSAGE = '模型名称不能为空且不超过 100 字'
export const FEATURE_INVALID_MESSAGE = 'AI 功能无效'
export const PROJECT_PROVIDER_INVALID_MESSAGE = 'AI 服务商无效'
export const L1_CONTEXT_BUDGET_SETTING_KEY = 'ai.l1ContextBudgetTokens'
export const L1_CONTEXT_BUDGET_MIN = 1000
export const L1_CONTEXT_BUDGET_MAX = 100_000
export const L1_CONTEXT_BUDGET_INVALID_MESSAGE = 'L1 上下文预算必须是 1000 到 100000 之间的整数'

interface ProviderRow {
  id: string
  name: string
  protocol: AiProtocol
  base_url: string
  default_model: string
  key_ref: string | null
  enabled: number
  created_at: string
  updated_at: string
}

interface SettingRow {
  value_json: string
}

export interface AiSettingsServiceDeps {
  library: SqliteDatabase
  secretStore: SecretStore
  /** Injectable provider constructor (tests substitute a fake). */
  providerFactory?: typeof createAiProvider
}

/**
 * Masks a secret for display: `sk-…abcd` for normal keys, a fixed mask for
 * short keys. Never returns enough characters to reconstruct the key; keys of
 * 12 characters or fewer are hidden completely.
 */
export function maskSecret(secret: string): string {
  if (secret.length <= 12) {
    return '••••'
  }
  return `${secret.slice(0, 3)}…${secret.slice(-4)}`
}

/**
 * Library-level AI settings: provider rows in `ai_providers`, the default
 * provider id in `app_settings`, and API keys exclusively in `SecretStore`.
 */
export class AiSettingsService {
  private readonly library: SqliteDatabase
  private readonly secretStore: SecretStore
  private readonly providerFactory: typeof createAiProvider

  constructor(deps: AiSettingsServiceDeps) {
    this.library = deps.library
    this.secretStore = deps.secretStore
    this.providerFactory = deps.providerFactory ?? createAiProvider
  }

  /** Providers with only `hasKey` + a mask. Plaintext keys never leave this class. */
  async getView(): Promise<AiSettingsView> {
    const rows = this.library
      .prepare<[], ProviderRow>('SELECT * FROM ai_providers ORDER BY created_at ASC, rowid ASC')
      .all()

    const providers: AiProviderView[] = []
    for (const row of rows) {
      let secret: string | null = null
      if (row.key_ref !== null) {
        try {
          secret = await this.secretStore.get(row.key_ref)
        } catch {
          // A damaged/undecryptable stored key must not make settings or the
          // new-project wizard unloadable; report it as missing so the user can
          // enter a replacement key or clear it.
          secret = null
        }
      }
      const hasKey = secret !== null && secret.length > 0
      providers.push({
        id: row.id,
        name: row.name,
        protocol: row.protocol,
        baseUrl: row.base_url,
        defaultModel: row.default_model,
        enabled: row.enabled === 1,
        hasKey,
        keyMask: hasKey && secret !== null ? maskSecret(secret) : null
      })
    }

    return { providers, defaultProviderId: this.getDefaultProviderId() }
  }

  /**
   * Validates and upserts a provider. The secret is written before the library
   * transaction (so a failed secret write leaves the DB untouched); if the DB
   * write fails the previous secret value is restored best-effort.
   */
  async save(input: AiSettingsInput): Promise<AiSettingsView> {
    const parsed = AiSettingsInputSchema.safeParse(input)
    if (!parsed.success) {
      throw new AppError('INVALID_INPUT', 'AI 设置无效，请检查 Base URL 与 API Key', {
        issues: parsed.error.issues
      })
    }

    const { provider, defaultProviderId } = parsed.data
    const keyRef = `ai:${provider.id}`
    // Best-effort read: an unreadable previous value must not block saving a
    // replacement key. If it is unknown and the DB write fails, there is
    // nothing safe to restore.
    let previousSecret: string | null = null
    let previousSecretKnown = true
    try {
      previousSecret = await this.secretStore.get(keyRef)
    } catch {
      previousSecretKnown = false
    }
    await this.secretStore.set(keyRef, provider.apiKey)

    const now = nowIso()
    try {
      const write = this.library.transaction(() => {
        this.library
          .prepare<[string, string, string, string, string, string, string, string]>(
            `INSERT INTO ai_providers (
               id, name, protocol, base_url, default_model, key_ref, enabled, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               protocol = excluded.protocol,
               base_url = excluded.base_url,
               default_model = excluded.default_model,
               key_ref = excluded.key_ref,
               enabled = 1,
               updated_at = excluded.updated_at`
          )
          .run(
            provider.id,
            provider.name,
            provider.protocol,
            provider.baseUrl,
            provider.defaultModel,
            keyRef,
            now,
            now
          )
        this.writeDefaultProviderId(defaultProviderId ?? provider.id, now)
      })
      write()
    } catch (error) {
      if (previousSecretKnown) {
        try {
          if (previousSecret === null) {
            await this.secretStore.delete(keyRef)
          } else {
            await this.secretStore.set(keyRef, previousSecret)
          }
        } catch {
          // Best-effort cleanup; surface the original DB failure.
        }
      }
      throw error
    }

    return this.getView()
  }

  /** Removes the stored key and clears `ai_providers.key_ref`. */
  async clearKey(providerId: string): Promise<AiSettingsView> {
    const row = this.requireProvider(providerId)
    if (row.key_ref !== null) {
      await this.secretStore.delete(row.key_ref)
      this.library
        .prepare<[string, string]>(
          'UPDATE ai_providers SET key_ref = NULL, updated_at = ? WHERE id = ?'
        )
        .run(nowIso(), providerId)
    }
    return this.getView()
  }

  /**
   * Deletes a provider row and its stored secret. Deleting the default
   * provider moves the default to the oldest remaining provider, or clears it
   * when none remain. A failed secret deletion aborts before touching the DB.
   */
  async deleteProvider(providerId: string): Promise<AiSettingsView> {
    const row = this.requireProvider(providerId)
    if (row.key_ref !== null) {
      await this.secretStore.delete(row.key_ref)
    }
    const now = nowIso()
    const remove = this.library.transaction(() => {
      this.library.prepare<[string]>('DELETE FROM ai_providers WHERE id = ?').run(providerId)
      if (this.getDefaultProviderId() === providerId) {
        const next = this.library
          .prepare<[], { id: string }>(
            'SELECT id FROM ai_providers ORDER BY created_at ASC, rowid ASC LIMIT 1'
          )
          .get()
        if (next === undefined) {
          this.library
            .prepare<[string]>('DELETE FROM app_settings WHERE key = ?')
            .run(DEFAULT_PROVIDER_SETTING_KEY)
        } else {
          this.writeDefaultProviderId(next.id, now)
        }
      }
    })
    remove()
    return this.getView()
  }

  /** Makes an enabled provider the default for new AI calls. */
  async setDefaultProvider(providerId: string): Promise<AiSettingsView> {
    const row = this.requireProvider(providerId)
    if (row.enabled !== 1) {
      throw new AppError('INVALID_INPUT', '已停用的服务商不能设为默认')
    }
    this.writeDefaultProviderId(providerId, nowIso())
    return this.getView()
  }

  /** Enables or disables a provider; the current default cannot be disabled. */
  async setProviderEnabled(providerId: string, enabled: boolean): Promise<AiSettingsView> {
    this.requireProvider(providerId)
    if (!enabled && this.getDefaultProviderId() === providerId) {
      throw new AppError('INVALID_INPUT', '默认服务商不能停用，请先将其他服务商设为默认')
    }
    this.library
      .prepare<[number, string, string]>(
        'UPDATE ai_providers SET enabled = ?, updated_at = ? WHERE id = ?'
      )
      .run(enabled ? 1 : 0, nowIso(), providerId)
    return this.getView()
  }

  /** One row per routing feature in canonical order; null uses the provider default model. */
  async getFeatureModels(): Promise<AiFeatureModelView[]> {
    const overrides = this.readFeatureModels()
    return AI_ROUTING_FEATURES.map((feature) => ({
      feature,
      model: overrides[feature] ?? null
    }))
  }

  /**
   * Sets (trimmed non-empty model) or clears (`null`) one feature's model
   * override, then returns the refreshed canonical list.
   */
  async setFeatureModel(input: SetAiFeatureModelInput): Promise<AiFeatureModelView[]> {
    const { feature, model } = normalizeFeatureModelInput(input)

    const next = { ...this.readFeatureModels() }
    if (model === null) {
      delete next[feature]
    } else {
      next[feature] = model
    }
    this.library
      .prepare<[string, string, string]>(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(FEATURE_MODELS_SETTING_KEY, JSON.stringify(next), nowIso())
    return this.getFeatureModels()
  }

  /**
   * One row per routing feature combining the global override with the
   * project's own override stored in `project.ai_settings_json.modelOverrides`.
   */
  async getProjectFeatureModels(projectDb: SqliteDatabase): Promise<ProjectFeatureModelView[]> {
    const globalOverrides = this.readFeatureModels()
    const projectOverrides = this.readProjectFeatureModels(projectDb)
    return AI_ROUTING_FEATURES.map((feature) => ({
      feature,
      globalModel: globalOverrides[feature] ?? null,
      projectModel: projectOverrides[feature] ?? null
    }))
  }

  /**
   * Sets or clears one project-level model override while preserving every
   * other key in `project.ai_settings_json` (for example `budget`).
   */
  async setProjectFeatureModel(
    projectDb: SqliteDatabase,
    input: SetAiFeatureModelInput
  ): Promise<ProjectFeatureModelView[]> {
    const { feature, model } = normalizeFeatureModelInput(input)
    const settings = this.readProjectSettingsJson(projectDb)
    const overrides = { ...this.readProjectFeatureModels(projectDb) }
    if (model === null) {
      delete overrides[feature]
    } else {
      overrides[feature] = model
    }
    if (Object.keys(overrides).length > 0) {
      settings.modelOverrides = overrides
    } else {
      delete settings.modelOverrides
    }
    projectDb
      .prepare('UPDATE project SET ai_settings_json = ?, updated_at = ?')
      .run(JSON.stringify(settings), nowIso())
    return this.getProjectFeatureModels(projectDb)
  }

  /**
   * Reads the project's own provider selection (`project.ai_settings_json.providerId`)
   * plus the provider that actually applies: the project provider when set,
   * otherwise the global default provider.
   */
  async getProjectProvider(projectDb: SqliteDatabase): Promise<ProjectProviderView> {
    const projectProviderId = this.readProjectProviderId(projectDb)
    return {
      projectProviderId,
      effectiveProviderId: projectProviderId ?? this.getDefaultProviderId()
    }
  }

  /**
   * Selects (`providerId` string) or clears (`providerId: null`) the project
   * provider while preserving every other key in `project.ai_settings_json`.
   */
  async setProjectProvider(
    projectDb: SqliteDatabase,
    input: SetProjectProviderInput
  ): Promise<ProjectProviderView> {
    let providerId: string | null = null
    if (input.providerId !== null) {
      const trimmed = input.providerId.trim()
      if (trimmed.length === 0 || trimmed.length > 100) {
        throw new AppError('INVALID_INPUT', PROJECT_PROVIDER_INVALID_MESSAGE)
      }
      if (this.findProvider(trimmed) === null) {
        throw new AppError('NOT_FOUND', 'AI 服务商不存在')
      }
      providerId = trimmed
    }
    const settings = this.readProjectSettingsJson(projectDb)
    if (providerId === null) {
      delete settings.providerId
    } else {
      settings.providerId = providerId
    }
    projectDb
      .prepare('UPDATE project SET ai_settings_json = ?, updated_at = ?')
      .run(JSON.stringify(settings), nowIso())
    return this.getProjectProvider(projectDb)
  }

  /**
   * Resolves the provider using the project's provider selection (when a
   * project database is supplied) or the global default provider, plus the
   * feature's model override: project override beats the global override,
   * which beats the provider's default model.
   */
  async resolveForFeature(
    feature: AiRoutingFeature,
    projectDb?: SqliteDatabase
  ): Promise<AiResolvedProvider> {
    if (!isRoutingFeature(feature)) {
      throw new AppError('INVALID_INPUT', FEATURE_INVALID_MESSAGE)
    }
    const projectProviderId =
      projectDb === undefined ? null : this.readProjectProviderId(projectDb)
    const projectOverride =
      projectDb === undefined ? undefined : this.readProjectFeatureModels(projectDb)[feature]
    const globalOverride = this.readFeatureModels()[feature]
    return this.resolve(
      projectProviderId ?? undefined,
      projectOverride ?? globalOverride ?? undefined
    )
  }

  /**
   * Probes the provider's models endpoint. Never throws: the caller receives a
   * Chinese `{ ok, message }` result for display.
   */
  async testConnection(providerId: string): Promise<{ ok: boolean; message: string }> {
    const row = this.findProvider(providerId)
    if (row === null) {
      return { ok: false, message: '未找到 AI 服务商' }
    }
    if (row.key_ref === null) {
      return { ok: false, message: '服务商未配置 API Key' }
    }

    let secret: string | null
    try {
      secret = await this.secretStore.get(row.key_ref)
    } catch (error) {
      return {
        ok: false,
        message: `无法读取 API Key：${error instanceof AppError ? error.message : errorMessage(error)}`
      }
    }
    if (secret === null || secret.length === 0) {
      return { ok: false, message: '服务商未配置 API Key' }
    }

    try {
      await this.providerFactory(this.toConfig(row), secret).testConnection()
      return { ok: true, message: '连接成功' }
    } catch (error) {
      if (error instanceof AppError) {
        switch (error.code) {
          case 'AI_HTTP_401':
            return { ok: false, message: '认证失败：API Key 无效或已过期' }
          case 'AI_HTTP_TIMEOUT':
            return { ok: false, message: '连接超时，请检查网络或 Base URL' }
          default:
            return { ok: false, message: `连接失败：${error.message}` }
        }
      }
      return { ok: false, message: `连接失败：${errorMessage(error)}` }
    }
  }

  /**
   * Resolves the requested (or default) provider with its decrypted key and
   * selected model. Per-project overrides are applied by callers via
   * `modelOverride`.
   */
  async resolve(providerId?: string, modelOverride?: string): Promise<AiResolvedProvider> {
    const targetId = providerId ?? this.getDefaultProviderId()
    if (targetId === null) {
      throw new AppError('AI_NOT_CONFIGURED', '尚未配置 AI 服务商，请先在设置中添加')
    }

    const row = this.findProvider(targetId)
    if (row === null) {
      throw new AppError('AI_NOT_CONFIGURED', '未找到指定的 AI 服务商')
    }
    if (row.enabled !== 1) {
      throw new AppError('AI_NOT_CONFIGURED', 'AI 服务商已停用，请启用或选择其它默认服务商')
    }
    if (row.key_ref === null) {
      throw new AppError('AI_NOT_CONFIGURED', 'AI 服务商未配置 API Key')
    }

    const secret = await this.secretStore.get(row.key_ref)
    if (secret === null || secret.length === 0) {
      throw new AppError('AI_NOT_CONFIGURED', 'AI 服务商未配置 API Key')
    }

    return {
      provider: this.providerFactory(this.toConfig(row), secret),
      model: modelOverride ?? row.default_model,
      providerId: row.id
    }
  }

  private toConfig(row: ProviderRow): AiProviderConfig {
    return {
      id: row.id,
      name: row.name,
      protocol: row.protocol,
      baseUrl: row.base_url,
      defaultModel: row.default_model
    }
  }

  private findProvider(providerId: string): ProviderRow | null {
    return (
      this.library
        .prepare<[string], ProviderRow>('SELECT * FROM ai_providers WHERE id = ?')
        .get(providerId) ?? null
    )
  }

  private requireProvider(providerId: string): ProviderRow {
    const row = this.findProvider(providerId)
    if (row === null) {
      throw new AppError('NOT_FOUND', 'AI 服务商不存在')
    }
    return row
  }

  private getDefaultProviderId(): string | null {
    const row = this.library
      .prepare<[string], SettingRow>('SELECT value_json FROM app_settings WHERE key = ?')
      .get(DEFAULT_PROVIDER_SETTING_KEY)
    if (row === undefined) {
      return null
    }
    try {
      const value: unknown = JSON.parse(row.value_json)
      return typeof value === 'string' && value.length > 0 ? value : null
    } catch {
      return null
    }
  }

  private readFeatureModels(): Partial<Record<AiRoutingFeature, string>> {
    const row = this.library
      .prepare<[string], SettingRow>('SELECT value_json FROM app_settings WHERE key = ?')
      .get(FEATURE_MODELS_SETTING_KEY)
    if (row === undefined) {
      return {}
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(row.value_json)
    } catch {
      return {}
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {}
    }
    const record = parsed as Record<string, unknown>
    const overrides: Partial<Record<AiRoutingFeature, string>> = {}
    for (const feature of AI_ROUTING_FEATURES) {
      const value = record[feature]
      if (typeof value === 'string') {
        const trimmed = value.trim()
        if (trimmed.length > 0 && trimmed.length <= 100) {
          overrides[feature] = trimmed
        }
      }
    }
    return overrides
  }

  private readProjectSettingsJson(projectDb: SqliteDatabase): Record<string, unknown> {
    const row = projectDb
      .prepare<[], { ai_settings_json: string | null }>(
        'SELECT ai_settings_json FROM project LIMIT 1'
      )
      .get()
    if (!row?.ai_settings_json) {
      return {}
    }
    try {
      const parsed: unknown = JSON.parse(row.ai_settings_json)
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? { ...(parsed as Record<string, unknown>) }
        : {}
    } catch {
      return {}
    }
  }

  private readProjectProviderId(projectDb: SqliteDatabase): string | null {
    const raw = this.readProjectSettingsJson(projectDb).providerId
    if (typeof raw !== 'string') {
      return null
    }
    const trimmed = raw.trim()
    return trimmed.length > 0 && trimmed.length <= 100 ? trimmed : null
  }

  private readProjectFeatureModels(
    projectDb: SqliteDatabase
  ): Partial<Record<AiRoutingFeature, string>> {
    const raw = this.readProjectSettingsJson(projectDb).modelOverrides
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return {}
    }
    const record = raw as Record<string, unknown>
    const overrides: Partial<Record<AiRoutingFeature, string>> = {}
    for (const feature of AI_ROUTING_FEATURES) {
      const value = record[feature]
      if (typeof value === 'string') {
        const trimmed = value.trim()
        if (trimmed.length > 0 && trimmed.length <= 100) {
          overrides[feature] = trimmed
        }
      }
    }
    return overrides
  }

  /**
   * Reads the automatic retry policy for transient AI failures. Missing or
   * malformed stored values fall back to zero retries (the M1–M18 behavior).
   */
  getRetryPolicy(): AiRetryPolicyView {
    const row = this.library
      .prepare<[string], SettingRow>('SELECT value_json FROM app_settings WHERE key = ?')
      .get(RETRY_POLICY_SETTING_KEY)
    if (row === undefined) {
      return { maxRetries: 0 }
    }
    try {
      const parsed: unknown = JSON.parse(row.value_json)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const value = (parsed as { maxRetries?: unknown }).maxRetries
        if (
          typeof value === 'number' &&
          Number.isInteger(value) &&
          value >= 0 &&
          value <= MAX_AI_RETRIES
        ) {
          return { maxRetries: value }
        }
      }
    } catch {
      // Fall through to the default for malformed stored values.
    }
    return { maxRetries: 0 }
  }

  /** Convenience accessor used by the runtime retry wrapper on every call. */
  getMaxRetries(): number {
    return this.getRetryPolicy().maxRetries
  }

  /** Validates and persists the automatic retry count (integer 0–5). */
  setRetryPolicy(input: SetAiRetryPolicyInput): AiRetryPolicyView {
    const value = input.maxRetries
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < 0 ||
      value > MAX_AI_RETRIES
    ) {
      throw new AppError('INVALID_INPUT', RETRY_MAX_RETRIES_INVALID_MESSAGE)
    }
    const policy: AiRetryPolicyView = { maxRetries: value }
    this.library
      .prepare<[string, string, string]>(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(RETRY_POLICY_SETTING_KEY, JSON.stringify(policy), nowIso())
    return policy
  }

  /**
   * Reads the L1 review context budget. Missing or malformed stored values
   * fall back to the M21 default (16,000 estimated tokens).
   */
  getL1ContextBudget(): L1ContextBudgetView {
    const row = this.library
      .prepare<[string], SettingRow>('SELECT value_json FROM app_settings WHERE key = ?')
      .get(L1_CONTEXT_BUDGET_SETTING_KEY)
    if (row !== undefined) {
      try {
        const parsed: unknown = JSON.parse(row.value_json)
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          const value = (parsed as { budgetTokens?: unknown }).budgetTokens
          if (
            typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= L1_CONTEXT_BUDGET_MIN &&
            value <= L1_CONTEXT_BUDGET_MAX
          ) {
            return { budgetTokens: value }
          }
        }
      } catch {
        // Fall through to the default for malformed stored values.
      }
    }
    return { budgetTokens: L1_REVIEW_CONTEXT_BUDGET_TOKENS }
  }

  /** Convenience accessor used by the L1 review service on every run. */
  getL1ContextBudgetTokens(): number {
    return this.getL1ContextBudget().budgetTokens
  }

  /** Validates and persists the L1 review context budget (integer 1000–100000). */
  setL1ContextBudget(input: SetL1ContextBudgetInput): L1ContextBudgetView {
    const value = input.budgetTokens
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < L1_CONTEXT_BUDGET_MIN ||
      value > L1_CONTEXT_BUDGET_MAX
    ) {
      throw new AppError('INVALID_INPUT', L1_CONTEXT_BUDGET_INVALID_MESSAGE)
    }
    const budget: L1ContextBudgetView = { budgetTokens: value }
    this.library
      .prepare<[string, string, string]>(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(L1_CONTEXT_BUDGET_SETTING_KEY, JSON.stringify(budget), nowIso())
    return budget
  }

  private writeDefaultProviderId(providerId: string, updatedAt: string): void {
    this.library
      .prepare<[string, string, string]>(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_at = excluded.updated_at`
      )
      .run(DEFAULT_PROVIDER_SETTING_KEY, JSON.stringify(providerId), updatedAt)
  }
}

function isRoutingFeature(value: unknown): value is AiRoutingFeature {
  return (
    typeof value === 'string' && (AI_ROUTING_FEATURES as readonly string[]).includes(value)
  )
}

function normalizeFeatureModelInput(input: SetAiFeatureModelInput): {
  feature: AiRoutingFeature
  model: string | null
} {
  if (!isRoutingFeature(input.feature)) {
    throw new AppError('INVALID_INPUT', FEATURE_INVALID_MESSAGE)
  }
  if (input.model === null) {
    return { feature: input.feature, model: null }
  }
  if (typeof input.model !== 'string') {
    throw new AppError('INVALID_INPUT', FEATURE_MODEL_INVALID_MESSAGE)
  }
  const trimmed = input.model.trim()
  if (trimmed.length === 0 || trimmed.length > 100) {
    throw new AppError('INVALID_INPUT', FEATURE_MODEL_INVALID_MESSAGE)
  }
  return { feature: input.feature, model: trimmed }
}
