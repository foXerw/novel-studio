# Novel Studio M3 — Consistency Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a chapter draft is generated, extract structured facts/events/knowledge/foreshadows, run deterministic L0 hard checks against the prior canon state, and let only high-confidence facts enter Canon atomically; the next chapter's context uses the resulting state slice.

**Architecture:** M3 adds project schema v3 (`facts`, `fact_reveals`, `knowledge`, `events`, `foreshadows`, `foreshadow_links`, `extraction_runs`, `fact_candidates`, `review_runs`, `review_issues`) and revision analysis state. A structured extraction pass runs after chapter generation, validates quotes/entity ids, stores candidates, runs a pure L0 rule engine, and marks the revision `ready`. Canon commit requires a ready analysis with no blocker L0 issue and applies high-confidence candidates in the same transaction as revision/summary/ledger promotion. Context assembly gains a state-slice service: world facts, claims/beliefs, character knowledge, and open foreshadows, all filtered by narrative order and story tick.

**Tech Stack:** Existing M1/M2 stack. No new dependencies; structured AI output through the shared `generateStructured` runner; SQLite/Drizzle; React 19; Vitest.

**Spec:** `docs/01-design.md` §6.3–6.4, §7.1–7.10, §8.2, §9.1, §14–15; `docs/02-data-model.md` §4.3–4.6, §5.1, §8.1; `docs/03-ui-design.md` §5.5–5.6; `docs/04-user-guide.md` §7.2, §8, §11.1.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind.
- Drafts are never Canon. Only `facts`/`events`/`knowledge`/`foreshadows` that are accepted at Canon commit enter the ledger; pending candidates never enter state slices or L0 hard checks.
- Every extracted item carries a verbatim `quote` (≤300 chars) and confidence 0..1. Quotes must appear verbatim in the revision content; unknown entity ids are dropped. One structured repair retry; no half-persisted extraction.
- High-confidence threshold is `0.8` (inclusive). High-confidence candidates are used by L0 and applied at commit; lower-confidence candidates stay `pending` and do not block commit.
- L0 is deterministic: no AI calls and no semantic judgments. M3 hard rules are: contradictory active facts, ability use without acquisition, item use without ownership, dead character acting, timeline inversion/out-of-chapter event time, and foreshadow payoff without a plant. Pending/low-confidence items and semantic/anchor-beat issues are not L0 blockers.
- Canon commit remains one transaction: analysis must be `ready`, no open blocker L0 issue for this revision, content non-empty, summary present; then revision/summary/chapter/ledger/audit and accepted facts are written together. Low-confidence candidates remain pending.
- State slice uses only active facts revealed at `order <= N`, valid at the chapter's story tick, with the latest `fact_reveals` truth/mode; knowledge learned at `order <= N`; open foreshadows planted at `order <= N`.
- Project migration is forward-only v2→v3; existing M2 data must survive. Newer schemas still refuse with `SCHEMA_TOO_NEW`.
- M3 does not implement fact overrides/corrections, review inbox actions, L1/L2/L3, impact analysis, canon revision, or candidate accept/reject UI. Pending counts and L0 issues are visible; candidate resolution is M4. No entity merging/new-entity extraction; extraction references known entities only.
- R17/R18 and M2 draft/canon behavior remain binding.

## Review Focus

1. **Draft leakage into ledger:** before commit, high-confidence candidates may drive L0 but must not appear in state slices or context; after commit, low-confidence candidates must still be absent. Tested in the repository/state-slice, context, and integration tasks.
2. **Commit atomicity under analysis:** a commit with analysis not ready, a blocker, empty content, or missing summary must write nothing (revision/summary/chapter/ledger/audit/facts unchanged). Tested in the commit task.
3. **Quote/entity validation:** hallucinated quotes or unknown ids are dropped, not persisted as facts; a malformed extraction gets one repair retry and never leaves a half-written analysis. Tested in extraction/analysis tasks.
4. **Triple time:** a fact revealed later, invalid at the chapter's story tick, or `claim`/dream must not enter the world-state bucket; knowledge learned later must not enter the character's slice. Tested in state-slice and context tasks.
5. **L0 false positives/negatives:** pending low-confidence items never block; exact-time uncertainty does not produce a hard blocker; a real ability/item/dead/location/timeline/foreshadow conflict does. Tested in the L0 task.

