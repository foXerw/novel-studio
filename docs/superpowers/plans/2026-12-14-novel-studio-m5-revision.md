# Novel Studio M5 — Revision, Impact Analysis, and Repair Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Let the author revise a canon chapter or correct ledger facts without editing prose; diff the chapter's old/new facts, traverse a deterministic dependency graph, record a change set with impact items, mark affected downstream chapters stale, and resolve impacts with a generated repair draft, recommit, dismissal, or exception. L0 blockers gain a reasoned, revocable exception flow.

**Architecture:** M5 adds project schema v6 (`fact_dependencies`, `change_sets`, `impact_items`, `impact_evidence`, `consistency_exceptions`, `fact_overrides`). A canon chapter is revised by branching a new draft revision from the canon revision; its analysis reads the prior state strictly before that chapter, and its commit replaces the chapter's ledger contribution (old facts superseded/retconned, events/knowledge/links replaced, foreshadows re-planted/reverted/abandoned) in the same transaction that writes the new facts, rebuilds rule-derived dependencies, records a change set with impact items, marks downstream chapters stale, and resolves impacts targeting the recommitted chapter. Fact corrections persist as `fact_overrides` applied both immediately to the Canon ledger and during every later analysis. L0 blockers can be marked as scoped exceptions that unblock commit and are injected into generation context.

**Tech Stack:** Existing M1–M4 stack. No new dependencies. SQLite/Drizzle; pure deterministic impact engine; structured AI repair draft through `generateStructured`; React 19; Vitest.

**Spec:** `docs/01-design.md` §6.5–6.6, §7.1–7.10, §9.3, §10.1–10.6, §14–15, §20 (D17); `docs/02-data-model.md` §4.4, §4.7, §5.2, §8.2; `docs/03-ui-design.md` §4.3, §5.6, §5.9–5.10; `docs/04-user-guide.md` §8.2, §9.1–9.2, §10.1, §11.1.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind.
- Drafts are never Canon. Revision drafts live in `chapter_revisions(status='draft')` with `parent_revision_id` = old canon revision; Canon changes only in the commit transaction; old revisions/summaries are kept `superseded`.
- Every canon commit stays one transaction: validations → ledger replacement/application → dependency rebuild → change set/impact items → stale marks → impact resolution for this chapter → chapter consistency/ledger version. A thrown step rolls everything back.
- Only open L0 blockers block commit. An L0 blocker with an active `consistency_exceptions` row (`review_issues.status='exception'`) no longer blocks; revoking the exception reopens the issue.
- Deterministic impact rules in M5: world fact `uses_ability` depends on `has_ability` and `uses_item` depends on `owns` (same subject, same non-empty `objectId ?? value` key, overlapping validity, world facts only). Uncertain/low-confidence edges downgrade to `medium` suggestions; removed foreshadow plants with downstream payoff links produce `high` impacts. Semantic/LLM impact, Bible/plan/anchor impact, and rollback UI are deferred to M6.
- Impact items target downstream chapters (`order > changed chapter order`) and are written only by commit or fact correction, never by preview. Committing a chapter marks its pending chapter-targeted impacts `applied` and clears its `stale` consistency status with `verified_ledger_version = ledger_version`.
- Fact corrections: `fact_overrides` actions `suppress` / `replace` / `assert` persist across re-analysis; immediate corrections require a canon chapter and a non-empty reason; a text-vs-override mismatch marks the chapter stale with an impact item on itself.
- Schema v6 is forward-only; v1–v5 data survives; newer schemas still refuse with `SCHEMA_TOO_NEW`.
- M5 does not implement L2/L3, story-doctor natural-language proposals (`fact_corrections`), Bible/plan/anchor coarse impact, rollback UI, export blocking, currency budgets, or batch actions. R17/R18 and M2–M4 draft/Canon/analysis/L0/L1 rules remain binding.

## Review Focus

1. **Revision isolation and atomicity:** starting a revision copies canon into a draft without changing the ledger; editing/analyzing a revision never mutates Canon facts or dependencies; any failed commit step rolls back revision, summaries, facts, dependencies, change sets, impacts, stale marks, and ledger version.
2. **Prior-state analysis:** a revision draft is analyzed against state strictly before its chapter (own old canon facts/knowledge/foreshadows excluded); L0 still blocks hard conflicts and only an active exception unblocks; revoking re-blocks.
3. **Impact correctness:** unchanged facts produce no impacts; changed/removed facts reach only downstream chapters through active/uncertain dependency edges; severity downgrade for uncertain edges; stale marks and pending items target exactly the affected downstream chapters; committing a target chapter clears stale and marks its items applied; no self-chapter downstream false positive.
4. **Override persistence and truth:** overrides apply to extraction before L0/persistence and to immediate ledger corrections; suppressed facts never re-enter; replaced/asserted facts become authoritative; overrides are chapter- or project-scoped and match stable keys; mismatches with prose are visible and stale.
5. **Repair honesty and advisory boundaries:** preview impact writes nothing; a repair job creates a normal draft revision plus analysis and never commits; usage is recorded under `impact` + `extraction`; L0/L1 advisories and dismissals never create ledger changes; no L2/L3 or Bible/plan/anchor impact is claimed.

---

### Task 1: Schema v6 and M5 domain types

**Files:**
- Create: `packages/server/src/db/migrations/project/006_revision.sql`
- Modify: `packages/server/src/db/projectMigrations.ts`, `packages/server/src/db/projectSchema.ts`
- Modify: `packages/core/src/enums.ts`, `packages/core/src/types.ts`, `packages/core/src/schemas.ts`
- Modify: `packages/server/src/repositories/consistencyRepository.ts` (map new ReviewIssueView fields in `listReviewIssues`), `packages/ui/src/test/mockApi.ts` (`makeReviewIssueView` defaults)
- Test: `packages/server/src/db/projectMigrations.test.ts`, `packages/server/src/projects/registry.test.ts` (version assumptions), `packages/core/src/schemas.test.ts`

**Interfaces:**
- Migration v6 (forward-only, one new file, no ALTERs):
  - `fact_dependencies` per data-model §4.4: `id, from_fact_id, to_fact_id, relation CHECK('requires','produces','contradicts','pays_off','knows','about','reveals'), confidence REAL, source CHECK('rule','extraction','manual'), status CHECK('active','uncertain','stale'), created_at`; UNIQUE `(from_fact_id, to_fact_id, relation)`; indexes on `from_fact_id`, `to_fact_id`.
  - `change_sets`: `id, scope CHECK('chapter','bible','plan','anchor','fact'), target_id, base_revision_id, new_revision_id, status CHECK('draft','analyzing','ready','applying','applied','dismissed'), summary, created_at, applied_at`.
  - `impact_items`: data-model §4.7 columns plus `resolution_reason TEXT`, `resolved_at TEXT`; `auto_fixable INTEGER NOT NULL DEFAULT 0 CHECK (auto_fixable IN (0,1))`; status CHECK `pending|applied|dismissed|exception`; indexes `change_set_id`, `status`, `(target_type, target_id)`.
  - `impact_evidence`: data-model §4.7; index `impact_item_id`.
  - `consistency_exceptions`: data-model §4.7 (`target_type CHECK('fact','issue','chapter')`, `target_id`, `reason NOT NULL`, `scope CHECK('chapter','volume','arc','book')`, `created_by CHECK('user')`, `created_at`, `revoked_at`); index `(target_type, target_id)`, `revoked_at`.
  - `fact_overrides`: data-model §4.7 (`chapter_id NOT NULL`, `revision_id`, `target_fact_id`, `match_key NOT NULL`, `action CHECK('suppress','assert','replace')`, `payload_json`, `scope CHECK('revision','chapter','project')`, `reason NOT NULL`, `status CHECK('active','revoked')`, `created_by CHECK('user','ai')`, `created_at`, `updated_at`); indexes `chapter_id`, `status`, `match_key`.
  - Register `{ version: 6, description: 'revision', name: '006_revision.sql' }`; bump migration tests' max version 5→6 and future-schema guards (6→7) including `registry.test.ts` schema-version assumptions.
