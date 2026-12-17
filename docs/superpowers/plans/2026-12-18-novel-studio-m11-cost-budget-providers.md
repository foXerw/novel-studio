# Novel Studio M11 — Cost Transparency, Budgets, and Multi-Provider Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make AI spending visible, controllable, and multi-provider ready: per-model CNY pricing fills `usage_ledger.cost_estimate` automatically, project/global monthly budgets (warn or block) are enforced before AI calls, the Settings page manages multiple providers plus prices and the global budget, and a new "成本与预算" page shows per-project spend by feature with project budget overrides.

**Architecture:** M11 adds no schema migrations (project v8 / library v3 unchanged) and no dependencies. Pricing (`pricing.models` JSON in `app_settings`) and global budget (`budget.monthlyLimit`, `budget.enforcement` in `app_settings`) use existing library settings; project budget override uses `project.ai_settings_json.budget.monthlyLimit`. `PricingService` computes rounded CNY costs from tokens (cached tokens priced separately as a subset of input); `UsageRepository.record` auto-fills `cost_estimate` when no explicit value is given and `UsageRepository.summary` gains `costEstimate` totals/per-feature. `BudgetService` computes UTC-month spend, effective limits, over-budget state and unpriced-call counts, and `guardAiProvider` wraps providers in the IPC runtime so every AI service call is checked before invoking the provider (`AppError('BUDGET_EXCEEDED', ...)` when block mode is over budget). `AiSettingsService` gains delete/set-default/enable-disable operations and excludes disabled providers from `resolve`. Ten new IPC channels (70→80) expose provider lifecycle, pricing CRUD and global/project budget endpoints; SettingsPage gains a provider list, price table and global budget form; a new BudgetPage (studio rail "成本", App view `'budget'`) shows monthly spend by feature and project override; the chapter review cost tab shows CNY totals and per-feature cost. Chapter-level pre-call estimates remain deferred.

**Tech Stack:** Existing M1–M10 stack. No new dependencies. SQLite/Drizzle; Zod strict contracts; React 19; Vitest; Testing Library.

**Spec:** `docs/01-design.md` §8.4, §8.7, §11.4; `docs/02-data-model.md` §2.6, §2.7, §4.13, §4.17; `docs/03-ui-design.md` §5.12, §5.5 (预算胶囊/成本); `docs/04-user-guide.md` §1.2, §1.3, §7.1, §14.1.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind; no schema migrations (project v8, library v3 stay unchanged). Reuse `app_settings`, `ai_providers`, `project.ai_settings_json`, `usage_ledger.cost_estimate`.
- Currency is fixed CNY (`¥`, no thousands separators, two decimals via `formatCurrency`); prices are yuan per 1,000,000 tokens. Cost formula: `cached = min(max(0,cachedTokens), max(0,inputTokens))`; `billableInput = max(0,inputTokens) - cached`; `cachedRate = cachedInputPerMillion ?? inputPerMillion`; `cost = (billableInput*inputPerMillion + cached*cachedRate + max(0,outputTokens)*outputPerMillion) / 1_000_000`, rounded to 6 decimals. Unknown/unpriced models yield `cost_estimate = NULL` and are counted as unpriced calls (tokens still recorded). Prices valid 0–1,000,000; budgets valid 0–1,000,000,000; model names trimmed 1–100 chars. Direct-service validation errors: `请输入模型名称（1–100 字）` / `模型价格无效，请输入 0 到 1000000 之间的非负数` / `预算金额必须是 0 到 1000000000 之间的数字` / `超预算处理方式无效`; handler schemas enforce bounds and map malformed IPC input to generic `INVALID_INPUT('输入参数无效')`.
- Budgets are monthly by UTC calendar month (`substr(created_at,1,7) = nowIso().slice(0,7)`). Project effective limit = project override (if set) else global monthly limit; enforcement mode is global (`warn` default, `block`). `overBudget` is `effectiveLimit !== null && projectSpent >= effectiveLimit` (limit 0 is immediately over budget). In `block` mode, `guardAiProvider` throws `AppError('BUDGET_EXCEEDED', '本月 AI 预算已用尽（已用 ¥X / 预算 ¥Y），本次调用已阻止')` (two-decimal amounts) before calling the wrapped provider; in `warn` mode calls proceed. Unpriced calls do not increase spend and never trigger the guard.
- `AiSettingsService`: `deleteProvider(providerId)` (missing → `NOT_FOUND('AI 服务商不存在')`; deletes stored secret then row; if it was default, moves default to the first remaining provider by `created_at ASC, rowid ASC` or clears the setting), `setDefaultProvider(providerId)` (missing → NOT_FOUND; disabled → `INVALID_INPUT('已停用的服务商不能设为默认')`), `setProviderEnabled(providerId, enabled)` (missing → NOT_FOUND; disabling the default → `INVALID_INPUT('默认服务商不能停用，请先将其他服务商设为默认')`), `resolve` on a disabled provider → `AI_NOT_CONFIGURED('AI 服务商已停用，请启用或选择其它默认服务商')`. Saving still requires a fresh API key and re-enables the provider (existing behavior). Plaintext keys never leave the main process.
- M1–M10 behavior (facts/overrides/Story Doctor/rollback/reviews/style/exports/import/backup/archive/PDF/IPC 70 channels, R17/R18 jobs gating, canon-only export, etc.) remains binding. `UsageSummary` keeps its existing token fields and adds `costEstimate` (summary + per-feature) — all consumers/schemas/mocks/tests updated. New IPC channels total 80; prefix regex adds `cost|budget`.

