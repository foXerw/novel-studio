# Novel Studio M4 — Review, Candidates, and Context Inspector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make per-chapter review usable: run L1 AI review, show L0/L1 issues with dismissal, resolve pending extraction candidates, inspect the exact context used for generation, and see review token cost.

**Architecture:** M4 adds a schema v4 with a stored generation-context snapshot and review resolution reasons. An L1 review job reads the chapter, plan, current state slice, and recent summaries, returns validated advisory issues, and stores them in `review_runs`/`review_issues`. Pending candidates can be accepted/rejected while the chapter is a draft; accepted low-confidence candidates are applied at Canon commit. A single `chapters:review` view combines issues, runs, candidates, the generation context, and project usage for the editor panel.

**Tech Stack:** Existing M1–M3 stack. No new dependencies.

**Spec:** `docs/01-design.md` §6.5, §9.1–9.6, §14–15; `docs/02-data-model.md` §4.5–4.7, §5.1; `docs/03-ui-design.md` §4.3, §5.6, §5.8, §5.10; `docs/04-user-guide.md` §8, §10, §11.1.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese copy; no new dependencies; no Tailwind.
- L1 issues are advisory and never block Canon; only L0 blockers block commit.
- L1 prompt/schema is versioned; every issue carries severity, category, title, description, suggestion, anchor quote (verbatim or null), and confidence. Invalid quotes are dropped; one repair retry via `generateStructured`; usage is recorded on the review run.
- Candidate accept/reject applies only to the current draft revision in M4. Accepted candidates are applied at commit even below the 0.8 auto-accept threshold; rejected candidates stay rejected. Post-canon candidate resolution, overrides, and story-doctor corrections are M5.
- Generation context is stored on the generated revision as a JSON snapshot; the inspector shows the actual injected sections/tokens/dropped items, not a reconstructed live preview. Older revisions may have null snapshots.
- Review dismissal stores a reason; dismissed issues are not re-created on re-review when their dedup key matches. L0 blocker dismissal is not allowed in M4 (exceptions are M5).
- No L2/L3, impact analysis, Canon revision, export, project-wide review inbox, batch actions, or exceptions in M4. The chapter inspector is the M4 issue panel.
- Project usage summary is read-only and per active project; M4 does not add budgets/enforcement.
- R17/R18, content/canon rules, analysis CAS, and L0 behavior remain binding.

## Review Focus

1. **Advisory vs blocking:** L1 issues never block commit; only open L0 blockers do. A dismissed L0 blocker must not unlock commit (dismissal is disabled/rejected).
2. **Candidate truth:** accepted low-confidence candidates enter only at commit, rejected candidates never enter; draft candidates are not visible as facts; post-canon actions are rejected with a typed message.
3. **Context fidelity:** the inspector shows the exact snapshot used, including dropped sections/tokens; it must not silently substitute the current live preview.
4. **Re-review dedup:** dismissed L1 issues with the same dedup key are not recreated; superseded open L1 issues are closed rather than duplicated.
5. **Usage honesty:** L1 token totals include repair attempts; missing usage is not displayed as zero-cost success.

---

### Task 1: Schema v4 and M4 domain types

**Files:** `packages/server/src/db/migrations/project/004_review.sql`, `projectMigrations.ts`, `projectSchema.ts`; `packages/core/src/enums.ts`, `types.ts`, `schemas.ts`; tests.

**Interfaces:**
- Migration v4: `ALTER TABLE chapter_revisions ADD COLUMN context_json TEXT`; `ALTER TABLE review_issues ADD COLUMN resolution_reason TEXT`.
- Types: `L1IssuePayload`, `L1Review`, `ReviewIssueView`, `ReviewRunView`, `CandidateView`, `UsageSummary`, `ChapterReviewView`.
- `ReviewIssueView`: id/runId/layer/severity/category/title/description/suggestion/anchorQuote/status/dedupKey/resolutionReason/createdAt.
- `CandidateView`: id/kind/payload/confidence/sourceQuote/status/createdAt.
- `ChapterReviewView`: chapterId/revisionId/runs/issues/candidates/context: ChapterContextPreview|null/usage: UsageSummary.
- `L1IssuePayloadSchema`: severity `high|medium|low|info`, category enum (`consistency|knowledge|timeline|foreshadow|plan|pacing|character|prose|continuity|style`), title/description/suggestion strings, anchorQuote nullable max 300, confidence 0..1; `L1ReviewSchema { issues: L1IssuePayload[] }` strict.
- `UsageSummary`: inputTokens/outputTokens/cachedTokens + byFeature `{feature,inputTokens,outputTokens}`.

