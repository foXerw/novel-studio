# Novel Studio M7 — Story Doctor and Version Rollback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors fix the story ledger by speaking naturally (Story Doctor: persistent AI proposals → read-only impact preview → atomic apply/reject/undo, never touching prose) and roll a canon chapter back to any historical revision by branching a new draft revision from it (re-analyzed and committed through the existing revision flow, with history UI).

**Architecture:** M7 adds project schema v8 (`story_doctor_runs`, `fact_corrections`, rebuilt `jobs` CHECK adding `story_doctor`) and library schema v3 (rebuilt `usage_ledger` CHECK adding `story_doctor`). A budgeted deterministic context builder feeds an AI structured-output call that returns a restated interpretation plus validated fact-correction proposals (`suppress`/`replace`/`assert` reusing the M5 `FactOverrideRepository` pipeline). Proposals are persisted, previewed read-only through the same impact computation as apply, and applied/rejected/undone atomically. Rollback adds revision listing and a rollback-to-revision repository operation that stages a new draft pointing at older revision content/summary and writes a `rollback` audit row; analysis/commit reuse existing M5 rules.

**Tech Stack:** Existing M1–M6 stack. No new dependencies. SQLite/Drizzle; Zod strict contracts; structured AI through `generateStructured`; React 19; Vitest; Testing Library.

**Spec:** `docs/01-design.md` §8.7, §10.5, §14.4, §24.1; `docs/02-data-model.md` §4.6 (`fact_corrections`), §4.12, §8.2.2, §8.3, §10.5; `docs/03-ui-design.md` §5.10, §5.4 (版本历史); `docs/04-user-guide.md` §9 (版本回滚), §11.2 (故事医生).

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind.
- Story Doctor corrects the fact ledger only, never edits chapter prose, summaries, outlines, or canon revisions; applying uses the existing M5 fact-override pipeline (chapter scope, `created_by='user'`, impact/change set/audit/ledger version). Rejected/undone runs must leave the ledger exactly as before.
- Story Doctor AI proposals are advisory until applied; every proposal references existing canon chapters/facts/entities from the provided context; invalid or empty AI proposals fail with `AI_INVALID_OUTPUT` and persist no run.
- Story Doctor context is budgeted (10k tokens, max 160 facts), contains only project ledger/plan context (never full chapter prose), and is deterministic.
- Apply and undo are each atomic: ledger mutations and run/proposal status updates commit or roll back together. Undo is refused when the ledger no longer matches the applied correction or its downstream impact is no longer pending.
- Rollback never deletes revisions or rewrites history: it creates a new draft revision branched from the current canon, copies the target superseded revision's content and historical summary (fallback active summary), records a `rollback` audit row, and leaves canon/ledger untouched until the author analyzes and commits normally.
- Project migration v8 and library migration v3 are forward-only; existing rows (including `jobs` and `usage_ledger`) survive; newer schemas still refuse with `SCHEMA_TOO_NEW`.
- M6's 51 IPC channels, L2/L3 advisory review, style, export ledger semantics, orphan-job cleanup, and all M1–M6 draft/Canon/analysis/L0/L1/impact/override/exception rules remain binding.
- M7 does not implement: manuscript/folder import, DOCX/ePub/PDF export, Bible/plan/anchor impact, LLM semantic impact/recursive dependency closure, currency budgets, batch inbox actions, auto L2 triggers, entity merging/progressions, evaluation harness. These remain M8+.

## Review Focus

1. **Atomic apply/undo:** a failing correction in a multi-proposal run leaves no partial facts/overrides/change sets/audits and no status change; undo restores previous facts, revokes overrides, dismisses pending impacts, and refuses after ledger drift or downstream application.
2. **Truthful preview:** `previewCorrection` writes nothing and matches what `applyCorrection` produces for suppress/replace/assert (including the own-text mismatch item) so Story Doctor's preview matches the ledger outcome.
3. **Prompt safety:** Story Doctor prompts only reference listed IDs, never prose; AI output referencing missing/non-canon chapters, facts, or entities is rejected without persistence; usage is recorded once per AI call including retries.
4. **Rollback integrity:** rollback stages a new draft whose content equals the target historical revision byte-for-byte, whose summary cites the new draft, and whose parent is the current canon; no draft/canon overwrite, no double-rollback while a draft exists; current canon revision is rejected as a rollback target.
5. **Migration preservation:** rebuilding `jobs` and `usage_ledger` preserves every existing row and index, accepts the new `story_doctor` value, and rejects invalid values.

---

### Task 1: Schema v8, library v3, and M7 domain types

**Files:**
- Create: `packages/server/src/db/migrations/project/008_story_doctor.sql`, `packages/server/src/db/migrations/library/003_story_doctor_usage.sql`
- Modify: `packages/server/src/db/projectMigrations.ts`, `packages/server/src/db/projectSchema.ts`, `packages/server/src/db/libraryMigrations.ts`, `packages/server/src/db/librarySchema.ts`, `packages/server/src/jobs/jobRepository.ts` (`JOB_TYPES` adds `'story_doctor'`)
- Modify: `packages/core/src/enums.ts`, `packages/core/src/types.ts`, `packages/core/src/schemas.ts`
- Modify UI labels if exhaustive (`USAGE_FEATURE_LABELS` in `packages/ui/src/components/ChapterReviewPanel.tsx` or elsewhere)
- Test: `packages/server/src/db/projectMigrations.test.ts`, `packages/server/src/db/librarySchema.test.ts`, `packages/server/src/projects/registry.test.ts`, `packages/server/src/jobs/jobRepository.test.ts`, `packages/core/src/schemas.test.ts`, and version assertions in `packages/server/src/integration/m4Flow.test.ts`, `m5Flow.test.ts`, `m6Flow.test.ts`