## Review Focus

1. **Cost correctness:** pricing CRUD validation/sorting/persistence; formula handles cached subset, missing prices, zero tokens, rounding; `UsageRepository.record` only auto-fills when `costEstimate === undefined` (explicit values/null preserved); summaries sum non-null cost ordered by `USAGE_FEATURES` and remain backward compatible for unpriced rows.
2. **Budget semantics:** UTC month filtering for project vs global spend, override vs inherit, limit 0, exact-boundary `>=`, warn never blocks, block throws typed `BUDGET_EXCEEDED` before provider call with formatted amounts, disabled/broken settings fall back safely, project JSON merge preserves unrelated keys.
3. **Provider lifecycle:** deleting default reassigns/clears default, secret cleanup, disabled default protection, resolve rejects disabled with exact copy, list masks keys, setDefault/enable return updated views.
4. **IPC/runtime wiring:** 10 new channels with strict schemas/output validation; handlers pass budget/pricing services; all 7 AI job services' `resolveAi` flows through the budget guard per active project (including after restore/switch); no active-project errors for budget overview/save; project budget save returns refreshed overview.
5. **UI flows:** SettingsPage loads settings+pricing+global budget together; provider list add/edit/delete/default/enable/disable with inline confirmations; price list/form/delete validation; global budget validation and save; BudgetPage overview/feature table/project override with error/busy states; Studio rail "成本" and App routing; ChapterReviewPanel shows CNY totals/per-feature; mockApi/API parity for all 80 channels.

---

### Task 1: Core contracts for pricing, budgets, provider lifecycle, and usage costs

**Files:**
- Modify: `packages/core/src/enums.ts`, `packages/core/src/errors.ts`, `packages/core/src/types.ts`, `packages/core/src/schemas.ts`, `packages/core/src/ipc.ts`
- Test: `packages/core/src/schemas.test.ts`, `packages/core/src/ipc.test.ts`

**Interfaces:**
- Enums: `BUDGET_ENFORCEMENTS = ['warn', 'block'] as const`, `BudgetEnforcement`. Errors: add `'BUDGET_EXCEEDED'` to `APP_ERROR_CODES`.
- Types:
  - `ModelPriceView { model: string; inputPerMillion: number; outputPerMillion: number; cachedInputPerMillion: number | null }`
  - `SaveModelPriceInput { model: string; inputPerMillion: number; outputPerMillion: number; cachedInputPerMillion?: number | null }`
  - `DeleteModelPriceInput { model: string }`
  - `AiProviderIdInput { providerId: string }`, `AiSetProviderEnabledInput { providerId: string; enabled: boolean }`
  - `GlobalBudgetView { monthlyLimit: number | null; enforcement: BudgetEnforcement }`
  - `GlobalBudgetInput { monthlyLimit: number | null; enforcement: BudgetEnforcement }`
  - `SaveProjectBudgetInput { monthlyLimit: number | null }`
  - `BudgetFeatureCost { feature: UsageFeature; inputTokens: number; outputTokens: number; cachedTokens: number; costEstimate: number }`
  - `BudgetOverviewView { currency: 'CNY'; month: string; projectSpent: number; globalSpent: number; projectLimitOverride: number | null; globalMonthlyLimit: number | null; effectiveLimit: number | null; enforcement: BudgetEnforcement; overBudget: boolean; unpricedCalls: number; byFeature: BudgetFeatureCost[] }`
  - `UsageFeatureSummary` gains `costEstimate: number`; `UsageSummary` gains `costEstimate: number`.
