# Novel Studio M6 — Long-form Review, Style, and Delivery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make 10–50 万字 books practical to review and deliver: budgeted volume-level (L2) and full-book (L3) advisory review with a project-wide review inbox, a persistent style profile that shapes generation and L1 review, export snapshots of canon content with consistency-debt gating and export records, and orphan-job cleanup on project reopen.

**Architecture:** M6 adds project schema v7 (`style_profiles`), library schema v2 (`exports`), core L2/L3 issue contracts, project review inbox read models, and style/export view types. Budgeted long-review context builders assemble volume/book plans, chapter summaries, state-slice facts, foreshadows, character cards, and stale-chapter notes without reading the whole book. L2/L3 run through the existing `review_runs`/`review_issues` tables (scope volume/book, layers L2/L3) with dismissal dedup; a project review inbox lists issues across L0–L3 and lets authors dismiss non-blocker issues. Export writes canon-only Markdown or JSON snapshots into the project's `exports/` folder, gated by pending blocker impact items, and records each export in `library.db`. Style profiles feed the generation context and the L1 review prompt. Project runtime construction fails orphaned persisted jobs from a previous process.

**Tech Stack:** Existing M1–M5 stack. No new dependencies. SQLite/Drizzle; Zod strict contracts; structured AI through `generateStructured`; React 19; Vitest; Node `fs/promises` for export files.

**Spec:** `docs/01-design.md` §1.2, §6.5, §6.9, §9.1–9.7, §13.1–13.6, §15.6, §20 (M6); `docs/02-data-model.md` §2.4, §3.2, §4.2 (`style_profiles`), §4.6, §8.2.1, §8.4, §9.1; `docs/03-ui-design.md` §4.3, §5.8, §5.12; `docs/04-user-guide.md` §8, §10, §12–14.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind.
- L2/L3 issues are advisory only (never `blocker`), never block commit or export, and never write ledger data. Only open L0 blockers gate commit; only pending `blocker` impact items gate export.
- L2/L3/manual triggers only in M6 (no automatic background volume/book review). Review context is budgeted (summaries/plans/facts/foreshadows/characters) and never reads full chapter prose; dropped sections are recorded.
- Review issues carry layer/scope-appropriate dedup keys; author-dismissed keys are not re-created on re-run; replacement-dismissed keys (system reasons) must not suppress re-reporting. L2/L3 runs accumulate repair usage and store input/output tokens on the run; cached tokens stay ledger-only.
- `style_profiles` stores one project-scoped profile in M6 (`character` scope reserved); banned phrases and sample text are included in generation context and L1 review prompt; score/quality claims never block commit.
- Export writes only canon revisions/active summaries/current ledger data; drafts never enter an export. Export is blocked while any pending `blocker` impact item exists. Exports go under `<project folder>/exports/<exportId>/`; every export attempt writes a `library.db.exports` row (`running`→`done`/`error`). Supported formats in M6: `markdown` and `json` (docx/epub/pdf rejected with a typed message).
- Project migration v7 and library migration v2 are forward-only; existing data survives; newer schemas still refuse with `SCHEMA_TOO_NEW`.
- M6 does not implement: manuscript/folder import, DOCX/ePub/PDF, story doctor (`fact_corrections`), Bible/plan/anchor impact, rollback UI, batch inbox actions, LLM semantic impact, eval harness, currency budgets. These remain M7+.
- R17/R18, M1–M5 draft/Canon/analysis/L0/L1/impact/override/exception rules remain binding.

## Review Focus

1. **Advisory-only long review:** L2/L3 issues never block commit or export; a blocker impact item gates export only until resolved/dismissed/exception; dismissing an inbox issue records a reason and suppresses only re-creation of that dedup key.
2. **Bounded long-review context:** L2 volume context and L3 book context never include full chapter prose, respect their budgets, record dropped sections, and include the stale-chapter warning when scope chapters are not `ok`.
3. **Style fidelity:** a saved style profile appears in the generation context preview and the L1 review prompt; absent profile changes nothing for existing flows; budget drop order is deterministic.
4. **Export honesty:** drafts and superseded canon content never appear; canon content matches the canon revision byte-for-byte; export gate checks pending blocker impact items; failed exports leave a typed error and an `error` ledger row; directory traversal via chapter titles is impossible.
5. **Reopen hygiene:** orphaned queued/running jobs from a previous process become `error` on runtime build and still never block project switch/close/delete.

---

### Task 1: Schema v7, library v2, and M6 domain types

**Files:**
- Create: `packages/server/src/db/migrations/project/007_quality.sql`, `packages/server/src/db/migrations/library/002_exports.sql`
- Modify: `packages/server/src/db/projectMigrations.ts`, `packages/server/src/db/projectSchema.ts`, `packages/server/src/db/libraryMigrations.ts`, `packages/server/src/db/librarySchema.ts`
- Modify: `packages/core/src/enums.ts`, `packages/core/src/types.ts`, `packages/core/src/schemas.ts`
- Modify: `packages/ui/src/components/ChapterReviewPanel.tsx` if the widened issue-layer type requires label/tone updates (keep L0–L3 labels)
- Test: `packages/server/src/db/projectMigrations.test.ts`, `packages/server/src/db/librarySchema.test.ts`, `packages/server/src/projects/registry.test.ts`, `packages/core/src/schemas.test.ts`

**Interfaces:**
- Project migration v7 (`007_quality.sql`, no ALTERs needed):
  - `style_profiles`: `id TEXT PK, scope TEXT NOT NULL DEFAULT 'project' CHECK (scope IN ('project','character')), entity_id TEXT, name TEXT NOT NULL, pov TEXT, tense TEXT, narrative_distance TEXT, tone TEXT, sentence_rhythm TEXT, vocabulary TEXT, dialogue_style TEXT, banned_phrases_json TEXT NOT NULL DEFAULT '[]', sample_text TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL`; partial unique index `uq_style_profiles_project ON style_profiles(scope) WHERE scope = 'project'`; index `idx_style_profiles_entity ON style_profiles(entity_id)`. Register `{ version: 7, description: 'quality', name: '007_quality.sql' }`; bump migration tests max 6→7 and future-schema guards (7→8) including `registry.test.ts`/flow assertions that hard-code current version.
