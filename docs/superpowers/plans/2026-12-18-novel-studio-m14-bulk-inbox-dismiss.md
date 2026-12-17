# Novel Studio M14 — Bulk Review-Inbox Dismissal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors dismiss many open review-inbox issues at once with one shared reason: a new all-or-nothing `reviews:inboxDismissMany` IPC channel/service/repository path plus selection checkboxes, a filtered select-all control, shared reason input, inline validation, success/error/busy states on the Review Inbox page.

**Architecture:** M14 adds no schema migrations (project v8 / library v3 unchanged), no dependencies, and one IPC channel (82→83). Core adds `DismissInboxManyInput { issueIds: string[]; reason: string }` and strict schema (`issueIds` array of non-empty strings length 1–500, `reason` string max 1000 without trim/min so the service's empty-reason copy surfaces). `ReviewInboxRepository.dismissIssues(issueIds, reason)` updates all listed rows in one transaction (status `dismissed`, `resolutionReason`, `updatedAt`); `LongReviewService.dismissIssues(issueIds, reason)` trims/validates the reason, dedupes ids preserving order, rejects empty selection (`请选择要驳回的问题`), validates every target before any write (missing → `NOT_FOUND('问题不存在')`, non-open → `INVALID_INPUT('只能驳回未处理的问题')`, L0 blocker → `INVALID_INPUT('L0 硬冲突不能驳回，请修复或标为例外')`) and then applies atomically, returning the refreshed inbox. The existing single `dismissIssue` behavior stays unchanged. `ReviewInboxPage` gains per-issue checkboxes only for dismissible open non-blocker issues, a bulk bar (select-all over the current filtered selectable issues, selection count, reason input `批量驳回原因`, button `批量驳回`) shown when there are selectable filtered issues or a selection exists; local validation, success message, inline error alert, busy state; filters clear the selection. Existing single-dismiss, filters, long-review jobs, and tests remain intact.

**Tech Stack:** Existing M1–M13 stack. No new dependencies. Zod strict contracts; React 19; Vitest; Testing Library.

**Spec:** `docs/04-user-guide.md` §7 审阅收件箱/批量操作; `docs/03-ui-design.md` §5.10 审阅收件箱; README M6 范围与限制 deferred item "批量收件箱动作".

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind; no schema migrations; IPC 82→83; core `APP_ERROR_CODES`/enums unchanged.
- `DismissInboxManyInput { issueIds: string[]; reason: string }`; schema `DismissInboxManyInputSchema`: `.object({ issueIds: z.array(z.string().min(1)).min(1).max(500), reason: z.string().max(1000) }).strict()`; IPC channel `reviewsInboxDismissMany: 'reviews:inboxDismissMany'` → `IpcMethod<DismissInboxManyInput, ReviewInboxView>`; `ipc.test.ts` EXPECTED_CHANNELS 83 and handlers registration count 83.
- Service `LongReviewService.dismissIssues(issueIds: readonly string[], reason: string): ReviewInboxView`:
  1. `reason.trim()` empty → `INVALID_INPUT('驳回理由不能为空')`.
  2. Deduplicate ids preserving first-seen order; empty result → `INVALID_INPUT('请选择要驳回的问题')`.
  3. Validate every unique id in order before any mutation: missing → `NOT_FOUND('问题不存在')`; status not `open` → `INVALID_INPUT('只能驳回未处理的问题')`; `layer === 'L0' && severity === 'blocker'` → `INVALID_INPUT('L0 硬冲突不能驳回，请修复或标为例外')`. Any failure leaves all issues untouched.
  4. Repository `dismissIssues(ids, trimmedReason)` updates every id to `status='dismissed'`, `resolution_reason=trimmedReason`, `updated_at=nowIso()` inside `db.transaction`; returns `this.getInbox()`. Success returns refreshed inbox where all targeted issues are `dismissed` with the trimmed reason; other issues unchanged.
- IPC handler `reviews:inboxDismissMany`: input `DismissInboxManyInputSchema`, output `ReviewInboxViewOutput`, calls `getRuntime().longReviews.dismissIssues(input.issueIds, input.reason)`; handler schema failures (empty array, >500 ids, blank id, >1000-char reason, missing/extra fields) return generic `INVALID_INPUT('输入参数无效')`; service errors (blank/whitespace reason → `驳回理由不能为空`, missing/non-open/L0 blocker) surface their exact code/message.
- UI (`ReviewInboxPage`):
  - Only issues with `status === 'open'` and not L0 blocker are selectable; each such card renders a checkbox in its head with `aria-label={`选择问题：${issue.title}`}` and `checked` from selection state; disabled while any bulk request is running. L0 blockers/non-open issues have no checkbox.
  - Issues section shows a bulk bar `role="group" aria-label="批量驳回"` when the filtered issue list contains at least one selectable issue or the selection is non-empty. Contents: checkbox labeled `全选可驳回问题` (checked iff selectable filtered count > 0 and every selectable filtered issue is selected; toggling selects all selectable filtered issues or clears selection), text `已选 N 项` (N = number of currently selected ids), input labeled `批量驳回原因`, button `批量驳回` (text `批量驳回中…` while busy).
  - Bulk bar button disabled when selection empty or bulk busy or single-dismiss busy; reason input and select-all disabled while bulk busy; individual dismiss buttons/checkbox inputs disabled while bulk busy; bulk bar controls disabled while single-dismiss busy (`dismissingIssueId !== null`).
  - On clicking `批量驳回`: trimmed reason empty → hint `请填写批量驳回原因。` (role status), no API call; otherwise call `api.reviews.inboxDismissMany({ issueIds: [...selectedIds], reason: trimmed })`. Success: adopt returned inbox, clear selection and reason, show success message `已批量驳回 N 个问题` (N = submitted id count, role status). Failure: show `<div className="alert alert-danger" role="alert">` with `<strong>批量驳回失败</strong><p>{errorMessage}</p>`; selection and reason preserved.
  - Changing any filter (layer/status/severity) clears selection (and bulk error/hint) but leaves reason. Single dismiss success adopts inbox and prunes selection to ids still dismissible; reload/Jon completion adopts inbox and prunes selection similarly (`pruneSelection(nextInbox)`).
  - Styling via small `.reviews-bulk*` classes reusing existing tokens; no new dependencies/Tailwind.
- M1–M13 behavior remains binding; existing tests stay green except additions.

## Review Focus

1. **Atomic validation:** multi-id rejection paths leave earlier/later ids untouched; dedupe; trimmed reason; single dismiss unchanged; repository one-transaction update.
2. **IPC contract:** 83 channels; strict schema rejections use generic input error; service copy surfaces for whitespace reason/blocker/missing/non-open; handler returns refreshed inbox.
3. **UI selection semantics:** only dismissible issues selectable; select-all respects current filters; selection pruning after dismiss/reload; filters clear selection; validation/error/success/busy states; existing single dismiss/filters/jobs unaffected.
4. **End-to-end:** real registry/handlers flow: create issues (L0 high, L0 blocker, L2 issue via repo or FakeProvider volume run), bulk dismiss with handler envelope, verify atomic rejection, mixed statuses, refreshed inbox.

---

### Task 1: Core contract and channel

**Files:** `packages/core/src/types.ts`, `packages/core/src/schemas.ts`, `packages/core/src/ipc.ts`; tests `packages/core/src/schemas.test.ts`, `packages/core/src/ipc.test.ts`.
**Interfaces:** `DismissInboxManyInput`; `DismissInboxManyInputSchema`; `IpcChannels.reviewsInboxDismissMany = 'reviews:inboxDismissMany'`; contract entry. Tests: schema accepts valid input (1..500 ids, reason string incl. empty), rejects empty ids, >500, blank id, non-string, reason >1000, missing/extra keys, null; ipc 83 channels exact list.

### Task 2: Repository + LongReviewService bulk dismiss

**Files:** `packages/server/src/repositories/reviewInboxRepository.ts`, `packages/server/src/services/longReviewService.ts`; tests `packages/server/src/services/longReviewService.test.ts` (and repository test if appropriate).
**Interfaces:** `ReviewInboxRepository.dismissIssues(issueIds: readonly string[], reason: string): void` (transaction update); `LongReviewService.dismissIssues(issueIds: readonly string[], reason: string): ReviewInboxView` per Global Constraints.
**Tests:** blank reason, empty list, dedupe + trim reason + multiple dismissed with same reason/other untouched; atomic failures for `[open, missing]`, `[open, dismissed]`, `[open, L0 blocker]` leaving open issue untouched; success returns inbox; single `dismissIssue` unchanged.

### Task 3: IPC handler, UI API client, and mocks

**Files:** `packages/server/src/ipc/handlers.ts`, `handlers.test.ts`; `packages/ui/src/lib/api.ts`, `api.test.ts`, `packages/ui/src/test/mockApi.ts`.
**Interfaces:** handler entry + count 83; `UiApi.reviews.inboxDismissMany`; mock default returns inbox with ids dismissed (use mock helpers); `MockReviewsOverrides.inboxDismissMany?`.
**Tests:** handler success envelope (mixed issues dismissed, reason trimmed), invalid inputs (empty ids, >500, blank id, >1000 reason, extra, missing) → INVALID_INPUT, service errors (whitespace reason, missing id, L0 blocker, already dismissed) surface exact code/message without partial mutation; api invocation entry; `handlers.test` count 83.

### Task 4: ReviewInboxPage bulk selection UI

**Files:** `packages/ui/src/pages/ReviewInboxPage.tsx`, `packages/ui/src/styles/app.css`; tests `ReviewInboxPage.test.tsx`.
**Interfaces:** per Global Constraints.
**Tests (~7):** checkboxes only on open non-blockers; individual selection + reason + bulk dismiss calls API with selected ids/trimmed reason, adopts returned inbox, clears selection/reason, shows `已批量驳回 N 个问题`; select-all toggles only filtered selectable issues (apply a filter, verify hidden selectable not selected) and count text; empty reason shows `请填写批量驳回原因。` without API; API error alert/selection preserved; busy state disables bulk/single/checkbox/select-all and shows `批量驳回中…`; changing filter clears selection; existing 30+ tests remain green.

### Task 5: Integration flow, docs, and closeout

**Files:** create `packages/server/src/integration/m14Flow.test.ts`; modify `README.md`, `docs/02-data-model.md`; create `docs/superpowers/plans/2026-12-18-novel-studio-m14-bulk-inbox-dismiss-closeout.md`.
**Scenarios:** real temp workspace/library/project + registry + handlers; seed L0 high, L0 blocker, L2 issue (via LongReview repo/run or direct SQL) → `reviews:inboxDismissMany` with `[highId]` dismisses and returns reason; blocker rejection atomic with `[high2, blocker]` leaves high2 open; empty/whitespace reason copies; missing id; invalid inputs; existing single dismiss still works; verify timestamps/status in DB. Docs: README stage M14, smoke steps (bulk dismiss) + renumber quit, `## M14 范围与限制`, update deferred lists (批量收件箱动作 partially landed: bulk dismiss landed; bulk exception/other bulk actions deferred), data-model §4.21, closeout with gates/commits/TDD/scenarios/limits/deferrals.

## Self-Review
- Spec coverage: bulk inbox dismiss deferred item; UI/user guide review inbox bulk actions.
- Type consistency: Task 1 contract → Tasks 2–5; Task 2 service → Task 3 handler/UI API → Task 4 UI; Task 3 mocks → Task 4 tests; Task 5 e2e/docs.
- Review Focus mapping: atomicity Task 2/3/5; IPC Task 3/5; UI Task 4; e2e Task 5.
- Task order: 1→2→3→4→5.