- Strict Zod schemas exported: `ModelPriceViewSchema` (model 1–100, prices 0–1e6 finite, cached nullable), `SaveModelPriceInputSchema` (model trim 1–100, prices bounds, cached nullable optional), `DeleteModelPriceInputSchema` (model trim 1–100), `AiProviderIdInputSchema`, `AiSetProviderEnabledInputSchema`, `GlobalBudgetViewSchema`, `GlobalBudgetInputSchema` (monthlyLimit nullable finite 0–1e9; enforcement enum), `SaveProjectBudgetInputSchema`, `BudgetFeatureCostSchema`, `BudgetOverviewViewSchema` (currency literal, month regex `/^\d{4}-\d{2}$/`, nonnegative finite numbers, enum, booleans, int unpricedCalls, byFeature array); `UsageFeatureSummarySchema` & `UsageSummarySchema` add costEstimate nonnegative finite.
- IPC channels (70→80):
  - `aiDeleteProvider: 'ai:deleteProvider'` → `IpcMethod<AiProviderIdInput, AiSettingsView>`
  - `aiSetDefaultProvider: 'ai:setDefaultProvider'` → `IpcMethod<AiProviderIdInput, AiSettingsView>`
  - `aiSetProviderEnabled: 'ai:setProviderEnabled'` → `IpcMethod<AiSetProviderEnabledInput, AiSettingsView>`
  - `costGetPricing: 'cost:getPricing'` → `IpcMethod<void, ModelPriceView[]>`
  - `costSavePrice: 'cost:savePrice'` → `IpcMethod<SaveModelPriceInput, ModelPriceView[]>`
  - `costDeletePrice: 'cost:deletePrice'` → `IpcMethod<DeleteModelPriceInput, ModelPriceView[]>`
  - `budgetGetGlobal: 'budget:getGlobal'` → `IpcMethod<void, GlobalBudgetView>`
  - `budgetSetGlobal: 'budget:setGlobal'` → `IpcMethod<GlobalBudgetInput, GlobalBudgetView>`
  - `budgetGetOverview: 'budget:getOverview'` → `IpcMethod<void, BudgetOverviewView>`
  - `budgetSaveProject: 'budget:saveProject'` → `IpcMethod<SaveProjectBudgetInput, BudgetOverviewView>`
- Tests: `schemas.test.ts` update existing `validUsageSummary`/`UsageSummarySchema` and add accept/reject cases for all new schemas (bounds, finite, null, strict extra keys, enum, month regex, currency literal); `ipc.test.ts` EXPECTED_CHANNELS 80 + new channels + prefix adds `cost|budget`; update `APP_ERROR_CODES` exports if tested.

---

### Task 2: PricingService and usage cost accounting

**Files:**
- Create: `packages/server/src/ai/pricing.ts`
- Modify: `packages/server/src/ai/usage.ts`, `packages/server/src/index.ts` (export pricing)
- Test: `packages/server/src/ai/pricing.test.ts`, update `packages/server/src/ai/usage.test.ts`

**Interfaces:**
- `pricing.ts`:
  - Constants: `PRICING_SETTING_KEY = 'pricing.models'`, `MAX_MODEL_PRICE = 1_000_000`, `MODEL_NAME_INVALID_MESSAGE = '请输入模型名称（1–100 字）'`, `MODEL_PRICE_INVALID_MESSAGE = '模型价格无效，请输入 0 到 1000000 之间的非负数'`.
  - `export interface ModelPriceRecord { model: string; inputPerMillion: number; outputPerMillion: number; cachedInputPerMillion: number | null }` (compat with core ModelPriceView).
  - `export function calculateModelCost(price: ModelPriceRecord, inputTokens: number, outputTokens: number, cachedTokens?: number): number` — formula from Global Constraints with clamping/rounding.
  - `export class PricingService { constructor(library: SqliteDatabase, now?: () => string); list(): ModelPriceView[]; save(input: SaveModelPriceInput): ModelPriceView[]; delete(model: string): ModelPriceView[]; find(model: string | null | undefined): ModelPriceView | null; calculateCost(model: string | null | undefined, inputTokens: number, outputTokens: number, cachedTokens?: number): number | null }` — stored as sorted JSON array in `app_settings`; invalid stored JSON/entries ignored (fallback []); `list` sorted by model code-unit order; `save` trims/validates/upserts (sorted), updates `updated_at` with injected clock; `delete` trims, removes if present, idempotent, persists sorted remainder; `find` exact model match; `calculateCost` returns null when model empty/missing/unpriced.