- Library migration v2 (`002_exports.sql`):
  - `exports`: `id TEXT PK, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, format TEXT NOT NULL CHECK (format IN ('markdown','json','docx','epub','pdf')), path TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('running','done','error')), error TEXT, created_at TEXT NOT NULL`; indexes `idx_exports_project_id`, `idx_exports_created_at`. Register `{ version: 2, description: 'exports', name: '002_exports.sql' }`; mirror as Drizzle table `exportRecords = sqliteTable('exports', …)` in `librarySchema.ts`; update `librarySchema.test.ts` (migration length/list, exports table/columns) and `registry.test.ts`/handler fixtures that assert library schema version 1 (now 2).
- Core enums:
  - `REVIEW_ISSUE_LAYERS` becomes `['L0','L1','L2','L3'] as const` (comment updated); `ReviewIssueView.layer` remains `ReviewIssueLayer` and now covers all layers; existing UI layer badges/maps must compile (add L2/L3 labels if a map is exhaustive).
  - `REVIEW_SCOPES = ['chapter','volume','arc','book'] as const`; `ReviewScope`.
  - `STYLE_PROFILE_SCOPES = ['project','character'] as const`; `StyleProfileScope`.
  - `EXPORT_FORMATS = ['markdown','json','docx','epub','pdf'] as const`; `ExportFormat`; `EXPORT_RECORD_STATUSES = ['running','done','error'] as const`; `ExportRecordStatus`.
- Core types/schemas (strict Zod, exported):
  - `LongReviewIssuePayload { severity: L1Severity, category: L1Category, title: string, description: string, suggestion: string, chapterOrder: number|null, confidence: number }`; `L2Review { issues: LongReviewIssuePayload[] }`; `L3Review { issues: LongReviewIssuePayload[] }`; schemas `LongReviewIssuePayloadSchema` (strict, title min1, suggestion/description strings, chapterOrder positive int or null, confidence 0..1), `L2ReviewSchema`, `L3ReviewSchema`.
  - `StyleProfileView { id, scope: StyleProfileScope, entityId: string|null, name, pov, tense, narrativeDistance, tone, sentenceRhythm, vocabulary, dialogueStyle, bannedPhrases: string[], sampleText, createdAt, updatedAt }`; `StyleProfileInput { name, pov, tense, narrativeDistance, tone, sentenceRhythm, vocabulary, dialogueStyle, bannedPhrases: string[], sampleText }`; `StyleProfileInputSchema` strict: name trimmed min1 max100; text fields string max500; bannedPhrases array of string max100 maxItems 50; sampleText max4000; `StyleProfileViewSchema`.
  - `ProjectReviewIssueView { id, runId, layer: ReviewLayer, severity: ReviewIssueSeverity, category: ReviewIssueCategory, title, description, suggestion, anchorQuote: string|null, status: ReviewIssueStatus, dedupKey, resolutionReason: string|null, exceptionId: string|null, exceptionScope: ConsistencyExceptionScope|null, createdAt, chapterId: string|null, chapterTitle: string|null, volumeId: string|null, volumeTitle: string|null }`.
  - `ProjectReviewRunView { id, layer: ReviewLayer, scope: ReviewScope, targetId, targetTitle: string|null, status: ReviewRunStatus, model: string|null, promptVersionId: string|null, inputTokens, outputTokens, createdAt, finishedAt: string|null }`.
  - `ReviewInboxVolumeView { id, title, order, canonChapterCount }`; `ReviewInboxView { issues: ProjectReviewIssueView[], runs: ProjectReviewRunView[], volumes: ReviewInboxVolumeView[], staleChapterCount }`; schemas for all.
  - `ExportResultView { id, format: ExportFormat, path: string, status: 'done', createdAt }`; `ExportRecordView { id, projectId, format: ExportFormat, path, status: ExportRecordStatus, error: string|null, createdAt }`; schemas.
- Drizzle tables mirror `styleProfiles` (project DB) and `exportRecords` (library DB).

- [ ] **Step 1: Write failing migration/schema tests** (v7 tables/indexes/upgrade preservation; library v2 exports; core schema accept/reject; widened layer enum)
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement migrations, schema mirrors, core types/schemas, compile fixes**
- [ ] **Step 4: Run focused tests + full workspace `npm test` + typecheck**
- [ ] **Step 5: Commit** `feat: add M6 style, review inbox, and export schema`

---

### Task 2: Style profile repository, generation context, and L1 prompt

**Files:**
- Create: `packages/server/src/repositories/styleProfileRepository.ts`
- Modify: `packages/server/src/repositories/index.ts` (barrel export if present), `packages/server/src/services/chapterContext.ts`, `packages/server/src/ai/prompts.ts`, `packages/server/src/services/chapterReviewService.ts`
- Test: `packages/server/src/repositories/styleProfileRepository.test.ts`, `packages/server/src/services/chapterContext.test.ts`, `packages/server/src/services/chapterReviewService.test.ts`, `packages/server/src/ai/prompts.test.ts`

**Interfaces:**
- `StyleProfileRepository { constructor(db: SqliteDatabase) }`:
  - `get(): StyleProfileView | null` — follow `project.style_profile_id` when it points to a project-scoped row; otherwise return the newest `scope='project'` row; null when none; corrupt `banned_phrases_json` → `[]` (never throw).
  - `save(input: StyleProfileInput): StyleProfileView` — validate with `StyleProfileInputSchema`; normalize banned phrases (trim, drop empties, keep order); if a project-scoped row exists update it (`updated_at=now`, keep id/created_at); else insert a new row (`scope='project'`, `entityId=null`, `banned_phrases_json` array); set `project.style_profile_id` to the row id; return the view.
- `ChapterContextDeps` gains optional `styleProfiles?: StyleProfileRepository`; `ChapterContextService.assemble` loads the profile and adds a section `{id:'style', label:'文风档案', …}` after `anchors` and before `exceptions` when the profile renders non-empty content. Content lines (omit empty fields): `视角：…`, `时态：…`, `叙述距离：…`, `语气：…`, `句长节奏：…`, `用词偏好：…`, `对话风格：…`, `禁用表达：a、b`, `风格样章：…`. Add `style` to the droppable order after `entities` and before `bible`; update the budget doc comment. No profile or all-empty fields → no section.
- L1 prompt: `L1ReviewPromptInput` gains optional `styleProfile?: StyleProfileView | null`; `buildL1ReviewPrompt` inserts a section `## 文风档案与禁用表达` (fields + banned phrases + sample) before the rubric when provided; `L1_REVIEW_SYSTEM` mentions checking style consistency/banned expressions when a 文风档案 section is present. `ChapterReviewServiceDeps` gains optional `styleProfiles?: StyleProfileRepository`; `run` loads `this.styleProfiles?.get() ?? null` and passes `styleProfile` into `buildL1ReviewPrompt`.
- Tests: repo get/save/update/upsert/project link/empty banned/corrupt JSON; context section content/order/dropped under budget/absent without profile; prompt includes profile fields/banned/sample and omits section when null; service passes profile into prompt (existing tests without repo stay green).

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement repository and integrations**
- [ ] **Step 4: Run focused tests + full server suite + typecheck/lint**
- [ ] **Step 5: Commit** `feat: add style profile to context and L1 review`