- Core enums: `CHANGE_SET_SCOPES`, `CHANGE_SET_STATUSES`, `IMPACT_TARGET_TYPES`, `IMPACT_SEVERITIES`, `IMPACT_STATUSES`, `IMPACT_EVIDENCE_TYPES`, `FACT_DEPENDENCY_RELATIONS`, `FACT_DEPENDENCY_SOURCES`, `FACT_DEPENDENCY_STATUSES`, `FACT_OVERRIDE_ACTIONS`, `FACT_OVERRIDE_SCOPES`, `FACT_OVERRIDE_STATUSES`, `CONSISTENCY_EXCEPTION_TARGET_TYPES`, `CONSISTENCY_EXCEPTION_SCOPES` with matching `type` aliases.
- Core view types/schemas:
  - `ReviewIssueView` gains `exceptionId: string | null` and `exceptionScope: ConsistencyExceptionScope | null`; schema updated; `getView`/mock factories map null (M5 Task 7 populates them).
  - `ImpactEvidenceView { id, evidenceType: ImpactEvidenceType, evidenceId: string|null, quote: string|null }`.
  - `ImpactItemView { id, changeSetId, targetType: ImpactTargetType, targetId, targetChapterId: string|null, targetChapterTitle: string|null, targetChapterStatus: ChapterStatus|null, severity: ImpactSeverity, reason, suggestedFix, autoFixable: boolean, status: ImpactStatus, resolutionReason: string|null, createdAt, updatedAt, evidence: ImpactEvidenceView[] }`.
  - `ChangeSetView { id, scope: ChangeSetScope, targetId, targetTitle: string|null, baseRevisionId: string|null, newRevisionId: string|null, status: ChangeSetStatus, summary, createdAt, appliedAt: string|null, counts: { total, pending, applied, dismissed, exception } }`.
  - `StaleChapterView { chapterId, order, title, staleSince: string|null, pendingImpacts, maxSeverity: ImpactSeverity|null }`.
  - `ConsistencyOverview { ledgerVersion, staleChapters: StaleChapterView[], changeSets: ChangeSetView[], impactItems: ImpactItemView[] }`.
  - `ImpactPreviewEvidence { evidenceType, evidenceId: string|null, quote: string|null }`; `ImpactPreviewItem { targetChapterId, targetChapterTitle, targetChapterOrder, severity, reason, suggestedFix, evidence: ImpactPreviewEvidence[] }`; `ImpactPreview { chapterId, revisionId, summary, items: ImpactPreviewItem[] }`.
  - `ChapterFactView { id, subjectId, subjectName, predicate: FactPredicate, objectId: string|null, objectName: string|null, value: string|null, truthStatus: TruthStatus, narrativeMode: NarrativeMode, validFromTick: number|null, validToTick: number|null, timePrecision: 'exact'|'approx'|'unknown', quote: string|null, createdAt }`.
  - `FactOverridePayload` (all optional, strict): `subjectId?: string, predicate?: FactPredicate, objectId?: string|null, value?: string|null, validFromTick?: number|null, validToTick?: number|null, timePrecision?: 'exact'|'approx'|'unknown', truthStatus?: TruthStatus, narrativeMode?: NarrativeMode`; `FactOverrideView { id, chapterId, revisionId: string|null, targetFactId: string|null, matchKey, action, payload: FactOverridePayload|null, scope, reason, status, createdAt, updatedAt }`.
  - `ChapterFactsView { chapterId, canonRevisionId: string|null, editable: boolean, facts: ChapterFactView[], overrides: FactOverrideView[], entities: { id: string; name: string; type: EntityType }[] }`.
  - `FactCorrectionRequest { chapterId, action: FactOverrideAction, factId?: string, patch?: FactOverridePayload, assertion?: FactOverridePayload, reason: string }`; strict schema with refinements: `suppress`/`replace` require `factId`; `replace` requires `patch`; `assert` requires `assertion`; reject other combos.
- Drizzle table exports mirror the migration (`factDependencies`, `changeSets`, `impactItems`, `impactEvidence`, `consistencyExceptions`, `factOverrides`).

- [ ] **Step 1: Write failing migration/schema tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement migration, Drizzle tables, core types/schemas, mapping updates**
- [ ] **Step 4: Run focused tests and `npm run typecheck`**
- [ ] **Step 5: Commit** `feat: add M5 revision schema and impact types`

---

### Task 2: Pure dependency, diff, and impact engine

**Files:**
- Create: `packages/server/src/services/impactAnalysis.ts`
- Test: `packages/server/src/services/impactAnalysis.test.ts`

**Interfaces:**
- `FactSnapshot { id, subjectId: string|null, predicate: FactPredicate, objectId: string|null, value: string|null, validFromTick: number|null, validToTick: number|null, timePrecision: 'exact'|'approx'|'unknown', truthStatus: TruthStatus, narrativeMode: NarrativeMode, assertedInChapterId: string|null, sourceQuote: string|null, sourceRevisionId: string|null }`.
- `FactDependencyEdge { fromFactId, toFactId, relation: FactDependencyRelation, confidence: number, status: FactDependencyStatus }`.
- `DerivedDependency { fromFactId, toFactId, relation: 'requires', confidence: 1, source: 'rule', status: 'active' }`.
- `FactChangeDiff { unchanged: FactSnapshot[], removed: FactSnapshot[], added: FactSnapshot[], changed: { before: FactSnapshot; after: FactSnapshot }[] }`.
- `LostForeshadowPayoff { foreshadowId, title, payoffChapterId, payoffChapterTitle, payoffChapterOrder, payoffQuote: string|null }`.
- `ImpactEvidenceDraft { evidenceType: ImpactEvidenceType, evidenceId: string|null, quote: string|null }`.
- `ImpactItemDraft { targetType: ImpactTargetType, targetId: string, targetChapterId: string, targetChapterOrder: number, targetChapterTitle: string, severity: ImpactSeverity, reason: string, suggestedFix: string, autoFixable: boolean, evidence: ImpactEvidenceDraft[] }`.
- `ImpactAnalysisResult { summary: string, items: ImpactItemDraft[] }`.
- `factSemanticKey(fact: Pick<FactSnapshot, 'subjectId'|'predicate'|'objectId'|'value'>): string` — `${subjectId ?? ''}|${predicate}|${objectId ?? ''}|${normalize(value ?? '')}` with trim/collapse-whitespace/lowercase.
- `isWorldFact(fact): boolean` — `truthStatus === 'true'` and `narrativeMode` in `reality|flashback`.
- `deriveFactDependencyEdges(facts: readonly FactSnapshot[]): DerivedDependency[]` — only world facts; ability key `objectId ?? value ?? ''` non-empty; `uses_ability` → every `has_ability` with same subject and same ability key; `uses_item` → `owns` with same subject and same item key; intervals must overlap (`[from,to)` with null = open, both bounded disjoint skipped); deterministic order by source fact id then target id; no self-edge or duplicate.
- `diffChapterFacts(oldFacts, newFacts): FactChangeDiff` — match by `factSemanticKey`; matched with identical `truthStatus`, `narrativeMode`, `validFromTick`, `validToTick`, `timePrecision` → unchanged; matched with any differing field → changed; unmatched old → removed; unmatched new → added.
- `analyzeChapterImpact(input: { chapterId; chapterOrder; oldFacts; newFacts; dependencies; factsById: ReadonlyMap<string, FactSnapshot>; chaptersById: ReadonlyMap<string, { order: number; title: string }>; entityNames: ReadonlyMap<string, string>; lostForeshadowPayoffs: LostForeshadowPayoff[] }): ImpactAnalysisResult`
  - Changed olds = `removed` + `changed.before`; for each changed old fact, find edges with `toFactId === old.id`; dependent fact = `factsById.get(edge.fromFactId)`; skip when dependent missing, dependent chapter missing, chapter id === changed chapter, or dependent chapter `order <= chapterOrder`.
  - Edge severity: `edge.status === 'uncertain' || edge.confidence < 0.8` → `medium`; else `edge.relation === 'requires' && (dependent.predicate === 'uses_ability' || dependent.predicate === 'uses_item')` → `blocker`; else `high`.
  - Reason uses human-readable entity names + Chinese predicate labels, e.g. `第3章《…》的修订使事实「林昼 拥有能力：灵视」不再成立；第6章《…》仍依赖它（林昼 使用能力：灵视）。`; suggested fix names the dependent chapter and offers revise/dismiss/exception; `autoFixable: true`.
  - Evidence: changed old fact `{fact, old.id, old.sourceQuote}`, dependent fact `{fact, dep.id, dep.sourceQuote}`, target chapter `{chapter, depChapterId, null}` (dedupe identical evidence).
  - Lost foreshadow payoffs: for each entry, severity `high`, reason naming chapter, title, payoff chapter; suggested fix; evidence payoff chapter + quote + changed chapter.
  - Group by target chapter: one item per chapter, severity = max, reasons joined with `；`, evidence deduped, suggestedFix from max-severity trigger; order by severity (`blocker>high>medium>low`) then target chapter order.
  - Summary: `第${chapterOrder}章修订：移除 ${removed} 条、变更 ${changed} 条、新增 ${added} 条事实，影响 ${items.length} 个下游章节` (0 impacts → `……，未影响下游章节`); fact correction summary can reuse with a prefix or callers pass their own summary.