- `UsageRepository`: constructor `(library, now = nowIso)`; `record` uses `this.now()` for `createdAt` and when `entry.costEstimate === undefined` computes cost via `new PricingService(this.library).calculateCost(entry.model, entry.inputTokens, entry.outputTokens, entry.cachedTokens ?? 0)` (explicit numbers/null preserved); `summary(projectId)` SQL sums `cost_estimate` per feature, returns `costEstimate` (rounded 6 decimals) on each populated `UsageFeatureSummary` and on `UsageSummary`, keeping enum ordering and token/cached semantics.
- Tests (`pricing.test.ts`): list empty/invalid stored fallback; save validation/copy/trim/cached null/upsert/sort/persistence across instances/injected `updated_at`; delete existing/missing/idempotent; find exact/missing; calculateModelCost formula (basic, cached subset, cached null fallback, cached > input clamp, negative/NaN inputs clamp, rounding 6 decimals); calculateCost null for unpriced. `usage.test.ts`: existing tests updated for `costEstimate` field; new tests: auto cost computed from saved price (cached rate), explicit costEstimate preserved, explicit null preserved, unpriced model stays null, injected clock sets created_at; summary sums costs per feature and total in enum order, ignores null costs, rounds sums, zero summary has `costEstimate: 0`.

---

### Task 3: BudgetService and AI provider budget guard

**Files:**
- Create: `packages/server/src/ai/budget.ts`, `packages/server/src/ai/budgetGuard.ts`
- Modify: `packages/server/src/index.ts`
- Test: `packages/server/src/ai/budget.test.ts`, `packages/server/src/ai/budgetGuard.test.ts`

**Interfaces:**
- `budget.ts`:
  - Constants: `BUDGET_MONTHLY_LIMIT_KEY = 'budget.monthlyLimit'`, `BUDGET_ENFORCEMENT_KEY = 'budget.enforcement'`, `MAX_BUDGET_AMOUNT = 1_000_000_000`, `BUDGET_INVALID_MESSAGE = '预算金额必须是 0 到 1000000000 之间的数字'`, `BUDGET_ENFORCEMENT_INVALID_MESSAGE = '超预算处理方式无效'`.
  - `export function formatYuan(amount: number): string` (`¥` + two decimals, safe non-finite → 0); `export function buildBudgetExceededMessage(spent: number, limit: number): string` → `本月 AI 预算已用尽（已用 ${formatYuan(spent)} / 预算 ${formatYuan(limit)}），本次调用已阻止`.
  - `export class BudgetService { constructor(library: SqliteDatabase, now?: () => string); getGlobal(): GlobalBudgetView; setGlobal(input: GlobalBudgetInput): GlobalBudgetView; getProjectOverride(projectDb: SqliteDatabase): number | null; setProjectOverride(projectDb: SqliteDatabase, monthlyLimit: number | null): void; getOverview(projectDb: SqliteDatabase, projectId: string): BudgetOverviewView; assertCanCall(projectDb: SqliteDatabase, projectId: string): void }`.
    - `getGlobal`: parse app_settings keys with validation fallback (`monthlyLimit` invalid/missing → null; enforcement invalid/missing → `'warn'`). `setGlobal` validates limit (null or finite 0..MAX) and enforcement; writes both keys in one transaction with injected clock; returns refreshed view.
    - `getProjectOverride`: parse `project.ai_settings_json` → `budget.monthlyLimit` valid number 0..MAX else null (malformed JSON → null). `setProjectOverride`: validate; merge into parsed object (malformed/non-object → `{}`), preserve unrelated keys; `monthlyLimit === null` deletes `budget.monthlyLimit` (and removes empty `budget` object), otherwise sets it; writes `UPDATE project SET ai_settings_json = ?, updated_at = ?` with injected clock; preserves non-budget settings (e.g. future model overrides).
    - `getOverview(projectDb, projectId)`: month `now.slice(0,7)`; global = getGlobal; override = getProjectOverride; project month rows aggregated per feature (input/output/cached tokens, COALESCE(SUM(cost_estimate),0), unpriced count `cost_estimate IS NULL AND (input_tokens > 0 OR output_tokens > 0)`); global month spend across all rows; effectiveLimit = override ?? global.monthlyLimit; overBudget = effectiveLimit !== null && projectSpent >= effectiveLimit; byFeature in `USAGE_FEATURES` order with cost rounded 6 decimals; spent values rounded 6 decimals; returns full `BudgetOverviewView`.
    - `assertCanCall`: gets overview; if `overview.enforcement === 'block' && overview.overBudget` throw `AppError('BUDGET_EXCEEDED', buildBudgetExceededMessage(projectSpent, effectiveLimit ?? 0))`; otherwise no-op.
- `budgetGuard.ts`: `export function guardAiProvider(provider: AiProvider, budget: BudgetService, projectDb: SqliteDatabase, projectId: string): AiProvider` — returns wrapper whose `generateObject` calls `budget.assertCanCall` before delegating to `provider.generateObject`; `testConnection` delegates without budget check.
- Tests: global defaults/persistence/invalid stored fallback/validation/clock; project override set/clear/merge preserves other keys/malformed JSON handling/missing project row no-op; overview with seeded usage rows across months/projects/features/unpriced rows, override vs inherit, limit 0, exact boundary overBudget, warn/block modes, feature ordering and rounding; assertCanCall block throw exact message/type, warn/no-limit/unpriced no throw; guard tests verify provider not called when blocked (FakeAiProvider) and called once when allowed, testConnection passthrough.

