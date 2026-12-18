# Novel Studio M23 — PDF Layout Options (Body Font Size and Margins) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors adjust the PDF publishing layout — body font size (10–18pt, default 12) and left/right (40–100pt, default 64) and top/bottom (40–120pt, default 72) page margins — from the consistency page before exporting, with the effective layout recorded in the PDF export manifest.

**Architecture:** Core adds `PdfLayoutOptions { bodyFontSize, marginX, marginY }`, `ExportSnapshotInput { format: ExportFormat; pdfLayout?: PdfLayoutOptions }`, strict `PdfLayoutOptionsSchema` (integers in range) and `ExportSnapshotInputSchema` (strict object; `pdfLayout` only allowed when `format === 'pdf'`), replacing the inline `{ format }` input of `exports:snapshot` (IPC stays 91, no schema migration, no new dependency). `pdfExport.ts` introduces a resolved layout (defaults identical to M10 constants; title/heading/body font sizes and leadings/spacing scale from `bodyFontSize`; content width = page width − 2×marginX; pagination honours margins) so default output stays byte-identical, while `buildPdfBuffer` accepts `layout`. `ExportService.exportSnapshot` validates layout before opening a ledger row (`PDF 版式参数无效`, `PDF 版式仅适用于 PDF 导出`), forwards the effective layout, and always writes `pdfLayout` into the PDF manifest. `ConsistencyPage` adds three labeled inputs (`正文字号（pt）`, `左右页边距（pt）`, `上下页边距（pt）`) near the export buttons; PDF export validates locally (`PDF 版式无效：请检查正文字号（10–18）、左右页边距（40–100）与上下页边距（40–120）`) and sends `{ format: 'pdf', pdfLayout }`; other formats keep sending `{ format }`.

**Spec:** README M10/M22 deferral “字体/版式设置（UI 字体选择、自定义页边距/字号/纸张/竖排/PDF/A）”; `docs/01-design.md` §11.5 导出.

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; `project.db` v8, `library.db` v5; IPC 91 unchanged.
- Core: `PdfLayoutOptions`, `ExportSnapshotInput`; `PdfLayoutOptionsSchema` (`bodyFontSize: z.number().int().min(10).max(18)`, `marginX: z.number().int().min(40).max(100)`, `marginY: z.number().int().min(40).max(120)`, `.strict()`); `ExportSnapshotInputSchema` strict with optional `pdfLayout`, rejecting `pdfLayout` when format ≠ `'pdf'`; `exports:snapshot` input type updated.
- pdfExport: `DEFAULT_PDF_LAYOUT = { bodyFontSize: 12, marginX: 64, marginY: 72 }`; `PdfExportOptions.layout?: PdfLayoutOptions`; defaults reproduce M10 byte-for-byte (title 20/leading 28/space 14; heading 16/leading 24/before 14/after 8; body 12/leading 19/after 6; margins 64/72; width 595/842). With custom `bodyFontSize`: scale = body/12; titleFontSize = round(20×scale), titleLeading = round(titleFontSize×1.4), titleSpaceAfter = round(14×scale); headingFontSize = round(16×scale), headingLeading = round(headingFontSize×1.5), headingSpaceBefore = round(14×scale), headingSpaceAfter = round(8×scale); bodyLeading = round(bodyFontSize×19/12), paragraphSpaceAfter = round(6×scale); contentWidth = 595 − 2×marginX; margins used for wrap width and pagination; non-finite/out-of-range values defensively fall back/clamp.
- exportService: `exportSnapshot(input: ExportSnapshotInput)`; validate before ledger start — non-pdf with `pdfLayout` → `INVALID_INPUT('PDF 版式仅适用于 PDF 导出')`; invalid values → `INVALID_INPUT('PDF 版式参数无效')`; PDF manifest always includes `pdfLayout: { bodyFontSize, marginX, marginY }` (effective values); PDF file built with layout; failure paths (font missing etc.) unchanged.
- handlers: use core `ExportSnapshotInputSchema` (malformed → `INVALID_INPUT('输入参数无效')`), pass input to service.
- UI: ConsistencyPage — labeled inputs `正文字号（pt）` default `12`, `左右页边距（pt）` default `64`, `上下页边距（pt）` default `72` (disabled while exporting); only PDF export sends `pdfLayout`; invalid local values set export error `PDF 版式无效：请检查正文字号（10–18）、左右页边距（40–100）与上下页边距（40–120）` without calling the API; layout values reset on remount only.
- Tests: core schemas; `pdfExport.test.ts` (+ custom layout: font size in content stream, margin x/y coordinates, more pages when larger font/tighter margins, deterministic, default unchanged); `exportService.test.ts` (update default PDF manifest expected + custom layout manifest/file differs; invalid layout errors before ledger); `handlers.test.ts` (pdfLayout forwarded, invalid/extra/mismatched payloads → INVALID_INPUT); `m10Flow.test.ts` manifest expectation includes default pdfLayout; UI api.test (payload `{ format: 'pdf' }` type auto), `ConsistencyPage.test.tsx` update PDF default payload + custom layout export + local validation error.
- Docs: README stage M23, intro, smoke step 50 (PDF layout; quit renumbered 51), `## M23 范围与限制`, M22 deferrals annotation, 设计与技术栈 M1–M23; data-model §4.30; closeout.

## Tasks
1. Core contracts + tests; commit.
2. pdfExport layout refactor + tests; commit.
3. ExportService validation/manifest + tests + m10Flow manifest update; commit.
4. Handlers schema swap + tests; commit.
5. UI ConsistencyPage inputs + tests; commit.
6. Docs/closeout, full gates, merge, push.