- Pure module (no DB, no AI).

- [ ] **Step 1: Write failing engine tests** (ability removal → blocker; item removal → blocker; value change → old fact removed triggers; unchanged → no items; same-chapter edge ignored; earlier chapter ignored; uncertain edge → medium; validity-disjoint edge not derived; foreshadow payoff loss → high; grouping/dedupe/order/summary; semantic key normalization).
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement pure engine**
- [ ] **Step 4: Run focused tests**
- [ ] **Step 5: Commit** `feat: add deterministic fact dependency and impact engine`

---

### Task 3: Impact repository, transactional helpers, and stale/debt queries

**Files:**
- Create: `packages/server/src/repositories/impactRepository.ts`
- Modify: `packages/server/src/repositories/index.ts` (export if the barrel exists)
- Test: `packages/server/src/repositories/impactRepository.test.ts`

**Interfaces:**
- Exported transaction helpers (accept the Drizzle transaction handle used by existing repositories; also usable with the db handle where noted):
  - `insertChangeSetInTx(tx, input: { scope, targetId, baseRevisionId: string|null, newRevisionId: string|null, summary: string, items: readonly ImpactItemDraft[] }, now: string): { changeSetId: string; itemIds: string[] }` — inserts `change_sets` (`status = items.length > 0 ? 'ready' : 'applied'`, `applied_at = items.length > 0 ? null : now`), items (with `auto_fixable` 0/1, timestamps) and evidence; marks every distinct `item.targetChapterId` stale via `markChaptersStaleInTx`.
  - `markChaptersStaleInTx(tx, chapterIds: readonly string[], now: string): void` — set `consistency_status='stale'`, `stale_since = COALESCE(stale_since, now)`, `updated_at = now`.
  - `markChapterImpactsAppliedInTx(tx, chapterId: string, now: string): number` — pending `impact_items` with `target_type='chapter' AND target_id=chapterId` become `applied`, `resolution_reason='章节已重新定稿'`, `resolved_at=now`; refresh their change sets; returns count changed.
  - `refreshChangeSetStatusesInTx(tx, changeSetIds: readonly string[], now: string): void` — for each set with no pending items: status `applied` if any item applied else `dismissed`; `applied_at = status==='applied' ? COALESCE(applied_at, now) : applied_at`.
  - `rebuildRuleDependenciesInTx(tx, now: string): number` — delete `fact_dependencies` where `source='rule'`; load active facts, derive via Task 2, skip edges already present `(from,to,relation)` from non-rule sources, insert `source='rule'`.
  - Loaders used by commit/preview inside a transaction or db: `loadImpactSnapshot(tx): { facts: FactSnapshot[]; dependencies: FactDependencyEdge[]; chaptersById: Map<string,{order:number;title:string}>; entityNames: Map<string,string> }` and `loadLostForeshadowPayoffs(tx, chapterId: string, replantedTitles: ReadonlySet<string>): LostForeshadowPayoff[]` (foreshadows planted at `chapterId` whose normalized title `trim().toLocaleLowerCase('zh-CN')` is not in `replantedTitles`, with payoff links in chapters whose order > changed chapter order; returns payoff chapter/title/order/quote).
- `class ImpactRepository { constructor(db: SqliteDatabase) }`:
  - `rebuildRuleDependencies(): number`
  - `getImpactSnapshot(): { facts, dependencies, chaptersById, entityNames }`
  - `listLostForeshadowPayoffs(chapterId, replantedTitles): LostForeshadowPayoff[]`
  - `listAppliedCandidatesForRevision(chapterId, revisionId): ExtractionCandidate[]` — candidates of the latest completed extraction run that commit would apply (`status !== 'rejected'` and (`status === 'accepted'` or confidence >= 0.8)), parsed; corrupt payload throws `INVALID_INPUT('抽取候选数据损坏，请重新分析')`.
  - `getOverview(): ConsistencyOverview` — `project.ledger_version`; stale chapters (`consistency_status IN ('stale','repairing')`, ordered by `order`) with pending impact count/max severity; change sets newest first with item counts; impact items (pending first, severity rank, newest first) with evidence, target chapter title/status; target fact items resolve chapter via `asserted_in_chapter_id`.
  - `getImpactItem(itemId): ImpactItemView | null`
  - `resolveImpactItem(itemId, action: 'dismiss'|'exception', reason: string): void` — transaction: item must be pending, set status/reason/resolved_at, refresh its change set.
- Tests use real SQLite v6.

- [ ] **Step 1: Write failing repository tests** (insert change set with/without items, stale marks via COALESCE, resolve + change-set status transitions, mark applied + refresh, rebuild deps replaces rule edges but keeps manual edges, overview shape/order/target resolution, applied candidate selection).
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement helpers and repository**
- [ ] **Step 4: Run focused tests**
- [ ] **Step 5: Commit** `feat: add impact repository and stale chapter tracking`

---

### Task 4: Canon revision lifecycle (start revision and current-revision selection)

**Files:**
- Modify: `packages/server/src/repositories/chapterRepository.ts`, `packages/server/src/services/chapterService.ts`
- Test: `packages/server/src/repositories/chapterRepository.test.ts`, `packages/server/src/services/chapterService.test.ts`