**Steps:** failing migration/schema tests → implement → focused tests → commit `feat: add M4 review schema and types`.

---

### Task 2: Candidate resolution for drafts and commit inclusion

**Files:** `consistencyRepository.ts`, `chapterRepository.ts` (commit acceptance query), `chapterService.ts`; tests.

**Interfaces:**
- `ConsistencyRepository.listCandidates(chapterId, revisionId?): CandidateView[]` (pending + accepted/rejected for the current revision, newest first).
- `acceptCandidate(candidateId): CandidateView` and `rejectCandidate(candidateId): CandidateView`. Only a candidate whose revision is `draft` can be resolved; canon → `INVALID_INPUT('已定稿章节的候选请在 M5 修正中处理')`.
- Accept sets `status='accepted'`, `resolved_at`; reject sets `status='rejected'`.
- `ChapterRepository.commit` applies candidates when `confidence >= 0.8 OR status='accepted'`; rejected/low-confidence untouched.
- Tests: draft accept/reject, canon rejection, accepted low-confidence applied at commit, rejected never applied, current-revision scoping.

**Steps:** failing repo/service tests → implement → full server suite → commit `feat: resolve extraction candidates on drafts`.

---

### Task 3: Persist generation context snapshots

**Files:** `chapterRepository.ts`, `chapterService.ts`, `chapterJobService.ts`; tests.

**Interfaces:**
- `ChapterRepository.createDraft(..., meta: { model, promptVersionId, source, contextJson?: string|null })` stores `context_json`.
- `ChapterService.generateDraft` passes `JSON.stringify(preview)` for the context used to generate the draft.
- `ChapterRepository.getContext(chapterId, revisionId?): ChapterContextPreview | null` parses `context_json`, validates with `ChapterContextPreviewSchema`; corrupt → null.
- Tests: snapshot equals the preview used; older/null; corrupt returns null.

**Steps:** failing tests → implement → focused tests → commit `feat: store generation context snapshots`.

---

### Task 4: L1 review prompt and service

**Files:** `ai/prompts.ts`, `services/chapterReviewService.ts`, `services/chapterReviewJobService.ts`, `repositories/consistencyRepository.ts` (dismissal and review view data); tests.

**Interfaces:**
- `L1_REVIEW_SYSTEM`, `L1_REVIEW_PROMPT_VERSION_ID = 'chapter.reviewL1.v1'`, `buildL1ReviewPrompt({chapter, plan, anchors, stateSlice, recentSummaries, rubric})`.
- `ChapterReviewService.run({chapterId, revisionId, provider, model, signal?, onUsage?}): Promise<ChapterReviewView>`:
  - loads chapter/revision/blueprint/state slice;
  - calls `generateStructured` with `L1ReviewSchema`, label `章级审阅`, maxTokens 4000;
  - drops issues whose non-null anchorQuote is not verbatim in the content;
  - creates an L1 `review_runs` row, stores accumulated input/output/cached tokens, inserts open issues; closes prior open L1 issues as dismissed/replaced; skips issues matching a previously dismissed dedup key;
  - returns the combined review view (issues/runs/candidates/context/usage).
- `ChapterReviewService.getView(chapterId, revisionId?): ChapterReviewView`; `dismissIssue(issueId, reason): ChapterReviewView` (only open issues; L0 blocker rejected with `INVALID_INPUT('L0 硬冲突不能驳回，请修复或走 M5 例外流程')`; sets `status='dismissed'` + `resolution_reason`).
- `ChapterReviewJobService.startReview({chapterId, revisionId?})`: job type `review`, target chapter, usage feature `review_l1`, output `{chapterId, revisionId, runId}`.
- Dedup key: `l1:<chapterId>:<category>:<normalized anchorQuote or title>`.

**Steps:** failing prompt/service/job tests (valid/invalid quote, repair usage, dedup, token totals, no commit impact) → implement → full server suite → commit `feat: add chapter-level L1 review`.

