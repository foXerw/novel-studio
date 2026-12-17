# Novel Studio M13 — DOCX Manuscript Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors import `.docx` manuscripts (a single Word file or a folder mixing `.docx`/Markdown/plain-text chapter files) through the existing manuscript preview/import flow, converting WordprocessingML paragraphs and heading styles into the same chapter structure as Markdown/text imports, with strict archive/XML validation and clear Chinese errors.

**Architecture:** M13 adds no schema migrations (project v8 / library v3 unchanged), no dependencies, and no new IPC channels (82 stay unchanged): `projects:previewManuscript`/`projects:importManuscript` already carry a path. A new pure server module `docxManuscript.ts` reads a `.docx` ZIP via the existing strict `zipReader` (stricter limits), decodes `word/document.xml` as strict UTF-8, and walks the XML with a dependency-free tokenizer/stack (well-formedness, entity decoding, paragraph/run extraction, skip containers such as `w:del`/`w:instrText`/`w:txbxContent`/`mc:Fallback`). Styled paragraphs (Word `w:pStyle` `Heading1`–`Heading3`/`Heading 1`–`Heading 3`/`标题 1`–`标题 3`/`标题1`–`标题3` or `w:outlineLvl` 0–2) become Markdown-style `#`/`##`/`###` headings; body paragraphs are joined by blank lines. `manuscriptParser` gains a `'docx'` file kind whose heading matcher accepts both Markdown `#` headings and Chinese `第N章` headings; `manuscriptImportService` accepts `.docx` files in single-file and flat-folder imports and updates unsupported-format copy. The Electron picker adds `.docx` to the manuscript file filter and ImportPage updates its hint/placeholder.

**Tech Stack:** Existing M1–M12 stack. No new dependencies. ZIP via `zipReader`/`zipWriter`; React 19 UI text only; Vitest.

