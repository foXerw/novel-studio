# Novel Studio M12 — Per-Feature Model Routing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the author route each AI feature to a different model (for example a strong model for drafting, a cheap model for fact extraction and L1 review), stored globally in `library.db.app_settings` under `ai.featureModels`, applied per provider call inside every AI job, editable from the Settings page with effective-model and price hints, and covered end to end.

**Architecture:** M12 adds no schema migrations (project v8 / library v3 unchanged) and no dependencies. A fixed routing enum `AI_ROUTING_FEATURES` covers the eight features that currently call a model (`blueprint`, `generation`, `extraction`, `review_l1`, `review_l2`, `review_l3`, `impact`, `story_doctor`). `AiSettingsService` stores a sparse `{ [feature]: model }` JSON object in `app_settings` key `ai.featureModels` and exposes `getFeatureModels`, `setFeatureModel`, and `resolveForFeature(feature)` (feature override ?? provider default model, then existing provider/key/enabled checks). Every AI job service's `resolveAi` dependency changes from `() => Promise<Resolved>` to `(feature: AiRoutingFeature) => Promise<Resolved>`; jobs that call the model for two purposes (chapter generation + extraction analysis, impact repair + extraction analysis) resolve each call separately, so generation can use one model and extraction another within the same job. The IPC runtime's `resolveAi` calls `deps.aiSettings.resolveForFeature(feature)` and still wraps the provider with the M11 budget guard, so routing and budget enforcement compose. Two new IPC channels (`ai:getFeatureModels`, `ai:setFeatureModel`, 80→82) expose reading and updating the overrides; `SettingsPage` gains a "按功能模型覆盖" section showing each feature's override input, effective model, price-tier hint, save/clear actions. Per-project overrides, automatic routing heuristics and provider failover remain deferred.

**Tech Stack:** Existing M1–M11 stack. No new dependencies. SQLite/Drizzle; Zod strict contracts; React 19; Vitest; Testing Library.

**Spec:** `docs/01-design.md` §8.4 (模型路由); `docs/02-data-model.md` §2.5, §2.7, §4.18; `docs/03-ui-design.md` §5.12 (AI 设置：按功能模型覆盖); `docs/04-user-guide.md` §1.2, §14.1.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind; no schema migrations (project v8, library v3 unchanged). Reuse `app_settings` keys and existing `ai_providers`/usage ledger. Do not store secrets anywhere new; feature model overrides are plain model names.
- `AI_ROUTING_FEATURES = ['blueprint', 'generation', 'extraction', 'review_l1', 'review_l2', 'review_l3', 'impact', 'story_doctor'] as const` (enum order is the canonical list order). Model names are trimmed and must be 1–100 characters; `null` clears an override; an override equal to the provider default is allowed and simply resolved to the same model. Service-level validation errors: invalid feature → `INVALID_INPUT('AI 功能无效')`; invalid model (non-string/blank/too long) → `INVALID_INPUT('模型名称不能为空且不超过 100 字')`. IPC schemas reject malformed payloads with the generic `INVALID_INPUT('输入参数无效')`.
- Storage: `library.db.app_settings` key `ai.featureModels` holds a JSON object mapping routing feature → trimmed model string (only overrides present). Missing/corrupt/non-object JSON or invalid entries read as absent; `setFeatureModel` writes with injected? (existing `nowIso()` clock is fine) `updated_at`; setting `null` removes the key and persists the remaining object (empty object `{}` is acceptable). Storage order is irrelevant; `getFeatureModels` always returns one row per `AI_ROUTING_FEATURES` entry in enum order as `{ feature, model }`.
- Resolution: `resolveForFeature(feature)` returns the feature's stored override as the model when present, otherwise the resolved provider's `defaultModel`; it keeps all existing `resolve` behavior (default provider selection, missing provider/key errors, disabled provider error). Explicit `resolve(providerId?, modelOverride?)` signature and behavior stay unchanged.
- Job services: `resolveAi` deps type becomes `(feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>`. Call mapping:
  - `BlueprintJobService.startIntake` / `startGenerate` → `resolveAi('blueprint')`
  - `ChapterJobService.startGenerate`: draft generation → `resolveAi('generation')`; post-draft analysis → `resolveAi('extraction')` (separate resolutions; analysis uses the extraction provider/model; usage rows record each call with the model actually used)
  - `ChapterAnalysisJobService.startAnalyze` → `resolveAi('extraction')`
  - `ChapterReviewJobService.startReview` → `resolveAi('review_l1')`
  - `ImpactRepairJobService.startRepair`: repair draft → `resolveAi('impact')`; analysis → `resolveAi('extraction')`
  - `LongReviewJobService.startVolumeReview` → `resolveAi('review_l2')`; `startBookReview` → `resolveAi('review_l3')`
  - `StoryDoctorJobService.startProposal` → `resolveAi('story_doctor')`
  Existing `() => ...` test stubs remain assignable to the new deps type; new tests must prove the feature argument is passed and per-call models are honored.