---

### Task 4: AiSettingsService multi-provider lifecycle

**Files:**
- Modify: `packages/server/src/ai/settings.ts`
- Test: `packages/server/src/ai/settings.test.ts`

**Interfaces:**
- `deleteProvider(providerId: string): Promise<AiSettingsView>` — require provider (`NOT_FOUND('AI 服务商不存在')`); delete secret when `key_ref` present (propagate errors); transaction deletes row and if deleted was default sets default to first remaining provider (`created_at ASC, rowid ASC`) via existing default key or deletes the setting when none remain; returns `getView()`.
- `setDefaultProvider(providerId: string): Promise<AiSettingsView>` — require provider; disabled (`enabled !== 1`) → `INVALID_INPUT('已停用的服务商不能设为默认')`; writes default setting with `nowIso()`; returns `getView()`.
- `setProviderEnabled(providerId: string, enabled: boolean): Promise<AiSettingsView>` — require provider; disabling the current default → `INVALID_INPUT('默认服务商不能停用，请先将其他服务商设为默认')`; updates `enabled` (1/0) and `updated_at`; returns `getView()`.
- `resolve`: after finding provider, disabled (`enabled !== 1`) → `AppError('AI_NOT_CONFIGURED', 'AI 服务商已停用，请启用或选择其它默认服务商')` before key checks; existing behavior unchanged for enabled.
- Tests: delete non-default removes secret+row/default unchanged; delete default switches to oldest remaining (created_at/rowid order) or clears default when none; delete missing NOT_FOUND; secret delete failure leaves row/default intact; setDefault success/switches/disabled rejected/missing NOT_FOUND; setEnabled disable non-default/enable/missing/default disable rejected/updates updated_at; resolve disabled default/explicit disabled rejected with exact copy while enabled works; masked view lists multiple providers with default.

---

### Task 5: IPC handlers, Electron main wiring, UI API client, and mocks

**Files:**
- Modify: `packages/server/src/ipc/handlers.ts`, `packages/server/src/ipc/handlers.test.ts`
- Modify: `apps/desktop/src/main/index.ts`
- Modify: `packages/ui/src/lib/api.ts`, `packages/ui/src/lib/api.test.ts`
- Modify: `packages/ui/src/test/mockApi.ts`
- Modify: `packages/server/src/integration/m9Flow.test.ts`, `packages/server/src/integration/m10Flow.test.ts` (construct pricing/budget deps for `createIpcHandlers`)

**Interfaces:**
- `IpcHandlerDeps` adds `pricing: PricingService`, `budget: BudgetService`; `AiSettingsLike` adds `deleteProvider`, `setDefaultProvider`, `setProviderEnabled` returning `Promise<AiSettingsView>`.
- Runtime `getRuntime()` builds `guardedResolveAi` wrapping `deps.aiSettings.resolve()` with `guardAiProvider(resolved.provider, deps.budget, active.db, active.summary.id)` and uses it for all seven AI job services (blueprint/chapter/analysis/review/long review/impact repair/story doctor).
- Handler entries:
  - `ai:deleteProvider` / `ai:setDefaultProvider` (input `AiProviderIdInputSchema`) → `AiSettingsViewSchema`
  - `ai:setProviderEnabled` (input `AiSetProviderEnabledInputSchema`) → `AiSettingsViewSchema`
  - `cost:getPricing` (void → array of `ModelPriceViewSchema`), `cost:savePrice` (`SaveModelPriceInputSchema` → array), `cost:deletePrice` (`DeleteModelPriceInputSchema` → array)
  - `budget:getGlobal` (void → `GlobalBudgetViewSchema`), `budget:setGlobal` (`GlobalBudgetInputSchema` → view)
  - `budget:getOverview` (void → `BudgetOverviewViewSchema`; requires active project via `requireActiveProject()`, then `deps.budget.getOverview(active.db, active.summary.id)`)
  - `budget:saveProject` (`SaveProjectBudgetInputSchema` → overview; requires active; `deps.budget.setProjectOverride(active.db, input.monthlyLimit)` then returns refreshed `getOverview`).