**Interfaces:**
- Project migration v8 (`008_story_doctor.sql`, forward-only, preserve data):
  - `story_doctor_runs`: `id TEXT PK, message TEXT NOT NULL, interpretation TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('proposed','applied','rejected','undone')), model TEXT, prompt_version_id TEXT, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, resolved_at TEXT`; index `idx_story_doctor_runs_created_at (created_at)`.
  - `fact_corrections`: `id TEXT PK, run_id TEXT NOT NULL REFERENCES story_doctor_runs(id) ON DELETE CASCADE, chapter_id TEXT NOT NULL, action TEXT NOT NULL CHECK (action IN ('suppress','replace','assert')), fact_id TEXT, payload_json TEXT NOT NULL DEFAULT '{}', reason TEXT NOT NULL, explanation TEXT NOT NULL, confidence REAL NOT NULL, status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','applied','rejected','undone')), override_id TEXT, change_set_id TEXT, created_at TEXT NOT NULL, resolved_at TEXT`; indexes `idx_fact_corrections_run_id (run_id)`, `idx_fact_corrections_status (status)`.
  - `payload_json` stores `{}` for suppress, `{"patch":{...}}` for replace, `{"assertion":{...}}` for assert (repository contract; kept as raw JSON text).
  - Rebuild `jobs` to add `'story_doctor'` to the `type` CHECK (same columns/order/defaults, copy all rows, drop old, rename, recreate `idx_jobs_status`, `idx_jobs_type`, `idx_jobs_created_at`). Register `{ version: 8, description: 'story doctor', name: '008_story_doctor.sql' }`; bump project current version tests 7→8 and `SCHEMA_TOO_NEW` guard 8→9 including flow assertions.
- Library migration v3 (`003_story_doctor_usage.sql`): rebuild `usage_ledger` preserving columns/rows and adding `'story_doctor'` to the `feature` CHECK (copy all rows, drop, rename; recreate any indexes if present); register `{ version: 3, description: 'story doctor usage', name: '003_story_doctor_usage.sql' }`; bump library version tests 2→3 and flow assertions (including `registry.test.ts`/handlers fixtures if they hard-code library schema version).
- Drizzle mirrors in `projectSchema.ts` (`storyDoctorRuns`, `factCorrections`) and `librarySchema.ts` (update usage ledger feature enum if typed).
- Core enums: `STORY_DOCTOR_RUN_STATUSES = ['proposed','applied','rejected','undone'] as const`; `StoryDoctorRunStatus`; `STORY_DOCTOR_CORRECTION_STATUSES = ['proposed','applied','rejected','undone'] as const`; `StoryDoctorCorrectionStatus`; add `'story_doctor'` to `USAGE_FEATURES`.
- Core types/schemas (strict Zod, exported):
  - `StoryDoctorAiCorrection` = `{ action: FactOverrideAction, chapterId: string, factId?: string, patch?: FactOverridePayload, assertion?: FactOverridePayload, reason: string, explanation: string, confidence: number }`; `StoryDoctorAiResult { interpretation: string, corrections: StoryDoctorAiCorrection[] }`. Schemas `StoryDoctorAiCorrectionSchema` (strict, same action-specific requirements as `FactCorrectionRequestSchema`, `reason` trimmed min1 max1000, `explanation` trimmed min1 max1000, `confidence` 0..1), `StoryDoctorAiResultSchema` (strict, `interpretation` trimmed min1 max2000, `corrections` array max 8, may be empty so the service can emit its own Chinese empty-result error).
  - `StoryDoctorProposalView { id, runId, chapterId, chapterTitle: string|null, chapterOrder: number|null, action: FactOverrideAction, targetFactId: string|null, targetFactLabel: string|null, patch: FactOverridePayload|null, assertion: FactOverridePayload|null, reason, explanation, confidence, status: StoryDoctorCorrectionStatus, overrideId: string|null, changeSetId: string|null, createdAt, resolvedAt: string|null }`.
  - `StoryDoctorRunSummaryView { id, message, interpretation, status: StoryDoctorRunStatus, model: string|null, promptVersionId: string|null, inputTokens, outputTokens, proposalCount, createdAt, resolvedAt: string|null }`.
  - `StoryDoctorRunDetailView extends StoryDoctorRunSummaryView { proposals: StoryDoctorProposalView[]; impacts: ImpactPreviewItem[] }` (impacts is populated only for `proposed` runs by the service; repository returns `[]`).
  - Strict schemas `StoryDoctorProposalViewSchema`, `StoryDoctorRunSummaryViewSchema`, `StoryDoctorRunDetailViewSchema` (reuse `FactOverridePayloadSchema`, `FactOverrideActionSchema`, `ImpactPreviewItem` schema if present or define strict equivalent).

- [ ] **Step 1: Write failing migration/schema tests** (project v8 tables/indexes/CHECKs, `jobs` rebuild preserves rows + accepts `story_doctor`; library v3 `usage_ledger` rebuild preserves rows + accepts `story_doctor`; core schemas accept/reject; version guards)
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement migrations, schema mirrors, core types/schemas, compile fixes**
- [ ] **Step 4: Run focused tests + full workspace `npm test` + typecheck/lint**
- [ ] **Step 5: Commit** `feat: add M7 story doctor and rollback schema`

---

### Task 2: StoryDoctorRepository

**Files:**
- Create: `packages/server/src/repositories/storyDoctorRepository.ts`
- Modify: `packages/server/src/repositories/index.ts` (barrel)
- Test: `packages/server/src/repositories/storyDoctorRepository.test.ts`

**Interfaces:**
- Exported data types (consumed by Task 3 context builder):
  - `StoryDoctorEntityInfo { id: string; type: EntityType; name: string; aliases: string[] }`.
  - `StoryDoctorChapterInfo { id: string; order: number; title: string; summary: string | null }`.
  - `StoryDoctorFactRow { id: string; subjectId: string|null; subjectName: string|null; predicate: FactPredicate; objectId: string|null; objectName: string|null; value: string|null; truthStatus: TruthStatus; narrativeMode: NarrativeMode; validFromTick: number|null; validToTick: number|null; revealedInOrder: number|null; assertedInChapterId: string|null; assertedChapterOrder: number|null; assertedChapterTitle: string|null; sourceQuote: string|null }`.
  - `StoryDoctorProposalInput { chapterId: string; action: FactOverrideAction; factId: string|null; patch: FactOverridePayload|null; assertion: FactOverridePayload|null; reason: string; explanation: string; confidence: number }`.