**Interfaces:**
- `ChapterRepository.startRevision(chapterId: string): ChapterView` — requires chapter exists (`NOT_FOUND('章节不存在')`), `status === 'canon'` and `canonRevisionId` non-null (`INVALID_INPUT('只有已定稿章节可以修订')`), no existing draft revision (`INVALID_INPUT('章节已有未定稿的草稿')`). Creates a new draft revision: content = canon revision content, revisionNo = max+1, `parentRevisionId = canonRevisionId`, `rootRevisionId = canonRow.rootRevisionId ?? canonRevisionId`, `source='human'`, `model=null`, `promptVersionId=null`, `contextJson=null`, `analysisStatus='none'`, `status='draft'`; stages a draft summary copied from the active chapter summary (superseding prior draft summaries, `sourceRevisionIdsJson=[newId]`, `model=null`); sets chapter `status='drafting'`, `wordCount=canonRevision.wordCount` (canonRevisionId unchanged). Returns `get(chapterId)`.
- `ChapterRepository.beginRevision(chapterId: string, draft: ChapterDraft, meta: ChapterDraftMeta): ChapterView` — same preconditions and creation, but content/summary/meta (model, promptVersionId, source, contextJson) come from the caller (repair job). Shared private helper with startRevision.
- `currentRevision(chapterId, canonRevisionId)`: prefer the chapter's latest `status='draft'` revision (highest `revision_no`) when one exists; otherwise the canon revision. `get()` chooses the summary status from the current revision's status (`draft` summary for a draft current revision, `active` for canon). Existing draft-only and canon-only behavior unchanged.
- `ChapterService.startRevision(chapterId): ChapterView` delegates.
- Tests: startRevision copies content/summary/lineage; chapter becomes drafting; `get()` returns the new draft revision and its staged summary; old canon revision and active summary remain intact; second call rejects; planned/drafting chapters reject; updateDraft + analysis stale work on the revision; beginRevision persists model/promptVersionId/source/contextJson; existing canon/draft behavior tests still pass.

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement startRevision/beginRevision and revision selection**
- [ ] **Step 4: Run focused tests**
- [ ] **Step 5: Commit** `feat: start canon chapter revisions as draft revisions`

---

### Task 5: Revised Canon commit — ledger replacement, impacts, dependencies, stale marks

**Files:**
- Modify: `packages/server/src/repositories/chapterRepository.ts`
- Modify: `packages/server/src/services/chapterAnalysisService.ts`, `packages/server/src/services/chapterContext.ts` (prior-state slice strictly before the chapter)
- Test: `packages/server/src/repositories/chapterRepository.test.ts`, `packages/server/src/services/chapterAnalysisService.test.ts`, `packages/server/src/services/chapterContext.test.ts`

**Interfaces:**
- Prior-state slice: `ChapterAnalysisService.analyze` and `ChapterContextService.assemble` call `consistency.stateSlice(order - 1, …)` so a revision is analyzed/generated against state strictly before its chapter (normal drafts have no own rows, so behavior is unchanged); update any tests that relied on own-chapter rows.
- `ChapterRepository.commit` extension (same transaction; existing preconditions/gate/plan/summary/blocker checks unchanged):
  - Read `chapter.canonRevisionId` before promotion; `isRevision = canonRevisionId !== null`.
  - Load latest completed run candidate rows once; parse applied candidates (not rejected, accepted or confidence >= 0.8). On a revision, compute `oldFacts` = active facts with `asserted_in_chapter_id = chapterId` (snapshots, before supersede), `newFacts` from applied fact candidates, `replantedTitles` = normalized titles of applied foreshadow `plant` candidates.
  - Revision ledger prep before `applyCommitCandidates`:
    1. Supersede all old active facts of the chapter (`status='superseded'`, `updated_at=now`); after applying new facts, set `superseded_by_id` on old facts matched by `factSemanticKey` to the corresponding new fact id.
    2. Delete old `events` where `chapter_id = chapterId`; delete old `knowledge` where `learned_in_chapter_id = chapterId`; delete old `foreshadow_links` where `chapter_id = chapterId`.
    3. Revert `foreshadows` with `resolved_chapter_id = chapterId` to `status='open'`, `resolved_chapter_id=NULL`, `payoff_quote=NULL`; for `foreshadows` with `planted_chapter_id = chapterId` whose normalized title is not in `replantedTitles`, set `status='abandoned'` when currently `open` (resolved ones are left for impact reporting).
    4. `applyForeshadowPlant` reuses an existing foreshadow with the same `planted_chapter_id` and normalized title when present (update description/related entities/due chapter/setup quote, keep its status/id) instead of inserting a duplicate; otherwise inserts as before.
  - After applying candidates and before rebuilding dependencies: on a revision, build impact engine input from Task 2 using the **pre-rebuild** dependency rows, `factsById` of active facts after apply (includes downstream dependents), chapters map, entity names, and `loadLostForeshadowPayoffs(tx, chapterId, replantedTitles)`; call `analyzeChapterImpact`. Create a change set via `insertChangeSetInTx` (`scope='chapter'`, `targetId=chapterId`, `baseRevisionId=oldCanonRevisionId`, `newRevisionId=revisionId`, `summary` from engine, `items`) — even with zero items (`applied`). First commits create no change set.
  - Always (first commit and revision): call `markChapterImpactsAppliedInTx(tx, chapterId, now)`, then `rebuildRuleDependenciesInTx(tx, now)`; set the chapter's `consistency_status='ok'`, `stale_since=NULL`, `verified_ledger_version=ledgerVersion` in the chapter update (after stale marks from the new change set, which only target downstream chapters).
  - `applyCommitCandidates` returns applied fact ids per semantic key / applied facts for diffing; existing candidate status transitions and extraction stats unchanged. Audit unchanged except revision commits may keep the existing `chapter`/`approve` row.
  - Any failure rolls back everything (revision/summary/facts/events/knowledge/foreshadows/links/dependencies/change_sets/impact_items/evidence/stale marks/ledger version).
- Tests: removal of `has_ability` on revision commit creates change set + blocker impact on downstream `uses_ability` chapter and marks it stale; unchanged facts produce zero impacts and an `applied` change set; value change produces impact; old facts superseded (+ `superseded_by_id` for unchanged), old events/knowledge replaced; re-planted foreshadow reused, removed plant with downstream payoff yields high impact; first commit unchanged + dependency rebuild, no change set, consistency ok and verified ledger; commit of a chapter with pending impacts targeting it marks them applied, updates change set, clears stale; force failure rolls back all new tables/ledger/stale; commit gate still blocks blockers.

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement commit extension and prior-state slice change**
- [ ] **Step 4: Run focused tests + full server suite**
- [ ] **Step 5: Commit** `feat: commit canon revisions with ledger diff and downstream impacts`

---

### Task 6: Fact overrides — persistence, analysis application, and immediate corrections

**Files:**
- Create: `packages/server/src/services/factOverrides.ts`, `packages/server/src/repositories/factOverrideRepository.ts`, `packages/server/src/services/chapterFactsService.ts`
- Modify: `packages/server/src/services/chapterAnalysisService.ts` (apply overrides after extraction), `packages/server/src/ipc/handlers.ts` + all test construction sites of `ChapterAnalysisService` (add dependency), `packages/server/src/repositories/index.ts` (if barrel)
- Test: `packages/server/src/services/factOverrides.test.ts`, `packages/server/src/repositories/factOverrideRepository.test.ts`, `packages/server/src/services/chapterAnalysisService.test.ts`

