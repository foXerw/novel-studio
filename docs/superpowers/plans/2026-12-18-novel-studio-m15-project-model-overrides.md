# Novel Studio M15 — Project-Level Per-Feature Model Overrides Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each project override the global per-feature model routing: project overrides live in `project.ai_settings_json.modelOverrides`, take precedence over the global `app_settings.ai.featureModels` map and the provider default model, are resolved per AI call inside the project runtime (still through the budget guard), and are editable from a new "项目模型覆盖" card on the project's "成本与预算" page.

**Architecture:** M15 adds no schema migrations (project v8 / library v3 unchanged), no dependencies, and two IPC channels (83→85). `AiSettingsService` gains project-aware methods that take a `SqliteDatabase` project handle: `getProjectFeatureModels(projectDb)` returns `{ feature, globalModel, projectModel }` rows in `AI_ROUTING_FEATURES` order; `setProjectFeatureModel(projectDb, input)` validates the same feature/model rules as `setFeatureModel`, merges a sparse `modelOverrides` object into `project.ai_settings_json` while preserving other keys (including `budget`), removes the key/object when clearing, updates `project.updated_at`, and returns the refreshed rows; `resolveForFeature(feature, projectDb?)` picks `project override ?? global override ?? provider defaultModel` before the existing provider/key/enabled checks (omitting `projectDb` keeps the M12 global behavior). The IPC runtime `resolveAi(feature)` calls `resolveForFeature(feature, activeDb)` and still wraps the provider with `guardAiProvider`. Two channels (`ai:getProjectFeatureModels`, `ai:setProjectFeatureModel`) require an active project (`NO_ACTIVE_PROJECT` otherwise) and reuse `SetAiFeatureModelInputSchema`. BudgetPage gains a "项目模型覆盖" card: loads project feature rows alongside settings/prices/overview, shows each feature's global model, project override input, effective model (`project ?? global ?? default provider defaultModel ?? 未配置`), price-tier hint for the effective model, save/clear with the same validation/copy/busy rules as the global section.

**Tech Stack:** Existing M1–M14 stack. No new dependencies. SQLite/Drizzle; Zod strict contracts; React 19; Vitest; Testing Library.

**Spec:** `docs/01-design.md` §8.4; `docs/02-data-model.md` §2.5, §4.18, §4.19; `docs/04-user-guide.md` §1.2/§14.1 (project overrides).

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind; no schema migrations; IPC 83→85; existing error codes/enums unchanged.
- Core types: `ProjectFeatureModelView { feature: AiRoutingFeature; globalModel: string | null; projectModel: string | null }`. Schema `ProjectFeatureModelViewSchema` (strict: feature `AiRoutingFeatureSchema`, both models `z.string().trim().min(1).max(100).nullable()`). Input reuses `SetAiFeatureModelInput` / `SetAiFeatureModelInputSchema`. IPC channels: `aiGetProjectFeatureModels: 'ai:getProjectFeatureModels'` (`void` → `ProjectFeatureModelView[]`), `aiSetProjectFeatureModel: 'ai:setProjectFeatureModel'` (`SetAiFeatureModelInput` → `ProjectFeatureModelView[]`).
- Storage: `project.ai_settings_json` JSON object; under key `modelOverrides` a sparse `{ [feature]: trimmedModel }` map. Corrupt/non-object JSON, invalid entries, unknown features, blank/oversized models ignored on read; missing key returns empty. `setProjectFeatureModel(projectDb, input)` validates feature (`INVALID_INPUT('AI 功能无效')`) and model (null clears; string trimmed 1–100 chars else `INVALID_INPUT('模型名称不能为空且不超过 100 字')`), preserves unrelated keys (`budget` etc.) and other feature overrides, clears `modelOverrides` when the last override is removed (if `modelOverrides` becomes `{}` delete the key), updates `project.updated_at = nowIso()` (`UPDATE project SET ai_settings_json = ?, updated_at = ?`), returns `getProjectFeatureModels(projectDb)`. Project row missing: read returns all null projectModels; write is a no-op update but still returns rows.
- Resolution precedence: `resolveForFeature(feature, projectDb?)` → project override (from `projectDb` when provided) else global override else undefined → existing `resolve(undefined, override)` → provider defaultModel when no override. Feature validation unchanged (`AI 功能无效`). Explicit `resolve(providerId?, modelOverride?)` unchanged; `resolveForFeature(feature)` without projectDb behaves exactly as M12.
- Handlers/runtime: `AiSettingsLike` adds `getProjectFeatureModels(projectDb: SqliteDatabase)`, `setProjectFeatureModel(projectDb: SqliteDatabase, input: SetAiFeatureModelInput)`, and `resolveForFeature(feature: AiRoutingFeature, projectDb?: SqliteDatabase)`. Runtime `resolveAi(feature)` uses `deps.aiSettings.resolveForFeature(feature, activeDb)` then budget guard. Handler entries:
  - `ai:getProjectFeatureModels`: VoidInput → `ProjectFeatureModelListOutput`; `const active = requireActiveProject(); return deps.aiSettings.getProjectFeatureModels(active.db)`
  - `ai:setProjectFeatureModel`: `SetAiFeatureModelInputSchema` → list; `const active = requireActiveProject(); return deps.aiSettings.setProjectFeatureModel(active.db, input)`
  Both return `NO_ACTIVE_PROJECT` when no active project; malformed input returns generic `INVALID_INPUT('输入参数无效')`.
