# Novel Studio M21 — L1 Review Context Token Budget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the L1 chapter review prompt within a bounded token budget (~16k tokens, matching the design target of about 1.6 万 token/章) by deterministically dropping lower-priority context when a chapter's state slice, recent summaries, anchors, or style profile push the assembled prompt over budget — while never truncating the chapter body, plan, rubric, or output rules.

**Architecture:** Pure prompt-layer change plus service wiring; no core/IPC/schema/DB/dependency changes (IPC stays 90). `packages/server/src/ai/prompts.ts` adds `L1_REVIEW_CONTEXT_BUDGET_TOKENS = 16_000`, `buildBudgetedL1ReviewPrompt(input, budgetTokens = 16000)` returning `{ prompt, estimatedTokens, budgetTokens, dropped }` where `dropped` counts removed context per category (`recentSummaries`, `foreshadows`, `claims`, `knowledge`, `worldFacts`, `anchors`, `styleProfile` boolean). The existing `buildL1ReviewPrompt` output is unchanged when within budget. Trim order (greedy, one category at a time, binary-searched minimal drop count per category so removing more only shrinks the prompt): 1) `recentSummaries` oldest first (drop from front), 2) `foreshadows` from the tail, 3) `claims` from the tail, 4) `knowledge` from the tail, 5) `styleProfile` (drop whole section), 6) `worldFacts` from the tail, 7) `anchors` from the tail. Sections entirely emptied by trimming render `- （已省略）` instead of the "无…" empty marker; sections that were already empty keep their existing marker. Invalid budgets (non-finite or negative) fall back to the default 16,000; fractional budgets are floored. `ChapterReviewService` accepts optional `l1ContextBudgetTokens` (default 16,000) and sends the budgeted prompt to the provider. Prompt version stays `chapter.reviewL1.v1` (the template and within-budget output are unchanged).

**Spec:** README M11–M20 deferral list “L1 审阅上下文 token 预算”; `docs/01-design.md` §10 审阅层级 table (“L1 章级审阅 … 有界，约 1.6 万 token/章”).

## Global Constraints

- Only `packages/server/src/ai/prompts.ts`, `packages/server/src/services/chapterReviewService.ts`, their tests, and docs change. IPC 90; `project.db` v8; `library.db` v4; no new deps.
- `estimateTokens` (ceil(chars / 2)) is the token estimator; the budget compares against the whole assembled user prompt.
- `buildBudgetedL1ReviewPrompt` is deterministic (same input + budget → same result) and returns the full prompt untouched (zero drops) whenever `estimateTokens(prompt) <= budget`.
- Removing K items from a category never increases prompt size; the minimal K that fits (or the whole category when even dropping all does not fit) is chosen.
- Empty-after-trim markers: `- （已省略）` for anchors and each state-slice section; `- （已省略）` for summaries. Already-empty sections keep `- （无已批准锚点。）`, `- （无近章摘要。）`, `- （无已确认的世界事实。）`, `- （无传闻或不确定信息。）`, `- （无角色认知记录。）`, `- （无伏笔记录。）`. Style profile section is omitted when dropped.
- `ChapterReviewServiceDeps` adds `l1ContextBudgetTokens?: number`; the review call uses `buildBudgetedL1ReviewPrompt(input, this.l1ContextBudgetTokens)`.
- Tests: `prompts.test.ts` new `describe('buildBudgetedL1ReviewPrompt')` (unchanged when under budget + determinism; summaries oldest-first partial drop with nearest kept; summaries-then-foreshadows cascade; style profile dropped before world facts/anchors; tiny budget drops all optional context but keeps chapter/plan/rubric/output rules with omission markers; already-empty sections are not marked as dropped; invalid budget falls back to default); `chapterReviewService.test.ts` +1 (constructor budget of 1 trims context in the actual provider request while keeping the chapter body).
- Docs: README stage M21, intro, smoke step 47? no UI smoke; add `## M21 范围与限制` with a verification note referencing automated tests (no Electron step change needed; smoke list stays 1–49), M20 deferral annotation, 设计与技术栈 M1–M21; data-model §4.28; closeout.

## Tasks
1. `prompts.test.ts` RED → implement `buildBudgetedL1ReviewPrompt` in `prompts.ts` GREEN; commit.
2. `chapterReviewService.test.ts` +1 RED → wire service GREEN; commit.
3. Docs/closeout, full gates, merge (do not push unless asked).

## Self-Review
- Spec coverage: L1 context token budget landed; context-drop telemetry in the review UI/ledger, per-project budget settings, and L2/L3 context budgets (already budgeted since M6) remain out of scope; L1 prompt output within budget is byte-identical to M4–M20.
- Risk: existing prompt tests/fixtures are tiny so the default 16k budget never trims them; service tests keep working because `l1ContextBudgetTokens` defaults to 16,000.