- IPC (80 → 82 channels, prefix list unchanged):
  - `ai:getFeatureModels` (`void` → `AiFeatureModelView[]`, all 8 rows in enum order)
  - `ai:setFeatureModel` (`SetAiFeatureModelInput { feature: AiRoutingFeature; model: string | null }` → updated `AiFeatureModelView[]`)
  Handler runtime `resolveAi = async (feature) => { const resolved = await deps.aiSettings.resolveForFeature(feature); return { ...resolved, provider: guardAiProvider(resolved.provider, deps.budget, activeDb, activeProjectId) } }`. `AiSettingsLike` adds `getFeatureModels`, `setFeatureModel`, `resolveForFeature`; Electron main needs no constructor change (same service instance); integration fixtures using real `AiSettingsService` need no change; `StubAiSettings` in handlers tests implements the new methods.
- UI: SettingsPage loads `ai.getFeatureModels()` alongside settings/prices/global budget; new "按功能模型覆盖" section lists all 8 features with a model input (placeholder `留空使用默认模型`), effective model line `生效模型：<override ?? default provider's defaultModel ?? 未配置>`, price hint (`输入 ¥x / 百万 · 输出 ¥y / 百万` plus ` · 缓存输入 ¥z / 百万` when configured, or `未配置价格档位` when the effective model has no price), buttons `保存` and `清除` (clear only meaningful when an override exists; disabled otherwise). Local validation on save: blank → `请输入模型名称`, >100 chars → `模型名称不能超过 100 字`; success messages `功能模型已保存` / `已恢复默认模型`; errors in the shared alert with `操作失败` title and `保存模型失败：<msg>` / `清除模型失败：<msg>`; per-row busy text `保存中…` and disabled buttons while a request is in flight. Existing sections/flows remain unchanged. `mockApi` and `UiApi` cover both new channels with typed defaults.
- M1–M11 behavior (facts/overrides/Story Doctor/rollback/reviews/style/exports/import/backup/archive/PDF/manual changes/price tiers/budgets/budget guard/provider lifecycle, R17/R18 jobs gating, canon-only export, etc.) remains binding; all existing tests stay green except intentional signature/fixture updates.

## Review Focus

1. **Override storage & API:** sparse map trimming, validation and exact error copy, null clears, corrupt storage fallback, enum-ordered view, persistence across service instances, strict IPC schema rejecting unknown features/blank/long/extra fields.
2. **Resolution semantics:** override model wins over provider default model; clearing falls back to provider default; provider disabled/missing/key-missing errors still surface unchanged; budget guard still wraps the provider resolved for the feature.
3. **Per-call routing in jobs:** each of the 8 features passes its own routing feature; dual-purpose jobs (chapter generation + analysis, impact repair + analysis) resolve separately and record usage rows with the actual model used and revision metadata matching the generation/impact model, not the extraction model.
4. **UI:** all 8 rows rendered in order with effective model/price hints updating after save/clear; validation and error/busy states; existing settings sections and tests unaffected.
5. **Regression:** existing job service tests, handler tests, integration flows (especially budget guard tests and m11Flow) stay green with the new resolver signature; IPC count 82.

---

### Task 1: Core contracts for feature model routing

**Files:**
- Modify: `packages/core/src/enums.ts`, `packages/core/src/types.ts`, `packages/core/src/schemas.ts`, `packages/core/src/ipc.ts`
- Test: `packages/core/src/schemas.test.ts`, `packages/core/src/ipc.test.ts`

**Interfaces:**
- Enums: `AI_ROUTING_FEATURES = ['blueprint', 'generation', 'extraction', 'review_l1', 'review_l2', 'review_l3', 'impact', 'story_doctor'] as const`, `AiRoutingFeature`.
- Types: `AiFeatureModelView { feature: AiRoutingFeature; model: string | null }`; `SetAiFeatureModelInput { feature: AiRoutingFeature; model: string | null }`.
- Strict schemas: `AiRoutingFeatureSchema = z.enum(AI_ROUTING_FEATURES)`; `AiFeatureModelViewSchema` (feature enum, model `z.string().trim().min(1).max(100).nullable()`); `SetAiFeatureModelInputSchema` (same fields; strict). Tests: accept valid rows/inputs incl. null model; reject unknown features, blank/oversized model, extra keys, missing fields.
- IPC channels (80→82): `aiGetFeatureModels: 'ai:getFeatureModels'` → `IpcMethod<void, AiFeatureModelView[]>`; `aiSetFeatureModel: 'ai:setFeatureModel'` → `IpcMethod<SetAiFeatureModelInput, AiFeatureModelView[]>`. `ipc.test.ts` EXPECTED_CHANNELS 82 + new entries + length 82.