**Interfaces:**
- `ActiveFactOverride { id, chapterId: string|null, action: FactOverrideAction, matchKey, payload: FactOverridePayload|null, reason, scope: FactOverrideScope }`; `applyFactOverridesToCandidates(candidates: readonly ExtractionCandidate[], overrides: readonly ActiveFactOverride[]): ExtractionCandidate[]`:
  - Only fact candidates are matched (events/knowledge/foreshadows pass through). Match key = `factSemanticKey` of the candidate fact.
  - `suppress`: drop matching fact candidates.
  - `replace`: for the first matching override per key, overlay provided payload fields (`subjectId`, `predicate`, `objectId`, `value`, ticks, `timePrecision`, `truthStatus`, `narrativeMode`) onto the candidate, set `confidence: 1`; synthetic quote remains candidate quote.
  - `assert`: if no candidate with the payload's key exists, append a fact candidate built from the payload (defaults `truthStatus='true'`, `narrativeMode='reality'`, `timePrecision='unknown'`, ticks null; `confidence: 1`, `quote: '作者修正：' + reason`). Matching candidate keeps existing.
  - Order deterministic: transformed original order then appended asserts in override creation order.
- `FactOverrideRepository { constructor(db: SqliteDatabase) }`:
  - `listActiveForChapter(chapterId: string): ActiveFactOverride[]` — `status='active'` and (`scope='project'` or (`scope='chapter'` and `chapter_id=chapterId`)); `scope='revision'` ignored in M5.
  - `getChapterFacts(chapterId: string): ChapterFactsView` — chapter exists (`NOT_FOUND('章节不存在')`); `canonRevisionId`, `editable = chapter.status==='canon' && canonRevisionId !== null`; active facts with `asserted_in_chapter_id=chapterId` joined to entities for subject/object names (ordered by created_at/rowid); active overrides for the chapter newest first; all entities `{id,name,type}` ordered by name for UI selectors.
  - `applyCorrection(input: FactCorrectionRequest): void` — one transaction:
    - Load chapter; require exists, `status==='canon'` and canon revision (`INVALID_INPUT('只有已定稿章节可以纠正事实')`); `reason.trim()` non-empty (`INVALID_INPUT('修正理由不能为空')`); validate action shape.
    - `suppress`/`replace`: `factId` must be an active fact with `asserted_in_chapter_id=chapterId` (`NOT_FOUND('事实不存在')`). `replace` patch must contain at least one of `objectId`, `value`, `truthStatus`, `narrativeMode` (`INVALID_INPUT('请提供要替换的内容')`); `objectId` if provided must exist in `entities` (`NOT_FOUND('实体不存在')`); `patch` cannot change subject/predicate (ignored/refused).
    - `assert`: `assertion` requires `subjectId` and `predicate`; entity ids must exist (`NOT_FOUND('实体不存在')`); defaults applied.
    - Insert active `fact_overrides` row (`chapter_id`, `scope='chapter'`, `target_fact_id` for suppress/replace, `match_key` = `factSemanticKey` of the original fact or asserted payload, `payload_json` = patch/assertion JSON or null, `reason`, `created_by='user'`, `status='active'`, timestamps).
    - Ledger mutation: `suppress` → old fact `status='retconned'`, updated; `replace` → old fact `status='superseded'`, `superseded_by_id=newId`; insert new active fact (same subject/predicate/revealed/asserted chapter/source revision/quote/confidence, patched fields, `created_at/updated_at=now`) + a `fact_reveals` row at the chapter order with the new truth/mode and `note='作者修正'`; `assert` → insert new active fact (`revealed/asserted` chapter, `revealed_in_order=chapter.order`, `source_revision_id=canonRevisionId`, `source_quote='作者修正：'+reason`, `confidence=1`) + reveal row (`note='作者修正'`).
    - Change set + impacts: for suppress/replace, engine input with `oldFacts=[oldFact]`, `newFacts = replace ? [newFact] : []`, pre-change dependency snapshot, facts map, chapters, entity names, lost foreshadow payoffs `[]`; prepend/merge an own-chapter mismatch item (`targetType='chapter'`, `targetId=chapterId`, `targetChapterId=chapterId`, `targetChapterOrder=chapter.order`, `targetChapterTitle=chapter.title`, severity `high`, reason `正文与作者修正不一致：正文仍支持「…」，账本已按修正更新。`, suggestedFix `修订本章正文使其与事实修正一致后重新定稿，或进行新的修正。`, `autoFixable=true`, evidence old fact + chapter) — merge with any downstream engine item targeting the same chapter using the Task 2 grouping rule. For `assert`, no own-chapter item; engine with `oldFacts=[]`, `newFacts=[newFact]` yields no items. Insert via `insertChangeSetInTx` with `scope='fact'`, `targetId = oldFactId` (suppress/replace) or `newFactId` (assert), base/new revision null, summary `事实修正：抑制/替换/补充事实「…」`; `rebuildRuleDependenciesInTx`; bump `project.ledger_version` by 1; insert `audit_log` (`entityType='fact'`, `entityId` fact id, `action='update'`, `actor='user'`, `reason`, `afterJson` with overrideId/action).
  - `ChapterFactsService { constructor(deps: { chapters: ChapterRepository; overrides: FactOverrideRepository }) }` with `getFacts(chapterId): ChapterFactsView` and `correct(input: FactCorrectionRequest): ChapterFactsView` (validate via repo then return `getFacts`).
- `ChapterAnalysisServiceDeps` gains `factOverrides: FactOverrideRepository`; in `analyze` after `extraction.extract`, `const candidates = applyFactOverridesToCandidates(extracted.candidates, this.factOverrides.listActiveForChapter(chapterId))`, run L0 and `completeAnalysis` with these candidates and stats `{chapterTime, total: candidates.length, pending: candidates.length, accepted: 0, rejected: 0}` (keeping `dropped` only in extraction stats if needed; extraction run stats use final candidates count). Update all `new ChapterAnalysisService({...})` construction sites (handlers runtime, tests).
- Tests: pure apply overrides (suppress/replace/assert ordering/defaults/no duplicate); repository suppress/replace/assert ledger rows, reveals, overrides row, change_set/impact/stale, ledger version bump, audit, non-canon/unknown/empty-reason errors; analysis suppresses/replaces/asserts before L0 and persistence; persisted override survives re-analysis and is applied again; dependency/stale behavior when suppressed ability is used downstream.

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement helpers, repository, service, analysis integration**
- [ ] **Step 4: Run focused tests + full server suite**
- [ ] **Step 5: Commit** `feat: add persistent fact overrides and fact corrections`

---

### Task 7: L0 review exceptions and context injection

**Files:**
- Modify: `packages/server/src/repositories/consistencyRepository.ts`, `packages/server/src/services/chapterReviewService.ts`, `packages/server/src/services/chapterContext.ts`, `packages/server/src/ai/prompts.ts` (only if a prompt constant is needed — context sections are data, no prompt change required)
- Test: `packages/server/src/repositories/consistencyRepository.test.ts`, `packages/server/src/services/chapterReviewService.test.ts`, `packages/server/src/services/chapterContext.test.ts`, `packages/server/src/repositories/chapterRepository.test.ts`

**Interfaces:**
- `ChapterReviewService.addException(issueId: string, reason: string, scope: ConsistencyExceptionScope): ChapterReviewView`:
  - Reason trimmed non-empty → `INVALID_INPUT('例外理由不能为空')`; scope must be in `CONSISTENCY_EXCEPTION_SCOPES`; unknown issue → `NOT_FOUND('问题不存在')`; not open → `INVALID_INPUT('只能处理未处理的问题')`; only `layer==='L0' && severity==='blocker'` → otherwise `INVALID_INPUT('只有阻断定稿的 L0 硬冲突可以标为例外')`.
  - Insert `consistency_exceptions` (`target_type='issue'`, `target_id=issueId`, `reason`, `scope`, `created_by='user'`, `created_at=now`); update `review_issues.status='exception'`, `exception_id=id`, `resolution_reason=reason`, `updated_at=now`, then return `getView(issue.chapterId)`.
