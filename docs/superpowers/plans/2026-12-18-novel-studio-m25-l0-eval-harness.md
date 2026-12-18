# Novel Studio M25 — Deterministic L0 Evaluation Harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a deterministic synthetic benchmark harness for the pure L0 consistency engine (`runL0`) that measures per-rule recall on injected defects and false positives on clean controls, acting as a regression gate when L0 rules or extraction prompts change.

**Architecture:** New self-contained server module `packages/server/src/eval/l0Benchmark.ts` (no DB, AI, IPC, schema or dependency changes; IPC stays 91; `project.db` v8 / `library.db` v5): builds 70 deterministic cases (7 L0 rules × 6 injected-defect variants + 4 clean controls each), runs `runL0` on each, compares returned dedup keys with the expected keys, and aggregates overall + per-rule metrics (`recall`, `falsePositiveRate`, `prediction precision`, exact-match rate). `packages/server/src/eval/l0Benchmark.test.ts` asserts the harness itself is healthy (100% recall, 0 false positives, exact matches, per-rule breakdown, deterministic report, unique ids, every rule covered) and verifies metric computation on a deliberately broken case. Root `package.json` gains `"eval:l0"` running that regression suite.

**Spec:** README M11–M24 deferral “评测 harness”; `docs/01-design.md` §13.7 评测（合成基准注入事实冲突/认知泄漏/伏笔逾期，测 L0/L1 召回/误报）.

## Global Constraints

- Chinese copy in any user-visible docs; no new dependencies; no changes to `runL0` or production services.
- Module: exports `L0_BENCHMARK_RULES` (fixed order `contradiction`, `ability`, `item`, `dead`, `timeline`, `foreshadow_payoff`, `foreshadow_overdue`), types `L0BenchmarkRule`, `L0BenchmarkCase { id, rule, description, expectedKeys, input }`, `L0BenchmarkRuleMetrics`, `L0BenchmarkReport`, `buildL0BenchmarkCases()`, `runL0Benchmark(cases = buildL0BenchmarkCases())`.
- Cases: each rule has 6 defect cases with exact expected dedup keys for the injected defect and 4 clean control variants; all inputs deterministic (varying entity ids/ticks/titles by index), high-confidence candidates (≥0.8) unless testing low-confidence controls; controls avoid triggering other rules.
- Metrics: defect detected iff every expected key appears in actual keys; control false positive iff any issue returned; exact match iff sorted actual keys equal sorted expected keys; `recall = detected/defectCases`, `falsePositiveRate = falsePositives/controlCases`, `precision = detected/(detected+falsePositives)` (1 when no predicted positives), `exactRate = exactMatches/totalCases`; ratios rounded to 4 decimals; zero-denominator ratios are 1.
- Tests: `l0Benchmark.test.ts` asserts overall `{ totalCases: 70, defectCases: 42, detected: 42, recall: 1, controlCases: 28, falsePositives: 0, falsePositiveRate: 0, predictedPositives: 42, precision: 1, exactMatches: 70, exactRate: 1 }`, per-rule metrics (`defectCases: 6, detected: 6, recall: 1, controlCases: 4, falsePositives: 0, falsePositiveRate: 0, exactMatches: 10, exactRate: 1`), unique ids, rule order, determinism (two runs deep-equal), and a negative-control case with wrong expected keys reporting recall 0/exact 0 while still computing precision.
- Root `package.json` script `"eval:l0": "vitest run packages/server/src/eval/l0Benchmark.test.ts"`.
- Docs: README stage M25, intro, `## M25 范围与限制`, M24 deferrals annotation, 设计与技术栈 M1–M25, note `npm run eval:l0`; data-model §4.32; closeout. No UI/E2E smoke step (developer harness; verification via `npm run eval:l0` and full gates).

## Tasks
1. Write `l0Benchmark.test.ts` RED (module missing) → implement `l0Benchmark.ts` + root script; commit.
2. Docs/closeout, full gates, merge, push.