- Electron main: construct `new PricingService(libraryDb)`, `new BudgetService(libraryDb)` and pass to `createIpcHandlers`; server index exports pricing/budget/guard classes.
- `UiApi`: `ai.deleteProvider`, `ai.setDefaultProvider`, `ai.setProviderEnabled`; `cost: { getPricing(), savePrice(input), deletePrice(input) }`; `budget: { getGlobal(), setGlobal(input), getOverview(), saveProject(input) }`; `createUiApi` maps all 10 channels.
- `mockApi`: factories `makeModelPriceView`, `makeGlobalBudgetView` (default `{ monthlyLimit: null, enforcement: 'warn' }`), `makeBudgetFeatureCost`, `makeBudgetOverviewView`; overrides `MockAiOverrides` adds 3 provider methods; new `MockCostOverrides`/`MockBudgetOverrides` + `MockApiOverrides.cost/budget`; defaults: deleteProvider/setDefaultProvider/setProviderEnabled → `makeSettingsView()`, cost getPricing `[]`, savePrice returns `[makeModelPriceView(...echo)]`, deletePrice `[]`, budget getGlobal `makeGlobalBudgetView()`, setGlobal echoes input, getOverview `makeBudgetOverviewView()`, saveProject echoes override into overview; `makeUsageSummary` adds `costEstimate: 0`.
- Tests: handlers update `FixtureOptions` with optional pricing/budget (defaults real `PricingService(library)`/`BudgetService(library)`); update `StubAiSettings` with new methods; handler tests for all 10 channels (strict input rejection, no-active errors for overview/saveProject, output views, success/error mapping, savePrice/deletePrice/pricing lists, global budget, project override/overview, AI provider methods wired to fake/real service); budget guard handler test: save global budget `{monthlyLimit:0, enforcement:'block'}` → start blueprint intake with FakeAiProvider/StubAiSettings → job reaches `error` with `BUDGET_EXCEEDED` message and `provider.calls` remains empty; switch to `warn` → with enqueued valid intake response the provider is called and job succeeds (or verify call evidence); `app` api.test INVOCATIONS add 10 entries with exact channels/payloads.
- Update `createIpcHandlers` callers in `m9Flow.test.ts`, `m10Flow.test.ts` with real `PricingService`/`BudgetService` instances.

---

### Task 6: SettingsPage multi-provider list, pricing table, and global budget

**Files:**
- Modify: `packages/ui/src/pages/SettingsPage.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/SettingsPage.test.tsx`

**Interfaces / behavior:**
- Load `Promise.all([api.ai.getSettings(), api.cost.getPricing(), api.budget.getGlobal()])`; keep existing loading (`正在载入 AI 设置…`) and error (`AI 设置载入失败` + retry) behavior; ready state holds `{ settings, prices, globalBudget }`; initialize global budget inputs (`globalLimitInput` = limit?.toString() ?? '', `globalEnforcement`).
- Provider list section (`服务商列表`, shown when providers.length > 0): per item name, protocol label, default badge `默认`, disabled badge `已停用`, key line `Key：<mask>` or `未保存 Key`; actions:
  - `编辑` selects provider into form (`formFromProvider`, clears errors/messages/testResult).
  - `设为默认` (disabled when default or disabled) → `api.ai.setDefaultProvider({providerId})`, adopts returned settings, success `已设为默认`.
  - `停用`/`启用` (disable `停用` when default) → `api.ai.setProviderEnabled({providerId, enabled: !enabled})`, adopts returned settings, success `已停用服务商`/`已启用服务商`.
  - `删除` → inline confirmation (`确认删除服务商？` + `确认删除`/`取消`) → `api.ai.deleteProvider({providerId})`; adopts settings; if deleted was edited form provider, reset form to `pickProvider(next)` or new form and clear key; success `已删除服务商`.
  - `新增服务商` button resets form to a fresh `createDefaultForm()`, clears messages/errors/test result.
  - Errors show in existing action error alert (`操作失败` + message). Existing form save/test/clear flows updated to preserve prices/globalBudget in load state; `保存设置` keeps existing default selection logic and success `AI 服务已保存`.
- Pricing section (`价格档位`): hint about CNY per million tokens & unpriced models; list of prices (`model` + `输入 ¥x / 百万 · 输出 ¥y / 百万` optional `· 缓存输入 ¥z / 百万`), `编辑` fills price form, `删除` inline confirm (`确认删除价格`/`取消`) calls `api.cost.deletePrice({model})`; form labels `模型名称`, `输入价格（元 / 百万 tokens）`, `输出价格（元 / 百万 tokens）`, `缓存输入价格（元 / 百万 tokens，可选）` with button `保存价格`: local validation (`请输入模型名称`; `价格无效：请输入 0 到 1000000 之间的数字`), call `api.cost.savePrice({ model, inputPerMillion, outputPerMillion, cachedInputPerMillion })` with parsed numbers/null; adopt returned prices; success `价格已保存`; API errors in alert (`保存价格失败` / `删除价格失败` + message); busy states disable buttons.
- Global budget section (`全局预算`): hint; label `全局月度预算（元）` input (blank = unlimited), label `超预算处理` select with options `提醒（允许继续调用并显示警告）` value `warn` and `阻断（阻止新的 AI 调用）` value `block`; `保存预算` button: validate blank→null else finite number 0–1e9 (`预算金额必须是 0 到 1000000000 之间的数字`), call `api.budget.setGlobal({ monthlyLimit, enforcement })`, update globalBudget/inputs, success `全局预算已保存`, error alert `保存失败` + msg; busy disable.
- CSS: reuse `settings-*` classes; add minimal list/item/badge/actions styles in app.css.
- Tests: existing 11 tests stay green with mockApi defaults; add cases: loads pricing & global budget with settings; renders multiple providers with default/disabled/key badges; edit switches form; set default calls API/updates badges/error; enable/disable calls API/success/error; delete inline confirm/cancel/calls/resets edited form/keeps other selection; new provider resets form and saves; pricing list/edit/delete confirm/save validation/save payload incl cached empty/null & numeric/error/busy; global budget blank save null, valid save payload, invalid inputs local error, API error.