- `ChapterReviewService.revokeException(exceptionId: string): ChapterReviewView`: unknown → `NOT_FOUND('例外不存在')`; already revoked → `INVALID_INPUT('例外已撤销')`; set `revoked_at=now`; reopen linked issues (`status='open'`, `exception_id=NULL`, `resolution_reason=NULL`, `updated_at=now`); return `getView(chapterId)` of the linked issue run.
- `dismissIssue` L0-blocker message becomes `L0 硬冲突不能驳回，请修复或标为例外`; update M4 tests/mock/UI copies accordingly (UI changes are Task 10).
- `listReviewIssues` maps `exceptionId` and `exceptionScope` by left-joining `consistency_exceptions` on `exception_id`.
- Commit gate remains open blockers only; add tests: open blocker blocks, exception unblocks commit, revoke reopens and blocks again.
- `ConsistencyRepository.listActiveExceptionsForChapter(chapterId: string): { id: string; reason: string; scope: ConsistencyExceptionScope }[]` — active (`revoked_at IS NULL`) exceptions whose target issue's review run targets this chapter with scope `chapter`, plus all active `book`-scoped exceptions; ordered by created_at/rowid.
- `ChapterContextService`: add a non-droppable `exceptions` section (id `exceptions`, label `作者声明例外`) after `anchors` when non-empty; content lines `- ${reason}` (optionally `（范围：本章/全书）`); update `applyBudget` so `exceptions` is never dropped (add to the never-drop set alongside story/chapter-plan/anchors). Tests: chapter-scope only its chapter, book applies all chapters, revoked excluded, section content and budget.
- Update `packages/ui/src/test/mockApi.ts` `makeReviewIssueView` and any M4 UI test expecting the old M5 wording only when their type/tests require (Task 10 updates UI copy/tests).

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement exception repository methods, service methods, issue mapping, context section**
- [ ] **Step 4: Run focused tests + full server suite**
- [ ] **Step 5: Commit** `feat: add scoped L0 review exceptions and context notes`

---

### Task 8: Impact service, preview, overview, repair job

**Files:**
- Create: `packages/server/src/services/impactService.ts`, `packages/server/src/services/impactRepairJobService.ts`
- Modify: `packages/server/src/ai/prompts.ts` (repair prompt constant), `packages/server/src/repositories/chapterRepository.ts` (expose/verify beginRevision from Task 4)
- Test: `packages/server/src/services/impactService.test.ts`, `packages/server/src/services/impactRepairJobService.test.ts`, `packages/server/src/ai/prompts.test.ts`

**Interfaces:**
- `ImpactService` deps `{ chapters: ChapterRepository; impact: ImpactRepository; facts? no }`:
  - `previewImpact(chapterId: string, revisionId: string): ImpactPreview`:
    - `view = chapters.get(chapterId)` (throws NOT_FOUND); revision must be current draft revision (`INVALID_INPUT('只能预览当前版本的修订影响')`); if `chapter.canonRevisionId === null` return `{chapterId, revisionId, summary: '首次定稿不会影响下游章节', items: []}` without requiring analysis; otherwise require latest completed extraction run/candidates (`INVALID_INPUT('请先完成本章分析')`).
    - Compute old facts (active facts asserted in chapter), new facts (Task 2/3 applied fact candidates mapped to snapshots), snapshot/dependencies/facts map/chapters/entity names, replanted titles from applied plant candidates, lost foreshadow payoffs; call `analyzeChapterImpact`; return summary + items mapped to `ImpactPreviewItem` (`targetChapterId` → targetChapterId/Order/Title); **no DB writes**.
  - `getOverview(): ConsistencyOverview` → `impact.getOverview()`.
  - `resolveImpact(itemId: string, action: 'dismiss'|'exception', reason: string): ConsistencyOverview` — reason trimmed non-empty (`INVALID_INPUT('处理理由不能为空')`); item exists (`NOT_FOUND('影响项不存在')`); pending (`INVALID_INPUT('只能处理待处理的影响项')`); `impact.resolveImpactItem`; return overview.
- `REPAIR_PROMPT_VERSION_ID = 'chapter.repair.v1'`; `REPAIR_SYSTEM` Chinese system prompt: minimally revise the chapter to resolve the stated consistency impact while keeping plan/anchors/context and outputting `{content, summary}` (JSON only, same structure as `CHAPTER_SYSTEM`); existing `buildChapterPrompt(preview)` is reused with the impact instruction embedded as the preview `instruction` section.
- `ImpactRepairJobService` deps `{ projectId, impact: ImpactRepository, chapters: ChapterRepository, context: ChapterContextService, analysis: ChapterAnalysisService, jobs: JobRunner, usage: UsageRepository, resolveAi }`:
  - `startRepair(impactItemId: string): JobRecord`: load item (`NOT_FOUND('影响项不存在')`); pending (`INVALID_INPUT('只能为待处理的影响项生成修复草稿')`); `targetType==='chapter'` (`INVALID_INPUT('只有章节影响项可以生成修复草稿')`); target chapter exists (`NOT_FOUND('目标章节不存在')`); chapter `status==='canon'` (`INVALID_INPUT('目标章节不是已定稿状态')` or `INVALID_INPUT('目标章节已有草稿，请直接处理该草稿')` when drafting). Start `jobs.start('impact', {impactItemId}, handler, {targetType:'chapter', targetId: chapterId})`.
  - Handler: progress 0.05 → resolveAi → 0.15; build instruction string from item reason/suggestedFix/evidence quotes (≤2000 chars); `preview = context.preview(chapterId, instruction)`; `generateStructured` with `ChapterDraftSchema`, `REPAIR_SYSTEM`, `buildChapterPrompt(preview)`, label `修复草稿`, maxTokens 8000, signal, onUsage records ledger feature `impact` + progress 0.65; abort check after provider (`AI_CANCELLED`); `view = chapters.beginRevision(chapterId, draft, {model, promptVersionId: REPAIR_PROMPT_VERSION_ID, source:'ai', contextJson: JSON.stringify(preview)})`; progress 0.75; `wait` analysis: `analysis.analyze({chapterId, revisionId: view.revision!.id, provider, model, signal, onUsage: record feature 'extraction' + progress 0.9})`; progress 0.95; return `{chapterId, revisionId, impactItemId}`. Analysis failure keeps the saved draft and fails the job. Output missing revision → `INTERNAL('修复草稿未保存')`.
- Tests: preview writes nothing (tables unchanged, no deps rebuilt), first-commit preview empty, non-current revision rejected, not-ready rejected, blocked ability removal preview items match engine; overview delegation; resolve validation + status transitions; repair job with Fake provider creates draft revision (parent canon), staged summary, context snapshot, analysis ready, ledger `impact`+`extraction` usage, output ids; rejects non-canon/drafting/non-pending; analysis failure keeps draft error.

- [ ] **Step 1: Write failing tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement prompt, ImpactService, ImpactRepairJobService**
- [ ] **Step 4: Run focused tests + full server suite**
- [ ] **Step 5: Commit** `feat: add impact preview, overview, and repair draft jobs`

---

### Task 9: M5 IPC channels, typed client, and mocks

**Files:**
- Modify: `packages/core/src/ipc.ts`, `packages/core/src/ipc.test.ts`
- Modify: `packages/server/src/ipc/handlers.ts`, `packages/server/src/ipc/handlers.test.ts`
- Modify: `packages/ui/src/lib/api.ts`, `packages/ui/src/lib/api.test.ts`, `packages/ui/src/test/mockApi.ts`
- Test: full workspace

