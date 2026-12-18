# Novel Studio M30 — Story Doctor Batch Apply / Reject Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors select multiple pending Story Doctor runs in the history list and batch-apply or batch-reject them atomically, instead of acting on one run at a time.

**Architecture:** No schema migration (`project.db` v8, `library.db` v5), no new dependencies; IPC 98 → 99. Core adds `STORY_DOCTOR_BATCH_ACTIONS = ['apply', 'reject']` / `StoryDoctorBatchAction`, `StoryDoctorBatchInput { runIds: string[]; action: StoryDoctorBatchAction }`, strict `StoryDoctorBatchInputSchema` (`runIds` 1–50 non-empty strings, `action` enum) and channel `storyDoctor:batch` → `StoryDoctorRunSummaryView[]`. `StoryDoctorRepository` refactors single-run apply/reject bodies into `applyRunInTx(tx, runId, now)` / `rejectRunInTx(tx, runId, now)` and adds `applyRuns(runIds)` / `rejectRuns(runIds)` that run sequentially inside one transaction (any failure rolls back every earlier run). `StoryDoctorService.batch(input)` dedupes `runIds` preserving order, rejects empty selection (`请选择要处理的提案`), missing runs (`NOT_FOUND('提案不存在')`), non-proposed runs (`INVALID_INPUT('只能处理待处理的提案')`) before writing, delegates to the repository, and returns `doctor.listRuns()`. Handler registers `storyDoctor:batch` with `StoryDoctorBatchInputSchema` → `StoryDoctorRunListOutput`. UI `api.storyDoctor.batch`, `mockApi` defaults, and `StoryDoctorPage` add per-run checkboxes for proposed runs, a bulk bar (`全选待处理提案`, `已选 N 条`, `批量应用`, `批量拒绝`), inline confirmation (`确认应用选中的 N 条提案？将按顺序写入事实账本。` / `确认拒绝选中的 N 条提案？` with `确认批量应用` / `确认批量拒绝` / `取消`), batch error alert (`批量应用失败` / `批量拒绝失败`), selection pruning on runs refresh, and detail refetch when the selected run was part of the batch.

**Spec:** README M29 deferral “故事医生批量动作”.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; `project.db` v8 / `library.db` v5 unchanged; IPC 98 → 99.
- Core: `STORY_DOCTOR_BATCH_ACTIONS` / `StoryDoctorBatchAction` in enums, `StoryDoctorBatchInput` in types, `StoryDoctorBatchInputSchema` in schemas, channel `storyDoctor:batch` in ipc; update channel counts in `core/src/ipc.test.ts` and `server/src/ipc/handlers.test.ts` 98 → 99.
- Repository: `applyRuns` / `rejectRuns` return void, single transaction, sequential in given order; single-run `applyRun` / `rejectRun` keep their exact behavior and error messages (`提案不存在`, `只能应用待处理的提案`, `只能拒绝待处理的提案`); batch helpers reuse the same in-tx validation so partial writes are impossible.
- Service: `batch(input: StoryDoctorBatchInput): StoryDoctorRunSummaryView[]`; dedupe preserving order; empty → `INVALID_INPUT('请选择要处理的提案')`; missing → `NOT_FOUND('提案不存在')`; non-proposed → `INVALID_INPUT('只能处理待处理的提案')`; pre-validate all ids before any write; repository errors propagate unchanged.
- Handler: strict schema validation (`INVALID_INPUT('输入参数无效')`), project-scoped (`NO_ACTIVE_PROJECT`), returns refreshed summaries newest first.
- UI: proposed runs get checkbox `选择提案：<message>`; non-proposed runs get none; bulk bar `role="group" aria-label="批量操作"` with `全选待处理提案`, `已选 N 项`, `批量应用`, `批量拒绝`; inline confirm via `确认批量应用`/`确认批量拒绝`/`取消`; success clears selection and refreshes list (and refetches selected detail if included); failure shows alert `批量应用失败`/`批量拒绝失败` + reason; all controls disabled while busy/proposing; selection pruned when runs reload.
- Tests: core channel count; repository batch describe (apply many + links/status, atomic rollback on conflict/invalid/missing, reject many + rollback); service batch describe (dedupe/order, empty/missing/non-proposed errors, apply then undo unaffected, reject); handler tests (channel count, batch apply/reject via IPC, malformed payloads, repo/service error mapping, no active project); UI `api.test.ts` + `StoryDoctorPage.test.tsx` (select/toggle/select-all/confirm/cancel/success/detail refetch/failure/disabled states/non-proposed hidden).
- Docs: README stage M30, intro, smoke step 56 (quit renumbered 57), `## M30 范围与限制`, M29 deferral annotation, 设计与技术栈 M1–M30; data-model §4.37 and §4.36 annotation; closeout.

## Tasks
1. Core enums/types/schemas/ipc + tests; commit.
2. Repository + service + handler + tests; commit(s).
3. UI `api.ts`/`mockApi.ts`/`StoryDoctorPage.tsx`/CSS/tests; commit.
4. Docs/closeout, full gates, merge, push.