**Spec:** `docs/01-design.md` §19/导入; `docs/04-user-guide.md` §10 导入; `docs/02-data-model.md` §4.15 (M8 import implementation notes); README M8 范围与限制.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind; no schema migrations; IPC channels stay 82. No AI calls during preview/import; no fact rows; existing M8 import semantics (minimal approved blueprint, canon chapters, deterministic summaries, failure cleanup) remain unchanged.
- New error copy: unsupported path/file/folder (no supported manuscript files) → `INVALID_INPUT('只支持 Markdown、纯文本或 DOCX 手稿')` (replaces M8 copy `只支持 Markdown 或纯文本手稿` everywhere in manuscript import/UI tests/docs); corrupt/invalid DOCX → `INVALID_INPUT('DOCX 手稿无效')` for non-ZIP/corrupt ZIP, missing `word/document.xml`, invalid UTF-8 XML, missing `w:document`/`w:body`, malformed/unclosed XML tags, or ZIP limit violations; valid DOCX with no text yields no chapters and falls through to existing `INVALID_INPUT('手稿内容为空')`. UTF-8 errors for `.md`/`.txt` keep `手稿文件不是有效的 UTF-8 编码`.
- `.docx` detection is case-insensitive (`DOCX`, `.Docx` accepted). Suggested title strips `.docx` like other extensions (case-insensitive). Folder imports include `.docx` alongside `.md`/`.markdown`/`.txt` in deterministic zh-CN file-name order; each file is parsed independently with its own kind; folders with no supported files reject with the new unsupported copy.
- DOCX reading limits: `readZip` called with `{ maxEntries: 1000, maxEntryUncompressedBytes: 32 * 1024 * 1024, maxTotalUncompressedBytes: 64 * 1024 * 1024 }`; any `readZip` `AppError` is rethrown as `INVALID_INPUT('DOCX 手稿无效')`.
- DOCX conversion (`convertDocxToManuscriptText(archive: Buffer): string`):
  - Locate entry path exactly `word/document.xml`; decode with fatal UTF-8 and strip a leading BOM.
  - XML tokenizer handles processing instructions `<?…?>`, comments `<!--…-->`, CDATA `<![CDATA[…]]>` (content appended when capturing text), declarations `<!…>`, opening/self-closing/closing tags with quoted attributes; mismatched closing tags, unclosed tags, or an unterminated `<` throw `DOCX 手稿无效`. Requires seeing `w:document` and `w:body` elements.
  - Text capture: only `w:t` text inside the outermost `w:p` (nested `w:p` ignored) and not inside skip containers (`w:del`, `w:instrText`, `w:txbxContent`, `mc:Fallback`); XML entities decoded in text and attribute values (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`, decimal `&#NN;`, hex `&#xHH;`; invalid entities left literal).
  - In-paragraph controls: `w:tab` appends `\t`; `w:br` and `w:cr` append `\n`. Paragraph text is trimmed (leading/trailing whitespace) and empty paragraphs are skipped.
  - Heading detection: first collect `w:pStyle/@w:val` and `w:outlineLvl/@w:val` in the paragraph; `outlineLvl` 0–2 wins mapping to levels 1–3; otherwise style matching `^(?:heading|标题)\s*([1-3])$` case-insensitive (e.g. `Heading1`, `Heading 1`, `标题 1`, `标题3`) or a bare style id `1`/`2`/`3` maps to that level; other levels/styles are body paragraphs. Heading paragraphs are emitted as `# `×level + whitespace-collapsed title; body paragraphs are emitted as-is; paragraphs are joined with `\n\n`.
  - Returned string is parsed by the existing manuscript parser under kind `'docx'`, whose heading matcher accepts both Markdown ATX headings (`#`–`###`) and Chinese chapter headings (`第N章`/`第N回`/`第N卷` etc., same regex as text parser). Preamble before the first heading becomes a chapter named after the file basename; no headings becomes one chapter with the whole content; chapter count/word counts/content trimming follow existing rules.
- Electron main picker `kind: 'file'` filter for `手稿` adds `docx`: extensions `['md', 'markdown', 'txt', 'docx']`. ImportPage hint copy becomes `支持 Markdown、纯文本或 DOCX 手稿；选择文件夹时会按文件名顺序解析其中的章节文件。`; path placeholder becomes `例如：D:/手稿/第一卷.md 或 D:/手稿/第一卷.docx`. Existing import UI behaviors/tests remain.
- M1–M12 behavior remains binding (facts/overrides/Story Doctor/rollback/reviews/style/exports/import/backup/archive/PDF/cost/budget/routing, etc.). No core contract changes expected; if none, core stays untouched.

## Review Focus

1. **DOCX conversion correctness & safety:** strict ZIP limits/wrapping; exact entry path/UTF-8/rejection cases; XML tokenizer handling of attributes with `>` in quotes, comments/PI/CDATA, entities (including numeric/surrogate pairs), nested paragraphs, skip containers, tabs/breaks; heading style/outline precedence and level clamping; deterministic output.
2. **Parser/import integration:** `docx` kind heading matching (ATX + Chinese chapter headings), title extension stripping, single-file and mixed-folder ordering, unsupported copy updated consistently in service and UI, empty DOCX → `手稿内容为空`, invalid DOCX errors before project creation, no partial project residue.
3. **Picker/UI copy:** Electron filter includes docx; ImportPage hint/placeholder updated without breaking existing flows/tests.
4. **End-to-end:** real registry + IPC handlers preview/import `.docx` single file and mixed folder; imported chapters canon with expected titles/content/summary/word counts; no AI usage/facts.

---

### Task 1: Pure DOCX → manuscript text converter

**Files:**
- Create: `packages/server/src/services/docxManuscript.ts`
- Test: `packages/server/src/services/docxManuscript.test.ts`

**Interfaces:**
- Exports: `DOCX_INVALID_MESSAGE = 'DOCX 手稿无效'`; `DOCX_ZIP_LIMITS = { maxEntries: 1000, maxEntryUncompressedBytes: 32 * 1024 * 1024, maxTotalUncompressedBytes: 64 * 1024 * 1024 } as const`; `convertDocxToManuscriptText(archive: Buffer): string`.
- Tests (~14): paragraphs joined with blank lines; heading styles (`Heading1`/`Heading 1`/`标题 1`/`标题3`/bare `1`) emitted as `#`–`###`; outlineLvl 0–2 overrides style and level >2 style/outline treated as body; multiple runs concatenated, `w:tab`, `w:br`, `w:cr`; XML entities in text and attributes (named + decimal + hex incl. surrogate pair), invalid entity left literal; comments/PI/CDATA and attributes containing `>` in quotes; skip containers `w:del`/`w:instrText`/`w:txbxContent`/`mc:Fallback` excluded; nested `w:p` ignored; empty/whitespace paragraphs skipped and outer whitespace trimmed; empty body returns `''`; invalid cases (non-zip, missing document.xml, non-UTF8 XML, missing `w:document`/`w:body`, mismatched/unclosed/unterminated tags) all throw `AppError('INVALID_INPUT','DOCX 手稿无效')`. Helper builds archives with `buildZip`.

---

### Task 2: Parser and ManuscriptImportService `.docx` support

**Files:**
- Modify: `packages/server/src/services/manuscriptParser.ts`, `packages/server/src/services/manuscriptImportService.ts`
- Test: `packages/server/src/services/manuscriptParser.test.ts`, `packages/server/src/services/manuscriptImportService.test.ts`

**Interfaces / behavior:**
- `ParseManuscriptFile['kind']` becomes `'markdown' | 'text' | 'docx'`; parser supported extensions include `.docx`; DOCX heading matcher = Markdown ATX heading OR text Chinese chapter heading; `combineManuscriptFiles` title strips `.docx`.
- `manuscriptImportService`: `SUPPORTED_EXTENSIONS` adds `.docx`; `manuscriptKindFor` returns `'docx'` for `.docx`; `readFile`/`readFolder` read `.docx` buffers via `convertDocxToManuscriptText(readFileSync(path))`; other kinds decode UTF-8 as before; unsupported copy updated to `只支持 Markdown、纯文本或 DOCX 手稿`; invalid DOCX propagates `DOCX 手稿无效`; empty valid DOCX → `手稿内容为空`.
- Tests: parser DOCX kind splits on `#` headings and on `第N章` headings, preamble/no-heading behavior, title strips `.docx`; import service single `.docx` preview/import (chapters/title/content/word counts/canon/summary), folder mixing `.docx` + `.md` + `.txt` in zh-CN order, uppercase `.DOCX`, empty DOCX, invalid DOCX errors with no project created (update existing `手稿.docx` unsupported fixtures to `.pdf`/another unsupported extension and update copy expectations).

---

### Task 3: Picker filter and ImportPage copy

**Files:**
- Modify: `apps/desktop/src/main/index.ts`, `packages/ui/src/pages/ImportPage.tsx`
- Test: `packages/ui/src/pages/ImportPage.test.tsx`

**Interfaces / behavior:**
- Main pickPath `kind: 'file'` filter extensions `['md', 'markdown', 'txt', 'docx']`.
- ImportPage hint line 406 and path placeholder updated per Global Constraints.
- Tests: assert hint text mentions Markdown、纯文本或 DOCX and placeholder example includes `.docx`; existing tests stay green.

---

### Task 4: End-to-end flow, docs, and closeout

**Files:**
- Create: `packages/server/src/integration/m13Flow.test.ts`
- Modify: `README.md`, `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-18-novel-studio-m13-docx-manuscript-import-closeout.md`

**Interfaces / scenarios:**
- `m13Flow.test.ts`: temp workspace + real library/project DBs + `ProjectRegistry` + `ManuscriptImportService` + `createIpcHandlers` (real AiSettingsService/PricingService/BudgetService/UsageRepository etc.) — build a `.docx` manuscript with `buildZip` (`word/document.xml` with Heading1 chapters + body paragraphs + entities/breaks and a Chinese `第N章` heading variant), `projects:previewManuscript` returns expected suggestedTitle/chapters/totalWords/sourceKind file; `projects:importManuscript` imports and opens project; chapters list all canon with titles/word counts, content equals expected paragraphs; usage ledger empty and no facts/consistency issues; mixed folder with `.docx` + `.md` preview/import order; corrupt `.docx` returns INVALID_INPUT envelope; unsupported `.pdf` returns updated copy.
- Docs: README intro stage M13, M8/M12 deferred notes, manual smoke new steps for DOCX import (renumber quit step), `## M13 范围与限制` (formats, heading rules, ZIP/XML validation, limits: no images/tables structure/list numbering/footnotes/headers/comments, only paragraph text + heading styles; .doc, .rtf, .odt unsupported; mixed docs with Heading + 第N章 split on both; docx folder ordering; no AI extraction), `设计与技术栈` M1–M13; `docs/02-data-model.md` §4.15 update + new §4.20 M13 implementation notes. Closeout with gates/commits/TDD/scenarios/limits/deferrals.

---

## Self-Review

- **Spec coverage:** DOCX manuscript import deferred item in README M8/M11/M12 lists and design/user guide import flow; reuses existing preview/import IPC.
- **Type consistency:** Task 1 converter consumed by Task 2 service; Task 2 parser kind consumed by Task 1 output format and Task 4 flow; Task 3 UI/main copy only; Task 4 docs.
- **Review Focus mapping:** conversion Task 1/4; integration Task 2/4; picker/UI Task 3; e2e Task 4.
- **Task order:** 1→2→3→4.