---

### Task 3: Budgeted L2/L3 review context and prompts

**Files:**
- Create: `packages/server/src/services/longReviewContext.ts`
- Modify: `packages/server/src/ai/prompts.ts`
- Test: `packages/server/src/services/longReviewContext.test.ts`, `packages/server/src/ai/prompts.test.ts` (additions)

**Interfaces:**
- `L2_CONTEXT_BUDGET_TOKENS = 12000`; `L3_CONTEXT_BUDGET_TOKENS = 16000`; `LongReviewContext { sections: ChapterContextSection[]; totalEstimatedTokens: number; budgetTokens: number; droppedFor: string[] }`.
- Input info types (pure, no DB):
  - `LongReviewChapterInfo { id: string; order: number; title: string; status: ChapterStatus; summary: string | null; stale: boolean; planTitle: string | null; planSummary: string | null; planBeats: string[] }`.
  - `LongReviewVolumeInfo { id; title; order; summary: string | null; chapters: LongReviewChapterInfo[] }`.
  - `LongReviewFactInfo { subjectId: string|null; predicate: FactPredicate; objectId: string|null; value: string|null; truthStatus: TruthStatus; narrativeMode: NarrativeMode; validFromTick: number|null; validToTick: number|null; quote: string|null; revealedInOrder: number|null }`.
  - `LongReviewForeshadowInfo { title; description: string|null; status: string; plantedInOrder: number|null; dueByOrder: number|null; importance: string }`.
  - `LongReviewEntityInfo { id; name; type; summary: string }`.
  - `VolumeReviewContextInput { projectTitle: string; volume: LongReviewVolumeInfo; facts: LongReviewFactInfo[]; foreshadows: LongReviewForeshadowInfo[]; entities: LongReviewEntityInfo[]; budgetTokens?: number }`.
  - `BookReviewContextInput { projectTitle: string; premise: string; storyContract: { genre; tone; themes: string[]; audience; endingDirection } | null; volumes: LongReviewVolumeInfo[]; facts: LongReviewFactInfo[]; foreshadows: LongReviewForeshadowInfo[]; entities: LongReviewEntityInfo[]; budgetTokens?: number }`（R11 修订：`entities` 为必填，Task 5 `runBook` 传入已批准蓝图实体，使 L3 事实行把实体 id 解析为名称而非原始 id）。