- Class `StoryDoctorRepository { constructor(sqlite: SqliteDatabase) }`:
  - `loadSnapshot(): { entities: StoryDoctorEntityInfo[]; chapters: StoryDoctorChapterInfo[]; facts: StoryDoctorFactRow[] }` — entities ordered rowid/created; chapters = canon chapters only (`status='canon'`) ordered `order ASC` joined to the active chapter summary (`summaries` scope `'chapter'`, level 1, status `'active'`, target_id=chapter.id) else null; facts = active facts (`status='active'`) ordered `revealed_in_order ASC NULLS LAST, rowid ASC` with subject/object names from entities (`null` subject/object stays null), decoded `value_json` (same decode convention as `stateSlice`), asserted chapter order/title from chapters (left join).
  - `createRun(input: { message; interpretation; model: string|null; promptVersionId: string|null; inputTokens: number; outputTokens: number; proposals: StoryDoctorProposalInput[] }): string` — one transaction inserting run (`status='proposed'`, timestamps) and each proposal (`status='proposed'`, `payload_json` per Task 1 contract: `{}` / `{"patch":...}` / `{"assertion":...}`); returns run id.
  - `listRuns(): StoryDoctorRunSummaryView[]` — newest first (`created_at DESC, rowid DESC`) with `proposalCount` subquery/count.
  - `getRun(runId: string): StoryDoctorRunDetailView | null` — run + proposals ordered `rowid ASC`; proposal view resolves `chapterTitle`/`chapterOrder` from chapters (null if missing), `targetFactLabel` from the target fact row joined with entity names (format like `林昼 拥有能力：灵视` using the same predicate labels/label format as fact labels elsewhere; null when no target fact or missing), patch/assertion from `payload_json`; `impacts: []`.
  - `applyRun(runId: string): StoryDoctorRunDetailView` — atomic transaction: requires existing run (`NOT_FOUND('提案不存在')`) with status `proposed` else `INVALID_INPUT('只能应用待处理的提案')`; loads proposals; for each builds a `FactCorrectionRequest` (`chapterId`, `action`, `factId`, `patch`, `assertion`, `reason`) and applies via the shared transaction helper from `FactOverrideRepository` (Task 4) in order; records each proposal `status='applied'`, `override_id`, `change_set_id`, `resolved_at`; marks run `status='applied'`, `resolved_at=now`; returns the updated detail; any failure rolls back everything.
  - `rejectRun(runId: string): StoryDoctorRunDetailView` — transaction: requires existing (`NOT_FOUND('提案不存在')`) and `proposed` else `INVALID_INPUT('只能拒绝待处理的提案')`; marks run and proposals `rejected` with `resolved_at=now`; returns detail.
  - `undoRun(runId: string): StoryDoctorRunDetailView` — atomic transaction: requires existing (`NOT_FOUND('提案不存在')`) and `applied` else `INVALID_INPUT('只能撤销已应用的提案')`; for each applied proposal runs the shared undo helper (Task 4) with `{ overrideId, changeSetId, chapterId, action, targetFactId: factId }`; marks run and proposals `undone` with `resolved_at=now`; returns detail; any failure rolls back everything.
  - Use `nowIso()` for all timestamps; all reads map raw rows to core views/schemas shapes.