---

### Task 1: Schema v3 and consistency domain types

**Files:**
- Create: `packages/server/src/db/migrations/project/003_consistency.sql`
- Modify: `packages/server/src/db/projectMigrations.ts`, `packages/server/src/db/projectSchema.ts`
- Modify: `packages/core/src/enums.ts`, `types.ts`, `schemas.ts`, `index.ts`
- Modify: `packages/server/src/repositories/chapterRepository.ts` (map the two new revision columns)
- Modify: affected UI test fixtures if the required `ChapterRevisionView` fields surface type errors (no production UI changes)
- Test: `packages/server/src/db/projectMigrations.test.ts`, `packages/core/src/schemas.test.ts`

**Interfaces:**
- Produces enums `ANALYSIS_STATUSES`, `FACT_PREDICATES`, `NARRATIVE_MODES`, `TRUTH_STATUSES`, `KNOWLEDGE_STATUSES`, `FORESHADOW_ACTIONS`, `L0_CATEGORIES`, `L0_SEVERITIES`; types `AnalysisStatus`, `FactPredicate`, `NarrativeMode`, `TruthStatus`, `KnowledgeStatus`, `ForeshadowAction`, `L0Category`, `L0Severity`, `ExtractedFact`, `ExtractedEvent`, `ExtractedKnowledge`, `ExtractedForeshadow`, `ChapterTime`, `ChapterExtraction`, `ExtractionCandidate`, `L0Issue`, `ChapterAnalysisView`.
- `ChapterRevisionView` gains `analysisStatus: AnalysisStatus` and `analysisError: string | null`; `ChapterRevisionViewSchema` updated.
- `ChapterExtractionSchema` (strict, with the fields below), `ExtractionCandidateSchema` (discriminated union on `kind`: `fact`/`event`/`knowledge`/`foreshadow`), `L0IssueSchema`, `ChapterAnalysisViewSchema`.
- Migration v3 tables: `facts`, `fact_reveals`, `knowledge`, `events`, `foreshadows`, `foreshadow_links`, `extraction_runs`, `fact_candidates`, `review_runs`, `review_issues`; `ALTER TABLE chapter_revisions ADD COLUMN analysis_status ... DEFAULT 'none' CHECK(...)`, `ADD COLUMN analysis_error TEXT`.
- `facts`: data-model §4.4 columns. `fact_reveals`: §4.4. `knowledge`: §4.4. `events`: §4.4. `foreshadows`/`foreshadow_links`: §4.3. `extraction_runs`/`fact_candidates`: §4.7. `review_runs`/`review_issues`: §4.6 with a `layer` CHECK including L0. `fact_candidates` additionally has `kind TEXT NOT NULL CHECK(kind IN ('fact','event','knowledge','foreshadow'))`.
- `ChapterExtractionSchema`: facts `{subjectId, predicate, objectId: string|null, value: string|null, validFromTick: number|null, validToTick: number|null, timePrecision: 'exact'|'approx'|'unknown', narrativeMode, truthStatus, quote, confidence}`; events `{title, description, participantIds: string[], locationId: string|null, storyTick: number|null, narrativeMode, truthStatus, quote, confidence}`; knowledge `{characterId, targetType: 'entity'|'secret'|'other', targetId: string|null, propositionText: string|null, learnedAtTick: number|null, status, quote, confidence}`; foreshadows `{action, title, description, relatedEntityIds: string[], dueByChapterOrder: number|null, quote, confidence}`; chapterTime `{label: string|null, startTick: number|null, endTick: number|null}`. Every quote is `.min(1).max(300)`, confidence 0..1.
- `ChapterAnalysisView`: `{ chapterId, revisionId, status, extractionRunId: string|null, candidates: { total, pending, accepted, rejected }, issues: L0Issue[], chapterTime: ChapterTime|null }`.
- `L0Issue`: `{ severity, category, title, description, suggestion, anchorQuote: string|null, dedupKey, targetType: 'fact'|'event'|'knowledge'|'foreshadow'|'chapter', targetId: string|null }`.