- UI (`BudgetPage`): load in parallel `api.budget.getOverview()`, `api.ai.getProjectFeatureModels()`, `api.ai.getSettings()`, `api.cost.getPricing()`; page ready requires all; loading/error copy unchanged (`成本载入失败`). Add a card heading `项目模型覆盖` (hint `项目覆盖优先于全局按功能覆盖与服务商默认模型；清除后回退到全局/默认模型。`) listing 8 features in order with:
  - field label `${USAGE_FEATURE_LABELS[feature]}项目模型` (e.g. `蓝图项目模型`, `生成项目模型`), input placeholder `留空跟随全局/默认模型`, value from local input map initialized from `projectModel ?? ''`, disabled while any row save/clear pending.
  - meta lines: `全局模型：${row.globalModel ?? '未设置'}`; `生效模型：${effective ?? '未配置'}` where effective = projectModel ?? globalModel ?? default provider's defaultModel; price hint for effective if found in prices: `输入 ¥x / 百万 · 输出 ¥y / 百万` (+ ` · 缓存输入 ¥z / 百万` if non-null), else `未配置价格档位` when effective exists.
  - buttons `保存` / `清除` (clear disabled when row.projectModel === null; all row controls disabled while pending; save shows `保存中…` while that row pending).
  - save local validation: blank → `请输入模型名称`, >100 chars → `模型名称不能超过 100 字`; calls `api.ai.setProjectFeatureModel({ feature, model: trimmed })`, adopts returned rows + updates inputs, success `项目模型已保存`, row error clears; clear calls `{ feature, model: null }`, adopts rows, success `已恢复全局/默认模型`. API errors in a section alert `role="alert"` with `<strong>操作失败</strong>` and `保存模型失败：<msg>` / `清除模型失败：<msg>`; blank/hint error shown as row error (same as global section). Existing BudgetPage overview/feature/project-budget cards and their copy/behavior remain unchanged. Add `.budget-model-*` or reuse `.settings-feature-*` classes (prefer adding small budget-scoped CSS if needed).
- M1–M14 behavior remains binding; all existing tests stay green (mockApi/BudgetPage tests get new default mocks).

## Review Focus

1. **Storage & validation:** preserve `budget` and other keys; sparse `modelOverrides`; clear removes empty object; corrupt JSON/entries fallback; trims; exact error copy; missing project row; updated_at changes.
2. **Resolution precedence:** project > global > provider default; clearing project falls back to global (even if global set) then default; provider errors unchanged; budget guard still receives project-resolved provider; `resolveForFeature(feature)` without projectDb unchanged.
3. **IPC:** 85 channels; active-project gating; strict schema; output rows include globalModel + projectModel; real service persistence + runtime routing in handlers tests.
4. **UI:** 8 rows load/order; global/effective/price hints; save/clear/validation/error/busy; existing overview/project budget behavior and tests intact; effective recomputation after clearing to global override and provider default.

---

### Task 1: Core contract and channels