---

### Task 2: AiSettingsService feature model overrides

**Files:**
- Modify: `packages/server/src/ai/settings.ts`
- Test: `packages/server/src/ai/settings.test.ts`

**Interfaces:**
- Constants: `FEATURE_MODELS_SETTING_KEY = 'ai.featureModels'`, `FEATURE_MODEL_INVALID_MESSAGE = '模型名称不能为空且不超过 100 字'`, `FEATURE_INVALID_MESSAGE = 'AI 功能无效'` (exported for tests/reuse).
- `getFeatureModels(): Promise<AiFeatureModelView[]>` — returns one row per `AI_ROUTING_FEATURES` in enum order; stored override trimmed string or null; corrupt/non-object/invalid entries ignored.
- `setFeatureModel(input: SetAiFeatureModelInput): Promise<AiFeatureModelView[]>` — validate feature membership (else `INVALID_INPUT('AI 功能无效')`) and model (null or trimmed 1–100 chars else `INVALID_INPUT('模型名称不能为空且不超过 100 字')`); persist sparse JSON object with `updated_at = nowIso()`; null removes the key; returns refreshed list. Persisted object only contains non-null overrides.
- `resolveForFeature(feature: AiRoutingFeature): Promise<AiResolvedProvider>` — resolves the provider with the feature override model when set, else the provider default model; shares existing error paths; explicit `resolve` unchanged.
- Tests: default 8 rows all null; set/update/clear override persists and survives new service instance; trims model; validation errors leave stored state untouched; corrupt JSON / non-object / invalid feature keys / blank values read as absent; invalid feature and bad model errors exact copy; `resolveForFeature` passes override as resolved model, falls back to provider default after clear, still rejects missing provider/key/disabled provider; explicit resolve ignores feature overrides.

---

### Task 3: Per-call feature routing in AI job services

**Files:**
- Modify: `packages/server/src/services/blueprintJobService.ts`, `chapterJobService.ts`, `chapterAnalysisJobService.ts`, `chapterReviewJobService.ts`, `impactRepairJobService.ts`, `longReviewJobService.ts`, `storyDoctorJobService.ts`
- Test: update/add cases in `blueprintJobService.test.ts`, `chapterJobService.test.ts`, `chapterAnalysisJobService.test.ts`, `chapterReviewJobService.test.ts`, `impactRepairJobService.test.ts`, `longReviewJobService.test.ts`, `storyDoctorJobService.test.ts`

**Interfaces / behavior:**
- Deps `resolveAi: (feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>` in all seven services.
- Call mapping per Global Constraints; dual-purpose jobs resolve separately for generation/impact and extraction analysis and record usage rows using each resolved call's model/provider.
- Tests: each service records the feature passed to `resolveAi` (resolver stub captures arg and can return per-feature provider/model); blueprint intake/generate → `blueprint`; chapter analysis → `extraction`; chapter review → `review_l1`; story doctor → `story_doctor`; long review volume → `review_l2`, book → `review_l3`; chapter generation and impact repair: resolver called with `generation` then `extraction` (or `impact` then `extraction`), returning distinct models, provider calls receive the right model, usage rows have matching feature/model, and stored draft revision metadata (`model`) uses the generation/impact model. Existing tests updated to new resolver type where needed; all stay green.

---

### Task 4: IPC wiring, runtime resolution, UI API, and mocks

**Files:**
- Modify: `packages/server/src/ipc/handlers.ts`, `packages/server/src/ipc/handlers.test.ts`
- Modify: `packages/ui/src/lib/api.ts`, `packages/ui/src/lib/api.test.ts`, `packages/ui/src/test/mockApi.ts`

