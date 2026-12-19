# Novel Studio M32 — L1 Context Trim Persistence and Display Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist the M21 L1 context-budget trimming outcome on each AI L1 review run and show it in the chapter review run history, so authors can see whether a review's context was trimmed and by how much.

**Architecture:** `project.db` schema v8 → v9 via one forward-only migration `009_review_context_trim.sql` (`ALTER TABLE review_runs ADD COLUMN context_trim_json TEXT`), no library schema change, no new dependencies; IPC stays 99. Core adds `L1ContextTrimDropped` / `L1ContextTrimView { budgetTokens, estimatedTokens, trimmed, dropped }` and `ReviewRunView.contextTrim: L1ContextTrimView | null`, with strict `L1ContextTrimDroppedSchema` / `L1ContextTrimViewSchema` and `ReviewRunViewSchema.contextTrim`. `ConsistencyRepository.startL1Run` accepts optional `contextTrim` and stores its JSON (null for L0/L2/L3 or omitted); `listReviewRuns` selects `context_trim_json` and parses it defensively (malformed or invalid shape → null). `ChapterReviewService.run` builds the budgeted prompt once, derives `trimmed` (any dropped count > 0 or `styleProfile` omitted), and passes the trim view to `startL1Run`. `ChapterReviewPanel` run rows render one extra span for runs with `contextTrim`: untrimmed `上下文未裁剪（估算 X / 预算 Y tokens）`; trimmed `上下文已裁剪（估算 X / 预算 Y tokens）：摘要 n、伏笔 n、传闻 n、认知 n、事实 n、锚点 n` (non-zero counts only, plus `文风已省略` when styleProfile was dropped) — legacy/L0 runs without trim data render no extra span. All project schema version assertions in tests move from 8 to 9 (new backups, project summaries, migration lists/columns) while deliberately older fixtures (legacy v6 backup, corrupt backups) stay as-is.

**Spec:** README M31 deferral “L1 裁剪明细持久化与展示（`droppedFor`）”.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; `project.db` v9, `library.db` v5; IPC 99 unchanged.
- Core: types/schemas as above; negative or non-integer counts rejected; strict objects; `contextTrim` nullable.
- Migration: `009_review_context_trim.sql` only `ALTER TABLE review_runs ADD COLUMN context_trim_json TEXT;`; `PROJECT_MIGRATIONS` version 9 `{ description: 'review context trim', name: '009_review_context_trim.sql' }`; Drizzle `reviewRuns.contextTrimJson`.
- Repository: `StartL1ReviewRunInput.contextTrim?: L1ContextTrimView`; stored as JSON at insert; `listReviewRuns` maps to `contextTrim` (null when column null or malformed/invalid); existing L0/L1 behavior unchanged.
- Service: capture `buildBudgetedL1ReviewPrompt` result; `trimmed = dropped.styleProfile || sum(counts) > 0`; pass clone to `startL1Run`.
- UI `ChapterReviewPanel`: extra span `.review-run-trim` only when `run.contextTrim !== null`; exact copy above; no layout change otherwise.
- Tests: core `schemas.test.ts` fixture + contextTrim valid/invalid cases; `projectMigrations.test.ts` (migration list/row/table/column checks, upgrade chains 8→9) and integration flows / registry / handlers schema-version expectations 8 → 9; `consistencyRepository.test.ts` (persist/parse/null/malformed); `chapterReviewService.test.ts` (default untrimmed run persisted; tiny budget trimmed run persisted with counts); UI `ChapterReviewPanel.test.tsx` + `mockApi.ts` factory (null default; trimmed/untrimmed/legacy rendering).
- Docs: README stage M32, intro, smoke step 58 (quit renumbered 59), `## M32 范围与限制`, M31 deferral annotation, 设计与技术栈 M1–M32; data-model §4.39 and §4.38 annotation; closeout.

## Tasks
1. Core types/schemas + tests; commit.
2. Migration v9 + schema mirror + version assertion updates; commit.
3. Repository + service + tests; commit.
4. UI panel/mock/tests; commit.
5. Docs/closeout, full gates, merge, push.