- [ ] **Step 1: Write failing migration/schema tests**

Add a v3 migration test asserting the ten tables, `chapter_revisions.analysis_status='none'` default, v2→v3 data preservation, and that `ChapterExtractionSchema` accepts a valid extraction and rejects a 301-char quote/empty quote.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/db/projectMigrations.test.ts && npm test -w @novel-studio/core -- src/schemas.test.ts`
Expected: FAIL — v3 tables/columns and exports do not exist.

- [ ] **Step 3: Implement migration, Drizzle tables, types, schemas**

Append migration 3. Keep old rows; use `ALTER TABLE` for revision analysis columns. Add indexes from the data model. Export the new core surface. Do not add `fact_dependencies`, overrides, corrections, or candidate UI types.

- [ ] **Step 4: Run tests**

Run: `npm test -w @novel-studio/server -- src/db/projectMigrations.test.ts && npm test -w @novel-studio/core`
Expected: PASS; existing 425 tests remain green.

- [ ] **Step 5: Commit**

```bash
git add packages/core packages/server/src/db
git commit -m "feat: add M3 consistency schema and extraction types"
```

---

### Task 2: Consistency repository and state slice queries

**Files:**
- Create: `packages/server/src/repositories/consistencyRepository.ts`, `packages/server/src/services/stateSlice.ts`
- Modify: `packages/server/src/repositories/index.ts`
- Test: `packages/server/src/repositories/consistencyRepository.test.ts`, `packages/server/src/services/stateSlice.test.ts`

**Interfaces:**
- Produces `class ConsistencyRepository { constructor(sqlite: SqliteDatabase); startExtractionRun(input: {chapterId, revisionId, model, promptVersionId}): string; saveCandidates(runId, chapterId, revisionId, candidates: ExtractionCandidate[]): void; completeExtractionRun(runId, stats: {chapterTime: ChapterTime; total: number; pending: number; accepted: number; rejected: number}): void; failExtractionRun(runId, error: string): void; setAnalysisStatus(chapterId, revisionId, status: AnalysisStatus, error?: string|null): void; getAnalysis(chapterId): ChapterAnalysisView | null; saveL0Run(chapterId, revisionId, issues: L0Issue[]): string; listOpenBlockers(chapterId, revisionId): L0Issue[]; listCandidates(chapterId, revisionId): CandidateRow[]; stateSlice(chapterOrder: number, storyTick: number | null): StateSlice }`.
- `StateSlice`: `{ chapterOrder, storyTick, worldFacts: FactView[], claims: FactView[], knowledge: KnowledgeView[], foreshadows: ForeshadowView[] }`; each view carries the source quote/order and entity ids.
- `stateSlice` filters: facts `status='active'`, `revealed_in_order <= chapterOrder`, valid interval at `storyTick` (null = no bound), latest `fact_reveals.order <= chapterOrder` decides truth/mode; world = `true` + `reality`/`flashback`, claims = `claim`/`belief`/`unknown`; knowledge `learned_in_order <= chapterOrder` and status in `knows/suspects/false_belief`; foreshadows `status='open'` with planted chapter order <= chapterOrder.
- `saveCandidates` supersedes prior pending candidates for the same revision (status `rejected`) and inserts new `pending` rows in one transaction; `saveL0Run` creates one L0 review run and its issues, superseding prior open L0 issues for the revision.
- `ChapterAnalysisView` comes from Task 1.

- [ ] **Step 1: Write failing repository/state-slice tests**

Use real SQLite and migrations. Cover: candidate insert/supersede/pending counts; extraction run stats; analysis view counts/issues; facts with later reveal excluded; valid tick bounds; world vs claim buckets by latest reveal; knowledge learned later excluded; open foreshadow included, resolved excluded; blocker list only open blockers.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/repositories/consistencyRepository.test.ts src/services/stateSlice.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement repository and pure state-slice helper**

Use Drizzle queries and a transaction for candidate/review replacement. Keep state-slice selection logic in a pure helper for testability; the repository provides the rows. Do not write facts here.

- [ ] **Step 4: Run tests**

Run: `npm test -w @novel-studio/server -- src/repositories/consistencyRepository.test.ts src/services/stateSlice.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/repositories/consistencyRepository.ts packages/server/src/repositories/index.ts packages/server/src/services/stateSlice.ts packages/server/src/repositories/consistencyRepository.test.ts packages/server/src/services/stateSlice.test.ts
git commit -m "feat: add consistency repository and state slices"
```

---

### Task 3: Extraction prompt and service

**Files:**
- Modify: `packages/server/src/ai/prompts.ts`
- Create: `packages/server/src/services/extractionService.ts`
- Test: `packages/server/src/services/extractionService.test.ts`, prompt tests in the same file

**Interfaces:**
- Produces `EXTRACTION_SYSTEM`, `EXTRACTION_PROMPT_VERSION_ID = 'chapter.extract.v1'`, `buildExtractionPrompt({ chapterTitle, content, entities, anchors, chapterOrder }): string`.
- `class ExtractionService { constructor(deps: { blueprints: BlueprintRepository }); async extract(input: { chapter: ChapterView; content: string; provider: AiProvider; model: string; signal?: AbortSignal; onUsage?: (usage: AiGenerationUsage) => void }): Promise<{ extraction: ChapterExtraction; candidates: ExtractionCandidate[]; stats: {total: number; dropped: number} }> }`.
- The prompt lists known entity ids/names/aliases and approved anchors; requires JSON only, the exact predicate/narrative/truth enums, a verbatim quote for every item, no new entities, and the chapter's story time.
- `extract` calls `generateStructured` with `ChapterExtractionSchema`, label `章节抽取`, maxTokens 6000, then validates every quote with `content.includes(quote)` and every referenced entity id against the BlueprintView. Invalid items are dropped; the service returns candidate wrappers `{kind, data}` for valid items. Unknown ids/quote mismatches increment `dropped`.
- No persistence; Task 5 owns analysis persistence.

- [ ] **Step 1: Write failing prompt/service tests**

Cover: prompt contains content/entity ids/anchors and enum names; valid extraction maps to four candidate kinds; hallucinated quote dropped; unknown subject/object/participant/location/related entity dropped; one repair retry on schema-invalid output; usage reported for both calls; abort before provider/after provider handling.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/services/extractionService.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement prompt and service**

Add the prompt constants; keep candidate validation in small pure helpers. Do not create entities or persist. Use the shared structured runner.

- [ ] **Step 4: Run tests**

Run: `npm test -w @novel-studio/server -- src/services/extractionService.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/ai/prompts.ts packages/server/src/services/extractionService.ts packages/server/src/services/extractionService.test.ts
git commit -m "feat: extract chapter facts with quote and entity validation"
```

---

### Task 4: Deterministic L0 rule engine

**Files:**
- Create: `packages/server/src/services/l0.ts`
- Test: `packages/server/src/services/l0.test.ts`

**Interfaces:**
- Produces `runL0(input: { chapterId: string; chapterOrder: number; chapterTime: ChapterTime; prior: StateSlice; candidates: ExtractionCandidate[] }): L0Issue[]`.
- Only high-confidence (`>= 0.8`) fact/event/knowledge/foreshadow candidates participate. Pending low-confidence candidates are ignored. Facts default validity to the candidate's explicit ticks; a null tick means unbounded. Only `truthStatus='true'` and `narrativeMode` `reality`/`flashback` facts participate in physical checks.
- Rules:
  1. Contradictory active facts: same subject+predicate, different object/value, overlapping validity, both world facts → `blocker`, category `consistency`.
  2. `uses_ability` with no active `has_ability` for that subject valid at the chapter tick (prior or high-confidence candidate) → `blocker`, category `consistency`.
  3. `uses_item` with no active `owns` for that subject/object at the chapter tick → `blocker`, category `consistency`.
  4. An event with a participant whose prior `alive=false` is active at the event tick and the event is `true`/`reality` → `blocker`, category `consistency`.
  5. A candidate event `storyTick` outside a known `chapterTime` range (exact/approx) or `validFromTick > validToTick` → `blocker`, category `timeline`.
  6. A foreshadow payoff whose normalized title has no prior/candidate open plant → `blocker`, category `foreshadow`; an open prior foreshadow with `due_by_order <= chapterOrder` → `high` warning (not blocking).
- Each issue has a stable dedup key (`l0:<rule>:<target>`), Chinese title/description/suggestion, and anchor quote when available. Exact-time uncertainty (`unknown` precision or null bounds) never produces a hard blocker; it yields `medium` “待确认” at most.

- [ ] **Step 1: Write failing L0 tests**

One test per rule plus: pending low-confidence ability use does not block; unknown time precision does not block; claim/dream facts do not trigger physical rules; duplicate candidates dedupe; blocker count/severity correct.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/services/l0.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the pure rule engine**

No DB/AI. Normalize title for foreshadows (`trim().toLocaleLowerCase('zh-CN')`). Use chapterTime bounds only when both tick and precision are known. Return issues in deterministic order (blockers first, then rule order).

- [ ] **Step 4: Run tests**

Run: `npm test -w @novel-studio/server -- src/services/l0.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/services/l0.ts packages/server/src/services/l0.test.ts
git commit -m "feat: add deterministic L0 consistency rules"
```

---

### Task 5: Analysis orchestration and generation-job integration

**Files:**
- Create: `packages/server/src/services/chapterAnalysisService.ts`, `packages/server/src/services/chapterAnalysisJobService.ts`
- Modify: `packages/server/src/services/chapterJobService.ts`, `packages/server/src/repositories/chapterRepository.ts` (analysis status transitions on create/update), `packages/server/src/ipc/handlers.ts` (construct the analysis runtime so the branch stays type-clean; channels come in Task 8)
- Test: `packages/server/src/services/chapterAnalysisService.test.ts`, `packages/server/src/services/chapterAnalysisJobService.test.ts`, `packages/server/src/services/chapterJobService.test.ts`, `packages/server/src/repositories/chapterRepository.test.ts` (stale transition)

**Interfaces:**
- Produces `class ChapterAnalysisService { constructor(deps: { chapters: ChapterRepository; consistency: ConsistencyRepository; extraction: ExtractionService; blueprints: BlueprintRepository }); async analyze(input: { chapterId; revisionId; provider; model; signal?; onUsage? }): Promise<ChapterAnalysisView>; getAnalysis(chapterId): ChapterAnalysisView | null }`.
- `analyze` sequence: set revision analysis `running`; load chapter/revision; build prior state slice from the chapter order and story tick (null tick allowed); call `extraction.extract`; start an extraction run; save candidates; run `runL0`; save L0 run/issues; complete extraction run with chapter time/stats; set analysis `ready` (or `error` + fail run on throw). It must not write facts/events/knowledge/foreshadows.
- Produces `class ChapterAnalysisJobService { constructor(deps: { analysis: ChapterAnalysisService; chapters: ChapterService; jobs: JobRunner; usage: UsageRepository; resolveAi; projectId: string }); startAnalyze(input: {chapterId; revisionId?}): JobRecord }` using job type `extraction`, target chapter, output `{chapterId, revisionId}`.
- `ChapterJobService` gets `analysis` in deps and, after saving a generation draft, calls `analysis.analyze` with the same provider/model before completing the generation job. If analysis fails, the draft remains, the analysis status is `error`, and the generation job fails with the typed error. Progress: generation 0.6, extraction 0.85, L0 0.95.
- `ChapterRepository.updateDraft` sets `analysis_status='stale'` and `analysis_error=NULL` whenever content is saved; `createDraft` sets `none`; `commit` (Task 6) requires `ready`.

- [ ] **Step 1: Write failing orchestration tests**

Cover: successful analysis persists candidate counts/L0 issues/ready status; extraction failure leaves no facts and status error; re-analysis supersedes prior pending candidates; generation job runs analysis and records both usages; analysis job can run independently; updateDraft marks stale.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/services/chapterAnalysisService.test.ts src/services/chapterAnalysisJobService.test.ts src/services/chapterJobService.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement services and wiring**

Reuse the existing job/usage patterns. Do not change the generation job's output contract (`{chapterId, revisionId}`) until Task 8 adds analysis channels. Analysis failures must not delete the draft. Roll back extraction/candidate/L0 writes if persistence throws.

- [ ] **Step 4: Run tests**

Run: `npm test -w @novel-studio/server -- src/services/chapterAnalysisService.test.ts src/services/chapterAnalysisJobService.test.ts src/services/chapterJobService.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/services
git commit -m "feat: analyze chapter drafts after generation"
```

---

### Task 6: Canon commit applies accepted candidates and blocks on L0

**Files:**
- Modify: `packages/server/src/repositories/chapterRepository.ts`
- Test: `packages/server/src/repositories/chapterRepository.test.ts`

**Interfaces:**
- `commit` gains preconditions: revision `analysis_status='ready'` (`INVALID_INPUT` / `'请先完成本章分析'`), no open blocker L0 issue for that revision (`INVALID_INPUT` / `'本章存在未解决的硬冲突'`), content non-empty, summary present.
- In the existing transaction, after chapter/summary/ledger updates: select the latest extraction run for the revision; apply high-confidence candidates (`confidence >= 0.8`) of every kind:
  - facts → `facts` rows + an initial `fact_reveals` row at the chapter order with candidate truth/mode; status accepted.
  - events → `events` rows; status accepted.
  - knowledge → `knowledge` rows; status accepted.
  - foreshadow plant → new `foreshadows` row (open, planted chapter id, dueByChapterOrder mapped to a chapter id if it exists) + `foreshadow_links` plant; payoff → resolve the open foreshadow with normalized title + payoff link; mention → link only if a matching foreshadow exists, otherwise leave pending. Apply only if L0 allowed it (no blocker).
  - low-confidence candidates remain `pending`.
  - update `chapters.story_time_*` from the extraction run's chapterTime.
  - mark accepted candidates `accepted`; write extraction stats; audit unchanged shape.
- If any apply step fails, the whole canon commit rolls back; no revision/chapter/ledger/fact rows persist.

- [ ] **Step 1: Write failing commit tests**

Cover: not-ready analysis rejects; blocker open rejects; ready/no-blocker commits and applies high-confidence fact/event/knowledge/foreshadow; low-confidence remains pending; fact_reveal order/truth; chapter story time updated; rollback on a forced apply failure leaves canon/ledger/facts unchanged; existing M2 commit tests updated for the new analysis requirement.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/repositories/chapterRepository.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement transactional application**

Use the same Drizzle transaction; keep validation before writes. Add private helpers for candidate application; do not extract a new repository in this task. Map foreshadow due order to a chapter id via the chapters table; null if absent. Normalize payoff titles the same way as L0.

- [ ] **Step 4: Run tests**

Run: `npm test -w @novel-studio/server -- src/repositories/chapterRepository.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/repositories/chapterRepository.ts packages/server/src/repositories/chapterRepository.test.ts
git commit -m "feat: commit high-confidence facts with canon"
```

---

### Task 7: State slice in chapter context

**Files:**
- Modify: `packages/server/src/services/chapterContext.ts`, `packages/server/src/ipc/handlers.ts` (pass the runtime's ConsistencyRepository into the context service)
- Test: `packages/server/src/services/chapterContext.test.ts`

**Interfaces:**
- `ChapterContextService` deps gain `consistency: ConsistencyRepository`; `preview` builds a state slice at the target chapter's order and story tick (null allowed) and adds sections:
  - `world-state` (`世界状态`, included facts with quote/order)
  - `claims` (`声称与信念`, claims/beliefs/unknown isolated)
  - `knowledge` (`角色认知`, character knowledge)
  - `foreshadows` (`未回收伏笔`, open foreshadows with due order)
- Section order: story, chapter-plan, bible, entities, anchors, world-state, claims, knowledge, foreshadows, prior summaries, previous-ending, instruction.
- Drop order: oldest summaries, entities, bible, previous-ending, claims, world-state (world-state drops last; never drop story/chapter-plan/anchors/instruction). Empty sections are omitted.
- World-state facts must not include pending candidates, draft content, later-revealed facts, or claims/dreams.

- [ ] **Step 1: Write failing context tests**

Cover: committed chapter-1 facts appear in chapter-2 world-state; a claim appears only in claims; knowledge/foreshadow sections; pending candidates absent; later-revealed fact absent; story-tick filtering; drop order with a budget that forces claims/world-state behavior; empty state.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/services/chapterContext.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement state-slice sections and budget**

Reuse Task 2's `stateSlice`; format each fact with subject/object names, predicate, validity, truth/mode, quote. Keep Chinese labels; update drop order and totals. Do not change the prompt builder in this task.

- [ ] **Step 4: Run tests**

Run: `npm test -w @novel-studio/server -- src/services/chapterContext.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/services/chapterContext.ts packages/server/src/services/chapterContext.test.ts
git commit -m "feat: feed world state, knowledge, and foreshadows into chapter context"
```

---

### Task 8: Analysis IPC channels and UI client

**Files:**
- Modify: `packages/server/src/ipc/handlers.ts`, `packages/core/src/ipc.ts`, `packages/ui/src/lib/api.ts`, `packages/ui/src/test/mockApi.ts`
- Test: `packages/server/src/ipc/handlers.test.ts`, `packages/core/src/ipc.test.ts`, `packages/ui/src/lib/api.test.ts`, `packages/ui/src/test/mockApi` typecheck

**Interfaces:**
- New channels: `chapters:analysis` `{chapterId}` → `ChapterAnalysisView | null`; `chapters:analyze` `{chapterId, revisionId?}` → `JobRecord`. Total 30 channels.
- Runtime construction is already added by Tasks 5/7; Task 8 adds the two channels and UI client methods on top of it.
- `ChapterAnalysisViewSchema` output validation; inputs strict.
- `UiApi.chapters.analysis` and `.analyze` methods; `mockApi` defaults typed.

- [ ] **Step 1: Write failing IPC/client tests**

Cover valid/invalid inputs, nullable analysis, analysis job start, 30-channel alignment, no key leakage, UI client methods.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/ipc/handlers.test.ts && npm test -w @novel-studio/core -- src/ipc.test.ts && npm test -w @novel-studio/ui -- src/lib/api.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement channels/runtime/client**

Keep the six M2 chapter channels unchanged; add the two analysis channels. The generation job's output contract remains `{chapterId, revisionId}`. Do not expose pending-candidate actions.

- [ ] **Step 4: Run tests**

Run: `npm test -w @novel-studio/server -- src/ipc/handlers.test.ts && npm test -w @novel-studio/core && npm test -w @novel-studio/ui -- src/lib/api.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/ipc.ts packages/server/src/ipc/handlers.ts packages/ui/src/lib/api.ts packages/ui/src/test/mockApi.ts
git commit -m "feat: expose chapter analysis over IPC"
```

---

### Task 9: Editor analysis panel and commit gating

**Files:**
- Create: `packages/ui/src/components/ChapterAnalysisPanel.tsx`
- Modify: `packages/ui/src/pages/ChapterPage.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/ChapterPage.test.tsx`

**Interfaces:**
- `ChapterPage` loads `chapters.analysis({chapterId})` with the chapter view. Panel shows status (`未分析`/`分析中`/`就绪`/`已过期`/`失败`), candidate counts (pending/accepted/rejected), chapter story time, and L0 issues with severity/category/title/suggestion/quote.
- 定稿 is disabled unless analysis status is `ready`, blocker count is 0, content is non-empty, and a summary exists. The disabled reason is visible.
- After a draft edit/autosave, the server marks analysis stale; the panel shows `已过期` and a `重新分析` button. `重新分析` calls `chapters.analyze({chapterId, revisionId})`, polls `jobs.get` with the existing pattern, then reloads analysis; cancel/retry behavior is safe.
- `未保存`/navigation flush behavior from M2 remains.

- [ ] **Step 1: Write failing UI tests**

Cover: ready/no-blocker enables commit; blocker/not-ready/stale disables with reason; panel renders candidates/issues/story time; re-analyze starts a job and reloads; analysis load failure does not break editing; existing autosave/commit tests updated for the new analysis requirement.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/ui -- src/pages/ChapterPage.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement panel and gating**

Keep the panel compact; no candidate accept/reject actions (M4). Use existing Badge/Button/GenerationProgress patterns. Do not change the editor's autosave/navigation semantics beyond adding analysis gating.

- [ ] **Step 4: Run tests**

Run: `npm test -w @novel-studio/ui -- src/pages/ChapterPage.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/ui/src/components/ChapterAnalysisPanel.tsx packages/ui/src/pages/ChapterPage.tsx packages/ui/src/styles/app.css packages/ui/src/pages/ChapterPage.test.tsx
git commit -m "feat: show analysis and block canon on L0 blockers"
```

---

### Task 10: End-to-end M3 flow, docs, and closeout

**Files:**
- Create: `packages/server/src/integration/m3Flow.test.ts`
- Modify: `README.md`, `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-13-novel-studio-m3-closeout.md`
- Test: full gates

**Interfaces:**
- Integration test uses temp workspace/project DB, approved 2-chapter blueprint, FakeAiProvider queue for chapter generation + extraction, real analysis/L0/commit/context services.
- It proves: generation → extraction run/candidates → L0 issues → high-confidence facts applied only at commit → low-confidence pending absent from state; chapter 2 context includes world fact, claim bucket, knowledge, and open foreshadow; a blocker prevents commit and leaves canon/ledger/facts unchanged; ledger increments once.

- [ ] **Step 1: Write the failing integration test**

Build a fake extraction with: one high-confidence `has_ability` fact, one low-confidence `owns` fact, one claim, one knowledge, one foreshadow plant; a second scenario with a `uses_ability` before `has_ability` blocker. Assert all required behavior.

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w @novel-studio/server -- src/integration/m3Flow.test.ts`
Expected: FAIL until the flow is wired.

