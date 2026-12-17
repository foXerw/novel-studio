# Novel Studio M17 — Story Doctor Cancel UI and Rollback Diff Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the two remaining UI gaps around iteration safety: let authors cancel a running Story Doctor proposal job from the page, and let them preview a line-level diff between a historical chapter revision and the current saved revision in the version-history panel before rolling back.

**Architecture:** UI-only milestone: no core/server/IPC/schema/dependency changes (IPC stays 85). Adds a pure line-diff utility (`packages/ui/src/lib/textDiff.ts`) using common prefix/suffix trimming + Myers shortest edit script with deterministic `same`/`removed`/`added` lines with old/new line numbers; `ChapterPage` history items gain a `查看差异`/`收起差异` toggle showing an inline accessible diff from the current saved revision to the selected historical revision (`当前版本 → 第 N 版`, removed/added/same lines, summary counts), reset on chapter change/history reload. `StoryDoctorPage` shows a `取消生成` button while a propose job is live, calls `api.jobs.cancel({ jobId })`, handles success as cancelled (stops live job, shows existing `提案生成已取消。` note and re-enables the form), shows `取消中…` while pending and an error alert `无法取消生成` + message on failure. Existing behaviors/tests remain green.

**Spec:** README M7 deferred "故事医生批量/取消 UI 与回滚 diff 查看器"; `docs/04-user-guide.md` §8.3 故事医生/版本历史.

## Global Constraints

- UI-only; core/server/IPC/schema/deps unchanged (IPC 85); Chinese copy; no Tailwind; existing tests stay green except additive assertions.
- `textDiff.ts`: exports `DiffLineKind = 'same' | 'added' | 'removed'`, `DiffLine { kind, text, oldLineNo: number | null, newLineNo: number | null }`, `diffLines(oldText: string, newText: string): DiffLine[]`. Normalize `\r\n`/`\r` to `\n`; empty string splits to zero lines (`''` → `[]`); non-empty splits on `\n` preserving empty lines; identical lines marked `same` with both line numbers; deletions `removed` (`oldLineNo` set, `newLineNo` null); insertions `added` (`newLineNo` set, `oldLineNo` null); replacement rendered as removed then added; deterministic.
- `ChapterPage` diff viewer:
  - State `diffRevisionId: string | null`, reset when chapterId changes (in existing chapter reset effect) and when history is (re)loaded (so after rollback/commit stale diffs close).
  - For each history item where `!isCurrent` and current revision content is available, render button `查看差异` (or `收起差异` when open) with `aria-label={`查看差异：第 ${item.revisionNo} 版`}`? Simpler visible text + aria-label same: use visible `查看差异` / `收起差异`, no aria-label; tests use within(item).getByRole button name. Current revision no button. Disabled while rollbackBusy.
  - Clicking opens inline `<div className="editor-history-diff" role="region" aria-label={`版本差异：第 ${item.revisionNo} 版`}>`: heading/paragraph `版本差异（当前版本 → 第 ${item.revisionNo} 版）` and summary `+${added} 行 / -${removed} 行`; list `aria-label="差异行"`; each line `<li className={`editor-history-diff-line editor-history-diff-${kind}`}>` with sign prefix (`+ ` added, `- ` removed, `  ` same) and text; empty diff text `两个版本内容相同。` when no changes; empty lines rendered as `（空行）`? Keep text with prefix; for accessible assertions maybe render `<span className="...-sign">+</span><span>{line.text.length>0?line.text:' '}</span>`. Tests assert by textContent/class or `getByText('旧行')`; simpler render line content text node line.text plus CSS `::before` sign? Tests can query `getByText('旧行')`. Use `<span className="editor-history-diff-sign">{sign}</span><span className="editor-history-diff-text">{line.text || ' '}</span>`. Add summary.
  - Diff computes `diffLines(currentContent, item.content)`.
  - CSS additions `.editor-history-diff`, `.editor-history-diff-added` (ok tone), removed (danger tone), unchanged muted, monospace-ish.
- `StoryDoctorPage` cancel:
  - State `cancelling: boolean`, `cancelError: string | null`.
  - Show button `取消生成` in `.doctor-form-actions` when `jobId !== null && proposeLive` (or `proposeLive && !starting`? Between submit success and first poll, jobId set; cancel visible once jobId exists); disabled while cancelling or actionBusy; text `取消中…` while cancelling.
  - Handler: if jobId null/cancelling return; clear cancelError/jobError? keep; set cancelling true; `const cancelled = await api.jobs.cancel({ jobId })`; if mounted: if cancelled.status === 'cancelled' (or 'done'/'error'? any terminal) mark handledJobRef = jobId, setJobId(null), if cancelled setJobCancelled(true) else if error set jobError, done trigger processCompletedJob? Simpler: if status === 'cancelled' set cancelled state; else `refresh()` and let poll handle. On error set cancelError(errorMessage) and keep job live; finally set cancelling false.
  - On starting new proposal clear cancelError and jobCancelled false (check handlePropose already resets jobCancelled? inspect; ensure).
  - Error alert: `<div className="alert alert-danger" role="alert"><div className="alert-body"><strong>无法取消生成</strong><p>{cancelError}</p></div></div>` in alerts section.
- Tests:
  - `lib/textDiff.test.ts` ~7 tests as above.
  - `StoryDoctorPage.test.tsx` +4: shows cancel button while running and calls jobs.cancel with jobId; cancel success hides live status, shows `提案生成已取消。`, re-enables form; cancel error shows alert `无法取消生成` + msg and keeps running/cancellable; cancel button hidden when idle/completed.
  - `ChapterPage.test.tsx` +4: diff button on superseded revision opens diff showing removed current-only line, added historical-only line, summary counts; toggle closes; current revision has no diff button; diff resets on chapter change/history reload (or after rollback); identical content shows `两个版本内容相同。`.
  - Existing tests stay green (keep text queries distinct; note `查看差异` only on non-current items).
- Docs: README stage M17, intro sentence, smoke steps 41–42 (Story Doctor cancel; version diff before rollback) and quit renumbered 43, new `## M17 范围与限制`, update M16 deferral list mention cancel UI + diff viewer landed, design M1–M17; data-model §4.24 UI note; closeout.

## Tasks
1. Write `textDiff.test.ts` RED → implement `textDiff.ts` GREEN.
2. StoryDoctorPage tests RED → implement cancel UI GREEN.
3. ChapterPage tests RED → implement diff viewer + CSS GREEN.
4. Docs/closeout, full gates, merge (do not push unless asked).

## Self-Review
- Spec coverage: "故事医生批量/取消 UI 与回滚 diff 查看器" — cancel UI + diff viewer landed; Story Doctor bulk actions still deferred (note in limits).
- Risk: ChapterPage huge test suite (54 tests) — changes additive and guarded; diff computed only when opened. StoryDoctor existing cancellation tests unaffected (they set job status cancelled via poll; no cancel button clicked).
- Task order 1→2→3→4.
