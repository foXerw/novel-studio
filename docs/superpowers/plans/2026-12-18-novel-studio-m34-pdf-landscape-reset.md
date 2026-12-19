# Novel Studio M34 — PDF Landscape Orientation and Reset Default Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors choose portrait or landscape PDF pages alongside the A4/A5 paper size, include the orientation in manifests and the default-layout preference, and add a `恢复默认版式` action on the consistency page that resets the form to defaults.

**Architecture:** No schema migration (`project.db` v9, `library.db` v5), no new dependencies; IPC stays 100. Core adds `PDF_ORIENTATIONS = ['portrait', 'landscape']` / `PdfOrientation`, an optional `orientation?: PdfOrientation` on `PdfLayoutOptions` (omitted = portrait) and `PdfLayoutOptionsSchema`. `pdfExport.ts` resolves page dimensions from paper + orientation by swapping width/height for landscape (A4 842×595, A5 595×420) and keeps default (omitted/portrait) output byte-identical. `ExportService.validatePdfLayout` rejects invalid orientation (`PDF 版式参数无效`), manifest `pdfLayout` always includes `orientation` (`portrait` default), and `ExportRecordRepository` stores/reads `orientation` with legacy/omitted/invalid values falling back to `portrait` (`savePdfLayout` rejects invalid with `INVALID_INPUT('PDF 版式参数无效')`). UI `ConsistencyPage` adds a `方向` select (`纵向`/`横向`, default portrait) loaded/saved with the preference and sent in PDF exports, plus a `恢复默认版式` button that resets the local inputs to A4 / portrait / 12 / 64 / 72 and clears notices/errors without calling the API (disabled while saving/exporting).

**Spec:** README M33 deferral “横向/自定义纸张、…、恢复默认版式按钮”.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; `project.db` v9 / `library.db` v5 unchanged; IPC 100 unchanged.
- Core: `PDF_ORIENTATIONS` / `PdfOrientation`; `PdfLayoutOptions.orientation?: PdfOrientation`; `PdfLayoutOptionsSchema` adds `orientation: z.enum(PDF_ORIENTATIONS).optional()`.
- pdfExport: `DEFAULT_PDF_LAYOUT = { paper: 'A4', orientation: 'portrait', bodyFontSize: 12, marginX: 64, marginY: 72 }`; resolved layout carries `orientation`; landscape swaps portrait dimensions (A4 595×842→842×595, A5 420×595→595×420); default output byte-identical to M28/M10/M23.
- exportService: invalid orientation → `INVALID_INPUT('PDF 版式参数无效')`; manifest `pdfLayout` always includes `orientation`; `buildPdfBuffer` receives effective layout.
- exportRecordRepository: stored JSON `{ paper, orientation, bodyFontSize, marginX, marginY }`; legacy/omitted/invalid orientation reads as `portrait`; canonical save uses `orientation ?? 'portrait'`; defaults include `orientation: 'portrait'`.
- UI: ConsistencyPage `方向` select (`纵向`=portrait / `横向`=landscape, default portrait, disabled while exporting, clears notices on change), loaded/saved with preference, included in `pdfLayout` for export and `setPdfLayout`; `恢复默认版式` button resets local inputs/notices without API call and is disabled while saving/exporting; mockApi defaults include `orientation: 'portrait'`.
- Tests: core schema tests; `pdfExport.test.ts` (landscape A4 & A5 MediaBox/dimensions, default unchanged); `exportService.test.ts` (manifest includes orientation, landscape differs, invalid orientation error); `exportRecordRepository.test.ts` (defaults/save/legacy/invalid orientation); `handlers.test.ts` (manifest/invalid payloads); `m6Flow`/`m8Flow`/`m10Flow` manifest expectations add orientation; UI `ConsistencyPage.test.tsx` (payloads include orientation, landscape export & save, reset defaults test) and `api.test.ts`/mockApi.
- Docs: README stage M34, intro, smoke step 60 (quit renumbered 61), `## M34 范围与限制`, M33 deferral annotation, 设计与技术栈 M1–M34; data-model §4.41 and §4.40 annotation; closeout.

## Tasks
1. Core `PDF_ORIENTATIONS`/`PdfOrientation`/schema; tests; commit.
2. pdfExport + exportService + repo + handlers + tests (incl. flow manifest updates); commit(s).
3. UI ConsistencyPage/mockApi/tests; commit.
4. Docs/closeout, full gates, merge, push.