---

### Task 7: BudgetPage, studio rail entry, chapter cost display, and formatting

**Files:**
- Create: `packages/ui/src/pages/BudgetPage.tsx`, `packages/ui/src/lib/usageLabels.ts`
- Modify: `packages/ui/src/pages/StudioPage.tsx`, `packages/ui/src/App.tsx`, `packages/ui/src/lib/format.ts`, `packages/ui/src/components/ChapterReviewPanel.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/lib/format.test.ts`, `packages/ui/src/pages/BudgetPage.test.tsx`, `packages/ui/src/pages/StudioPage.test.tsx`, `packages/ui/src/App.test.tsx`, `packages/ui/src/components/ChapterReviewPanel.test.tsx`

**Interfaces / behavior:**
- `format.ts`: `formatCurrency(amount: number): string` (`¥` + two decimals, non-finite → `¥0.00`, negative `-¥x.xx`, no separators); tests.
- `usageLabels.ts`: `USAGE_FEATURE_LABELS: Record<UsageFeature, string>` moved from ChapterReviewPanel (labels unchanged: 蓝图/规划/生成/抽取/L1 审阅/L2 审阅/L3 审阅/摘要/影响分析/导入/故事医生/其他) and imported by both.
- `ChapterReviewPanel` cost tab: totals row adds `估算花费 {formatCurrency(usage.costEstimate)}`; each feature row adds `{formatCurrency(row.costEstimate)}`; update existing "without currency" test to assert CNY display and per-feature amounts.
- `BudgetPage` props `{ api: UiApi; onBack: () => void }`:
  - AppShell topbar subtitle `成本与预算`, `返回工作室`; header eyebrow `成本`, h1 `成本与预算`, subtitle.
  - Loads `api.budget.getOverview()` on mount; loading (`正在载入成本与预算…`), error alert `成本载入失败` + retry.
  - Overview cards/lines: month label (`本月（YYYY-MM）`), project spend `项目本月花费 {formatCurrency(projectSpent)}`, effective limit `有效预算 {formatCurrency(effectiveLimit)}` or `未设置预算`, enforcement label (`提醒模式`/`阻断模式`), `全局本月花费 {formatCurrency(globalSpent)}`, over-budget status (`预算内` / `已超出预算` / with block `已超出预算，新的 AI 调用将被阻止`; role status), unpriced hint `有 N 次调用未设置模型价格，未计入花费估算。` when >0.
  - Feature cost section `按功能花费`: empty text `本月还没有 AI 用量记录。`; rows with label, `输入 X · 输出 Y · 缓存 Z tokens` (thousands formatting via local or existing helper), `{formatCurrency(costEstimate)}`.
  - Project budget form `项目预算`: label `项目月度预算（元）` input value = override?.toString() ?? '' placeholder `留空跟随全局预算`; hint showing global limit or unlimited; button `保存项目预算`: local validation blank→null else finite 0–1e9 else error `预算金额必须是 0 到 1000000000 之间的数字`; calls `api.budget.saveProject({ monthlyLimit })`; updates overview, success `项目预算已保存`; error alert `保存失败` + msg; busy disables. Note text `模型价格与全局预算可在书库“设置”中修改。`
- AppView adds `'budget'`; Studio rail item `成本` when `onBudget` prop provided; App passes `onBudget={() => navigate('budget')}` and renders `<BudgetPage api={api} onBack={() => navigate('studio')} />`.
- Tests: BudgetPage ~12 cases (loading/error/retry/back/render overview states limit null/limit set/overBudget warn+block/unpriced/feature rows/empty form validation blank & invalid/save override null & number/busy/error); StudioPage rail entry/omit; App route studio→budget→studio; ChapterReviewPanel updated cost test; App/Studio mocks defaults.

