# Novel Studio M26 — Per-Project AI Provider Selection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each project choose which configured AI provider it uses (default: follow the global default provider), stored in `project.ai_settings_json.providerId`, applied by feature routing ahead of the global default provider, and editable on the “成本与预算” page.

**Architecture:** No schema migration (`project.db` v8, `library.db` v5), no new dependencies; IPC 91 → 93. Core adds `ProjectProviderView { projectProviderId, effectiveProviderId }`, `SetProjectProviderInput { providerId: string | null }`, strict schemas (`providerId` trimmed 1–100 chars or null) and channels `ai:getProjectProvider` / `ai:setProjectProvider` (both require the active project). `AiSettingsService` adds `getProjectProvider(projectDb)` (reads `ai_settings_json.providerId`; `effectiveProviderId = projectProviderId ?? defaultProviderId`) and `setProjectProvider(projectDb, input)` (blank/overlong → `INVALID_INPUT('AI 服务商无效')`, unknown provider → `NOT_FOUND('AI 服务商不存在')`, else merges the key preserving `budget`/`modelOverrides`, clears on null, updates `project.updated_at`), and `resolveForFeature(feature, projectDb?)` resolves the project provider first (`resolve(projectProviderId ?? undefined, projectOverride ?? globalOverride ?? undefined)`); model-override precedence (project → global → provider default model) is unchanged. `BudgetPage` loads `getProjectProvider` with the existing data, adds a “项目服务商” card with a `项目 AI 服务商` select (option `跟随全局默认（<name>）` value `''` plus every configured provider, annotating `（已停用）`/`（未配置 Key）`), shows `当前生效服务商：<name>`, saves via `保存项目服务商` (busy `保存中…`, success `项目服务商已保存`, error alert `保存失败` + message), and resets the select from the server response.

**Spec:** README M12–M25 deferral “按功能/按项目选择不同服务商”; `docs/01-design.md` §1 成本/模型路由.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; no schema migration; IPC 91 → 93.
- Core types/schemas: `ProjectProviderView { projectProviderId: string | null; effectiveProviderId: string | null }`; `SetProjectProviderInput { providerId: string | null }`; `ProjectProviderViewSchema` strict; `SetProjectProviderInputSchema` strict with `providerId: z.string().trim().min(1).max(100).nullable()`.
- Server: `PROJECT_PROVIDER_INVALID_MESSAGE = 'AI 服务商无效'`; `setProjectProvider` validation order: non-null blank/overlong after trim → `INVALID_INPUT`; unknown provider id → `NOT_FOUND('AI 服务商不存在')`; disabled/no-key providers may be stored (resolution surfaces existing `AI_NOT_CONFIGURED` messages); deleting/clearing removes `providerId`, preserving other keys; update touches `project.updated_at`.
- Handler entries for both channels require the active project (`NO_ACTIVE_PROJECT`); invalid payload → `INVALID_INPUT('输入参数无效')`.
- UI: as described above; `mockApi` defaults `getProjectProvider → { projectProviderId: null, effectiveProviderId: null }`, `setProjectProvider` mirrors trimmed input; `api.test.ts` +2 invocations; `BudgetPage.test.tsx` +2 tests (load/save/clear provider and reset, error alert) while existing tests stay green (they use mock defaults).
- Tests: core schemas +2 & ipc count 91 → 93; `settings.test.ts` (+ project provider get/set/clear/validation/resolution precedence: project provider default model used, project model override still applies, clearing falls back to global default, disabled project provider error, deleted provider error); `handlers.test.ts` (get/set through IPC envelope, invalid payloads, unknown provider mapping, no active project, 93 channels, StubAiSettings methods).
- Docs: README stage M26, intro, smoke step 52 (quit renumbered 53), `## M26 范围与限制`, M25 deferrals annotation, 设计与技术栈 M1–M26; data-model §4.33; closeout.

## Tasks
1. Core contracts/tests; commit.
2. AiSettingsService methods + resolution + tests; commit.
3. Handlers + tests; commit.
4. UI api/mockApi/BudgetPage + tests; commit.
5. Docs/closeout, full gates, merge, push.
