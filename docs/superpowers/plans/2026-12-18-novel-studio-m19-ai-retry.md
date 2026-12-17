# Novel Studio M19 — AI Request Retry Policy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make AI jobs resilient to transient provider failures: authors can configure how many times a failed AI call is automatically retried (0–5, default 0), and the runtime retries timeout / HTTP 429 / HTTP 5xx failures with exponential backoff while respecting job cancellation and the monthly budget guard.

**Architecture:** Core adds `AiRetryPolicyView { maxRetries: number }`, `SetAiRetryPolicyInput { maxRetries: number }`, strict schemas (integer 0–5), and channels `ai:getRetryPolicy` / `ai:setRetryPolicy` (IPC 86 → 88). `AiSettingsService` persists the policy in `library.db.app_settings` key `ai.retryPolicy` (default `{ maxRetries: 0 }`, corrupt/invalid stored values fall back to default) with validation message `重试次数必须是 0 到 5 之间的整数`. New `packages/server/src/ai/retry.ts` exports `isRetryableAiError` and `retryAiProvider` (wraps a provider; retries with delays 500ms × 2^attempt; aborts during backoff immediately with `AI_CANCELLED`; non-retryable errors rethrow unchanged; `testConnection` passthrough). The IPC runtime wraps every resolved provider as `retryAiProvider(guardAiProvider(...), () => deps.aiSettings.getMaxRetries())` so each retry re-checks the budget. `SettingsPage` adds an “AI 调用重试” card with a numeric input, client validation, save, busy state, and shared success/error messages; `api`/`mockApi` expose the two new methods. Existing behavior stays green (default policy retries nothing).

**Spec:** README M11–M18 deferral lists “服务商级故障切换/重试/降级”; `docs/01-design.md` §16.2 可靠性 (“任务可取消/续跑”), §1.3 成本控制.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; no schema migration (`library.db` v4 / `project.db` v8 unchanged); IPC 86 → 88.
- Core: `AiRetryPolicyView { maxRetries: number }`; `SetAiRetryPolicyInput { maxRetries: number }`; `AiRetryPolicyViewSchema` / `SetAiRetryPolicyInputSchema` with `maxRetries: z.number().int().min(0).max(5)` and `.strict()`; channels `aiGetRetryPolicy: 'ai:getRetryPolicy'`, `aiSetRetryPolicy: 'ai:setRetryPolicy'`.
- Server:
  - `retry.ts`: `RETRY_POLICY_SETTING_KEY = 'ai.retryPolicy'`, `MAX_AI_RETRIES = 5`, `DEFAULT_AI_RETRY_POLICY = { maxRetries: 0 }`, `RETRY_MAX_RETRIES_INVALID_MESSAGE = '重试次数必须是 0 到 5 之间的整数'`, `DEFAULT_RETRY_BASE_DELAY_MS = 500`.
  - `isRetryableAiError(error)`: `AppError` with code `AI_HTTP_TIMEOUT` or (`INTERNAL` and message matches `/（HTTP (429|5\d\d)）/`). Never `AI_CANCELLED`, `AI_HTTP_401`, `AI_INVALID_OUTPUT`, `BUDGET_EXCEEDED`, validation/other errors.
  - `retryAiProvider(provider, getMaxRetries, options?: { sleep?: (ms: number) => Promise<void>; baseDelayMs?: number }): AiProvider`: computes `maxRetries` per call from `getMaxRetries()` clamped to 0..5 integer; attempts 1 + maxRetries total; before each attempt checks `req.signal?.aborted` → `AppError('AI_CANCELLED', 'AI 请求已取消')`; on retryable failure with attempts left waits `baseDelayMs * 2^attempt` via abort-aware sleep then retries; abort during wait → `AI_CANCELLED`; non-retryable or exhausted → rethrow original error; `testConnection` delegates.
  - `AiSettingsService.getRetryPolicy()`, `setRetryPolicy(input)` (trim-free integer validation; upsert JSON `{ maxRetries }` into `app_settings` with `updated_at`), `getMaxRetries()`.
  - IPC handlers `ai:getRetryPolicy` (void → view) and `ai:setRetryPolicy` (schema → view); runtime wraps providers with retry outside budget guard.
- UI: `api.ai.getRetryPolicy/setRetryPolicy`; `mockApi` defaults `{ maxRetries: 0 }` + overrides; `SettingsPage` loads retry policy with the other settings, adds “AI 调用重试” card after “全局预算”: input label `失败重试次数`, hint `AI 请求超时、被限流（HTTP 429）或服务暂时不可用（HTTP 5xx）时自动重试，每次重试之间按指数退避等待；0 表示不重试。`, button `保存重试策略`（保存中 `保存中…`）, local validation `请输入 0 到 5 之间的整数`, success `重试策略已保存`, failure uses shared `保存失败` alert; input trimmed/parsed integer 0–5.
- Tests: core schemas + ipc; `retry.test.ts`; `settings.test.ts`; `handlers.test.ts` (StubAiSettings + channel tests + 88 count); `integration/m19Flow.test.ts` (retryable failure then success with configured policy + persistence + non-retryable no-retry); UI `api.test.ts`, `SettingsPage.test.tsx`.
- Docs: README stage M19, intro, smoke steps 45–46 (quit renumbered 47), `## M19 范围与限制`, M18 deferral annotation, 设计与技术栈 M1–M19; data-model §4.26; closeout.

## Tasks
1. Core contracts + tests; commit.
2. `retry.ts` + `AiSettingsService` methods + tests; commit.
3. Handlers wiring + handler tests + `m19Flow`; commit.
4. UI api/mockApi/SettingsPage + tests; commit.
5. Docs/closeout, full gates, merge (do not push unless asked).

## Self-Review
- Spec coverage: automatic retry with configurable count landed; cross-provider failover/degradation, retry metrics, and per-feature retry policies remain deferred.
- Risk: existing tests with `AI_HTTP_TIMEOUT` rely on default 0 retries, which stays the default. Integration test uses a provider wrapper that fails once with a retryable HTTP 503 error and then returns the queued intake object.