**Interfaces / behavior:**
- `AiSettingsLike`: add `getFeatureModels`, `setFeatureModel`, `resolveForFeature`. `StubAiSettings` in handlers tests implements them (resolveForFeature returns same stub provider/model; getFeatureModels returns default 8 null rows or stored state; setFeatureModel echoes).
- Runtime `resolveAi = async (feature: AiRoutingFeature): Promise<AiResolvedProvider> => { const resolved = await deps.aiSettings.resolveForFeature(feature); return { ...resolved, provider: guardAiProvider(resolved.provider, deps.budget, activeDb, activeProjectId) } }` passed to all seven job services.
- Handlers: `ai:getFeatureModels` VoidInput → `FeatureModelListOutput` (`z.array(AiFeatureModelViewSchema)`) `deps.aiSettings.getFeatureModels()`; `ai:setFeatureModel` `SetAiFeatureModelInputSchema` → list `deps.aiSettings.setFeatureModel(input)`.
- UI API: `ai.getFeatureModels(): Promise<IpcOutput<'ai:getFeatureModels'>>`, `ai.setFeatureModel(input)`; `api.test.ts` add two INVOCATIONS entries.
- `mockApi`: `makeFeatureModelView` factory (default `feature: 'blueprint', model: null`) and `defaultFeatureModels()` returning all 8; `MockAiOverrides` adds `getFeatureModels?`, `setFeatureModel?`; defaults: getFeatureModels returns all 8 null; setFeatureModel returns all 8 with the input applied (model trimmed or null). 
- Tests: handlers channel count 82; invalid inputs (`feature: 'plan'`/unknown, blank model, oversized model, extra fields, missing model) → INVALID_INPUT; default list 8 rows enum order; set/clear persists via real `AiSettingsService` in fixture; validation/RPC wiring errors; AI job routing test: replace fixture with real `AiSettingsService` configured with `providerFactory: () => fakeProvider` (using existing `MemorySecretStore` + library), save provider via `ai:saveSettings`, set `blueprint` override via `ai:setFeatureModel`, enqueue valid blueprint intake response, start `blueprint:intake`, wait done → `provider.calls[0].model` equals override and usage ledger row `model` equals override; clear override then intake uses provider default model; also a blocked-budget override scenario? existing m11Flow covers guard; ensure handler test or m11Flow still passes.

---

### Task 5: SettingsPage feature model section

**Files:**
- Modify: `packages/ui/src/pages/SettingsPage.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/SettingsPage.test.tsx`

**Interfaces / behavior:**
- Load `Promise.all([api.ai.getSettings(), api.cost.getPricing(), api.budget.getGlobal(), api.ai.getFeatureModels()])`; ready load carries `featureModels: AiFeatureModelView[]`; initialize input map from rows (`model ?? ''`).
- New section heading `按功能模型覆盖` with hint `为不同 AI 功能指定不同模型；清除后使用默认服务商的默认模型。`
- For each row in `featureModels` (enum order): feature label from `USAGE_FEATURE_LABELS` (蓝图/生成/抽取/L1 审阅/L2 审阅/L3 审阅/影响分析/故事医生); labeled input `aria-label={`${label}模型`}`? Better visible label: use `<label htmlFor>...模型</label>`? Existing tests use getByLabelText; need unique labels. Let's use label text `${label}模型` e.g. `蓝图模型`, `生成模型`, `抽取模型`, `L1 审阅模型`, `L2 审阅模型`, `L3 审阅模型`, `影响分析模型`, `故事医生模型`; placeholder `留空使用默认模型`; value from map; onChange clears that row error/messages.
- Effective model line: `生效模型：{override ?? defaultProvider?.defaultModel ?? '未配置'}`. Price hint line using `prices.find(p => p.model === effective)`: if found `输入 ¥x / 百万 · 输出 ¥y / 百万` (+ ` · 缓存输入 ¥z / 百万` if non-null) else `未配置价格档位` (when effective exists); if no provider/effective, hide price line or show `未配置价格档位`? Plan: show price hint only when effective model exists; otherwise omit or show 未配置价格档位? Keep: if effective is null → no price hint; else if price found price text else `未配置价格档位`.
- Buttons per row: `保存` (submit) and `清除` (disabled when row model null or busy). On save local validation: blank → row error `请输入模型名称`; >100 → `模型名称不能超过 100 字`; call `api.ai.setFeatureModel({ feature, model: trimmed })`, adopt returned list into load + input map, success `功能模型已保存`, row error cleared. Clear calls `setFeatureModel({ feature, model: null })`, adopts list, input reset '', success `已恢复默认模型`. Busy: `pendingFeature: AiRoutingFeature | null`; while pending row buttons disabled, save button text `保存中…` for that row; other rows maybe disabled too (keep simple disable all row actions while any pending). API errors: shared alert `操作失败` with `保存模型失败：<msg>` / `清除模型失败：<msg>`.
- Tests: renders 8 rows in order with labels and effective model from default provider; shows price hint for effective model incl. cached & `未配置价格档位` for unpriced override/effective; saving an override calls API, updates effective model/price hint, shows success, input retains trimmed value; clearing calls API with null, restores default effective model, shows `已恢复默认模型`; validation blank/too long blocks API with row errors; API save/clear errors show alert title/message; busy state disables buttons and shows `保存中…`; existing sections and tests remain green.