- Tests: real SQLite project v8; seed entities/chapters/summaries/facts/foreshadows; cover snapshot canon-only chapters/active summary/active facts ordering/value decode/names; createRun payload storage + statuses; listRuns order/count; getRun mapping incl target fact label and missing refs; applyRun/rejectRun/undoRun state guards and status updates (ledger helpers can be stubbed? Use real Task 4 helpers once available—if Task 4 not yet implemented, tests for apply/undo land with Task 4 or use actual once both merged; Task 2 may initially test create/list/get/reject and add apply/undo tests after Task 4 is implemented, or implement Task 4 before Task 2 wiring—planned order: Task 2 repo create/list/get/reject; Task 4 adds preview/batch/undo helpers; Task 5 service + repo apply/undo tests. Note: to avoid forward dependency, Task 2 implements repository methods that import helper names defined in Task 4? Tasks must compile per commit; reorder: Task 4 (FactOverride refactor) could precede Task 2. We will actually execute Task 4 before wiring apply/undo if needed; plan order: Task 2 defines repo with apply/undo depending on Task 4—implementer may create a temporary local call or Task 2 should be done after Task 4. Execution ruling: run Task 4 before Task 2 if needed, or Task 2 can define repository without apply/undo and Task 5 adds them? Keep plan simple: Task 2 defines all methods; Task 4's exported helpers must exist before Task 2 compiles — so execute Task 4 before Task 2 in the task order if necessary (controller will handle).

---

### Task 3: Story Doctor context builder and prompts

**Files:**
- Create: `packages/server/src/services/storyDoctorContext.ts`
- Modify: `packages/server/src/ai/prompts.ts`
- Test: `packages/server/src/services/storyDoctorContext.test.ts`, additions `packages/server/src/ai/prompts.test.ts`

**Interfaces:**
- Constants: `STORY_DOCTOR_CONTEXT_BUDGET_TOKENS = 10000`; `STORY_DOCTOR_MAX_FACTS = 160`.
- `StoryDoctorContextInput { message: string; entities: readonly StoryDoctorEntityInfo[]; chapters: readonly StoryDoctorChapterInfo[]; facts: readonly StoryDoctorFactRow[] }` (types from Task 2).
- `StoryDoctorContextSection { id: 'author-message' | 'entities' | 'chapters' | 'facts'; label: string; content: string }`.
- `StoryDoctorContext { sections: StoryDoctorContextSection[]; text: string; includedFactIds: string[]; omittedFacts: number }`.
- `buildStoryDoctorContext(input): StoryDoctorContext`:
  - Section order: `author-message` label `作者的话` (non-droppable; content = trimmed message), `entities` label `实体列表` (each entity line `- ${id}｜${name}（${type}${aliases.length > 0 ? `；别名：${aliases.join('、')}` : ''}）`, ordered as given), `chapters` label `已定稿章节` (each line `- 第 ${order} 章《${title}》（id：${id}）` plus `：${summary}` when summary non-empty; ordered by order), `facts` label `当前有效事实` (each fact line `- [${id}] ${subjectName ?? '世界'} ${predicateLabel(predicate)} ${objectName ?? value ?? ''}（${truthStatus·narrativeMode}；第 ${assertedChapterOrder} 章《${assertedChapterTitle}》${validityRange}）`; use Chinese predicate/truth/mode labels consistent with M6 long-review context if shared).
  - Empty sections (no entities/chapters/facts) are omitted.
  - Fact selection: if all facts fit within budget and count <= 160, include all; otherwise rank relevance: matched facts first (message contains non-empty `subjectName`/`objectName`/`value`/`sourceQuote` or any matching entity name) then remaining by `assertedChapterOrder` descending (null last), id ascending; take up to `STORY_DOCTOR_MAX_FACTS` or until estimated tokens (`estimateTokens`) fit within 10000 with other sections; render selected facts in `assertedChapterOrder ASC` (null last), `id ASC`; when any omitted append line `（已省略 ${omittedFacts} 条事实；请只引用上方列出的 ID）` to the facts section. `includedFactIds` lists rendered ids in render order; `omittedFacts` count omitted facts.
  - `text` is sections joined as `## ${label}\n${content}` with blank lines (same style as long-review context).
- Prompts in `prompts.ts`: `STORY_DOCTOR_PROMPT_VERSION_ID = 'story.doctor.v1'`; `STORY_DOCTOR_SYSTEM` (Chinese) instructing: you are a story doctor correcting the fact ledger only (never rewrite prose); only use IDs present in context; action semantics (`suppress` remove wrong existing fact, `replace` correct object/value/truth/narrativeMode of an existing fact, `assert` add a missing fact), chapterId must be a listed canon chapter id (for suppress/replace the chapter asserting the fact; for assert an appropriate listed canon chapter), `reason` user-facing Chinese short reason, `explanation` why understood/proposed, `confidence` 0..1; output strict JSON `{ "interpretation": "...", "corrections": [ { "action": "...", "chapterId": "...", "factId": "...", "patch": {...}, "assertion": {...}, "reason": "...", "explanation": "...", "confidence": 0.9 } ] }` matching the schema (omit unused optional fields); if nothing can be corrected from the ledger return empty corrections and explain; no praise/markdown. `buildStoryDoctorPrompt(input: { context: StoryDoctorContext }): string` includes context text then `## 输出要求` reminding schema/rules.
- Tests: sections/labels/order/content; entity alias formatting; chapter summary inclusion; fact lines with entity names/World subject/value/validity; budget/160 truncation relevance selection deterministic + omitted marker + includedFactIds; empty inputs; `text` formatting; prompt contains context and schema rules; system prompt machine-checks action names/JSON keys/no prose modification.

---

### Task 4: FactOverrideRepository preview, batch apply, and undo helpers

**Files:**
- Modify: `packages/server/src/repositories/factOverrideRepository.ts`
- Test: `packages/server/src/repositories/factOverrideRepository.test.ts` (new/extend)

**Interfaces:**
- `FactCorrectionPreview { summary: string; items: ImpactPreviewItem[] }` (import types from core).
- `CorrectionApplyResult { overrideId: string; changeSetId: string }`.
- `FactCorrectionUndoInput { overrideId: string; changeSetId: string; chapterId: string; action: FactOverrideAction; targetFactId: string | null }`.
- Exported transaction helper types/functions so `StoryDoctorRepository` can compose one atomic transaction (keep signatures simple and documented):
  - `applyCorrectionInTx(tx: FactOverrideTx, input: FactCorrectionRequest, now: string): CorrectionApplyResult` — refactor existing atomic correction body into this helper (all existing semantics unchanged: validation/messages, override insert, fact changes, author reveal, own-text mismatch item, change set + impact items + evidence, rule dependency rebuild, `project.ledger_version` increment, `audit_log` fact/update).
  - `undoCorrectionInTx(tx: FactOverrideTx, input: FactCorrectionUndoInput, now: string): void` — atomic ledger reverse:
    * Load override by `overrideId`; require `status='active'` and `chapter_id=input.chapterId` and `action=input.action`; else `INVALID_INPUT('修正后的账本已发生变化，无法撤销')`.
    * Load change set by `changeSetId`; require exists; if any impact item for the change set has status !== `'pending'` (applied/exception) → `INVALID_INPUT('修正后的影响已处理，无法撤销')`.
    * Facts by action:
      - `suppress`: target fact (`targetFactId` non-null) must exist with `status='retconned'`; set `status='active'`, `updatedAt=now`.
      - `assert`: new fact is the change set's `target_id`; must exist with `status='active'` and `asserted_in_chapter_id=input.chapterId`; set `status='retconned'`, `updatedAt=now` (keep `superseded_by_id` null).
      - `replace`: old fact (`targetFactId`) must exist with `status='superseded'` and `superseded_by_id` pointing to a replacement fact; replacement fact must exist with `status='active'`; set replacement `status='retconned'`, `superseded_by_id=NULL`, `updatedAt=now`; set old fact `status='active'`, `superseded_by_id=NULL`, `updatedAt=now`.
      - Any mismatch → `INVALID_INPUT('修正后的账本已发生变化，无法撤销')`.
    * Override → `status='revoked'`, `updatedAt=now`.
    * Change set: set `status='dismissed'`; pending impact items of the change set → `status='dismissed'`, `resolution_reason='故事医生修正已撤销'`, `resolved_at=now`, `updated_at=now`; leave evidence rows.
    * `rebuildRuleDependenciesInTx(tx, now)`; increment `project.ledger_version` by 1; insert `audit_log` (`entity_type='fact'`, `entity_id` = targetFactId for suppress/replace or new fact id for assert, `action='rollback'`, `actor='user'`, `reason='故事医生修正已撤销'`, `after_json` containing `{ overrideId, changeSetId, action }`, model/promptVersion null).
- `FactOverrideRepository` methods (keep existing constructor/methods):
  - `previewCorrection(input: FactCorrectionRequest): FactCorrectionPreview` — validates exactly like apply (same error codes/messages) and returns the change-set summary and `ImpactPreviewItem[]` (targetChapterId/title/order/severity/reason/suggestedFix/evidence matching `ImpactPreviewItem` shape; include the own mismatch item for suppress/replace as apply does); MUST NOT write any row (no facts/overrides/change_sets/impact_items/impact_evidence/audit/ledger_version/dependency changes). Implement via shared planning/pure simulation with `applyCorrectionInTx` semantics.
  - `applyCorrections(inputs: FactCorrectionRequest[]): CorrectionApplyResult[]` — one transaction, each `applyCorrectionInTx` in order; any error rolls back all; returns results in input order.
  - `applyCorrection(input): void` — keep behavior: calls `applyCorrections([input])`. (Existing tests remain green.)
- Tests: add cases for preview suppress/replace/assert matching apply (summary + items + own mismatch), preview read-only (all table counts and `ledger_version`/dependencies unchanged), batch apply atomic (second invalid input rolls back first), undo for suppress/replace/assert restoring facts/override revoked/change set dismissed/pending impacts dismissed reason/ledger version/audit/rule deps rebuilt, undo rejection when impact item applied/exception or fact state drifted or override already revoked, invalid input errors unchanged.

---

### Task 5: StoryDoctorService and story-doctor jobs

**Files:**
- Create: `packages/server/src/services/storyDoctorService.ts`, `packages/server/src/services/storyDoctorJobService.ts`
- Test: `packages/server/src/services/storyDoctorService.test.ts`, `packages/server/src/services/storyDoctorJobService.test.ts`

**Interfaces:**
- `StoryDoctorService` deps `{ projectId: string; chapters: ChapterRepository; doctor: StoryDoctorRepository; facts: FactOverrideRepository }`:
  - `assertProposable(): void` — snapshot has no canon chapter → `INVALID_INPUT('尚无已定稿章节，无法使用故事医生')`.
  - `async propose(input: { message; provider; model; signal?; onUsage? }): Promise<StoryDoctorRunDetailView>`:
    * trim message; empty → `INVALID_INPUT('请描述要修正的内容')`; length > 2000 → `INVALID_INPUT('描述不能超过 2000 字')`; call `assertProposable()`.
    * load snapshot; build context via `buildStoryDoctorContext`; call `generateStructured({ schema: StoryDoctorAiResultSchema, system: STORY_DOCTOR_SYSTEM, prompt: buildStoryDoctorPrompt({ context }), label: '故事医生', maxTokens: 3000, signal, onUsage })`; accumulate input/output tokens across callbacks and forward each callback to caller `onUsage`.
    * Check `signal?.aborted === true` after generation → `AppError('AI_CANCELLED','AI 请求已取消')` before persistence.
    * Validate: if `corrections.length === 0` → `AppError('AI_INVALID_OUTPUT','未能从当前账本中定位到需要修正的事实，请补充实体或章节信息后重试')`; for each correction build a `FactCorrectionRequest` (`chapterId`, `action`, optional `factId`/`patch`/`assertion`, `reason`) and validate via `FactCorrectionRequestSchema` + `facts.previewCorrection(request)`; any failure → `AppError('AI_INVALID_OUTPUT','故事医生返回的修正提案无效，请重试')`. Persist no run on any failure.
    * Persist run via `doctor.createRun` with interpretation trimmed, model, promptVersionId `STORY_DOCTOR_PROMPT_VERSION_ID`, accumulated tokens, proposals (explanation/confidence included); return `getRun(runId)`.
  - `listRuns(): StoryDoctorRunSummaryView[]` → `doctor.listRuns()`.
  - `getRun(runId): StoryDoctorRunDetailView` — missing → `NOT_FOUND('提案不存在')`; if `status==='proposed'`, compute `impacts` by concatenating `facts.previewCorrection` items for each proposal's `FactCorrectionRequest` (in proposal order; validation errors surface as thrown; if state changed such that preview now fails, return `impacts: []`? Prefer propagate? Plan: catch preview errors and skip that proposal → no stale-failure UI; document). Non-proposed → `impacts: []`.
  - `applyRun(runId): StoryDoctorRunDetailView` — `doctor.applyRun(runId)`, return updated detail (`impacts: []`); errors propagate (`提案不存在`, `只能应用待处理的提案`, or correction validation/state errors).
  - `rejectRun(runId): StoryDoctorRunDetailView` — `doctor.rejectRun(runId)`; errors per repo.
  - `undoRun(runId): StoryDoctorRunDetailView` — `doctor.undoRun(runId)`; errors per repo.
- `StoryDoctorJobService` deps `{ projectId: string; reviews? no: doctorService: StoryDoctorService; jobs: JobRunner; usage: UsageRepository; resolveAi: () => Promise<{ provider: AiProvider; model: string; providerId: string }> }`:
  - `startProposal(input: { message: string }): JobRecord` — trim message; empty → `INVALID_INPUT('请描述要修正的内容')`; length > 2000 → `INVALID_INPUT('描述不能超过 2000 字')`; `doctorService.assertProposable()` before queue (invalid requests create no job); `jobs.start('story_doctor', { message: trimmed }, handler, { targetType: 'project', targetId: projectId })`; handler progress 0.05 → resolveAi → progress 0.15 → `doctorService.propose({ message, provider: resolved.provider, model: resolved.model, signal: ctx.signal, onUsage: (usage) => { recordUsage(feature 'story_doctor', usage); ctx.progress(0.85) } })` → progress 0.95 → return `{ runId: view.id }`. Usage row projectId/providerId/model/input/output + optional cachedTokens (same pattern as existing job services).
- Tests: real SQLite v8 + FakeAiProvider; service propose success persists run/proposals/tokens; prompt includes message/entity/chapter/fact IDs; empty corrections → AI_INVALID_OUTPUT custom message; invalid chapter/fact/entity reference → AI_INVALID_OUTPUT generic message and no run; token accumulation across a bad-output retry; abort before persist; getRun preview impacts (downstream chapter) and non-proposed empty; apply/reject/undo via service + state errors; job service validation before queue (no canon, blank/too long message), job type/target/input/output, usage feature `story_doctor` project-scoped incl cachedTokens, failure/cancel job error preserves run absence/usage; never modifies chapter prose/summary/canon revision.

---

### Task 6: Revision history and rollback repository/service

**Files:**
- Modify: `packages/server/src/repositories/chapterRepository.ts`, `packages/server/src/services/chapterService.ts`
- Test: `packages/server/src/repositories/chapterRepository.test.ts`, `packages/server/src/services/chapterService.test.ts`

**Interfaces:**
- `ChapterRepository.listRevisions(chapterId: string): ChapterRevisionView[]` — chapter missing → `NOT_FOUND('章节不存在')`; all revisions of the chapter ordered `revision_no DESC` (view shape via existing `toRevisionView`, includes content/analysis fields).
- `ChapterRepository.rollbackToRevision(chapterId: string, targetRevisionId: string): ChapterView` — one transaction:
  - chapter missing → `NOT_FOUND('章节不存在')`; chapter must be `canon` with non-null `canonRevisionId` else `INVALID_INPUT('只有已定稿章节可以回滚')`; any draft revision with `revision_no > canon.revision_no` → `INVALID_INPUT('章节已有未定稿的草稿')`.
  - target revision missing or belongs to another chapter → `NOT_FOUND('版本不存在')`; target.id === canonRevisionId → `INVALID_INPUT('目标版本已是当前定稿')`; target.status !== `'superseded'` → `INVALID_INPUT('只能回滚到历史定稿版本')`.
  - New draft revision: `id=newId()`, `revisionNo = max(revision_no)+1`, `parentRevisionId = canonRevisionId`, `rootRevisionId = canon.rootRevisionId ?? canon.id`, `contentText = target.contentText` (byte-exact), `format = target.format`, `wordCount = target.wordCount`, `source='human'`, `model=null`, `promptVersionId=null`, `contextJson=null`, `status='draft'`, `analysisStatus='none'`, `analysisError=null`, `diffSummary = \`回滚自第 ${target.revisionNo} 版\``, `createdAt=now`, `approvedAt=null`.
  - Staged summary: find summary row for chapter whose `source_revision_ids_json` includes `targetRevisionId` (newest version desc) for content; fallback to current active chapter summary content (canon requires one; if still missing → `INTERNAL('定稿章节缺少摘要')`). Supersede any existing draft chapter summaries (`status='draft'` → `'superseded'`), insert new draft summary (`scope='chapter'`, `targetId=chapterId`, `level=1`, `content`, `sourceRevisionIdsJson:[newRevisionId]`, `version = max(all summary versions)+1`, `status='draft'`, createdAt/updatedAt now); update chapter `status='drafting'`, `summaryId=newSummaryId`; keep `canonRevisionId`, `canonRevision` and active summary unchanged.
  - Insert `audit_log` (`entity_type='chapter'`, `entity_id=chapterId`, `action='rollback'`, `before_json` = `{ canonRevisionId, canonRevisionNo }`, `after_json` = `{ revisionId: newRevisionId, fromRevisionId: targetRevisionId, fromRevisionNo: target.revisionNo }`, `actor='user'`, model/promptVersion null, `reason = \`回滚到第 ${target.revisionNo} 版\``, `createdAt=now`).
  - Return `this.get(chapterId)`; subsequent analyze/commit use existing rules (commit compares new canon vs previous canon, replaces ledger, marks downstream stale, etc.).
- `ChapterService` methods delegating: `listRevisions(chapterId: string): ChapterRevisionView[]`; `rollbackToRevision(chapterId: string, targetRevisionId: string): ChapterView`.
- Tests: listRevisions ordering/missing; rollback success copies content/summary/parent/root/revisionNo/format/wordCount, chapter drafting with current draft, canon/active summary unchanged; summary fallback to active when no historical summary; error cases (missing chapter, drafting/planned, existing newer draft, missing/foreign target, target draft, target current canon); audit row rollback before/after; double rollback blocked while draft exists; analyze+commit after rollback succeeds and replaces ledger/creates change set against old canon (can reuse Fake provider fixtures).

---

### Task 7: M7 IPC channels, typed client, and mocks

**Files:**
- Modify: `packages/core/src/ipc.ts`, `packages/core/src/ipc.test.ts`
- Modify: `packages/server/src/ipc/handlers.ts`, `packages/server/src/ipc/handlers.test.ts`
- Modify: `packages/ui/src/lib/api.ts`, `packages/ui/src/lib/api.test.ts`, `packages/ui/src/test/mockApi.ts`
- Test: full workspace

**Interfaces:**
- 8 new channels (51 → 59):
  - `storyDoctor:propose` `{ message: string }` → `JobRecord` (key `storyDoctorPropose`)
  - `storyDoctor:runs` `void` → `StoryDoctorRunSummaryView[]` (key `storyDoctorRuns`)
  - `storyDoctor:get` `{ runId: string }` → `StoryDoctorRunDetailView` (key `storyDoctorGet`)
  - `storyDoctor:apply` `{ runId: string }` → `StoryDoctorRunDetailView` (key `storyDoctorApply`)
  - `storyDoctor:reject` `{ runId: string }` → `StoryDoctorRunDetailView` (key `storyDoctorReject`)
  - `storyDoctor:undo` `{ runId: string }` → `StoryDoctorRunDetailView` (key `storyDoctorUndo`)
  - `chapters:revisions` `{ chapterId: string }` → `ChapterRevisionView[]` (key `chaptersRevisions`)
  - `chapters:rollback` `{ chapterId: string; revisionId: string }` → `ChapterView` (key `chaptersRollback`)
- Core channel alignment (`EXPECTED_CHANNELS` length 59, namespace regex allows `storyDoctor`), strict input schemas: `{ message: z.string().trim().min(1).max(2000) }`; `{ runId: z.string().min(1) }`; `{ chapterId: z.string().min(1) }`; `{ chapterId: z.string().min(1), revisionId: z.string().min(1) }`. Output schemas: `JobRecordSchema`, `StoryDoctorRunSummaryViewSchema` array, `StoryDoctorRunDetailViewSchema`, `ChapterRevisionViewSchema` array (add/export if missing), `ChapterViewSchema`.
- Runtime (`handlers.ts getRuntime`): construct `storyDoctorRepo = new StoryDoctorRepository(active.db)`, `storyDoctorService = new StoryDoctorService({ projectId: active.summary.id, chapters, doctor: storyDoctorRepo, facts: factOverrides })`, `storyDoctorJobs = new StoryDoctorJobService({ projectId: active.summary.id, doctorService: storyDoctorService, jobs, usage: deps.usage, resolveAi: () => deps.aiSettings.resolve() })`; add fields to `ProjectRuntime`; handlers: project-scoped storyDoctor channels via `storyDoctorJobs.startProposal(input)` / `storyDoctorService.listRuns`/`getRun`/`applyRun`/`rejectRun`/`undoRun`; chapters:revisions → `chapterService.listRevisions(input.chapterId)`; chapters:rollback → `chapterService.rollbackToRevision(input.chapterId, input.revisionId)`. Existing `failOrphaned`, style wiring untouched. No `IpcHandlerDeps` change; no desktop main change.
- `UiApi`: add group `storyDoctor: { propose(input); runs(); get(input); apply(input); reject(input); undo(input) }`; `chapters` adds `revisions(input)` and `rollback(input)`. `createUiApi` exact channels/payloads.
- `mockApi.ts`: factories `makeStoryDoctorProposalView`, `makeStoryDoctorRunSummaryView`, `makeStoryDoctorRunDetailView`; overrides/defaults: `storyDoctor.propose` returns job type `story_doctor`, `runs` [], `get` detail with empty proposals/impacts, `apply/reject/undo` return detail echo with status default, `chapters.revisions` [], `chapters.rollback` default returns existing chapter view fixture (ensure type-complete).
- Tests: 59 channel alignment; strict input rejection for each new channel; handler tests with real DB/temp/FakeAiProvider covering propose job start/validation no job, runs/get, apply/reject/undo rules + effects, revisions list, rollback success/errors; UI INVOCATIONS for 8 methods; mocks type-complete.

---

### Task 8: StoryDoctorPage and studio entry

**Files:**
- Create: `packages/ui/src/pages/StoryDoctorPage.tsx`
- Modify: `packages/ui/src/pages/StudioPage.tsx`, `packages/ui/src/App.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/StoryDoctorPage.test.tsx`, `packages/ui/src/pages/StudioPage.test.tsx`, `packages/ui/src/App.test.tsx`

**Interfaces / behavior:**
- `AppView` adds `'storyDoctor'`; `StudioPageProps` adds optional `onStoryDoctor?: () => void`; rail item `故事医生` shown only when provided; App passes it and renders `StoryDoctorPage` with `api`, `onBack` (studio); existing views (style/reviews/consistency/chapter) unaffected.
- `StoryDoctorPage`:
  - Loads `api.storyDoctor.runs()` on mount/retry; loading/error+retry/ready states; header `故事医生` + `返回工作室`; hint `故事医生只修正事实账本，不修改章节正文。`.
  - Form: textarea labeled `用一句话描述要修正的设定` with example placeholder `例如：林澈在第 3 章还不会灵视，他是在第 6 章才学的。`; submit button `生成修正提案`. Blank/whitespace submit blocked locally with hint `请描述要修正的内容` and no API call. Submit calls `api.storyDoctor.propose({ message: trimmed })` returning `JobRecord`; useJob(jobId) poll; disable form while starting/queued/running; on job done parse `job.outputJson` `{runId}` if present else reload runs and use newest run id, then load detail via `api.storyDoctor.get({runId})` and reload runs list once per job id; job `error` shows `job.error`/fallback; `cancelled` note; poll error alert + `重新查询状态` calling refresh; start errors typed alert.
  - Runs history `历史提案`: list from summaries (message/status/created/proposalCount), selecting a run loads `api.storyDoctor.get({runId})` into detail area (loading/error+retry for detail); empty `还没有故事医生提案。`.
  - Detail: `理解` interpretation, status label (`待处理`/`已应用`/`已拒绝`/`已撤销`); proposals list: action label (`抑制`/`替换`/`补充`), chapter label `第 N 章 · title` fallback `章节 · title`/`未关联章节`, target fact label for suppress/replace, explanation, reason, confidence; `影响预览` list items (chapter label, severity label, reason) or `未影响下游章节`; empty proposals message if none.
  - Actions by status (busy disables buttons): `proposed` → `应用修正` (`api.storyDoctor.apply({runId})`) and `拒绝提案` (`api.storyDoctor.reject({runId})`); `applied` → `撤销修正` (`api.storyDoctor.undo({runId})`); action success adopts returned detail and reloads runs list; action errors show typed alert and keep page usable. Apply success shows status `已应用`/no impacts; undo success shows `已撤销`.
- Tests: page load/loading/error+retry; blank validation no call; propose job polling done loads detail + reloads runs once; job error/cancelled/poll error/start error; runs list/selection detail load + error; proposals/interpretation/impacts rendering; apply/reject/undo payloads, adoption, reload, busy state, error alert; empty states; back; StudioPage rail hidden/shown/calls; App navigation.

---

### Task 9: Chapter revision history and rollback UI

**Files:**
- Modify: `packages/ui/src/pages/ChapterPage.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/ChapterPage.test.tsx`

**Interfaces / behavior:**
- Add a `版本历史` toggle/button in the chapter page (visible in ready chapter view; existing editor/autosave/commit/review behavior unchanged). Opening loads `api.chapters.revisions({ chapterId })`; states loading / error+retry / ready; empty `还没有版本记录。`.
- Revision list (order returned): each row shows `第 ${revisionNo} 版`, status label (`草稿`/`定稿`/`历史`), source/model (when present), word count, createdAt; current revision marked `当前版本` (match `chapter.revision?.id`).
- Rollback availability: only when chapter is canon and revision status is `superseded`; otherwise rollback buttons disabled and when chapter is not canon show hint `只有已定稿章节可以回滚`. Clicking `回滚到此版本` opens inline confirmation with `确认回滚` / `取消`; confirm calls `api.chapters.rollback({ chapterId, revisionId })`, disables while busy, on success adopts returned ChapterView as the page's chapter (now drafting rollback draft), shows notice `已创建回滚草稿：使用历史版本正文，请分析后定稿。`, reloads revisions; on error shows alert `回滚失败` with typed message and keeps page usable. Cancel hides confirmation without calling API. Refresh revisions when current revision id changes (e.g. after rollback/commit/analysis) if panel opened.
- Existing ChapterPage tests for autosave/commit/analysis/review stay green; mockApi `chapters.revisions` default `[]`.
- Tests: toggle/open loads revisions; loading/error+retry; list rendering (current marker, statuses, content excerpt optional); rollback disabled for non-canon + hint; superseded revision rollback confirm/cancel; success payload/adoption/notice/revisions reload; error alert/busy; existing tests intact.

---

### Task 10: End-to-end M7 flow, docs, and closeout

**Files:**
- Create: `packages/server/src/integration/m7Flow.test.ts`
- Modify: `README.md`, `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-16-novel-studio-m7-closeout.md`
- Test: full gates

**Interfaces:**
- Integration fixture follows `m6Flow.test.ts`: temp workspace, real `library.db` v3 + `project.db` v8, `ProjectRegistry`, repositories/services (`StoryDoctorRepository`, `FactOverrideRepository`, `StoryDoctorService`, `StoryDoctorJobService`, `ChapterRepository`, `ChapterService`, `ChapterAnalysisService`, `ChapterContextService`, `ConsistencyRepository`, `ImpactRepository`, `ImpactService`, `BlueprintRepository`, `JobRunner`, `UsageRepository`, etc.), FakeAiProvider via `resolveAi`; approved blueprint with chapters; bounded polling; cleanup finally.
- Scenarios:
  1. **Story Doctor:** canon chapter 1 with facts (ability/use), chapter 2 using ability downstream; start proposal job via `StoryDoctorJobService` with Fake output containing e.g. a suppress/replace/assert correction; job done with output `{runId}`, usage ledger `story_doctor`; prompt contains author message + listed entity/chapter/fact IDs; runs list includes proposed run; `getRun` returns proposals with target fact label and non-empty `impacts` preview naming downstream chapter; preview writes nothing (facts/ledger_version unchanged before apply); apply run → facts/overrides/change sets/impact items/ledger version updated, run/proposals applied with override/changeSet ids, getRun impacts empty; undo run → facts restored, override revoked, change sets dismissed, pending impacts dismissed `故事医生修正已撤销`, run undone, audit rollback; undo again rejected; second run rejected leaves ledger unchanged; empty/invalid AI output fails job with AI_INVALID_OUTPUT and no run persisted.
  2. **Rollback:** canon chapter 1 with content/facts; revise and commit new canon (v2) so old revision superseded + ledger facts replaced; list revisions shows both; rollback to v1 creates draft revision copying v1 content byte-for-byte with historical summary and audit `rollback`, chapter drafting/canon unchanged; analyze draft + commit via services → new canon revision content equals v1, facts reflect v1, previous facts superseded, old revisions preserved; rollback validation errors (draft chapter/drafting/current canon) surface typed; no prose edits by Story Doctor involved.
- Docs: README `## M7 范围与限制` with scope/limits/manual smoke/deferred M8+ (import, DOCX/ePub/PDF, Bible/plan/anchor impact, LLM semantic impact, currency budgets, batch inbox/auto L2, entity merging/progressions, eval harness, etc.); `docs/02-data-model.md` add `### 4.14 M7 故事医生与版本回滚实现说明` (project v8 tables + jobs rebuild, library v3 usage feature, story doctor context/prompt/validation/preview/apply/undo semantics + copy, rollback revision/summary/audit semantics, deferrals); closeout mirroring M6 with actual gates/counts, scenarios, rulings, manual-smoke note (no Electron smoke; no real provider/key).
- Steps: failing integration test → fixture/docs → full gates (`npm test`, `npm run typecheck`, `npm run lint`, `npm run build`) → commit `test: add M7 story doctor and rollback flow`.

---

## Self-Review

- **Spec coverage:** Story Doctor (§14.4, user guide §11.2, data-model `fact_corrections`), rollback (§10.5, §24.1, UI §5.4, user guide §9), usage feature and job type plumbing; deferred M8+ items documented.
- **Type consistency:** Task 1 defines all views/schemas consumed by Tasks 2–10; Task 2 defines snapshot row types consumed by Task 3; Task 4 exports tx helpers consumed by Task 2 apply/undo; Task 5 services consumed by Task 7/8/10; Task 6 repository/service consumed by Task 7/9/10.
- **Review Focus mapping:** atomic apply/undo Task 4/5/10; truthful preview Task 4/5/10; prompt safety Task 3/5/10; rollback integrity Task 6/9/10; migration preservation Task 1/10.
- **Task order note:** Task 4 exports helpers used by Task 2, so execute Task 4 before Task 2 (or wire Task 2 apply/undo after Task 4 lands); remaining tasks follow order.