- [ ] **Step 3: Implement the fixture/docs**

Update README M3 scope/limits: extraction only known entities; pending candidates visible but not resolvable until M4; L0 rules implemented and deferred rules; no fact overrides/corrections, L1/L2/L3, impact, canon revision. Add data-model M3 notes (analysis_status/error, candidate kind, review L0 run, state slice). Create the M3 closeout with gate evidence.

- [ ] **Step 4: Run full gates**

Run: `npm run typecheck && npm test && npm run lint && npm run build`
Expected: PASS; record counts.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/integration/m3Flow.test.ts README.md docs/02-data-model.md docs/superpowers/plans/2026-12-13-novel-studio-m3-closeout.md
git commit -m "test: add M3 consistency flow and closeout docs"
```

---

## Self-Review

- **Spec coverage:** extraction (§14), triple time/fact reveals (§7.2/15), facts/events/knowledge/foreshadows (§4.4/4.3), state slice (§7.6), L0 hard checks (§7.7 subset), context integration (§8.2), commit atomicity (§6.4). M3 deliberately defers candidate accept/reject UI, overrides, L1–L3, impact, canon revision, dependencies, and semantic anchor/beat coverage; these are named in README/closeout.
- **Step scan:** each task has one test cycle, explicit interfaces, files, and a commit. L0 rule inputs/outcomes and extraction validation are pinned by tests; no vague “handle edge cases.”
- **Type consistency:** `ChapterAnalysisView`, `ExtractionCandidate`, `L0Issue`, `ConsistencyRepository`, `ChapterAnalysisService`, and `StateSlice` names/signatures are used consistently across Tasks 1–10; `analysis_status` is the only revision addition.
- **Review Focus:** draft leakage Task 2/6/7/10; commit atomicity Task 6/10; quote/entity validation Task 3; triple time Task 2/7; L0 accuracy Task 4/10.
- **Proportion:** the plan is longer than the M3 spec excerpt because it pins schema, service boundaries, L0 rules, and UI gating; it does not contain full implementation bodies.
