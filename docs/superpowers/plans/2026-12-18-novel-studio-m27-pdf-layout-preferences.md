# Novel Studio M27 — Persisted PDF Layout Preferences Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remember the author’s preferred PDF layout (body font size and page margins) across sessions by persisting it as a library-wide default, pre-filling the consistency page’s PDF layout inputs on load, and letting authors save the current inputs explicitly.

**Architecture:** No schema migration (`library.db` v5, `project.db` v8), no new dependencies; IPC 93 → 95. The layout is stored in `library.db.app_settings` key `export.pdfLayout` as JSON `{ bodyFontSize, marginX, marginY }` (defaults 12/64/72; malformed/out-of-range stored values fall back to defaults). Core adds channels `exports:getPdfLayout` (void → `PdfLayoutOptions`) and `exports:setPdfLayout` (`PdfLayoutOptions` → `PdfLayoutOptions`), reusing the existing strict `PdfLayoutOptionsSchema`. `ExportRecordRepository` gains `getPdfLayout()` and `savePdfLayout(layout)` (validates integers 10–18/40–100/40–120 else `INVALID_INPUT('PDF 版式参数无效')`, upserts JSON with `updated_at`, returns the saved layout). Handlers validate via the core schema (`input` and `output`), malformed payloads → `INVALID_INPUT('输入参数无效')`; no active project required (library-wide preference). `ConsistencyPage` loads the saved layout on mount into the existing three inputs (leaving defaults untouched on load failure), adds a `保存默认版式` button (`保存中…` while pending) that validates locally (invalid → alert `保存失败` + the existing `PDF 版式无效：…` copy without calling the API), saves via `api.exports.setPdfLayout`, shows `默认版式已保存` (role=status) on success and the shared error alert `保存失败` + message on API failure, and clears layout notices when inputs change. Export requests themselves stay unchanged (`exports:snapshot` still receives `pdfLayout`).

**Spec:** README M23/M26 deferral “版式偏好持久化”; `docs/01-design.md` §11.5 导出.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; `library.db` v5 / `project.db` v8 unchanged; IPC 93 → 95.
- Core: channels `exportsGetPdfLayout: 'exports:getPdfLayout'` (`IpcMethod<void, PdfLayoutOptions>`), `exportsSetPdfLayout: 'exports:setPdfLayout'` (`IpcMethod<PdfLayoutOptions, PdfLayoutOptions>`); reuse `PdfLayoutOptionsSchema`.
- Server: `EXPORT_PDF_LAYOUT_SETTING_KEY = 'export.pdfLayout'` in `ExportRecordRepository`; `getPdfLayout()` returns stored valid layout or `{ bodyFontSize: 12, marginX: 64, marginY: 72 }`; `savePdfLayout(layout)` validates and upserts `{ bodyFontSize, marginX, marginY }` with `nowIso()` into `app_settings` (`ON CONFLICT` update), returns the canonical layout; invalid direct calls throw `INVALID_INPUT('PDF 版式参数无效')`.
- Handlers: `exports:getPdfLayout` handle(VoidInput, PdfLayoutOptionsSchema, () => deps.exportRecords.getPdfLayout()); `exports:setPdfLayout` handle(PdfLayoutOptionsSchema, PdfLayoutOptionsSchema, (input) => deps.exportRecords.savePdfLayout(input)).
- UI: `api.exports.getPdfLayout/setPdfLayout`; `mockApi` defaults `{ bodyFontSize: 12, marginX: 64, marginY: 72 }` / echo; `ConsistencyPage` loads saved layout on mount, adds `保存默认版式` button, success/error states (`默认版式已保存`, `保存失败` + reason), local validation, resets notices on input change; export behavior unchanged.
- Tests: core `ipc.test.ts` channel count 93 → 95 (types already covered by `PdfLayoutOptionsSchema` tests); `exportRecordRepository` tests (if exists) or new test in `exportService.test.ts`? Add `packages/server/src/repositories/exportRecordRepository.test.ts` (default, save/persist new repo instance, invalid values throw, corrupt stored fallback); `handlers.test.ts` +1 (defaults, save/get roundtrip, invalid payloads → INVALID_INPUT, 95 channels); UI `api.test.ts` +2, `ConsistencyPage.test.tsx` +2 (load saved layout; local validation/save/busy/success + API error).
- Docs: README stage M27, intro, smoke step 53 (quit renumbered 54), `## M27 范围与限制`, M26 deferrals annotation, 设计与技术栈 M1–M27; data-model §4.34; closeout.

## Tasks
1. Core channels + ipc test; commit.
2. `ExportRecordRepository` methods/tests + handlers/tests; commit.
3. UI api/mockApi/ConsistencyPage + tests; commit.
4. Docs/closeout, full gates, merge, push.