**Files:** `packages/core/src/types.ts`, `schemas.ts`, `ipc.ts`; tests `schemas.test.ts`, `ipc.test.ts`.
**Interfaces:** `ProjectFeatureModelView`, `ProjectFeatureModelViewSchema`, channels `ai:getProjectFeatureModels`/`ai:setProjectFeatureModel`, contract entries; 85 channels. Tests: schema accept rows (models/global/project/null, trimming), reject unknown feature/blank/long/non-string/extra/missing; ipc 85 exact list.

### Task 2: AiSettingsService project overrides & precedence

**Files:** `packages/server/src/ai/settings.ts`; tests `packages/server/src/ai/settings.test.ts`.
**Interfaces:** `getProjectFeatureModels(projectDb)`, `setProjectFeatureModel(projectDb, input)`, `resolveForFeature(feature, projectDb?)` per Global Constraints. Tests (~8): default 8 rows with globals/projects null; global override reflected in globalModel; set/update/clear project override persists across instances, trims, keeps budget/other keys, removes empty modelOverrides; corrupt/invalid stored handling; validation errors leave stored JSON untouched; updated_at updated; missing project row read/write; precedence project > global > default; clear project falls back to global then default; provider errors still apply; no-projectDb call unchanged.

### Task 3: IPC handlers, runtime precedence, API client, and mocks

**Files:** `handlers.ts`, `handlers.test.ts`; `packages/ui/src/lib/api.ts`, `api.test.ts`, `packages/ui/src/test/mockApi.ts`.
**Interfaces:** `AiSettingsLike` additions; runtime `resolveAi(feature)` passes activeDb; 2 handler entries; `UiApi.ai.getProjectFeatureModels`/`setProjectFeatureModel`; mock defaults/factory `makeProjectFeatureModelView`/`makeProjectFeatureModelList` and overrides. Tests: handlers count 85; no active project → NO_ACTIVE_PROJECT for both; invalid inputs generic; list/set/clear through real fixture; runtime routing precedence test with real AiSettingsService + FakeAiProvider + providerFactory: save provider defaultModel default-model; set global blueprint override global-bp; set project override blueprint project-bp → blueprint intake uses project-bp; clear project override → uses global-bp; clear global → uses default-model; budget guard still blocks under project override; API tests +2.

### Task 4: BudgetPage project model override UI

**Files:** `packages/ui/src/pages/BudgetPage.tsx`, `styles/app.css`; tests `BudgetPage.test.tsx`.
**Interfaces:** per Global Constraints. Tests (~7): card renders 8 rows with global model, project input, effective model from project ?? global ?? provider default, price hints/未配置价格档位; save trimmed project model calls API and updates effective/price/success; clear calls null and falls back to global then default/success `已恢复全局/默认模型`; local blank/>100 validation; API save/clear errors alert; busy disables row and shows 保存中…; existing 14 overview/project-budget tests stay green.

### Task 5: Integration flow, docs, closeout

**Files:** create `packages/server/src/integration/m15Flow.test.ts`; modify `README.md`, `docs/02-data-model.md`; create closeout doc.
**Scenarios:** real temp registry/handlers with FakeAiProvider via providerFactory: save provider default-model + prices; global blueprint override global-model; project override blueprint project-model via IPC list/set (check rows, persistence, no-active errors); run intake → provider uses project-model and usage cost at its price; clear project override → intake uses global-model; clear global → uses default-model; project override invalid/atomic; budget block still applies; single existing flows unaffected. Docs: README stage M15, smoke steps project overrides + renumber quit, `## M15 范围与限制`, deferred list updates (按项目模型覆盖 landed; remaining deferred), data-model §2.5/key + §4.22, closeout with gates/commits/TDD/scenarios/limits.

## Self-Review
- Spec coverage: data-model project.ai_settings_json per-feature overrides; routing precedence; M12/M11 deferral items.
- Type consistency: Task1 contract → Tasks 2–5; Task2 service → Task3 handlers/API → Task4 UI; Task5 e2e/docs.
- Review Focus mapping: storage/validation Task2/3/5; precedence Task2/3/5; IPC Task3/4; UI Task4; e2e Task5.
- Order: 1→2→3→4→5.