**Interfaces:**
- 9 new channels (35 + 9 = 44):
  - `chapters:startRevision` `{chapterId}` → `ChapterView`
  - `chapters:previewImpact` `{chapterId, revisionId}` → `ImpactPreview`
  - `chapters:facts` `{chapterId}` → `ChapterFactsView`
  - `facts:correct` `FactCorrectionRequest` → `ChapterFactsView`
  - `consistency:overview` `void` → `ConsistencyOverview`
  - `impacts:generateRepair` `{impactItemId}` → `JobRecord`
  - `impacts:resolve` `{impactItemId, action: 'dismiss'|'exception', reason}` → `ConsistencyOverview`
  - `reviews:exception` `{issueId, reason, scope: ConsistencyExceptionScope}` → `ChapterReviewView`
  - `reviews:revokeException` `{exceptionId}` → `ChapterReviewView`
- Core channels keys: `chaptersStartRevision`, `chaptersPreviewImpact`, `chaptersFacts`, `factsCorrect`, `consistencyOverview`, `impactsGenerateRepair`, `impactsResolve`, `reviewsException`, `reviewsRevokeException`; update `EXPECTED_CHANNELS`, count 44, namespace regex (already includes `candidates|reviews`; add `facts|consistency|impacts`); strict input schemas and output `ChapterViewSchema`, `ImpactPreviewSchema`, `ChapterFactsViewSchema`, `FactCorrectionRequestSchema`, `ConsistencyOverviewSchema`, `JobRecordSchema`, `ChapterReviewViewSchema`.
- Handler runtime (`ProjectRuntime`) adds `impact: ImpactRepository`, `factOverrides: FactOverrideRepository`, `chapterFacts: ChapterFactsService`, `impactService: ImpactService`, `impactJobs: ImpactRepairJobService`; construct `ChapterAnalysisService` with `factOverrides`; on runtime build call `impact.rebuildRuleDependencies()` once (backfill rule edges for existing projects) before services; review/exception methods already on `ChapterReviewService`.
- Handlers:
  - startRevision → `chapterService.startRevision`
  - previewImpact → `impactService.previewImpact`
  - chapters:facts → `chapterFacts.getFacts`
  - facts:correct → `chapterFacts.correct`
  - consistency:overview → `impactService.getOverview`
  - impacts:generateRepair → `impactJobs.startRepair`
  - impacts:resolve → `impactService.resolveImpact`
  - reviews:exception → `review.addException(issueId, reason, scope)`
  - reviews:revokeException → `review.revokeException(exceptionId)`
- `UiApi`: `chapters.startRevision`, `chapters.previewImpact`, `chapters.facts`; new `facts: { correct }`; `consistency: { overview }`; `impacts: { generateRepair, resolve }`; `reviews.exception`, `reviews.revokeException`.
- `mockApi`: factories `makeImpactItemView`, `makeChangeSetView`, `makeStaleChapterView`, `makeConsistencyOverview`, `makeImpactPreview`, `makeChapterFactView`, `makeChapterFactsView`, `makeFactOverrideView`; overrides for all new methods with typed defaults (`startRevision` returns drafting view with new revision; `previewImpact` empty; `facts` empty; `correct` empty facts view; `overview` empty; `generateRepair` job type `impact`; `resolve` empty overview; `exception`/`revokeException` review view).
- Tests: 44-channel alignment; strict input rejection for every new channel; handlers against real repos cover startRevision, preview without writes, facts/correct, overview, resolve, exception/revoke, repair job start; UI INVOCATIONS for 9 methods; mock defaults type-complete.

- [ ] **Step 1: Write failing contract/client/handler tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement contract, handlers/runtime, client, mocks**
- [ ] **Step 4: Run full workspace**
- [ ] **Step 5: Commit** `feat: expose M5 revision, impact, facts, and exception IPC`

---

### Task 10: ChapterPage revision, impact preview, facts panel, and exception UI

**Files:**
- Create: `packages/ui/src/components/ChapterFactsPanel.tsx`
- Modify: `packages/ui/src/pages/ChapterPage.tsx`, `packages/ui/src/components/ChapterReviewPanel.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/components/ChapterFactsPanel.test.tsx`, `packages/ui/src/components/ChapterReviewPanel.test.tsx`, `packages/ui/src/pages/ChapterPage.test.tsx`

**Interfaces / behavior:**
- **Canon revision:** when the loaded chapter is canon (`chapter.status === 'canon'`), show `修订本章` (near existing 定稿/editor actions). Click calls `api.chapters.startRevision({chapterId})`; on success adopt returned `ChapterView` as editor state (content, revision, refs, frozen=false, committed=false, saveState `已保存`), refresh analysis (`chapters.analysis`), reset review refresh token; editor becomes editable; errors show typed alert. Existing autosave/dirty flush/navigation/commit behavior unchanged otherwise.
- **Preview impact:** when `chapter.canonRevisionId !== null` and current revision is a draft, show `预览影响` button; click calls `api.chapters.previewImpact({chapterId, revisionId})`; render summary and items (target chapter title/order, severity, reason, suggestedFix) in a panel/section in the aside; empty items show `未发现受影响的下游章节。`; errors typed; clear preview when chapter/revision changes. No writes.
- **Review panel — facts tab:** add tab `事实` (id `facts`, label `事实`) to the existing tabs; renders `<ChapterFactsPanel api chapterId refreshToken onChanged />` inside the tab panel. Existing tabs/behavior preserved; update M4 tests for the fifth tab.
  - `ChapterFactsPanel` loads `api.chapters.facts({chapterId})` on mount/chapterId/refreshToken change; retry on error; shows hint when `!editable` (`本章尚未定稿，暂无可纠正的事实` or `当前章节有未定稿草稿，定稿后再纠正事实` when `canonRevisionId` non-null).
  - Facts list: readable line (`subjectName predicate objectName/value`, truth/mode badges, valid ticks, quote). When editable: per fact `纠正` actions:
    - `抑制` → inline reason input + confirm; blank reason blocked; calls `api.facts.correct({chapterId, action:'suppress', factId, reason})`; adopt returned view; call `onChanged`.
    - `替换` → inline form: optional `新值` text (blank means leave unchanged? Implementation: include `value` only when field edited/changed; simplest: input prefilled with current value; patch `{ value: input }` unless unchanged; plus optional object select `替换为实体` with `（不修改）` default) + reason; calls `api.facts.correct({chapterId, action:'replace', factId, patch, reason})`.
    - Errors show alert (`修正失败`) and keep view usable.
  - `补充事实` form (when editable): subject entity select, predicate select (`FACT_PREDICATES`), optional object entity select, optional value input, truth/mode selects default `true`/`reality`, reason input; blank required fields/reason blocked; calls `api.facts.correct({chapterId, action:'assert', assertion: {...}, reason})`; adopt returned view; `onChanged`.
  - Overrides list: active overrides with action, reason, match key; read-only display.
- **Review panel — L0 exceptions:** replace the M4 static blocker note with an exception form for open L0 blockers: reason input, scope select (`chapter` 本章 / `book` 全书), `标为例外` button; blank reason blocked locally; calls `api.reviews.exception({issueId, reason, scope})`, adopts returned view, calls `onChanged`; errors alert keep view. Issues with status `exception` show `已标例外` + reason/scope and `撤销例外` button calling `api.reviews.revokeException({exceptionId})`; open blockers still have no dismiss control. Update M4 tests that expected the static M5 note.
- `onChanged` (existing prop) continues to refresh analysis; ChapterPage passes the same handler to the facts panel.
- CSS using existing tokens; no Tailwind/new dependencies.
- Tests cover: canon `修订本章` flow; preview render/error/clear; facts panel load/suppress/replace/assert/blank-reason/error/non-editable; exception add/revoke/blank/error and blocker without dismiss; existing 39 ChapterPage tests updated only where copy/tab count changed and remain green.