---

### Task 6: Integration flow, docs, and closeout

**Files:**
- Create: `packages/server/src/integration/m12Flow.test.ts`
- Modify: `README.md`, `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-18-novel-studio-m12-feature-model-routing-closeout.md`

**Interfaces / scenarios:**
- `m12Flow.test.ts`: temp workspace + real library v3/project v8 + `ProjectRegistry`, `AiSettingsService` (MemorySecretStore + `providerFactory: () => fake`), `UsageRepository`/`PricingService`/`BudgetService` with injected clock, `ExportRecordRepository`, `createIpcHandlers`, cleanup `finally`.
  1. **Routing through IPC and jobs:** save provider p1 defaultModel `default-model`; save prices for `default-model`, `blueprint-model`, `review-model`, `extraction-model`; `ai:getFeatureModels` returns 8 rows null; `ai:setFeatureModel` blueprint → `blueprint-model` and review_l1 → `review-model`; import project & open; run blueprint intake (enqueue valid intake usage 1,000,000 in / 500,000 out / 200,000 cached) → provider call model `blueprint-model`; usage row model blueprint-model, feature blueprint, cost computed from blueprint-model price; run `chapters:runReview` (enqueue `{ issues: [] }` usage 1000/500) → provider call model `review-model`, usage row feature review_l1 model review-model cost from review-model price; budget overview byFeature matches; clear blueprint override (`null`) → next intake uses `default-model` and cost uses default-model price; `ai:getFeatureModels` reflects null; invalid set inputs return `INVALID_INPUT` envelope.
  2. **Dual-purpose job routing via handlers or service:** chapter generation job with generation override `generation-model` and extraction override `extraction-model`: need approved blueprint + materialized chapter; could import a manuscript with a planned/drafting chapter? Importer creates canon chapters only. Instead use ProjectRegistry+blueprint creation like m2Flow or seed via handler `blueprint:intake`/generate? Maybe too much; m12Flow scenario 2 can directly use service-level test already in Task 3, or use a project with approved blueprint seeded manually? Simpler: in m12Flow scenario 2, configure project via importer to get canon chapter then start revision? `chapters:startRevision` creates draft revision based on canon; then `chapters:generate` on drafting chapter might be allowed? ChapterJobService startGenerate rejects canon only; drafting chapter can generate new draft revision. With chapter in `drafting` status, `chapters:generate({chapterId})` runs draft generation then analysis; enqueue valid draft response `{content: longContent, summary: '...'}` and valid extraction response; check provider.calls models `[generation-model, extraction-model]` and usage rows have feature generation/model generation-model and feature extraction/model extraction-model, and the new draft revision model metadata = generation-model. Let's verify `chapters:startRevision` on canon chapter changes status to drafting? In m10Flow, startRevision then updateDraft, chapter status drafting; generate maybe allowed for drafting. Might work; if not, use draft revision from startRevision and call chapters:generate maybe replaces/creates new revision. We'll adapt during implementation.
- Docs: README stage → M12 按功能模型路由; AI 配置 add bullet; smoke steps add 31–32 (设置路由/验证生效) and quit step 33; add `## M12 范围与限制` (routing features, storage, resolution, dual-purpose jobs, IPC 80→82, UI, effective price hints, limits/deferrals); update M11 section deferred list mark per-feature model overrides landed in M12; `设计与技术栈` M1–M12. `docs/02-data-model.md` §2.5 add `ai.featureModels`; §4.18 deferral note; add §4.19 M12 implementation notes. Closeout with gates, commits, TDD, scenarios, limits, deferrals.

---

## Self-Review

- **Spec coverage:** model routing §8.4, AI settings per-feature override §5.12, user guide §1.2/§14.1; effective model + price tier hint.
- **Type consistency:** Task 1 core contracts consumed by Tasks 2–6; Task 2 service consumed by Task 4 runtime and Task 6 flow; Task 3 resolver signature consumed by Task 4 handler wiring and existing job tests; Task 4 API/mocks consumed by Task 5 UI.
- **Review Focus mapping:** storage/API Task 2/4/6; resolution Task 2/4/6; per-call routing Task 3/6; UI Task 5; regression full gates Task 6.
- **Task order:** 1→2→3→4→5→6.
