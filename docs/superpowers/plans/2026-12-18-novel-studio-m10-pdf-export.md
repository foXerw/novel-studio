# Novel Studio M10 — PDF Export with Embedded TrueType Font Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the publishing export set by delivering canon manuscripts as real PDF files with an embedded Chinese-capable TrueType font, removing the last unsupported export format (`pdf`) while keeping the existing canon-snapshot, blocker-gate, and export-ledger semantics.

**Architecture:** M10 adds no schema migrations (project v8 / library v3 unchanged) and no dependencies. A pure TrueType parser (`truetypeFont.ts`) reads `head`/`hhea`/`maxp`/`hmtx`/`cmap`(format 4 & 12)/`loca`/`glyf`/`name`, extracts a standalone sfnt from a TTC collection (`ttcf`), and exposes glyph ids/widths/metrics. A discovery module (`pdfFont.ts`) locates a CJK-capable system TrueType font (env override `NOVEL_STUDIO_PDF_FONT` then platform font paths) and validates it before use. A pure PDF writer (`pdfExport.ts`) lays out the title, chapter headings, and body paragraphs on A4 pages with CJK-aware wrapping/pagination and writes a minimal PDF 1.4 document with a Type0/Identity-H CID font, `CIDToGIDMap` stream (per-Unicode-codepoint CIDs so missing glyphs and supplementary planes keep ToUnicode fidelity), `W` widths, a `ToUnicode` CMap, and the full font embedded as a `FontFile2` stream (Flate-compressed). `ExportService` gains a `pdf` branch (same snapshot/gate/ledger lifecycle, injectable `loadPdfFont` dependency defaulting to system discovery), writes `<safeBookFileName(title,'pdf')>` + `manifest.json`, and rejects unknown formats with the updated copy. The consistency page gains a `导出 PDF` button; IPC needs no new channels (existing `exports:snapshot` with `format: 'pdf'`) but handlers accept an optional `loadPdfFont` for deterministic tests.

**Tech Stack:** Existing M1–M9 stack. No new dependencies. Node `node:fs`/`node:os`/`node:path`/`node:zlib`; SQLite/Drizzle; Zod strict contracts; React 19; Vitest; Testing Library.