---

### Task 5: Review, candidate, context, and usage IPC

**Files:** `core/src/ipc.ts`, `server/src/ipc/handlers.ts`, `ui/src/lib/api.ts`, `ui/src/test/mockApi.ts`; tests.

**Interfaces:** new channels (30 + 5 = 35):
- `chapters:review` `{chapterId}` → `ChapterReviewView`.
- `chapters:runReview` `{chapterId, revisionId?}` → `JobRecord`.
- `reviews:dismiss` `{issueId, reason}` → `ChapterReviewView`.
- `candidates:accept` `{candidateId}` → `ChapterReviewView`.
- `candidates:reject` `{candidateId}` → `ChapterReviewView`.
- Handler uses runtime review service/candidate repo/usage summary; every input/output Zod-validated. Dismiss rejects L0 blocker with `INVALID_INPUT('L0 硬冲突不能驳回，请修复或走 M5 例外流程')`; only open issues; reason non-empty.
- `ChapterReviewView` combines review runs/issues, pending candidates, stored context, and per-project usage summary.
- Keep generation/analysis contracts unchanged.

**Steps:** failing IPC/client tests incl. 35 channels, dismiss rules, candidate actions, context snapshot, usage → implement → full workspace → commit `feat: expose review, candidates, context, and usage over IPC`.

---

### Task 6: Chapter inspector — issues, candidates, context, cost

**Files:** `ui/src/pages/ChapterPage.tsx`, `ui/src/components/ChapterReviewPanel.tsx`, `ui/src/styles/app.css`; tests.

**Interfaces:**
- ChapterPage loads `chapters:review` with the chapter/analysis; a panel with tabs/sections:
  - Issues: L0/L1, severity/category/anchor quote/suggestion/status; dismiss open non-blocker L1/L0 warnings with a reason; blockers show disabled dismiss and M5 note.
  - Candidates: pending payload summary/quote/confidence; accept/reject for draft revisions; canon shows M5 note.
  - Context: stored sections, tokens, droppedFor, total budget; "无快照" for older revisions.
  - Cost: usage tokens (input/output/cached) and review run tokens; no currency.
- "运行章级审阅" starts `chapters:runReview`, polls with `useJob`, refreshes review view on done; errors typed.
- Existing autosave/navigation/commit gate and analysis stale/reanalyze behavior preserved.
- Candidate accept/reject and issue dismissal refresh the view; errors keep state usable.

**Steps:** failing UI tests for tabs, dismiss, candidate actions, context, cost, L1 job → implement → full UI/workspace → commit `feat: add chapter review and context inspector`.

---

### Task 7: End-to-end M4 flow, docs, closeout

**Files:** `packages/server/src/integration/m4Flow.test.ts`, README, data-model notes, M4 closeout; tests.

**Interfaces:** Real temp DB/services + FakeAiProvider:
- generate chapter (existing), analysis; run L1 job with a fake issue; dismiss it and re-run, asserting no re-creation;
- pending low-confidence candidate accepted then committed into facts; rejected never enters;
- context snapshot matches generation and is served by the review view;
- L1 usage tokens are project-attributed and visible in the review view;
- L1 never blocks commit; L0 blocker still does.
- Docs: L1 is advisory, manual trigger in M4, no L2/L3/exceptions/batch/project inbox; candidates draft-only; context snapshots from generation; costs are token-level only.

**Steps:** failing integration → fixture/docs → full gates → commit `test: add M4 review flow and closeout docs`.

---

## Self-Review

- Spec coverage: L1 (§9.1/9.4), issues lifecycle (§9.3), context inspector (§9.5), pending candidates (§11.1), cost (§9.6). L2/L3, batch, exceptions, story doctor, project-wide inbox, currency budgets are explicitly deferred.
- Type consistency: `ChapterReviewView` is the single UI read model; `L1IssuePayload`/`ReviewIssueView` distinct; candidate action returns review view; context snapshot uses existing `ChapterContextPreview`.
- Review Focus tests: advisory vs blocking Task 4/7; candidate truth Task 2/7; context fidelity Task 3/7; dedup Task 4/7; usage honesty Task 4/7.
- Proportion: 7 tasks, each with one test cycle and a commit; no full implementation bodies.
