# Novel Studio M28 — PDF Paper Size (A4 / A5) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors choose the PDF page paper between A4 (595×842 pt, default) and A5 (420×595 pt), applying it to layout wrapping/pagination/MediaBox, recording it in the export manifest, and persisting it with the existing default PDF layout preference.

**Architecture:** No schema migration (`library.db` v5, `project.db` v8), no new dependencies; IPC stays 95. Core adds `PDF_PAPERS = ['A4', 'A5']` / `PdfPaper` and an optional `paper?: PdfPaper` field on `PdfLayoutOptions` (omitted = `'A4'`); `PdfLayoutOptionsSchema` accepts optional `paper` enum. `pdfExport.ts` resolves `paper → pageWidth/pageHeight` (A4 595×842, A5 420×595), uses them for content width, centering, pagination and `/MediaBox`, and keeps default output byte-identical. `ExportService` validates `paper` when present (invalid → `INVALID_INPUT('PDF 版式参数无效')`) and writes `pdfLayout: { paper, bodyFontSize, marginX, marginY }` into the PDF manifest. `ExportRecordRepository` stores/reads `paper` with the default layout (`getPdfLayout` returns `paper: 'A4'` for legacy/omitted stored values, invalid stored `paper` falls back to the full default; `savePdfLayout` normalizes `paper ?? 'A4'`). `ConsistencyPage` adds a `纸张` select (`A4`/`A5`) next to the layout inputs, loads/saves it with the preference, and always sends `paper` in pdfLayout for exports and default-layout saves.

**Spec:** README M23/M27 deferral “纸张尺寸/竖排/PDF-A”.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; `library.db` v5 / `project.db` v8 unchanged; IPC 95 unchanged.
- Core: `PDF_PAPERS = ['A4', 'A5'] as const`, `PdfPaper`; `PdfLayoutOptions.paper?: PdfPaper`; `PdfLayoutOptionsSchema` adds `paper: z.enum(PDF_PAPERS).optional()`.
- pdfExport: `PDF_A5_WIDTH = 420`, `PDF_A5_HEIGHT = 595`; `DEFAULT_PDF_LAYOUT = { paper: 'A4', bodyFontSize: 12, marginX: 64, marginY: 72 }`; resolved layout carries `paper/pageWidth/pageHeight/contentWidth`; wrap width, centering, pagination margins and MediaBox use resolved dimensions; default (omitted or A4) output byte-identical to M10/M23.
- exportService: invalid `paper` (direct call) → `INVALID_INPUT('PDF 版式参数无效')`; manifest `pdfLayout` always includes `paper` (`layout.paper ?? 'A4'`); `buildPdfBuffer` receives effective layout.
- exportRecordRepository: stored JSON `{ paper, bodyFontSize, marginX, marginY }`; `getPdfLayout()` accepts legacy objects without `paper` (→ `'A4'`) and falls back to defaults when `paper` is invalid; `savePdfLayout` canonical includes `paper ?? 'A4'`; defaults `{ paper: 'A4', bodyFontSize: 12, marginX: 64, marginY: 72 }`.
- UI: ConsistencyPage `纸张` select (`A4`/`A5`, default `A4`, disabled while exporting), loaded/saved with preference, included in `pdfLayout` for export and `setPdfLayout`; local invalid parse unaffected; mockApi defaults include `paper: 'A4'`.
- Tests updated/additive: core schemas/PDF_PAPERS; `pdfExport.test.ts` (A5 run: MediaBox 420×595, coordinates within A5 width/margins, text preserved, deterministic; default unchanged); `exportService.test.ts` (manifest includes paper, A5 custom differs from A4, invalid paper error); `exportRecordRepository.test.ts` (defaults/save/legacy without paper/invalid paper fallback; invalid save); `handlers.test.ts` (custom layout manifest includes paper, invalid paper payloads `INVALID_INPUT`); `m6Flow`/`m8Flow`/`m10Flow` manifest expectations add `paper: 'A4'`; UI `ConsistencyPage.test.tsx` (payload expectations include `paper: 'A4'`, new A5 select export + save test) and `api.test.ts` payloads include `paper: 'A4'`.
- Docs: README stage M28, intro, smoke step 54 (quit renumbered 55), `## M28 范围与限制`, M27 deferral annotation, 设计与技术栈 M1–M28; data-model §4.35; closeout.

## Tasks
1. Core `PDF_PAPERS`/`PdfPaper`/schema; tests; commit.
2. pdfExport + exportService + repo + handlers + tests (incl. flow manifest updates); commit(s).
3. UI ConsistencyPage/mockApi/tests; commit.
4. Docs/closeout, full gates, merge, push.
