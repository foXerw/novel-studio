# Novel Studio M35 — L1 Review Context Budget Setting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors configure the M21 L1 review context token budget (default 16,000 estimated tokens) from the settings page instead of it being a construction-only default.

**Architecture:** No schema migration (`project.db` v9, `library.db` v5), no new dependencies; IPC 100 → 102. Core adds `L1ContextBudgetView { budgetTokens }`, `SetL1ContextBudgetInput { budgetTokens }`, strict schemas (integer 1000–100000) and channels `ai:getL1ContextBudget` / `ai:setL1ContextBudget`. `AiSettingsService` stores the value in `library.db.app_settings` key `ai.l1ContextBudgetTokens` as JSON `{ budgetTokens }`; missing/malformed/out-of-range stored values read as the default `L1_REVIEW_CONTEXT_BUDGET_TOKENS` (16,000); `setL1ContextBudget` validates integer 1000–100000 and throws `INVALID_INPUT('L1 上下文预算必须是 1000 到 100000 之间的整数')` without writing. `ChapterReviewService` accepts optional `getL1ContextBudgetTokens?: () => number` and resolves the budget on every run (`getter ?? l1ContextBudgetTokens ?? default`); the runtime passes `() => deps.aiSettings.getL1ContextBudgetTokens()` so changes apply to subsequent L1 reviews without reopening the project. Handlers register the two library-level channels (strict schema validation, no active project required). `SettingsPage` adds an `L1 审阅上下文预算` card with an `L1 上下文预算（tokens）` input (loaded value), local integer validation (`保存失败` + `L1 上下文预算必须是 1000 到 100000 之间的整数`, no API call), `保存上下文预算` button (`保存中…` while pending), success `L1 上下文预算已保存`, API failure alert `保存失败` + reason, and refills from the server response.

**Spec:** README M34 deferral “L1 上下文预算设置项”.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; `project.db` v9 / `library.db` v5 unchanged; IPC 100 → 102.
- Core: bounds `1000`–`100000` integer; schemas strict; channel counts updated in `core/src/ipc.test.ts` and `server/src/ipc/handlers.test.ts` 100 → 102.
- Server settings: key `ai.l1ContextBudgetTokens` stores `{ "budgetTokens": n }`; default 16000 from prompts constant; validation message `L1 上下文预算必须是 1000 到 100000 之间的整数`; malformed/missing → default.
- Service/runtime: `ChapterReviewServiceDeps.getL1ContextBudgetTokens?`; per-run resolution; runtime getter wired to `deps.aiSettings.getL1ContextBudgetTokens()`; `AiSettingsLike` extended and `StubAiSettings` in handler tests implements it.
- Handler: `ai:getL1ContextBudget` (void → view), `ai:setL1ContextBudget` (input → view); malformed payload → `INVALID_INPUT('输入参数无效')`; library-level (works without active project).
- UI SettingsPage: new card/labels above; `api.ts`/`mockApi.ts`/`api.test.ts` updated.
- Tests: core schemas + ipc; `settings.test.ts` (default/persist/malformed/invalid), `chapterReviewService.test.ts` dynamic getter test, `handlers.test.ts` channel round-trip + invalid payloads + no-active-project + count; UI `SettingsPage.test.tsx` (+2 load/validate/save/error) and api/mock updates.
- Docs: README stage M35, intro, smoke step 61 (quit renumbered 62), `## M35 范围与限制`, M34 deferral annotation, 设计与技术栈 M1–M35; data-model §4.42 and §4.41 annotation; closeout.

## Tasks
1. Core types/schemas/channels + tests; commit.
2. Settings service + review service + runtime + handlers + tests; commit.
3. UI api/mockApi/SettingsPage/tests; commit.
4. Docs/closeout, full gates, merge, push.