- [ ] **Step 1: Write failing UI tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement components and styles**
- [ ] **Step 4: Run full UI suite**
- [ ] **Step 5: Commit** `feat: add revision, impact preview, facts, and exception UI to the editor`

---

### Task 11: Consistency page, studio entry, and stale markers

**Files:**
- Create: `packages/ui/src/pages/ConsistencyPage.tsx`
- Modify: `packages/ui/src/pages/StudioPage.tsx`, `packages/ui/src/App.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/ConsistencyPage.test.tsx`, `packages/ui/src/pages/StudioPage.test.tsx`, `packages/ui/src/App.test.tsx`

**Interfaces / behavior:**
- `AppView` gains `'consistency'`; `StudioPageProps` gains optional `onConsistency?: () => void`; when provided, the rail includes `{ id: 'consistency', label: '一致性', onSelect: onConsistency }`; App renders `ConsistencyPage` with `api`, `onBack` (studio), `onOpenChapter`; existing StudioPage tests without the prop stay unchanged.
- `StudioPage`: best-effort `api.consistency.overview()` load on mount; failures are ignored (studio still works); show a rail/header indicator with pending impact count (e.g. label `一致性 (${pendingCount})` or badge) and a `待修复` badge/marker on chapter list items whose id appears in `staleChapters`.
- `ConsistencyPage`:
  - Loads `api.consistency.overview()`; loading / error+retry / ready states.
  - Header with back button to studio; summary: ledger version, stale chapter count, pending impact counts by severity (`blocker/high/medium/low`).
  - Stale chapters section: chapter order/title, staleSince, pending count, `打开章节` button (`onOpenChapter`).
  - Impact items list: severity, target chapter title, status, reason, suggestedFix, evidence quotes, resolutionReason when resolved. Pending actions:
    - If `targetChapterStatus === 'drafting'`: button `打开草稿` → `onOpenChapter(targetChapterId)`.
    - Else `生成修复草稿` → `api.impacts.generateRepair({impactItemId})`; store job id, poll with `useJob`; while queued/running show progress and disable; on `done` reload overview and call `onOpenChapter(targetChapterId)` if present (parse `outputJson` falls back to targetChapterId); on `error` show `job.error`; poll errors alert + retry; starting errors typed.
    - `驳回` and `标为例外`: inline reason input + confirm; blank reason blocked locally; call `api.impacts.resolve({impactItemId, action, reason})` and adopt returned overview as state; errors alert keep view usable.
  - Change sets section: scope/target summary, status badge, summary text, item counts, created time; empty state `暂无修订记录。`; no stale/impacts `暂无一致性债。`
- Tests: renders overview, severity counts, stale chapters open, change sets; pending actions call APIs with exact payloads and update state; blank reason guard; repair job polls to done, reloads overview, opens target chapter; job error/poll error/start error; drafting target shows open draft; StudioPage rail entry + stale badge + overview failure tolerated; App navigation.

- [ ] **Step 1: Write failing UI tests**
- [ ] **Step 2: Run tests to verify they fail**
- [ ] **Step 3: Implement page, routing, studio integration, styles**
- [ ] **Step 4: Run full UI suite**
- [ ] **Step 5: Commit** `feat: add consistency and impact page with studio entry`

---

### Task 12: End-to-end M5 flow, docs, and closeout

**Files:**
- Create: `packages/server/src/integration/m5Flow.test.ts`
- Modify: `README.md`, `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-14-novel-studio-m5-closeout.md`
- Test: full gates

**Interfaces:**
- Integration fixture follows `m4Flow.test.ts`: temp workspace, real `library.db` + `project.db` (v6), registry/repos/services (`ChapterRepository`, `ConsistencyRepository`, `ImpactRepository`, `FactOverrideRepository`, `ChapterService`, `ChapterAnalysisService`, `ImpactService`, `ImpactRepairJobService`, `ChapterContextService`, `JobRunner`, `UsageRepository`), `FakeAiProvider` via `resolveAi`; approved blueprint with three chapters; bounded polling (5s/5ms), cleanup in finally.
- Scenarios:
  1. **Revision → impact → repair → commit:** chapter 1 canon with `has_ability 灵视`; chapter 2 canon with `uses_ability 灵视` (dependency edge exists). `startRevision(1)` → edit content → analyze (fake extraction without `has_ability`) → `previewImpact` returns the chapter 2 blocker item and writes nothing → commit revision 1: old fact superseded, change set `ready`, impact item on chapter 2 pending, chapter 2 `consistency_status='stale'`, ledger version bumped, old canon revision/summary superseded. `startRepair(impactItemId)` job → new draft revision for chapter 2 + ready analysis + `impact`/`extraction` usage → commit chapter 2 (fake extraction with an ability it has) → impact item `applied`, change set `applied`, chapter 2 `ok` with `verified_ledger_version = ledger_version`, dependencies rebuilt.
  2. **Fact override persistence:** suppress a chapter 1 fact via `ChapterFactsService.correct` → own-chapter mismatch item + downstream stale; re-analyze a revision of chapter 1 with fake extraction re-emitting the suppressed fact → candidate absent from working set (override applied); assert a fact → persisted into ledger; replace a fact → old retconned/superseded + new active.
  3. **Exception:** draft with an open L0 blocker → commit rejects; `addException` → issue `exception` → commit succeeds; `revokeException` → issue reopens → a new draft commit blocks again.
  4. **Preview/no-write & first commit:** preview leaves change_sets/impacts/stale/deps unchanged; first commit creates no change set and sets consistency ok/verified ledger.
- Docs: README M5 implemented scope/limits (chapter revision + fact corrections + deterministic dependency impacts + repair drafts + exceptions; deferred: L2/L3, Bible/plan/anchor impact, rollback UI, story doctor NL corrections/fact_corrections, export blocking, currency/budgets, batch); `docs/02-data-model.md` M5 implementation notes (v6 tables, revision commit rules, deterministic dependency rules, override application order, exceptions, impact/change-set lifecycle); closeout mirroring M4 with real gate numbers and manual-smoke note (no Electron smoke; no real provider/key).
- Steps: failing integration → fixture/docs → full gates (typecheck/test/lint/build) → commit `test: add M5 revision flow and closeout docs`.

---

## Self-Review

- **Spec coverage:** chapter revision and preview (§10.1–10.2), deterministic dependency impact (§10.3, §5.2), repair workflow (§10.4, §9.1), fact overrides (§10.1, data-model §4.7, §8.2.2), exceptions (§10.6, §9.3), stale/consistency debt (§8.2.1), context exceptions and prior-state slice (§7, §8.2). Explicitly deferred and named in README/closeout: Bible/plan/anchor coarse impact, rollback UI, LLM semantic impact, L2/L3, fact_corrections/story doctor, export, currency/budgets, batch.
- **Type consistency:** Task 1 defines every view/schema used by Tasks 2–11 (`ImpactItemDraft` in Task 2, `FactSnapshot` shared by Tasks 2/3/5/6/8, `ChapterFactsView`/`FactCorrectionRequest` Tasks 1/6/9/10, `ConsistencyOverview` Tasks 3/8/9/11, `ImpactPreview` Tasks 8/9/10); Task 4 `beginRevision` is consumed by Task 8 repair job; Task 7 exception methods are consumed by Task 9 IPC and Task 10 UI.
- **Review Focus mapping:** atomicity/isolation Task 4/5/12; prior-state + exceptions Task 5/7/12; impact correctness Task 2/3/5/8/12; override persistence Task 6/12; repair honesty Task 8/9/10/11/12.
- **Proportion:** task-level interfaces, exact rules, copy, and error messages are pinned; implementation bodies are left to the implementer.