---

### Task 8: End-to-end M11 flow, documentation, and closeout

**Files:**
- Create: `packages/server/src/integration/m11Flow.test.ts`
- Modify: `README.md`, `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-18-novel-studio-m11-cost-budget-providers-closeout.md`
- Test: full gates

**Interfaces:**
- `m11Flow.test.ts` fixture: temp workspace + real `library.db` v3 / `project.db` v8, `ProjectRegistry`, `ManuscriptImportService`, `AiSettingsService` (MemorySecretStore + FakeAiProvider factory or Stub), `UsageRepository` (injected clock), `PricingService` (injected clock), `BudgetService` (injected clock), `ExportRecordRepository`, `createIpcHandlers`, cleanup `finally`. Scenarios:
  1. **Pricing → usage → summary → overview:** configure prices via `cost:savePrice` (`deepseek-chat` 2/8/1, local model 0/0/null); configure provider via `ai:saveSettings` (FakeAiProvider or real service with memory store); import project, open; run an AI job through handlers (e.g. `blueprint:intake` with FakeAiProvider enqueued valid BlueprintIntakeResult & usage {inputTokens: 1_000_000, outputTokens: 500_000, cachedTokens: 200_000}) → job done; usage_ledger row has computed `cost_estimate = (800k*2 + 200k*1 + 500k*8)/1e6 = 5.8`; `chapters:review`/usage summary (via existing review endpoint or direct UsageRepository.summary) includes `costEstimate`; budget overview shows projectSpent/globalSpent 5.8, byFeature blueprint cost 5.8, unpricedCalls 0; unpriced model call (model not priced) yields null cost + unpricedCalls increments, spend unchanged.
  2. **Budgets & guard:** global budget warn with limit 5 (spent 5.8 ≥ 5 → overBudget true, enforcement warn): another AI call still succeeds and adds spend; switch global to block limit 5 (still over) → next AI job fails with `BUDGET_EXCEEDED` error for blueprint/chapter job, `provider.calls` unchanged; project override limit 100 → effectiveLimit 100, overBudget false → calls allowed again; save project override null → inherits global (over); month boundary (change clock to next month) → projectSpent/globalSpent 0, not overBudget; unpriced calls never trigger block (limit 0 + only unpriced model? or project spend 0 with limit 0 overBudget true triggers block regardless—test that unpriced call under limit 1 doesn't increase spend and doesn't trip block).
  3. **Provider lifecycle through IPC:** add two providers via `ai:saveSettings` (fresh keys), set default, disable/enable, disable default rejected, delete non-default → secret removed & row gone, delete default → default reassigns to remaining/clears, resolve behavior via AI call; masked views never contain plaintext keys; pricing CRUD + budget global/project endpoints input rejection and no-active errors.
- Docs: README intro → M11 and new `## M11 范围与限制` (pricing/budget/provider features, formulas, error copies, IPC 70→80, UI pages, limitations: no per-feature model overrides/pre-call cost estimates/currency choice/automatic model routing; deferrals M12+: per-feature model overrides, pre-call cost estimate, cost alerts/charts, multi-currency, provider model discovery/pricing presets, import AI extraction, Bible/plan/anchor impact, LLM semantic impact, batch inbox/export cancel, auto L2, entity extraction/merge/progression, eval harness, plan/anchor editing, series/multi-window, userData migration/cleanup, font subsetting etc.); manual smoke steps for settings providers/pricing/budget and budget page; update M1 limitation "AI 设置当前是单服务商表单" etc? M1 historical note can stay but add M11 update pointer; update "设计与技术栈" M1–M11. `docs/02-data-model.md` add `### 4.18 M11 成本、预算与多服务商实现说明` before `## 5`, update §2.5/2.6/2.7/§4.17/§11? cross refs. Closeout with actual gate counts, commits, TDD notes, scenarios, rulings (R1–R6), manual smoke note, deferrals.

---

## Self-Review

- **Spec coverage:** cost/预算 §8.7, §11.4, user guide §1.3/§7.1/§14.1; provider management §1.2/§11.4; UI settings/provider/cost surfaces.
- **Type consistency:** Task 1 core contracts consumed by Tasks 2–8; Task 2 pricing/usage consumed by Tasks 3, 5, 8; Task 3 budget/guard consumed by Task 5/8; Task 4 provider methods consumed by Task 5/6/8; Task 5 API/mocks consumed by Tasks 6–7; Task 8 consolidates.
- **Review Focus mapping:** cost correctness Task 2/8; budget semantics Task 3/8; provider lifecycle Task 4/8; IPC/runtime wiring Task 5/8; UI flows Task 6/7/8.
- **Task order:** 1→2→3→4→5→6/7→8; Task 1 blocks all; Task 8 last.