- `buildVolumeReviewContext(input): LongReviewContext`:
  - Section order: `volume-plan` label `本卷规划` (non-droppable; volume title/order/summary + every chapter's planTitle/planSummary/planBeats), `stale-note` label `一致性提示` (`本卷存在 N 个待修复章节，其中摘要与事实可能已过时，请将相关内容视为待核实。`, only when any chapter in volume is canon and stale; non-droppable), `summary:<chapterId>` label `章节摘要：第 N 章《title》` for each canon chapter with non-empty summary in order, `characters` label `主要角色` (entities with `type==='character'` and non-empty summary, lines `name：summary`), `foreshadows` label `未回收伏笔` (open foreshadows, lines `- title（埋设：第N章；应于：第M章/未指定；重要度；说明）`), `state-facts` label `卷末状态切片` (facts rendered with entity names resolved from entities map: `- 主体 谓词标签 对象/值（真值·叙事模式；有效期…）`; omit empty). Empty sections omitted.
  - Budget drop order: oldest `summary:<id>` sections first (ascending chapter order), then `characters`, then `foreshadows`, then `state-facts`; never drop `volume-plan`/`stale-note`; append `预算仍超出` to `droppedFor` if mandatory remainder exceeds budget. `totalEstimatedTokens` = sum of included sections (via `estimateTokens` from `ai/tokens`).
- `buildBookReviewContext(input): LongReviewContext`:
  - Section order: `book-meta` label `全书概要` (non-droppable; project title, premise, story contract lines), `stale-note` label `一致性提示` (`全书存在 N 个待修复章节，…` when any canon chapter stale; non-droppable), `volumes` label `分卷规划` (each volume title/order/summary + chapter order/title/planSummary list), `summary:<chapterId>` label `章节摘要：第 N 章《title》` for canon chapters with non-empty summary in narrative order, `foreshadows` label `伏笔总览` (all provided foreshadows with status/planted/due), `facts` label `事实账本概览` (facts rendering as above). Empty sections omitted.
  - Budget drop order: oldest `summary:<id>` first, then `foreshadows`, then `facts`, then `volumes` (last); never drop `book-meta`/`stale-note`; same over-budget label.
- Prompts in `ai/prompts.ts`:
  - `L2_REVIEW_PROMPT_VERSION_ID = 'volume.reviewL2.v1'`; `L3_REVIEW_PROMPT_VERSION_ID = 'book.reviewL3.v1'`; `L2_REVIEW_SYSTEM` and `L3_REVIEW_SYSTEM` (Chinese, JSON only, strict shape mirroring `LongReviewIssuePayloadSchema` with `severity` from `L1_SEVERITIES`, `category` from `L1_CATEGORIES`, `chapterOrder` integer or null, `confidence` 0..1; own `issues` array; advisories only, never `blocker`; only report problems, no praise; chapterOrder must be null or an in-scope canon chapter order; L2 focuses volume pacing, character arcs, subplot balance, foreshadow setup/payoff, volume-plan/anchor coverage, cross-chapter continuity; L3 focuses global logic, theme, long arcs, cross-volume contradictions, dropped/repeated threads, ending direction, originality).
  - `buildL2ReviewPrompt({ volumeTitle, volumeOrder, context }): string`; `buildL3ReviewPrompt({ bookTitle, context }): string` — render included sections as `## ${label}\n${content}` and a `## 输出要求` block with the strict JSON rules; no full chapter prose is ever accepted as input.
- Tests: volume sections/labels/order/content (plans, summaries, characters, foreshadows, facts with entity names, stale note only when stale), budget drop order & `预算仍超出`, book sections/budget order, empty inputs, prompt includes sections and schema rules, chapterOrder rules, L2/L3 system prompts machine-check enum values and no `blocker`.

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement context builders and prompts**
- [ ] **Step 4: Run focused tests**
- [ ] **Step 5: Commit** `feat: add budgeted L2/L3 review context and prompts`

---

### Task 4: Review inbox repository, L2/L3 persistence, and dismissal

**Files:**
- Create: `packages/server/src/repositories/reviewInboxRepository.ts`
- Modify: `packages/server/src/repositories/index.ts` (barrel)
- Test: `packages/server/src/repositories/reviewInboxRepository.test.ts`

**Interfaces:**
- Exported constants: `L2_REPLACED_RESOLUTION_REASON = '已被新一轮卷级审阅替换'`, `L3_REPLACED_RESOLUTION_REASON = '已被新一轮全书审阅替换'`.
- `LongReviewIssueInput extends LongReviewIssuePayload { dedupKey: string; chapterId: string | null }`.
- `VolumeReviewScope { projectTitle; projectPremise; volume: LongReviewVolumeInfo; chapters: LongReviewChapterInfo[]; staleChapterCount: number }` (chapters in volume ordered; `summary` = active chapter summary for canon chapters else null; `stale` = consistencyStatus !== 'ok'; plan fields from `plan_items` for that chapter id or null).
- `BookReviewScope { projectTitle; premise: string|null; storyContract: { genre; tone; themes; audience; endingDirection } | null; volumes: LongReviewVolumeInfo[]; staleChapterCount: number }` (volumes ordered, chapters across volumes with plan fields/summaries; storyContract parsed from `project.story_contract_json`, null when absent/corrupt).
- `class ReviewInboxRepository { constructor(db: SqliteDatabase) }`:
  - `startLongReviewRun(input: { layer: 'L2'|'L3'; scope: 'volume'|'book'; targetId: string; model: string; promptVersionId: string }): string` — inserts `review_runs` (`revision_id=null`, `preset=null`, `status='running'`, tokens 0, `started_at=created_at=now`), returns id.
  - `completeLongReview(input: { runId; layer: 'L2'|'L3'; scope: 'volume'|'book'; targetId: string; issues: readonly LongReviewIssueInput[]; inputTokens; outputTokens }): void` — one transaction: verify run is running with matching layer/scope/targetId (`INVALID_INPUT('审阅任务状态已变化，请重新运行审阅')`); close every prior open issue of runs with the same layer + targetId as `dismissed` with `resolution_reason = L2_REPLACED_RESOLUTION_REASON` (L2) or L3 reason; insert issues (`severity, category, title, description, suggestion, anchor_quote=null, status='open', resolution_reason=null, dedup_key, target_type = chapterId ? 'chapter' : null, target_id = chapterId, timestamps now`); update run `status='done', input_tokens, output_tokens, finished_at=now, error=null` where status running.
  - `failLongReviewRun(input: { runId; status?: 'error'|'cancelled'; error: string; inputTokens; outputTokens }): void` — update running run set status (default error), error, tokens, finished_at=now.
  - `listDismissedKeys(layer: 'L2'|'L3', targetId: string): string[]` — dedup keys of author-dismissed issues for runs of that layer/target, excluding rows whose `resolution_reason` equals that layer's replacement reason (mirror L1 JS-filter approach; null reasons kept).
  - `getIssue(issueId: string): { id; layer: ReviewIssueLayer; severity: ReviewIssueSeverity; status: ReviewIssueStatus } | null` — join run for layer.
  - `dismissIssue(issueId: string, reason: string): void` — update issue status `dismissed`, `resolution_reason=reason`, `updated_at=now`.
  - `getInbox(): ReviewInboxView`:
    - issues: all `review_issues` joined `review_runs` for layers L0–L3 with left join `consistency_exceptions`; resolve chapterId/title and volumeId/title (issue target chapter when `target_type='chapter'`; chapter-scope runs use `run.target_id`; volume-scope runs set volume; for a chapter target resolve its volume; L3 no implicit chapter); order open first, severity rank `blocker>high>medium>low>info`, newest first (`created_at desc, rowid desc`). `description`/`suggestion` coalesce to `''`, `dedupKey` coalesce `''`.
    - runs: L2/L3 runs newest first with `scope`, `targetId`, `targetTitle` (volume title for L2, project title for L3), layer/status/model/promptVersionId/tokens/createdAt/finishedAt.
    - volumes: all `volumes` ordered by order with `canonChapterCount` (chapters with status `canon` in that volume).
    - `staleChapterCount`: chapters with `consistency_status IN ('stale','repairing')`.
  - `getVolumeReviewScope(volumeId): VolumeReviewScope | null` and `getBookReviewScope(): BookReviewScope` (real SQL over volumes/chapters/summaries/plan_items/project).
- Tests real SQLite v7: start/complete/fail/status guard/tokens; replacement dismissal closes prior open only; dismissed keys exclude replacement reasons and include author dismissed; inbox mapping for L0/L1/L2/L3 (chapter/volume titles, target mapping, ordering, exception fields); dismiss; volume/book scopes (summaries only canon, stale flags, plan fields, storyContract parse/null).

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement repository**
- [ ] **Step 4: Run focused tests + typecheck/lint**
- [ ] **Step 5: Commit** `feat: add review inbox repository and L2/L3 persistence`

---

### Task 5: LongReviewService and long-review jobs

**Files:**
- Create: `packages/server/src/services/longReviewService.ts`, `packages/server/src/services/longReviewJobService.ts`
- Test: `packages/server/src/services/longReviewService.test.ts`, `packages/server/src/services/longReviewJobService.test.ts`

**Interfaces:**
- `LongReviewService` deps `{ projectId: string; chapters: ChapterRepository; blueprints: BlueprintRepository; consistency: ConsistencyRepository; inbox: ReviewInboxRepository }` (constructor may accept optional `styleProfiles` unused).
  - `assertVolumeReviewable(volumeId): void` — scope null → `NOT_FOUND('卷不存在')`; no canon chapter in scope → `INVALID_INPUT('本卷尚无已定稿章节，无法进行卷级审阅')`; blueprint null → `BLUEPRINT_NOT_READY('尚未生成故事蓝图')`, not approved → `BLUEPRINT_NOT_READY('蓝图尚未批准')`.
  - `assertBookReviewable(): void` — no canon chapter anywhere → `INVALID_INPUT('尚无已定稿章节，无法进行全书审阅')`; same blueprint checks.
  - `async runVolume(input: { volumeId; provider; model; signal?; onUsage? }): Promise<ReviewInboxView>` — gather scope; `lastOrder` = max order of canon chapters in volume; `slice = consistency.stateSlice(lastOrder, null)`; facts = `[...slice.worldFacts, ...slice.claims]` mapped to `LongReviewFactInfo`; foreshadows = `slice.foreshadows` mapped; entities = approved blueprint entities (`type`, `name`, `summary`) mapped; build `VolumeReviewContextInput` → `buildVolumeReviewContext`; start L2 run (scope volume, target volumeId, prompt version `L2_REVIEW_PROMPT_VERSION_ID`, model); call `generateStructured({schema: L2ReviewSchema, system: L2_REVIEW_SYSTEM, prompt: buildL2ReviewPrompt(...), label: '卷级审阅', maxTokens: 4000, ...})`; accumulate input/output across callbacks and forward `onUsage`; abort check before persistence (`AI_CANCELLED`); map issues: `chapterId` = canon chapter in scope with `order === chapterOrder` (else null); `dedupKey = l2:${volumeId}:${category}:${normalizedTitle}` (trim/collapse/lowercase); skip keys in `inbox.listDismissedKeys('L2', volumeId)`; dedupe within response keeping first; `completeLongReview`; return `getInbox()`. Failure marks run cancelled/error keeping tokens and rethrows.
  - `async runBook(input: { provider; model; signal?; onUsage? }): Promise<ReviewInboxView>` — analogous with `getBookReviewScope()`, `lastOrder` max canon order across volumes, stateSlice(lastOrder,null), `buildBookReviewContext`, L3 run scope book targetId `projectId`, system `L3_REVIEW_SYSTEM`, schema `L3ReviewSchema`, prompt `buildL3ReviewPrompt`, label `全书审阅`, maxTokens 4000, dedup `l3:${projectId}:${category}:${normalizedTitle}`, dismissed keys `('L3', projectId)`, chapterId lookup across all canon chapters in scope.
  - `getInbox(): ReviewInboxView` delegates.
  - `dismissIssue(issueId, reason): ReviewInboxView` — trimmed reason empty → `INVALID_INPUT('驳回理由不能为空')`; unknown `NOT_FOUND('问题不存在')`; not open `INVALID_INPUT('只能驳回未处理的问题')`; L0 blocker → `INVALID_INPUT('L0 硬冲突不能驳回，请修复或标为例外')`; repo dismiss; return inbox.
- `LongReviewJobService` deps `{ projectId; reviews: LongReviewService; jobs: JobRunner; usage: UsageRepository; resolveAi }`:
  - `startVolumeReview(input: { volumeId: string }): JobRecord` — validate via `reviews.assertVolumeReviewable` before queue; `jobs.start('review', { volumeId }, handler, { targetType: 'volume', targetId: volumeId })`; handler progress 0.05/0.15; resolveAi; `reviews.runVolume` with onUsage recording ledger feature `review_l2` attributed to projectId + progress 0.85; progress 0.95; runId = newest inbox run matching layer L2, scope volume, targetId volumeId, status done (error `INTERNAL('审阅结果未保存')` if missing); return `{ volumeId, runId }`.
  - `startBookReview(): JobRecord` — validate `assertBookReviewable`; job input `{}`; targetType `project`, targetId projectId; feature `review_l3`; output `{ runId }`.
  - Record usage with inputTokens/outputTokens and optional cachedTokens (like existing job services).
- Tests real SQLite v7 + FakeAiProvider: validation errors before job creation; volume run maps chapterOrder to chapter id, prompt includes summaries/plans/facts/characters/foreshadows/stale note; re-run closes prior open with L2 replacement reason and skips author-dismissed key; dismissed issues list; repair usage accumulation (bad output then valid) recorded on run; failure/cancel marks run error/cancelled; book run analogous; job services create review jobs with correct type/target/output and ledger features review_l2/review_l3 project-scoped; volume with no canon rejects; missing blueprint rejects; L2/L3 never write facts/change canon.

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement services**
- [ ] **Step 4: Run focused tests + full server suite + typecheck/lint**
- [ ] **Step 5: Commit** `feat: add volume and book review services and jobs`

---

### Task 6: Export snapshot service and exports ledger

**Files:**
- Create: `packages/server/src/repositories/exportRecordRepository.ts`, `packages/server/src/repositories/exportRepository.ts`, `packages/server/src/services/exportService.ts`
- Modify: `packages/server/src/repositories/index.ts` (barrel)
- Test: `packages/server/src/repositories/exportRecordRepository.test.ts`, `packages/server/src/repositories/exportRepository.test.ts`, `packages/server/src/services/exportService.test.ts`

**Interfaces:**
- `ExportRecordRepository { constructor(library: SqliteDatabase) }`: `record(input: { projectId; format; path; status; error?: string|null }): ExportRecordView`; `list(projectId?: string): ExportRecordView[]` (newest first).
- `ExportRepository { constructor(db: SqliteDatabase) }`: `collectSnapshot(): ExportSnapshotData` with:
  - `project: { id; title; genre: string|null; premise: string|null; targetLength: number|null }`
  - `volumes: { id; title; order; summary: string|null }[]` (ordered)
  - `planItems: { id; parentId: string|null; level; order; title; summary: string|null; beats: string[]; status }[]` (ordered)
  - `entities: { id; type; name; aliases: string[]; summary: string; status }[]`; `bibleEntries: { id; entityId: string|null; kind; title: string; content: string; status }[]`; `anchors: { id; title; description: string; type; hardness; status; approvedAt: string|null }[]`
  - `chapters: { id; order; title; volumeId: string|null; volumeTitle: string|null; wordCount: number; summary: string|null; content: string }[]` — canon chapters only, ordered by order, content from current canon revision; summary from active chapter summary (null when absent)
  - `facts: { id; subjectId; predicate; objectId; value: string|null; truthStatus; narrativeMode; validFromTick; validToTick; assertedInChapterId; revealedInOrder; sourceQuote }[]` — active facts only, ordered by revealed_in_order/rowid
  - `foreshadows: { id; title; description; status; plantedChapterId; resolvedChapterId; dueByChapterId; setupQuote; payoffQuote }[]` all foreshadows ordered created_at/rowid
  - `summaries: { chapterId; order; title; content; version }[]` — active chapter summaries ordered by chapter order.
- `ExportService` deps `{ projectId: string; projectFolder: string; exports: ExportRecordRepository; repository: ExportRepository; impact: ImpactRepository }`:
  - `async exportSnapshot(input: { format: ExportFormat }): Promise<ExportResultView>`:
    - Only `markdown` or `json` supported; others → `AppError('INVALID_INPUT', '只支持导出 Markdown 或 JSON 快照')`.
    - Gate: `impact.getOverview().impactItems` contains any `status==='pending' && severity==='blocker'` → `AppError('INVALID_INPUT', '存在未解决的高严重度一致性影响项，暂不能导出')`.
    - Collect snapshot; no canon chapters → `AppError('INVALID_INPUT', '没有可导出的已定稿章节')`.
    - `exportId = newId()`, dir = `join(projectFolder, 'exports', exportId)`, `exportedAt = nowIso()`.
    - Filenames: `manuscript/${String(order).padStart(3,'0')}-${safeTitle}.md`; `safeTitle` = title with `[\\/:*?"<>|\u0000-\u001f]` replaced `_`, trimmed, trailing dots/spaces removed, fallback `chapter-${order}`, truncated to 60 chars.
    - `markdown` writes: manuscript files (content exactly canon revision content, no modification) + `manifest.json` (`{schemaVersion:1, projectId, title, format, exportedAt, chapters:[{order,title,file,wordCount}], files:[...relative paths sorted]}`).
    - `json` writes: `bible.json` (`{entities, bibleEntries, anchors}`), `plan.json` (`{volumes, planItems}`), `facts.jsonl` (one JSON object per active fact line + trailing newline), `foreshadows.json` (`{foreshadows}`), `summaries.json` (`{summaries}`), `manifest.json` (`format:'json'`, `files` list).
    - JSON pretty-printed with 2 spaces; write inside one directory; on success `exports.record({projectId, format, path: dir, status:'done', error:null})`; return `{id, format, path: dir, status:'done', createdAt}`.
    - On any fs/write error: best-effort `rm(dir, {recursive:true, force:true})`, record `exports.record({..., status:'error', error: message})`, throw `AppError('INTERNAL', '导出失败，请稍后重试')`.
- Tests: markdown/json file layout and exact contents (canon body matched, draft chapter excluded, superseded canon excluded, active facts only, manifest/files sorted); filename sanitization (slash/colon/control/empty title, ordering/padding); gate pending blocker vs pending high allowed vs applied blocker allowed; no canon error; unsupported format error; exports rows done + project isolation; error path (make `<folder>/exports` a file) records error row and throws typed, leaves no partial directory.

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement repositories and service**
- [ ] **Step 4: Run focused tests + full server suite + typecheck/lint**
- [ ] **Step 5: Commit** `feat: add canon export snapshots and exports ledger`

---

### Task 7: Orphan job cleanup on project runtime build

**Files:**
- Modify: `packages/server/src/jobs/jobRepository.ts`, `packages/server/src/jobs/jobRunner.ts`, `packages/server/src/ipc/handlers.ts`
- Test: `packages/server/src/jobs/jobRepository.test.ts` (or existing `jobRunner.test.ts`), `packages/server/src/ipc/handlers.test.ts`

**Interfaces:**
- `ORPHANED_JOB_ERROR = '应用重启，任务已中断'` exported from `jobRepository.ts`.
- `JobRepository.failOrphaned(now: string): number` — update `jobs` set `status='error', error=ORPHANED_JOB_ERROR, finished_at=now` where `status IN ('queued','running','paused')`; return changes. `JobRunner.failOrphaned(): number` delegates.
- `handlers.ts` `getRuntime`: after `const jobs = new JobRunner(active.db)`, call `jobs.failOrphaned()` (runtime is built only when no live job exists in this process; persist orphans from a prior process are not live). Keep `recoverInterruptedAnalyses()` behavior and R17/R18 gating unchanged.
- Tests: repository marks only queued/running/paused (leaves done/error/cancelled, preserves other fields); handlers runtime build converts persisted orphan rows to `error` with the exact message and `finishedAt`; update the existing R18 orphan test (currently expects the row to keep its queued/running status) to expect `error` + `ORPHANED_JOB_ERROR`, still no blocking of open/close/delete; live jobs in this process are never touched.

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement cleanup and test updates**
- [ ] **Step 4: Run focused tests + full server suite + typecheck/lint**
- [ ] **Step 5: Commit** `feat: clean up orphaned jobs on runtime build`

---

### Task 8: M6 IPC channels, typed client, and mocks

**Files:**
- Modify: `packages/core/src/ipc.ts`, `packages/core/src/ipc.test.ts`
- Modify: `packages/server/src/ipc/handlers.ts`, `packages/server/src/ipc/handlers.test.ts`, `apps/desktop/src/main/index.ts` (pass `exportRecords`)
- Modify: `packages/ui/src/lib/api.ts`, `packages/ui/src/lib/api.test.ts`, `packages/ui/src/test/mockApi.ts`
- Test: full workspace

**Interfaces:**
- 7 new channels (44 → 51):
  - `style:get` `void` → `StyleProfileView | null`
  - `style:save` `StyleProfileInput` → `StyleProfileView`
  - `reviews:inbox` `void` → `ReviewInboxView`
  - `reviews:runVolume` `{volumeId}` → `JobRecord`
  - `reviews:runBook` `void` → `JobRecord`
  - `reviews:inboxDismiss` `{issueId, reason}` → `ReviewInboxView`
  - `exports:snapshot` `{format: ExportFormat}` → `ExportResultView`
- Core channel keys: `styleGet`, `styleSave`, `reviewsInbox`, `reviewsRunVolume`, `reviewsRunBook`, `reviewsInboxDismiss`, `exportsSnapshot`; update `EXPECTED_CHANNELS`, count 51, namespace regex (`style|exports`); strict input schemas: `StyleProfileInputSchema`; `{volumeId: min1}`; `{issueId: min1, reason: z.string().max(1000)}` (no trim/min so service `驳回理由不能为空` surfaces); `{format: z.enum(EXPORT_FORMATS)}` (service rejects unsupported formats with typed message). Output schemas: nullable `StyleProfileViewSchema`, `StyleProfileViewSchema`, `ReviewInboxViewSchema`, `JobRecordSchema`, `ExportResultViewSchema`.
- `IpcHandlerDeps` gains `exportRecords: ExportRecordRepository` (construct with `libraryDb` in `apps/desktop/src/main/index.ts`; update handlers test fixture).
- Runtime additions: `styleProfiles = new StyleProfileRepository(active.db)`, `inbox = new ReviewInboxRepository(active.db)`, `longReviews = new LongReviewService({ projectId, chapters, blueprints: repo, consistency, inbox })`, `longReviewJobs = new LongReviewJobService({ projectId, reviews: longReviews, jobs, usage: deps.usage, resolveAi: () => deps.aiSettings.resolve() })`, `exportRecords` from deps, `exportsService = new ExportService({ projectId, projectFolder: active.summary.folderPath, exports: deps.exportRecords, repository: new ExportRepository(active.db), impact })`; pass `styleProfiles` to `ChapterContextService` and `ChapterReviewService`; `jobs.failOrphaned()` per Task 7.
- Handlers: style:get/save → `runtime.styleProfiles`; reviews:inbox → `longReviews.getInbox`; reviews:runVolume → `longReviewJobs.startVolumeReview`; reviews:runBook → `longReviewJobs.startBookReview`; reviews:inboxDismiss → `longReviews.dismissIssue`; exports:snapshot → `exportsService.exportSnapshot`.
- `UiApi`: `style: { get(), save(input) }`; `reviews: { dismiss, exception, revokeException, inbox(), runVolume(input), runBook(), inboxDismiss(input) }`; `exports: { snapshot(input) }`.
- `mockApi`: factories `makeStyleProfileView`, `makeProjectReviewIssueView`, `makeProjectReviewRunView`, `makeReviewInboxView`, `makeExportResultView`; overrides/defaults for 7 methods (`style.get` null, `style.save` echo view, inbox empty with empty volumes/runs/stale 0, runVolume/runBook jobs type `review`, inboxDismiss returns empty inbox, exports.snapshot returns result).
- Tests: 51 channel alignment; strict input rejection for every new channel; handler tests with real DB/temp project folder covering style get/save, inbox, long-review job start, inbox dismiss rules (empty reason, non-open, L0 blocker message), export snapshot success/gate; UI INVOCATIONS for 7 methods; mocks type-complete.

- [ ] **Step 1: Write failing contract/client/handler tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement contract, runtime, handlers, client, mocks, main wiring**
- [ ] **Step 4: Run full workspace**
- [ ] **Step 5: Commit** `feat: expose M6 style, review inbox, and export IPC`

---

### Task 9: Review inbox page and studio entry

**Files:**
- Create: `packages/ui/src/pages/ReviewInboxPage.tsx`
- Modify: `packages/ui/src/pages/StudioPage.tsx`, `packages/ui/src/App.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/ReviewInboxPage.test.tsx`, `packages/ui/src/pages/StudioPage.test.tsx`, `packages/ui/src/App.test.tsx`

**Interfaces / behavior:**
- `AppView` adds `'reviews'`; `StudioPageProps` adds optional `onReviews?: () => void`; rail item `审阅` shown only when provided; App passes it and renders `ReviewInboxPage` with `api`, `onBack` (studio), `onOpenChapter`.
- `ReviewInboxPage`:
  - Loads `api.reviews.inbox()` on mount/retry; loading/error+retry/ready states; header `审阅收件箱` + `返回工作室`.
  - Stale banner when `staleChapterCount > 0`: `存在待修复章节，卷级/全书审阅可能基于未修复内容。`
  - Long-review controls: volume list (`第 N 卷 · title`, canon chapter count) each with button `卷级审阅` (disabled while a long-review job is starting/running or `canonChapterCount === 0`), plus `全书审阅` button. Starting job uses `useJob` (single active job state); disables run buttons while queued/running; on `done` reload inbox once; job `error` shows `job.error` (fallback message), `cancelled` note, poll error alert + `重新查询状态`, start errors typed alert. Show `最近长线审阅` list of `runs` (layer/scope/targetTitle/status/model/tokens/createdAt).
  - Filters (client-side): layer (`全部`/`L0`/`L1`/`L2`/`L3`), status (`待处理`/`全部`), severity (`全部`/`blocker`/`high`/`medium`/`low`/`info`).
  - Issue cards: layer badge, severity/category labels, chapter (`第 N 章 · title`) or volume (`第 N 卷 · title`) label, status, title, description, suggestion, anchorQuote, resolutionReason. Open non-L0-blocker issues expose inline `驳回` form (reason; blank blocked locally; `api.reviews.inboxDismiss({issueId, reason})`, adopt returned inbox, errors alert keep usable). Open L0 blockers have no dismiss control and show `L0 硬冲突请在章级审阅面板处理（驳回或标为例外）。` `打开章节` button when `chapterId !== null` → `onOpenChapter`.
  - Empty states (`暂无审阅问题。` / `还没有卷级或全书审阅记录。`), Chinese copy, CSS with existing tokens.
- Tests: renders inbox issues/volumes/runs/filters; stale banner; dismiss flow payload/adopt/blank/error; L0 blocker no dismiss; runVolume/runBook job polling done reload; job/poll/start errors; open chapter/back; StudioPage rail entry calls onReviews; App navigation; existing Studio/App tests adapted only for optional wiring.

- [ ] **Step 1: Write failing UI tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement page, routing, studio entry, styles**
- [ ] **Step 4: Run full UI suite**
- [ ] **Step 5: Commit** `feat: add review inbox page and studio entry`

---

### Task 10: Style profile page and consistency-page export controls

**Files:**
- Create: `packages/ui/src/pages/StyleProfilePage.tsx`
- Modify: `packages/ui/src/pages/ConsistencyPage.tsx`, `packages/ui/src/App.tsx`, `packages/ui/src/pages/StudioPage.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/StyleProfilePage.test.tsx`, `packages/ui/src/pages/ConsistencyPage.test.tsx`, `packages/ui/src/App.test.tsx`, `packages/ui/src/pages/StudioPage.test.tsx`

**Interfaces / behavior:**
- `AppView` adds `'style'`; `StudioPageProps` adds optional `onStyle?: () => void`; rail item `文风` shown only when provided; App passes it and renders `StyleProfilePage` with `api`, `onBack` (studio).
- `StyleProfilePage`:
  - Loads `api.style.get()`; loading/error+retry; null profile → defaults (`name: '默认文风'`, other text fields `''`, bannedPhrases `[]`, sampleText `''`).
  - Form labels Chinese: `名称`, `视角`, `时态`, `叙述距离`, `语气`, `句长节奏`, `用词偏好`, `对话风格`, `禁用表达（每行一条）`, `风格样章`; banned phrases textarea splits on newlines, trims, drops empties.
  - Save: name trim required (`请填写文风名称` inline hint, no call); calls `api.style.save({...})` with exact payload; success shows `已保存` status and adopts returned view; errors alert `保存失败` keep inputs; button disabled while saving. Existing profile values prefilled.
- `ConsistencyPage` export section:
  - Shows `导出` heading and buttons `导出 Markdown`, `导出 JSON`.
  - Pending blocker impact items (`impactItems.some(i => i.status==='pending' && i.severity==='blocker')`) disable both buttons and show `存在未处理的高严重度影响项，暂不能导出。`
  - Click calls `api.exports.snapshot({format:'markdown'|'json'})`; disabled while exporting; success shows `已导出：${path}` and format; error alert `导出失败` with message; other overview behavior unchanged.
- Tests: StyleProfilePage load/save payload/prefill/validation/error/save-state; ConsistencyPage export disabled by pending blocker, enabled otherwise, calls API, success path shown, error alert; existing ConsistencyPage tests updated for new export default; App/Studio rail wiring; existing tests green.

- [ ] **Step 1: Write failing UI tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement pages, controls, routing, styles**
- [ ] **Step 4: Run full UI suite**
- [ ] **Step 5: Commit** `feat: add style profile page and export controls`

---

### Task 11: End-to-end M6 flow, docs, and closeout

**Files:**
- Create: `packages/server/src/integration/m6Flow.test.ts`
- Modify: `README.md`, `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-15-novel-studio-m6-closeout.md`
- Test: full gates

**Interfaces:**
- Integration fixture follows `m5Flow.test.ts`: temp workspace, real `library.db` (v2) + `project.db` (v7), `ProjectRegistry`, repositories/services (`StyleProfileRepository`, `ReviewInboxRepository`, `LongReviewService`, `LongReviewJobService`, `ExportRecordRepository`, `ExportRepository`, `ExportService`, `ChapterRepository`, `ConsistencyRepository`, `ImpactRepository`, `ChapterService`, `ChapterAnalysisService`, `ChapterContextService`, `ImpactService`, `JobRunner`, `UsageRepository`), FakeAiProvider via resolveAi; approved blueprint with 2 volumes / 4 chapters; bounded polling (5s/5ms), cleanup finally.
- Scenarios:
  1. **Style:** save project style profile via repo; `context.preview(chapterId)` includes `style` section with fields/banned/sample; run L1 review job (FakeAiProvider) and assert its prompt includes the style profile section; absent profile case unchanged.
  2. **L2/L3 advisory review:** build/canon 3 chapters across 2 volumes with summaries and facts/foreshadows; `longReviewJobs.startVolumeReview` for volume 1 → job done, output runId, `review_l2` ledger row, inbox shows L2 issue with mapped chapter/volume; dismiss issue via service; re-run volume with same Fake output → dismissed dedup key not recreated, prior open replaced; `startBookReview` → L3 run + `review_l3` usage + inbox issue; both runs store prompt_version_id/tokens; L2/L3 issues never create facts/change sets/impacts and do not block export-eligible state.
  3. **Export:** with a pending blocker impact item (seed via M5 revision/impact flow or direct repo) export rejects `存在未解决的高严重度一致性影响项，暂不能导出`; resolve it; export markdown and json into project folder; assert files/manifest/content canon-only (draft chapter excluded), library exports rows done; `bad` format (docx) rejected typed.
  4. **Orphans:** covered by handlers tests; optionally assert a seeded queued job becomes error on runtime build if fixture uses handlers.
- Docs: README M6 scope/limits/manual smoke/deferred list (M7+: manuscript/folder import, DOCX/ePub/PDF, story doctor/fact_corrections, Bible/plan/anchor impact, rollback UI, eval harness, batch inbox/export cancel, currency budgets, L1 review context budget, auto L2 triggers, etc.); `docs/02-data-model.md` M6 implementation notes (project v7 `style_profiles`, library v2 `exports`, L2/L3 run/issue storage + dedup/replacement reasons, inbox mapping, export snapshot layout/formats, orphan job cleanup, style profile context section/L1); closeout mirroring M5 with actual gates/results and manual-smoke note (no Electron smoke; no real provider/key).
- Steps: failing integration test → fixture/docs → full gates (`npm test`, `npm run typecheck`, `npm run lint`, `npm run build`) → commit `test: add M6 long-form review and export flow`.

---

## Self-Review

- **Spec coverage:** L2/L3 review (§9.1, §9.7, §13.6), review inbox and dismissal (§9.3, UI §5.8), style profile and AI-flavor/banned phrases (§13.4–13.6), generation/L1 context (§8.2, §9.5), export snapshots + blocker export gate + exports ledger (§6.9, §8.2.1, data-model §9.1, §2.4), orphan job cleanup (user-guide §13.1/§15). Explicitly deferred and documented: import, DOCX/ePub/PDF, story doctor/fact_corrections, Bible/plan/anchor impact, rollback UI, eval harness, batch inbox actions, currency budgets, auto L2 triggers, L1 review context budget.
- **Type consistency:** Task 1 defines every view/schema consumed by Tasks 2–11 (`StyleProfileView/Input`, `LongReviewIssuePayload`/`L2Review`/`L3Review`, `ProjectReviewIssueView`/`ProjectReviewRunView`/`ReviewInboxView`, `ExportResultView`/`ExportRecordView`); Task 3 `LongReviewContext` consumed by Task 5 prompts; Task 4 scopes consumed by Task 5; Task 6 `ExportResultView` consumed by Task 8/10; Task 7 `ORPHANED_JOB_ERROR` consumed by Task 8/docs.
- **Review Focus mapping:** advisory-only Task 4/5/8/11; bounded context Task 3/5/11; style fidelity Task 2/8/10/11; export honesty Task 6/8/10/11; reopen hygiene Task 7/11.
- **Proportion:** task-level interfaces, rules, copy, and error messages are pinned; implementation bodies are left to the implementer.