**Spec:** `docs/01-design.md` §6.9, §9.2, §11.5; `docs/02-data-model.md` §4.15, §4.16, §9.2; `docs/03-ui-design.md` §5.12/§5.13; `docs/04-user-guide.md` §13.2.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind; no schema migrations (project v8, library v3 stay unchanged).
- PDF export uses the exact existing canon snapshot & lifecycle: canon chapters only (drafts/superseded never enter), pending `blocker` impact items gate PDF like every other format, every `exportSnapshot({format:'pdf'})` call keeps the `running`→`done`/`error` ledger lifecycle (preflight rejections write an `error` row and create no directory; generation/write/final-ledger failures remove the directory, best-effort write an `error` row with the original error text, and throw `INTERNAL('导出失败，请稍后重试')`). Unknown/unsupported formats (only reachable outside the IPC enum) are rejected with `INVALID_INPUT('只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照')` (error row, no directory).
- Fonts: only TrueType outline (`glyf`/`loca`) fonts are supported. CFF/`OTTO` fonts and invalid/truncated fonts are rejected with typed `AppError('INVALID_INPUT', ...)` (`PDF 字体格式不受支持（仅支持 TrueType 轮廓字体）` / `PDF 字体无效`). TTC collections (`ttcf`) use the first face, repackaged into a standalone sfnt (recomputed table checksums and `head.checkSumAdjustment`) before embedding. The full font program is embedded (no glyph subsetting); the PDF font uses Type0/Identity-H CIDs assigned per unique Unicode code point, a `CIDToGIDMap` stream (missing code points map to glyph 0), widths in 1000-unit glyph space, and a `ToUnicode` CMap mapping every CID back to its Unicode code point (including UTF-16 surrogate pairs) in `beginbfchar` blocks of at most 100 entries.
- System font discovery: `NOVEL_STUDIO_PDF_FONT` (trimmed, if non-empty) is tried first, followed by platform candidates (Windows `%SystemRoot%/windir%/Fonts`: `simhei.ttf`, `Deng.ttf`, `Dengb.ttf`, `msyh.ttc`, `simsun.ttc`; macOS system/supplemental TTCs and Arial Unicode; Linux wqy/arphic/Noto CJK paths). A candidate is accepted only when it parses as a supported TrueType font and covers probe code points `第`, `章`, `的`, `一` (U+7B2C/U7AE0/U7684/U4E00). When none qualifies, discovery throws `AppError('INVALID_INPUT', '未找到可嵌入的中文字体，无法导出 PDF（可设置环境变量 NOVEL_STUDIO_PDF_FONT 指向 TrueType 字体文件）')`; the export pipeline records this message on the error ledger row and surfaces `INTERNAL('导出失败，请稍后重试')`.
- PDF output is deterministic for a given input + `modifiedAt` (Info `/CreationDate` derived from `modifiedAt` in UTC; default epoch `1970-01-01T00:00:00Z`), valid PDF 1.4 with byte-accurate xref offsets, MediaBox `[0 0 595 842]` (A4), 64pt left/right and 72pt top/bottom margins, title 20pt centered, chapter heading `第 N 章 标题` (or `第 N 章` when empty) 16pt, body 12pt with 19pt leading, CJK breaks anywhere while ASCII word runs avoid splitting when possible, paragraphs separated with 6pt spacing, automatic page breaks. All text characters are preserved through `ToUnicode` + hex CID strings; `(`, `)`, `\` need no escaping because text is drawn as hex strings.
- M1–M9 behavior (facts/overrides/Story Doctor/rollback/reviews/style/exports/import/backup/archive/IPC 70 channels) remains binding; IPC stays 70 channels.

## Review Focus

1. **Font parsing correctness:** TTF and TTC parsing bounds-checks every table/subtable, supports cmap format 4 and 12, rejects CFF/OTTO and malformed tables with the exact typed messages, extracts TTC faces into standalone sfnt bytes with valid checksums, and returns accurate widths/metrics for glyphs and glyph 0.
2. **PDF validity and text fidelity:** generated PDF has valid header/objects/xref/trailer/startxref offsets; embedded FontFile2 decompresses byte-for-byte to the standalone font; CIDToGIDMap/ToUnicode cover every drawn character (including missing-glyph fallback and surrogate pairs); content streams decompress to lines whose decoded CIDs reproduce the title/headings/body text in order, with no draft content; page count grows when content exceeds page height; deterministic bytes.
3. **Export integration parity:** PDF obeys the blocker gate, canon-only snapshot, `safeBookFileName`, manifest shape/files sorted, ledger done/error semantics, failure cleanup, and unknown-format rejection; no-font failure is recorded and does not create a directory.
4. **Discovery behavior:** env override and platform candidate order, skipping missing/unreadable/invalid/CFF/non-CJK fonts, dedupe, typed not-found copy; no system access in tests without injected dependencies.
5. **UI/flow parity:** `导出 PDF` button disabled with the other four under pending blockers/busy state, calls `exports:snapshot({format:'pdf'})`, shows PDF label; handler/runtime wiring preserves deterministic font injection; integration flows cover PDF success/gate/cleanup and update prior rejection expectations.

---

### Task 1: TrueType font parser, TTC extraction, and test font builder

**Files:**
- Create: `packages/server/src/services/truetypeFont.ts`
- Create: `packages/server/src/services/pdfTestUtils.ts` (test-only helpers, not exported from package entry point)
- Test: `packages/server/src/services/truetypeFont.test.ts`

**Interfaces:**
- `truetypeFont.ts`:
  - `export const PDF_FONT_UNSUPPORTED_MESSAGE = 'PDF 字体格式不受支持（仅支持 TrueType 轮廓字体）'`
  - `export const PDF_FONT_INVALID_MESSAGE = 'PDF 字体无效'`
  - `export interface TrueTypeFontMetrics { unitsPerEm: number; xMin: number; yMin: number; xMax: number; yMax: number; ascent: number; descent: number }`
  - `export interface TrueTypeFont extends TrueTypeFontMetrics { postScriptName: string; glyphCount: number; data: Buffer; glyphIdForCodePoint(codePoint: number): number; hasCodePoint(codePoint: number): boolean; glyphWidth(glyphId: number): number }`
  - `export function parseTrueTypeFont(buffer: Buffer): TrueTypeFont` — accepts plain sfnt (`0x00010000` or `'true'`) and TTC (`'ttcf'`, uses first face); rejects `'OTTO'`/`CFF `/`CFF2` with `AppError('INVALID_INPUT', PDF_FONT_UNSUPPORTED_MESSAGE)`; all malformed/truncated/out-of-bounds/missing-required-table/invalid-cmap/invalid-metrics cases throw `AppError('INVALID_INPUT', PDF_FONT_INVALID_MESSAGE)`. Required tables: `head`, `hhea`, `maxp`, `hmtx`, `cmap`, `loca`, `glyf`; validates `unitsPerEm` (16–16384), glyphCount > 0, table bounds, `hmtx` length, `loca` length, `glyf` length. `postScriptName` comes from `name` nameID 6 (UTF-16BE platform 3 or Mac Roman/ASCII platform 1; sanitized to `/^[A-Za-z0-9._-]+$/`, fallback `NovelStudioFont`). `cmap`: chooses best supported subtable (format 12 platform 3/10 or platform 0 preferred, else format 4 platform 3/1 or platform 0); maps code points to glyph ids (missing → 0; format 4 handles only BMP; `idRangeOffset` glyph array parsing; format 12 groups binary search). `glyphWidth` returns advanceWidth from `hmtx` (last hMetric repeated for remaining glyphs); returns 0 for out-of-range glyph ids. `data`: for plain TTF the exact input bytes copied; for TTC a standalone sfnt built from the first face with sorted table directory, 4-byte padded tables, recomputed table checksums and `head.checkSumAdjustment` (`0xB1B0AFBA - wholeFontChecksum`).
- `pdfTestUtils.ts`:
  - `export interface TestFontOptions { chars?: string; unitsPerEm?: number; widths?: Record<string, number>; format4?: boolean; postScriptName?: string; collection?: boolean }`
  - `export function buildTestTrueTypeFont(options?: TestFontOptions): Buffer` — builds a minimal valid TrueType font with tables `cmap` (format 12 by default; format 4 when requested), `glyf`, `head`, `hhea`, `hmtx`, `loca`, `maxp`, `name`, `OS/2`, `post`; default `chars` = ASCII printable + `'第一章雨夜归途星海的标准测试，。！？'` (space width 250, CJK widths 1000, Latin widths 500 unless overridden); glyph 0 `.notdef`; produces valid checksums/offsets. When `collection: true`, wraps the sfnt in a single-face `ttcf` container with table offsets rebased to the collection file start.
  - `export function decodePdfTextForTest(pdf: Buffer): string` — test-only PDF text extractor: parses xref/objects, inflates `FlateDecode` content streams, parses the `ToUnicode` CMap `beginbfchar` blocks, decodes every `<hex> Tj` CID sequence in page order and returns the concatenated text (one line per Tj). Used by unit/integration tests to verify PDF text fidelity.
- Tests (`truetypeFont.test.ts`): parse plain TTF (metrics, bbox, ascent/descent, glyph count, PostScript name, code point→glyph mapping, widths for mapped/out-of-range, data equals input); format 4 font mapping; TTC collection parsing (first face, standalone `data` starts with `0x00010000`, not `ttcf`, table directory valid/checksummed, widths/mapping work); missing code point returns 0/`hasCodePoint` false; supplementary plane code point with format 12; invalid inputs (null/empty/too short, bad sfnt version, OTTO/CFF, missing each required table, table offset/length out of bounds, bad `unitsPerEm`, zero glyphs, truncated `hmtx`/`loca`/`glyf`, malformed cmap/name) each throw exact typed copy; checksum verification of extracted TTC font (whole-font checksum `0xB1B0AFBA`).

---

### Task 2: System PDF font discovery

**Files:**
- Create: `packages/server/src/services/pdfFont.ts`
- Test: `packages/server/src/services/pdfFont.test.ts`

**Interfaces:**
- `export const PDF_FONT_ENV = 'NOVEL_STUDIO_PDF_FONT'`
- `export const PDF_FONT_NOT_FOUND_MESSAGE = '未找到可嵌入的中文字体，无法导出 PDF（可设置环境变量 NOVEL_STUDIO_PDF_FONT 指向 TrueType 字体文件）'`
- `export interface PdfFontDiscoveryOptions { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; exists?: (path: string) => boolean; readFile?: (path: string) => Buffer }`
- `export function pdfFontCandidatePaths(options?: PdfFontDiscoveryOptions): string[]` — trimmed non-empty `NOVEL_STUDIO_PDF_FONT` first, then platform candidates: win32 `join(env.SystemRoot ?? env.windir ?? 'C:\\Windows', 'Fonts', name)` for `simhei.ttf`, `Deng.ttf`, `Dengb.ttf`, `msyh.ttc`, `simsun.ttc`; darwin `/System/Library/Fonts/STHeiti Medium.ttc`, `/System/Library/Fonts/Hiragino Sans GB.ttc`, `/System/Library/Fonts/Supplemental/Songti.ttc`, `/Library/Fonts/Arial Unicode.ttf`; linux `/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc`, `/usr/share/fonts/truetype/arphic/uming.ttc`, `/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc`, `/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc`; duplicates removed preserving order; unknown platform falls back to no platform paths (env only).
- `export function discoverPdfFont(options?: PdfFontDiscoveryOptions): TrueTypeFont` — defaults env `process.env`, platform `process.platform`, `existsSync`, `readFileSync`; iterates candidate paths: skip missing; read (errors skipped); `parseTrueTypeFont` (errors skipped); require `hasCodePoint` for probes `第` (0x7b2c), `章` (0x7ae0), `的` (0x7684), `一` (0x4e00); return first qualifying font; otherwise throw `AppError('INVALID_INPUT', PDF_FONT_NOT_FOUND_MESSAGE)`.
- Tests: candidate ordering per platform/env (Windows SystemRoot/windir fallback, env trimmed first, blank env ignored, dedupe, darwin/linux lists); discovery returns env override when it parses & has CJK probe; skips missing/unreadable/invalid/CFF/lacking-CJK candidates and picks next; accepts TTC candidate via test helper; throws exact not-found copy when none qualify; all injected (no real filesystem access).

---

### Task 3: Pure PDF generator with embedded font and layout

**Files:**
- Create: `packages/server/src/services/pdfExport.ts`
- Test: `packages/server/src/services/pdfExport.test.ts`

**Interfaces:**
- `export interface PdfExportOptions { title: string; chapters: readonly PublishingChapter[]; font: TrueTypeFont; modifiedAt?: Date }` (import `PublishingChapter` type from `./publishingExport`)
- `export function buildPdfBuffer(options: PdfExportOptions): Buffer`
  - Layout constants: page 595×842 pt, margins left/right 64, top/bottom 72; title 20pt centered with 28pt leading + 14pt space after; chapter heading (`第 N 章 标题` or `第 N 章` when title trimmed empty) 16pt with 24pt leading, 14pt before (except at top of page) + 8pt after; body 12pt/19pt leading, paragraphs = non-blank lines of `content.split(/\r?\n/)` (skip lines whose trim is empty), 6pt paragraph spacing; automatic new page when a line's leading would cross bottom margin (title/heading/page-start reflow); at least one page even for empty input; all coordinates rounded to 2 decimals in content streams. Wrapping: per code point using `glyphWidth` scaled by `fontSize/unitsPerEm`, missing glyph (gid 0) fallback width 1000 (space U+0020 fallback 250) units; CJK can break anywhere; trailing ASCII word run (letters/digits/underscore) moves to next line when the break would split it and the run is not the whole line.
  - Fonts/CIDs: collect unique Unicode code points in first-use order across all drawn lines; assign CIDs 1..N (0 = .notdef); `CIDToGIDMap` = 2-byte big-endian glyph id per CID (0 for missing), prefixed with `0x0000` for CID 0; `W` array `[1 [w1 w2 ...]]` with width per CID in 1000-unit space (`round(glyphWidth(gid) * 1000 / unitsPerEm)`, fallback 1000 / space 250 when gid 0); Type0 font `/BaseFont /<postScriptName>` `/Encoding /Identity-H`; descendant CIDFontType2 with `/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >>`, `/DW 1000`, `/CIDToGIDMap`, `/W`; FontDescriptor `/Flags 4`, `/FontBBox` in 1000-unit space, `/ItalicAngle 0`, `/Ascent`, `/Descent` (negative), `/CapHeight` (=Ascent), `/StemV 80`, `/FontFile2`; `FontFile2` stream = `deflateSync(font.data)` with `/Length1` = uncompressed font byte length; `ToUnicode` CMap stream mapping all CIDs→UTF-16BE hex (supplementary code points as surrogate pairs), `beginbfchar` blocks of ≤100 entries, codespace `<0000> <FFFF>`, CMapName `/Adobe-Identity-UCS`; content streams are ASCII `BT /F1 <size> Tf 1 0 0 1 <x> <y> Tm <<hex CIDs>> Tj ET` lines, Flate-compressed; Info object with `/Producer (Novel Studio)`, `/CreationDate (D:YYYYMMDDHHmmSSZ)` from `modifiedAt` (UTC; default/invalid → `19700101000000Z`), `/Title` UTF-16BE BOM hex; Catalog/Pages/Page objects, page MediaBox `[0 0 595 842]`, Resources `/Font << /F1 3 0 R >>`; valid xref table (10-digit offsets, free entry 0, size N+1), trailer `/Size /Root /Info`, `startxref`, `%%EOF\n`; binary comment marker after `%PDF-1.4`.
  - Throws `AppError('INVALID_INPUT', 'PDF 导出文本包含过多不同字符')` when unique code points exceed 65535.
- Tests (`pdfExport.test.ts`): parse generated PDF with a local strict parser (verify header, xref offsets point at object headers, sequential object numbers, trailer root/size, startxref/EOF; inflate streams); verify catalog/pages/count/MediaBox/font Type0/CIDFontType2/FontDescriptor fields; FontFile2 decompresses to exact `font.data` (for synthetic + TTC-extracted font); CIDToGIDMap length/values for mapped and missing code points; ToUnicode maps every CID back (CJK, ASCII, punctuation, missing glyph, surrogate pair `𠀀` U+20000); content text decoded via `decodePdfTextForTest` contains book title, both chapter headings (`第 1 章 雨夜` style), all body characters in order and excludes unmapped chapter content; layout wraps long Chinese text into multiple lines and paginates long content (>1 page, page objects increase, y coords stay within margins, heading starts new page when overflow); empty chapters/content still yields a valid 1-page PDF; deterministic output for same input/modifiedAt and different bytes when modifiedAt changes; binary/ASCII punctuation `()\\` preserved through hex strings; title/heading with unsafe PDF strings unaffected.

---

### Task 4: ExportService PDF support and test migrations

**Files:**
- Modify: `packages/server/src/services/publishingExport.ts` (`safeBookFileName` format union adds `'pdf'`)
- Modify: `packages/server/src/services/exportService.ts`
- Test: `packages/server/src/services/publishingExport.test.ts`, `packages/server/src/services/exportService.test.ts`

**Interfaces:**
- `publishingExport.ts`: `safeBookFileName(title, format: 'docx' | 'epub' | 'pdf')` — `.pdf` obeys identical sanitization (unsafe chars, trim/trailing dots/spaces, fallback `book`, 60-unit stem, Windows reserved name prefix).
- `exportService.ts`:
  - `ExportServiceDeps` adds optional `loadPdfFont?: () => TrueTypeFont`; default `discoverPdfFont`. Store as private.
  - `UNSUPPORTED_FORMAT_MESSAGE = '只支持导出 Markdown、JSON、DOCX、ePub 或 PDF 快照'`; preflight format guard accepts `markdown/json/docx/epub/pdf`; anything else rejects with this message before impact gate (error row attempt format cast value, no directory).
  - `buildPdfFiles(snapshot, projectId, exportedAt, loadPdfFont)`: `bookFile = safeBookFileName(snapshot.project.title, 'pdf')`; `font = loadPdfFont()`; `buildPdfBuffer({ title, chapters: snapshot.chapters.map(({order,title,content}) => ({order,title,content})), font, modifiedAt: new Date(exportedAt) })`; manifest `{ schemaVersion: 1, projectId, title, format: 'pdf', exportedAt, files: [bookFile, 'manifest.json'].sort() }`; returns `[bookFile pdf buffer, manifest.json pretty JSON]`. Font discovery/generation failures flow through existing `failInternal` (directory removed, error row records original message, throws `INTERNAL('导出失败，请稍后重试')`).
  - Snapshot/gate/ledger lifecycle unchanged for all five formats; canon-only & draft exclusion preserved.
- Tests:
  - `publishingExport.test.ts`: `safeBookFileName` accepts `'pdf'` with same edge cases as docx/epub (extension, unsafe chars, reserved names, long stem, empty fallback).
  - `exportService.test.ts`: fixture passes `loadPdfFont: () => testFont` (from `pdfTestFont` helper) by default, `createFixture(options)` allows overriding `loadPdfFont` and `seed`; replace old "validates format before impact gate" PDF rejection with an invalid-format cast (`{ format: 'txt' as ExportFormat }`) expecting new copy + error row + no dir; add PDF success test (book file `<safe>.pdf`, manifest exact shape/files sorted, header `%PDF-1.4`, decoded text contains canon chapter text/title and excludes draft/superseded content, done ledger row with path existing); PDF gate test (pending blocker rejects docx/epub/pdf with gate copy + error rows + no dirs; allowed after resolve/dismiss/exception); PDF font failure test (loader throws `AppError('INVALID_INPUT', PDF_FONT_NOT_FOUND_MESSAGE)` → thrown `INTERNAL('导出失败，请稍后重试')`, error row records font message, no directory/partial files); verify existing docx/epub/markdown/json tests stay green; update supported-format/no-chapter tests if they touch pdf.

---

### Task 5: Handler font injection, IPC tests, and ConsistencyPage PDF button

**Files:**
- Modify: `packages/server/src/ipc/handlers.ts` (`IpcHandlerDeps` optional `loadPdfFont?: () => TrueTypeFont`, passed to `ExportService` deps)
- Modify: `packages/server/src/ipc/handlers.test.ts`
- Modify: `packages/ui/src/pages/ConsistencyPage.tsx`
- Test: `packages/ui/src/pages/ConsistencyPage.test.tsx`

**Interfaces:**
- `handlers.ts`: `IpcHandlerDeps.loadPdfFont?: () => TrueTypeFont`; `getRuntime()` constructs `new ExportService({ ..., ...(deps.loadPdfFont === undefined ? {} : { loadPdfFont: deps.loadPdfFont }) })`. IPC channel map unchanged (70).
- `handlers.test.ts`: `FixtureOptions` adds `loadPdfFont?: () => TrueTypeFont`; default fixture passes `loadPdfFont: () => build/parse test font` (use `parseTrueTypeFont(buildTestTrueTypeFont())` cached) so PDF via IPC is deterministic; update PDF rejection tests:
  - "enforces export format and consistency gates through IPC": PDF now succeeds before the blocker (assert done result/manifest/PDF header, done ledger row); after inserting pending blocker, markdown/pdf/gate formats rejected with gate copy and error rows; adjust row counts/filters (e.g., first PDF done row + gate errors for markdown and pdf); `exports/` remains absent until success PDF created dir (update assertions accordingly).
  - "validates M6 ... inputs": replace final `exportsSnapshot({format:'pdf'})` rejection assertion with `INVALID_INPUT('没有可导出的已定稿章节')` (fixture has no canon chapter) or remove if redundant; keep schema invalid format cases generic.
  - Add PDF handler success test (with canon chapter text, `%PDF-1.4`, manifest files `[bookFile, 'manifest.json']` sorted, ledger done).
- `ConsistencyPage.tsx`: `ExportableFormat` adds `'pdf'`; add `导出 PDF` button in the export action row (same disabled conditions: `hasPendingBlocker || exporting !== null`), calls `handleExport('pdf')`; `EXPORT_FORMAT_LABELS.pdf` already `PDF`; busy text/error/result behavior unchanged.
- Tests (`ConsistencyPage.test.tsx`): add test `exports a pdf snapshot with the exact format payload and shows the PDF label`; update blocker test title/assertions to include `导出 PDF` disabled and click not calling; update "allows export..." to assert PDF button enabled; update in-flight tests (`disables all open export buttons while ...` etc.) to include PDF disabled/enabled; add PDF to error table and in-flight table (label `PDF`); `exportFormats`/mock defaults remain unchanged (default echoes format).

---

### Task 6: End-to-end M10 flow and existing flow migrations

**Files:**
- Create: `packages/server/src/integration/m10Flow.test.ts`
- Modify: `packages/server/src/integration/m6Flow.test.ts`, `packages/server/src/integration/m8Flow.test.ts`

**Interfaces:**
- `m10Flow.test.ts` fixture: temp workspace + real `library.db` v3 / `project.db` v8, `ProjectRegistry`, `ManuscriptImportService`, `ChapterRepository`, `ExportRepository`, `ExportRecordRepository`, `ImpactRepository`, `ExportService` (injected `loadPdfFont` from `parseTrueTypeFont(buildTestTrueTypeFont({ chars: ... }))` covering all test text, or synthetic font with missing glyphs still preserves ToUnicode text), cleanup in `finally`.
  - Scenario 1 **PDF publishing export:** import 2-chapter manuscript (`星海`, title/chapters with Chinese + punctuation + an ASCII word long enough to wrap), open; start revision on ch2 + draft marker like m8Flow so draft exclusion can be verified; pending blocker blocks PDF (`INVALID_INPUT` gate copy, error row, no dir); resolve blocker; export PDF succeeds: `<书名>.pdf` + `manifest.json` (exact manifest `{schemaVersion:1, projectId, title:'星海', format:'pdf', exportedAt, files:['manifest.json','星海.pdf']}` sorted, pretty JSON), header `%PDF-1.4`, decoded PDF text includes title, `第 1 章 雨夜`, page-1 canon body paragraphs, excludes ch2 title/canon content, `DRAFT_MARKER`; PDF file structured (xref/objects/trailer) and font embedded (FontFile2 = font.data); ledger done row with path existing. Markdown/JSON/DOCX/ePub still work; no-font failure scenario: construct second `ExportService` with `loadPdfFont: () => { throw new AppError('INVALID_INPUT', PDF_FONT_NOT_FOUND_MESSAGE) }`; exportSnapshot pdf throws `INTERNAL('导出失败，请稍后重试')`, error row records font message, no export dir left for that id; unknown format cast `'txt' as ExportFormat` rejected with new copy + error row.
  - Scenario 2 **IPC + UI-facing integration:** create handlers with real registry and injected `loadPdfFont`; open project via IPC; `exports:snapshot({format:'pdf'})` returns done result; manifest/pdf exist; decoded text has canon content; `exports:snapshot({format:'txt'})` returns generic invalid input; `exports:snapshot({format:'pdf'})` while pending blocker returns gate error envelope; verify ledger rows; also check `discoverPdfFont` with injected synthetic font candidate works with env override (no real filesystem needed) — optional in discovery tests already.
- Update `m6Flow.test.ts`: inject `loadPdfFont: () => testFont` into `ExportService` construction; replace PDF rejection block with PDF export success using snapshot title (read title from flow/project) asserting manifest/files/header/decoded text contains canon chapter text (ch1–ch3) and excludes draft chapter content; update ledger counts: after markdown/json/pdf done (3 done) + 1 gate error = 4 rows (if PDF exported after the earlier gate error; check actual flow sequence) and exports dir entries include pdf dir; update assertions accordingly. If flow has earlier gate rejection for docx/epub? Must inspect and adjust exact counts in implementation.
- Update `m8Flow.test.ts`: inject `loadPdfFont` into `ExportService`; replace PDF rejection block with PDF export (title `星海`, manifest/files, decoded text contains `第 1 章 雨夜` + ch1 paragraphs, excludes `归途`/ch2 content/`DRAFT_MARKER`); update ledger expectations (`doneRows` 5 incl `pdf`; `errorRows` 2 gate rows; total rows 7; exports dir has 5 dirs); remove old `UNSUPPORTED_FORMAT_MESSAGE` constant or update to new copy used by unknown-format test if kept.
- All temp dirs cleaned with retries in `finally`; tests no network.

---

### Task 7: Documentation and closeout

**Files:**
- Modify: `README.md`, `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-18-novel-studio-m10-pdf-export-closeout.md`
- Test: full gates

**Interfaces:**
- README: intro stage → M10; add M10 clause (PDF export with embedded TrueType font, system font discovery/env override, full-font embedding, canon-only/gate/ledger, five export buttons, no new schema/deps); manual smoke steps add PDF export step (renumber quit step to 29), covering `导出 PDF`, file `<书名>.pdf`, manifest, rendered Chinese text/format; new `## M10 范围与限制` (PDF format/layout/font rules/discovery error, exclusions, unknown format copy, limitations: no subsetting/large PDFs, TrueType-only/system font dependency/env override, no font picker UI, no PDF/A, no images/cover/TOC/bookmarks/settings, etc.; deferrals M11+: full list minus PDF); update historical M6/M8/M9 notes that say PDF rejected/deferred with pointers to M10; manual smoke note; m10Flow equivalence note.
- `docs/02-data-model.md`: update §4.13/§4.15/§4.16/§9.2 notes (`PDF 导出与字体嵌入已在 M10 落地（§4.17）`), add `### 4.17 M10 PDF 导出与字体嵌入实现说明` before `## 5` describing font parsing/TTC extraction/cmap formats/validation copies, discovery/env/candidates/probe/not-found copy, PDF layout/CIDs/CIDToGIDMap/ToUnicode/W/FontFile2/Info/xref/determinism, ExportService deps `loadPdfFont`/format copy/buildPdfFiles/manifest/ledger failure semantics, handlers optional `loadPdfFont`, UI PDF button, limitations/deferrals.
- Closeout mirroring M9 with actual gate counts, commit summary, TDD record, scenarios, rulings (R1–R6: no schema/deps + full-font embedding/TrueType only; TTC repackaging/checksums; CID-per-codepoint + CIDToGIDMap/ToUnicode fallback; layout/pagination/determinism; ExportService injectable font discovery & failure ledger; UI/handler wiring + updated historical PDF assertions), manual smoke note, deferred list. Run full gates (`npm run typecheck`, `npm test`, `npm run lint`, `npm run build`) and record actual counts before committing closeout; commit docs `docs: align M10 docs and add closeout`.

---

## Self-Review

- **Spec coverage:** PDF export (§9.2 publishing formats, user guide §13.2, UI §5.12), font embedding (previously deferred), export gate/ledger parity, five-format UI controls.
- **Type consistency:** Task 1 `TrueTypeFont` consumed by Task 2 discovery, Task 3 generator, Task 4 ExportService, Task 5 handlers/tests; Task 3 `PdfExportOptions` consumed by Task 4/6; `safeBookFileName` format extended in Task 4 and used by Task 6 manifests.
- **Review Focus mapping:** font parsing Task 1/2; PDF validity/fidelity Task 3/6; export parity Task 4/6; discovery Task 2; UI/flow parity Task 5/6.
- **Task order:** 1→2→3→4→5→6→7; Task 6 depends on 1–5; Task 7 last.
