# Novel Studio M8 — Import and Publishing Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors bring existing work into Novel Studio (Novel Studio project folders and Markdown/plain-text manuscripts) and deliver canon manuscripts as real DOCX and ePub files from the existing canon snapshot export pipeline (PDF remains honestly rejected/deferred).

**Architecture:** M8 adds no schema migrations (project v8 / library v3 unchanged) and no dependencies. A dependency-free ZIP writer (Node `zlib`) plus pure DOCX (minimal OOXML) and ePub 3 (mimetype/container/OPF/nav/XHTML) generators extend `ExportService` through the existing snapshot/gate/ledger lifecycle. Import adds: a pure manuscript parser; `ProjectRegistry.importFolder` (clone a project folder with a new id, validate/migrate the copy, never touch the source/overwrite existing projects); `ProjectRegistry.syncProjectSummary`/`discardNewProject`; `ChapterRepository.importCanonChapters`; and `ManuscriptImportService` (preview → create project via the existing registry → save/approve a minimal blueprint → materialize chapters → write canon revisions + active summaries in one import). Four new IPC channels (59→63) expose path picking and import; the library gains an import page; the consistency page gains DOCX/ePub export buttons.

**Tech Stack:** Existing M1–M7 stack. No new dependencies. Node `node:fs`/`node:zlib` for import/publishing; SQLite/Drizzle; Zod strict contracts; React 19; Vitest; Testing Library.

**Spec:** `docs/01-design.md` §11.5, §15.6; `docs/02-data-model.md` §2, §4.8, §8.4, §9.1–9.2; `docs/03-ui-design.md` §5.1, §5.2, §5.12; `docs/04-user-guide.md` §9, §13.2.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; Chinese UI/domain copy; no new dependencies; no Tailwind; no schema migrations (project v8, library v3 stay unchanged).
- DOCX/ePub exports are canon-only (same snapshot as Markdown/JSON): drafts and superseded revisions never enter; pending `blocker` impact items gate all formats; every `ExportSnapshot` call keeps the `running`→`done`/`error` ledger lifecycle (preflight rejections write an `error` row and create no directory; write/generation failures clean up the directory, best-effort write an `error` row, throw typed `INTERNAL('导出失败，请稍后重试')`). PDF is rejected with typed `INVALID_INPUT('只支持导出 Markdown、JSON、DOCX 或 ePub 快照')`.
- Folder import is a clone: source folder/files are never modified or moved; existing library projects/folders are never overwritten; new project id and workspace folder; invalid/corrupt/too-new sources leave no partial destination folder or library row.
- Manuscript import supports `.md`/`.markdown`/`.txt` files or folders of them (non-recursive, sorted by name); parsing is deterministic; empty/unsupported/missing inputs fail with typed Chinese errors before creating any project; a failed import after creation removes the created folder and library row. Imported chapters are canon chapters with revision `source='human'`, deterministic active summaries, and an approved minimal blueprint (one volume, one chapter plan per imported chapter, one approved `must` anchor); no AI calls and no facts are created at import.
- Path-picking uses an injected main-process callback (Electron `dialog.showOpenDialog` in desktop main; stubs in tests); renderer never accesses the filesystem directly.
- All M1–M7 behavior (facts/overrides/Story Doctor/rollback/reviews/style/exports ledger/orphan cleanup) remains binding; IPC grows 59→63.

## Review Focus

1. **Source safety:** folder import never touches the source, rejects workspace-internal sources, excludes `project.lock`, handles `SCHEMA_TOO_NEW`/corrupt DB without residue; manuscript import cleans up on failed population.
2. **Imported project integrity:** imported manuscript opens as an approved project in studio — approved blueprint, materialized volumes/chapters, canon revisions matching parsed content byte-for-byte, active summaries citing revisions, consistent counts, no facts.
3. **Publishing validity:** DOCX is a valid minimal OOXML package (content types/rels/document, escaped XML); ePub has `mimetype` first and stored, valid container/OPF/nav/XHTML, chapter order/spine, escaped titles/text; both preserve canon text and exclude drafts.
4. **Format gate/ledger parity:** DOCX/ePub obey blocker gating, `safe` file naming (no traversal), manifest files sorted, `done` rows paths exist, PDF rejection and failure cleanup match existing export semantics.
5. **Deterministic parsing:** Markdown heading and Chinese chapter-heading splitting, preamble handling, multiple-file ordering, whitespace-only/empty drops, and word counts are deterministic and pinned by tests.

---

### Task 1: ZIP archive writer and DOCX/ePub publishing generators

**Files:**
- Create: `packages/server/src/services/zipWriter.ts`, `packages/server/src/services/publishingExport.ts`
- Test: `packages/server/src/services/zipWriter.test.ts`, `packages/server/src/services/publishingExport.test.ts`

**Interfaces:**
- `zipWriter.ts` (pure, no deps):
  - `export interface ZipEntryInput { path: string; content: string | Buffer; compress?: boolean }` (`compress` default `true`; `false` = stored).
  - `export function buildZip(entries: readonly ZipEntryInput[], options?: { modifiedAt?: Date }): Buffer` — entries written in input order; UTF-8 filename flag (bit 11); CRC32; `deflateRawSync` when compressed else stored; valid local headers + central directory + EOCD; fixed deterministic DOS date/time derived from `modifiedAt` (default `1980-01-01T00:00:00Z`); reject duplicate paths and unsafe paths (empty, absolute/leading `/`, `\` separators, `..` segments) with `AppError('INVALID_INPUT', ...)` (or plain Error; tests typed if AppError).
- `publishingExport.ts`:
  - `export function safeBookFileName(title: string, format: 'docx' | 'epub'): string` — replace `[\\/:*?"<>|\u0000-\u001f]` with `_`, trim, strip trailing dots/spaces, fallback `book`, truncate 60, append `.docx`/`.epub`.
  - `export interface PublishingChapter { order: number; title: string; content: string }`.
  - `export function buildDocxBuffer(input: { title: string; chapters: readonly PublishingChapter[]; modifiedAt?: Date }): Buffer` — zip entries `[Content_Types].xml`, `_rels/.rels`, `word/document.xml`; minimal valid OOXML (`w:document`/`w:body`), title paragraph, per chapter a heading paragraph (`第 ${order} 章 ${title}`) and body paragraphs from content split on `\r?\n` (XML text escaped `& < > " '` via `&amp;` etc.; empty lines may be skipped or emitted consistently); deterministic.
  - `export function buildEpubBuffer(input: { projectId: string; title: string; language?: string; chapters: readonly PublishingChapter[]; modifiedAt?: Date }): Buffer` — zip entry order: `mimetype` (stored, exactly `application/epub+zip`), `META-INF/container.xml` (rootfile `OEBPS/content.opf`), `OEBPS/content.opf` (EPUB 3.0 package: unique identifier `urn:novel-studio:${projectId}`, escaped `dc:title`, `dc:language` default `zh-CN`, `dcterms:modified` UTC `YYYY-MM-DDTHH:MM:SSZ` from `modifiedAt` default now or fixed? use `modifiedAt ?? new Date(0)` deterministic; manifest items `nav.xhtml` properties nav, `styles.css`, `chapter-001.xhtml`…; spine in chapter order), `OEBPS/nav.xhtml` (toc nav linking chapters), `OEBPS/styles.css` (minimal), `OEBPS/chapter-001.xhtml`… (valid XHTML with title/heading/escaped paragraphs, links stylesheet). Chapter files numbered `String(index+1).padStart(3,'0')`; titles/content XML-escaped; empty chapters still produce valid XHTML.
- Tests: zip roundtrip with a test-local unzip reader (parse central directory/local headers + inflateRawSync): entry order, names, UTF-8, stored vs deflated, CRC correctness, empty entries, deterministic timestamp, unsafe/duplicate path rejection; DOCX entries/XML content/title/chapter order/XML escaping; ePub entry order, mimetype first + stored, container/OPF/nav/XHTML string/XML structure, escaping `&<>`, language/modified metadata, chapter file names/spine order; `safeBookFileName` edge cases (slashes/colon/control/empty/trailing dots/long/format).

---

### Task 2: DOCX/ePub export formats in ExportService

**Files:**
- Modify: `packages/server/src/services/exportService.ts`
- Test: `packages/server/src/services/exportService.test.ts`, update affected tests in `packages/server/src/ipc/handlers.test.ts`, `packages/server/src/integration/m6Flow.test.ts` (and any other test asserting old unsupported-format copy)

**Interfaces:**
- `ExportService.exportSnapshot({ format })` supports `markdown`, `json`, `docx`, `epub`; unsupported (`pdf` or any other) → `AppError('INVALID_INPUT','只支持导出 Markdown、JSON、DOCX 或 ePub 快照')` (preflight error row + no directory per existing lifecycle).
- DOCX format: `bookFile = safeBookFileName(snapshot.project.title, 'docx')`; write `buildDocxBuffer({ title: snapshot.project.title, chapters: snapshot.chapters.map(c => ({ order:c.order, title:c.title, content:c.content })), modifiedAt: exportedAt })` as `bookFile` inside export dir; manifest `{ schemaVersion:1, projectId, title, format:'docx', exportedAt, files: [...sorted relative paths incl. bookFile and manifest.json] }`; `manifest.json` pretty JSON 2 spaces (same style as JSON export).
- ePub format: `bookFile = safeBookFileName(snapshot.project.title,'epub')`; write `buildEpubBuffer({ projectId, title, language:'zh-CN', chapters, modifiedAt: exportedAt })`; manifest same shape with `format:'epub'` and files `[bookFile,'manifest.json']` sorted.
- Both use the exact existing snapshot/gate/`running`→`done`/`error` lifecycle; canon-only content; no drafts. Keep markdown/json output unchanged.
- Tests: update existing docx/epub rejection specs to PDF rejection with new copy (preflight error row, no dir); add DOCX/ePub success tests (files exist, manifest exact shape/files sorted, zip contents include canon chapter content and exclude draft/superseded content, ledger `done` rows with format/path existing); gate pending blocker blocks DOCX/ePub (error row + no dir) and allowed after resolve; PDF failure copy; update handlers/m6Flow/integration tests referencing old `只支持导出 Markdown 或 JSON 快照` copy to PDF + new copy.

---

### Task 3: Pure manuscript parser

**Files:**
- Create: `packages/server/src/services/manuscriptParser.ts`
- Test: `packages/server/src/services/manuscriptParser.test.ts`

**Interfaces:**
- `export interface ParsedManuscriptChapter { title: string; content: string; wordCount: number }`
- `export interface ParseManuscriptFile { fileName: string; content: string; kind: 'markdown' | 'text' }`
- `export function splitManuscriptChapterFile(file: ParseManuscriptFile): ParsedManuscriptChapter[]`:
  - `markdown`: split on ATX heading lines `/^#{1,3}\s+(.+?)\s*#*\s*$/` (line-based, CRLF safe); each heading starts a chapter (title = trimmed heading text; fallback `第 N 章` when empty); content between headings trimmed; non-whitespace text before the first heading becomes a chapter titled file basename without extension (fallback `第 N 章`); if no headings, one chapter titled basename without extension with full trimmed content.
  - `text`: split on Chinese chapter-heading lines matching `/^\s*第\s*[0-9０-９零〇一二两三四五六七八九十百千万]+\s*[章节回卷](?:[\s:：、.\-]+(.*))?$/`; each heading starts a chapter titled the full trimmed heading line (e.g. `第一章 起点`); content between headings trimmed; non-whitespace preamble becomes a chapter titled basename (fallback `第 N 章`); if no heading lines, one chapter titled basename without extension with full trimmed content.
  - Drop chapters whose trimmed content is empty; compute `wordCount = countCharacters(content)` (core helper); titles trimmed; deterministic.
- `export function combineManuscriptFiles(sourceName: string, files: readonly ParseManuscriptFile[]): { suggestedTitle: string; chapters: ParsedManuscriptChapter[]; totalWords: number }` — processes files in given order via `splitManuscriptChapterFile`; `suggestedTitle` = basename without extension trimmed fallback `导入手稿`; `totalWords` sum; chapters concatenated in file order.
- Tests: markdown headings levels 1–3, trailing hashes, preamble chapter, no-heading single chapter, empty chapters dropped, CRLF, heading-only file → empty, text chapter lines (`第一章`, `第12章 标题`, `第一卷`, punctuation, full-width digits), preamble chapter, no chapter heading single chapter, title basenames/fallback, multiple files order/combining/totalWords, determinism, word counts.

---

### Task 4: Core import and path-picker contracts

**Files:**
- Modify: `packages/core/src/types.ts`, `packages/core/src/schemas.ts`, `packages/core/src/schemas.test.ts`, `packages/core/src/enums.ts` (only if a new enum alias is needed; `PickPathKind` may live in types)

**Interfaces:**
- Types (exported):
  - `ManuscriptChapterPreview { title: string; wordCount: number }`
  - `ManuscriptPreviewView { suggestedTitle: string; chapters: ManuscriptChapterPreview[]; totalWords: number; sourceKind: 'file' | 'folder' }`
  - `ImportManuscriptInput { path: string; title?: string; genre?: string | null }`
  - `ImportFolderInput { sourcePath: string }`
  - `PickPathKind = 'folder' | 'file'`; `PickPathInput { kind: PickPathKind }`
- Strict Zod schemas exported: `ManuscriptChapterPreviewSchema`, `ManuscriptPreviewViewSchema` (sourceKind enum), `ImportManuscriptInputSchema` (`path` trimmed min1 max4096, `title` optional string max100, `genre` optional string max50 nullable; strict), `ImportFolderInputSchema` (`sourcePath` trimmed min1 max4096 strict), `PickPathInputSchema` (`kind` enum folder/file strict).
- Tests accept/reject shapes, bounds, strict extra keys, nullable genre.

---

### Task 5: ProjectRegistry folder import and lifecycle helpers

**Files:**
- Modify: `packages/server/src/projects/registry.ts`
- Test: `packages/server/src/projects/registry.test.ts`

**Interfaces:**
- `ProjectRegistry.importFolder(sourcePath: string): ProjectSummary`:
  - trim `sourcePath`; empty → `INVALID_INPUT('请选择项目文件夹')`; missing/not directory → `NOT_FOUND('项目文件夹不存在')`; resolved source equal to/inside `workspaceDir` → `INVALID_INPUT('不能导入工作区内的项目文件夹')`.
  - Require readable valid `project.json` (`readProjectManifest`; missing → `NOT_FOUND('项目文件夹缺少 project.json')`; invalid JSON/schema → `INVALID_INPUT('项目清单无效')`) and `project.db` (missing → `NOT_FOUND('项目文件夹缺少 project.db')`).
  - Clone with new `newId()`: destination folder `join(workspaceDir, makeProjectFolderName(manifest.title, newId))`; recursive copy excluding any `project.lock` file (source untouched); open/migrate copied `project.db` (`applyProjectMigrations`, `SCHEMA_TOO_NEW` propagates); verify `project` row exists; update project row `id = newId, title = manifest.title`; rewrite manifest `projectId: newId, title: manifest.title` with `writeProjectManifest` + hash; close DB; compute `chapterCount` and `wordCount` from copied project DB (`chapters` rows count, sum `word_count`); insert library `projects` row (`id=newId, name=manifest.title, folder_path=dest, manifest_hash, genre: manifest.genre, status='active', word_count, chapter_count, last_opened_at NULL, created_at now, updated_at now, schema_version 1, pinned 0, sort_order 0, last_error NULL`); return `ProjectSummary` with counts.
  - Any failure removes destination folder (if created), closes DB, inserts no library row; rethrow original error.
- `ProjectRegistry.syncProjectSummary(projectId: string): ProjectSummary` — require non-trash project; open project DB, compute chapter count + sum word_count from `chapters`, update library row `word_count`, `chapter_count`, `updated_at`; return updated summary. Missing project/files → typed errors (`NOT_FOUND('项目不存在')` / existing DB failure semantics).
- `ProjectRegistry.discardNewProject(projectId: string): void` — rollback helper for failed just-created project: if active matches close; remove folder recursively if exists; delete library row by id; swallow missing row/folder cleanup errors as needed (best-effort safe). Tests only use it on newly created projects.
- Update `ProjectRegistryLike` in `packages/server/src/ipc/handlers.ts`? Not in this task (Task 7).
- Tests: folder import clone preserves files/content/facts (open imported project & read chapters via ProjectRepository/raw sqlite), new id differs from source, manifest/project db id/title updated, folder under workspace with new id suffix, `project.lock` not copied, original folder untouched, source library row (if source is another workspace? cannot inside workspace; create standalone source with manifest+db) untouched; counts set; importing same source twice creates two projects; errors (blank, missing, file not directory, missing manifest, missing db, invalid manifest JSON/schema, inside workspace) leave no destination/library rows; corrupt DB / newer schema (`PRAGMA user_version`? use schema_migrations version 999 → `SCHEMA_TOO_NEW`) leaves no residue; syncProjectSummary counts; discardNewProject removes folder+row and closes active if needed.

---

### Task 6: Canon chapter import and ManuscriptImportService

**Files:**
- Modify: `packages/server/src/repositories/chapterRepository.ts`
- Create: `packages/server/src/services/manuscriptImportService.ts`
- Test: `packages/server/src/repositories/chapterRepository.test.ts`, `packages/server/src/services/manuscriptImportService.test.ts`

**Interfaces:**
- `ChapterRepository.importCanonChapters(items: readonly { chapterId: string; content: string; summary: string }[]): void` — one transaction; each item requires chapter exists (`NOT_FOUND('章节不存在')`), chapter status `'planned'` (`INVALID_INPUT('只能导入到尚未写入正文的章节')`), no existing revisions for chapter (same error), content trimmed non-empty (`INVALID_INPUT('章节内容不能为空')`), summary trimmed non-empty (`INVALID_INPUT('章节摘要不能为空')`); inserts canon revision `revisionNo:1, parentRevisionId:null, rootRevisionId:revisionId, contentText:content, contentJson:null, format:'markdown', source:'human', model:null, promptVersionId:null, contextJson:null, status:'canon', wordCount:countCharacters(content), diffSummary:null, analysisStatus:'none', analysisError:null, createdAt:now, approvedAt:now`; active summary `scope:'chapter', targetId:chapterId, level:1, content:summary, sourceRevisionIdsJson:[revisionId], version:1, status:'active', model:null, createdAt/updatedAt:now`; updates chapter `status:'canon', canonRevisionId:revisionId, wordCount, summaryId:summaryId, consistencyStatus:'ok', staleSince:null, verifiedLedgerVersion:0, updatedAt:now`; inserts audit_log `entity_type:'chapter', entity_id:chapterId, action:'create', actor:'user', reason:'导入手稿', after_json:{revisionId, summaryId}, model/promptVersion null, created_at now`; any failure rolls back all.
- `ManuscriptImportService` (new) deps `{ registry: ProjectRegistry }`:
  - `previewManuscript(sourcePath: string): ManuscriptPreviewView` (synchronous):
    * trim path; empty → `INVALID_INPUT('请选择手稿文件或文件夹')`; missing → `NOT_FOUND('手稿路径不存在')`.
    * File: extension (lowercase) must be `.md`/`.markdown`/`.txt` else `INVALID_INPUT('只支持 Markdown 或纯文本手稿')`; read utf8; parse via `combineManuscriptFiles(basenameWithoutExt, [{fileName, content, kind}])`; no chapters → `INVALID_INPUT('手稿内容为空')`; sourceKind `'file'`.
    * Folder: read top-level entries (files only, non-recursive), keep supported extensions sorted by name (`localeCompare(b, 'zh-CN')` or deterministic; pin chosen), read each; parse combined with `sourceName = basename(dir)`, files in sorted order; none supported or no chapters → `INVALID_INPUT('只支持 Markdown 或纯文本手稿')` for none supported and `INVALID_INPUT('手稿内容为空')` for empty content (choose/exact per plan: if supported files exist but parse yields no chapters → `手稿内容为空`; if no supported files → `只支持 Markdown 或纯文本手稿`); sourceKind `'folder'`.
    * `suggestedTitle` from `combineManuscriptFiles` (file basename without extension / folder basename; fallback `导入手稿`); return chapters `{ title, wordCount }`, totalWords.
  - `importManuscript(input: ImportManuscriptInput): ProjectSummary`:
    * Preview/parse source first (may throw typed before any project creation).
    * `title = input.title?.trim() || parsed.suggestedTitle`; if empty fallback? suggested always non-empty; if after trim empty → `INVALID_INPUT('项目标题不能为空')`; `genre = input.genre?.trim() || null`; `summary = registry.create({ title, genre, permissionMode: 'director', reviewPreset: 'standard', targetLength: null })`.
    * Open project DB directly (`openSqlite(join(summary.folderPath, PROJECT_DB_FILE))`); create `BlueprintRepository` & `ChapterRepository`. Build draft:
      - `premise: \`导入的手稿《${title}》\``; `storyContract: { genre: genre ?? '', tone: '', themes: [], audience: '', endingDirection: '' }`; `entities: []`; `bibleEntries: []`;
      - `anchors: [{ title: '导入手稿', description: '手稿已作为定稿章节导入', type: 'plot' (use a valid AnchorType value from core enums), hardness: 'must', targetChapterStart: 1, targetChapterEnd: parsed.chapters.length }]`;
      - `plan: [{ key: 'import-volume-1', level: 'volume', title: '正文', summary: '导入的手稿正文', beats: [], children: parsed.chapters.map((chapter, index) => ({ key: \`import-chapter-${index + 1}\`, level: 'chapter', title: chapter.title, summary: '', beats: [], children: [] })) }]`.
    * `blueprints.saveDraft(draft)`; find must anchor from view anchors and call `approveAnchor(anchor.id)`; call `approve()`; call `chaptersRepo.materializeFromPlan()`; `const materialized = chaptersRepo.list()` (ordered); require count matches parsed chapters else `INTERNAL('章节导入数量不匹配')`; build summaries via deterministic helper `buildImportSummary(content, fallbackTitle)` = collapse whitespace runs to single space, trim, slice first 200 characters (fallback fallbackTitle when empty); call `chaptersRepo.importCanonChapters(materialized.map((ch, i) => ({ chapterId: ch.id, content: parsed.chapters[i].content, summary: buildImportSummary(...) })))`.
    * Close DB; `return registry.syncProjectSummary(summary.id)`; on any error: close DB (try), `registry.discardNewProject(summary.id)` best-effort, rethrow original error. No AI calls/facts.
  - Tests: repository importCanonChapters success fields/wordCount/audit/list/get + atomic rejection cases; manuscript service preview file/folder/sorting/errors; import success real temp workspace/library: project summary counts, approved blueprint (premise/storyContract/plan items approved/anchor approved), volumes+chapters materialized, canon revisions content byte-exact/source human/approvedAt, active summaries citing revision/version, chapters.get/ChapterRepository.get, no facts, raw library project row counts; title/genre overrides; failure after create (mock ChapterRepository.prototype.importCanonChapters to throw) calls discard and leaves no library row/folder; invalid inputs create no project; imported chapter list can be opened via ProjectRegistry.open and read.

---

### Task 7: Import and path-picker IPC channels, client, mocks, and Electron picker wiring

**Files:**
- Modify: `packages/core/src/ipc.ts`, `packages/core/src/ipc.test.ts`
- Modify: `packages/server/src/ipc/handlers.ts`, `packages/server/src/ipc/handlers.test.ts`
- Modify: `apps/desktop/src/main/index.ts` (inject `pickPath` using Electron `dialog.showOpenDialog`)
- Modify: `packages/ui/src/lib/api.ts`, `packages/ui/src/lib/api.test.ts`, `packages/ui/src/test/mockApi.ts`
- Test: full workspace

**Interfaces:**
- 4 new channels (59→63):
  - `appPickPath: 'app:pickPath'` `IpcMethod<PickPathInput, string | null>`
  - `projectsImportFolder: 'projects:importFolder'` `IpcMethod<ImportFolderInput, ProjectSummary>`
  - `projectsPreviewManuscript: 'projects:previewManuscript'` `IpcMethod<{ path: string }, ManuscriptPreviewView>`
  - `projectsImportManuscript: 'projects:importManuscript'` `IpcMethod<ImportManuscriptInput, ProjectSummary>`
- Core ipc.test EXPECTED_CHANNELS length 63; existing prefixes cover app/projects.
- `IpcHandlerDeps` gains required `pickPath: (input: PickPathInput) => Promise<string | null>`; desktop main implements via `dialog.showOpenDialog` (`folder`: `['openDirectory']`; `file`: `['openFile']` with filters for md/markdown/txt), returns null on cancel/empty; no window parent required.
- `ProjectRegistryLike` gains `importFolder(sourcePath): ProjectSummary`, `syncProjectSummary(projectId): ProjectSummary`, `discardNewProject(projectId): void`; FakeProjectRegistry/fixtures implement.
- Handler input schemas strict: `PickPathInputSchema`, `ImportFolderInputSchema`, `ImportManuscriptInputSchema`, preview `{ path: z.string().trim().min(1).max(4096) }.strict()`. Outputs: `z.string().nullable()`, `ProjectSummarySchema` (both), `ManuscriptPreviewViewSchema`.
- `createIpcHandlers` constructs `ManuscriptImportService({ registry: deps.registry })` (or per call) and handlers: `app:pickPath` → `deps.pickPath(input)` (errors mapped as usual), `projects:importFolder` → `deps.registry.importFolder(input.sourcePath)`, `projects:previewManuscript` → `manuscriptImport.previewManuscript(input.path)`, `projects:importManuscript` → `manuscriptImport.importManuscript(input)`. Handlers may be async wrappers; errors preserve codes/messages.
- `UiApi`: `app.pickPath(input)`, `projects.importFolder(input)`, `projects.previewManuscript(input)`, `projects.importManuscript(input)`; createUiApi exact channels/payloads.
- `mockApi`: `makeManuscriptPreviewView(overrides?)` factory (suggestedTitle `导入手稿`, chapters `[{title:'第一章',wordCount:1200}]`, totalWords 1200, sourceKind 'file'); overrides `MockAppOverrides` adds `pickPath` default `async () => null`; `MockProjectsOverrides` adds `importFolder`/`previewManuscript`/`importManuscript` defaults: importFolder/importManuscript return `makeProject({ name: ...?, ... })` or default `makeProject()`; preview returns factory; type-complete.
- Tests: 63 alignment; strict input rejection for all 4 new channels; handler tests with stub registry/pickPath/temp sources covering pickPath result/cancel, preview manuscript, import manuscript success (real ManuscriptImportService? With fake registry maybe use real ProjectRegistry fixture or stub; at least wiring/errors), import folder success/errors, no active project behavior unaffected; UI INVOCATIONS 4 new methods; mocks type-complete.

---

### Task 8: Import page and library entry

**Files:**
- Create: `packages/ui/src/pages/ImportPage.tsx`
- Modify: `packages/ui/src/pages/LibraryPage.tsx`, `packages/ui/src/App.tsx`, `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/ImportPage.test.tsx`, `packages/ui/src/pages/LibraryPage.test.tsx`, `packages/ui/src/App.test.tsx`

**Interfaces / behavior:**
- `AppView` adds `'import'`; `LibraryPageProps` adds optional `onImport?: () => void`; LibraryPage renders an `导入` button (topbar and/or empty state) when provided calling it; App passes `onImport={() => navigate('import')}` and renders `<ImportPage api={api} onBack={() => navigate('library')} onImported={(projectId) => { void openProject(projectId) }} />` for view `'import'`; existing library/new/library flows unchanged.
- `ImportPage` props `{ api: UiApi; onBack: () => void; onImported: (projectId: string) => void }`; header `导入`/`导入手稿或项目` + `返回书库` button calling onBack.
- Mode switch tabs/buttons `导入手稿` (default) and `导入项目文件夹`.
- Manuscript mode:
  - Path input labeled `手稿文件或文件夹路径`; buttons `选择文件` (`api.app.pickPath({kind:'file'})`) and `选择文件夹` (`kind:'folder'`); picker result non-null fills path and clears prior preview; picker errors alert.
  - Button `解析手稿`: blank/whitespace path shows hint `请选择手稿文件或文件夹` and makes no API call; loading while calling `api.projects.previewManuscript({ path: trimmed })`; on success store preview, show preview panel with chapter count/total words (`共 N 章 · 约 M 字` or similar), chapter list (title + word count), and prefill title input with `suggestedTitle` (unless user already edited title); on error alert with message. Editing path clears preview.
  - Inputs: `项目标题` (defaults empty; when preview loads and title untouched prefill suggestedTitle; blank at import allowed → server uses suggested title? Better UI passes title trimmed if non-empty else undefined; tests), `类型（可选）`.
  - Button `导入手稿` enabled when a preview exists and not busy; calls `api.projects.importManuscript({ path: trimmed, ...(title.trim() !== '' ? { title: title.trim() } : {}), ...(genre.trim() !== '' ? { genre: genre.trim() } : {}) })`; on success calls `onImported(summary.id)`; on error shows alert `导入失败` + typed message and keeps form state usable.
- Folder mode:
  - Path input labeled `项目文件夹路径` + button `选择文件夹`; button `导入项目文件夹`: blank/whitespace shows hint `请选择项目文件夹` no API; calls `api.projects.importFolder({ sourcePath: trimmed })`; disabled while busy; on success `onImported(summary.id)`; error alert `导入失败` + message, form usable.
- Chinese copy, CSS using existing tokens/classes; no Tailwind/new deps.
- Tests: mode switching; manuscript blank validation no call; picker fills path (file & folder calls) and null/error handling; preview call/payload/loading/error/rendered chapter list/title prefill; editing path clears preview; import payload (trimmed/title/genre presence/omission)/success onImported/error alert/busy; folder mode blank validation/picker/import payload/success/error/busy; back; LibraryPage `导入` button shown/calls; App navigation library→import→back and imported project opens via projects.open + blueprint.get.

---

### Task 9: Consistency page DOCX/ePub export controls

**Files:**
- Modify: `packages/ui/src/pages/ConsistencyPage.tsx`, `packages/ui/src/styles/app.css` (if needed)
- Modify: `packages/ui/src/test/mockApi.ts` (exports default echo format if needed)
- Test: `packages/ui/src/pages/ConsistencyPage.test.tsx`

**Interfaces / behavior:**
- Export section gains buttons `导出 DOCX` and `导出 ePub` alongside `导出 Markdown`/`导出 JSON`; pending blocker disables all four and shows existing exact copy `存在未处理的高严重度影响项，暂不能导出。`; all disabled while export in flight; clicks call `api.exports.snapshot({ format: 'docx' | 'epub' | ... })`; success shows `已导出：${path}` plus format label (`Markdown`/`JSON`/`DOCX`/`ePub`); error alert `导出失败` + message, page usable.
- Mock default `exports.snapshot` returns result echoing requested format (inspect existing default; adjust if it hardcodes markdown).
- Tests: DOCX/ePub button presence/enable/gate-disabled/calls/payload/success format labels; existing markdown/json tests updated minimally; error/in-flight remain.

---

### Task 10: End-to-end M8 flow, docs, and closeout

**Files:**
- Create: `packages/server/src/integration/m8Flow.test.ts`
- Modify: `README.md`, `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-16-novel-studio-m8-closeout.md`
- Test: full gates

**Interfaces:**
- Integration fixture follows `m6Flow.test.ts`: temp workspace, real `library.db` v3 + `project.db` v8, `ProjectRegistry`, repositories/services (`ManuscriptImportService`, `ChapterRepository`, `BlueprintRepository`, `ExportService`, `ExportRecordRepository`, `ExportRepository`, `ImpactRepository`, etc.), FakeAiProvider only where existing flow needed; bounded polling; cleanup finally.
- Scenarios:
  1. **Manuscript import:** temp Markdown and plain-text manuscript files/folder; `previewManuscript` gives deterministic chapters/titles/word counts; `importManuscript` creates project: library row counts synced, blueprint approved (premise/storyContract/plan/anchor), chapters canon with revisions content matching parsed text/source human/active summaries citing revisions, no facts/change sets; registry.open reads chapters/context; invalid/empty/unsupported/missing inputs fail typed and leave no project; simulated population failure cleans up folder+library row.
  2. **Folder import:** seed a standalone project folder (manifest+db with canon chapter content/facts or create via registry in another workspace? Standalone source outside workspace) and/or import an exported/created project; `importFolder` clones with new id, folder in workspace, manifest/project.db id updated, content/facts preserved, counts synced, source untouched, importing twice yields two distinct projects; workspace-internal source/missing manifest/corrupt/too-new DB reject typed and leave no destination folder/library row.
  3. **Publishing export:** with pending blocker impact item, DOCX/ePub export rejects gate and writes error row/no dir; resolve; export docx and epub via `ExportService`; inspect ZIP entries (DOCX content types/rels/document with canon chapter text, draft chapter excluded; ePub mimetype first stored, container/opf/nav/xhtml chapter content/spine, draft excluded); manifest files/format; library exports rows done with paths existing; PDF rejected with `只支持导出 Markdown、JSON、DOCX 或 ePub 快照` + error row/no dir; markdown/json still work.
- Docs: README `## M8 范围与限制` (import folder/manuscript, DOCX/ePub export; PDF remains deferred/rejected; no AI at import; limits; manual smoke steps matching ImportPage/ConsistencyPage UI; no Electron smoke/real key); `docs/02-data-model.md` add `### 4.15 M8 导入与出版导出实现说明` before `## 5` (no schema changes; import folder clone/id rewrite/manifest/counts; blueprint/chapter canonical import conventions; manuscript parser rules; ZIP/DOCX/ePub structure; export format error copy/ledger lifecycle; deferrals); closeout mirroring M7 with actual gates/counts, scenarios, rulings, manual-smoke note, deferred list (PDF export, optional import AI extraction/candidates, project folder export/backup sharing, series/multi-window, etc.).
- Steps: failing integration test → fixture/docs → full gates (`npm test`, `npm run typecheck`, `npm run lint`, `npm run build`) → commit `test: add M8 import and publishing flow`.

---

## Self-Review

- **Spec coverage:** project folder + manuscript import (§8.4, user guide §13.2), DOCX/ePub export (§9.2, user guide §13.2, UI §5.12), path picker.
- **Type consistency:** Task 4 defines core import/picker types/schemas consumed by Tasks 6–9; Task 3 parser consumed by Task 6; Task 5 registry consumed by Tasks 6–7; Task 1 generators consumed by Task 2; Task 7 channels consumed by Tasks 8–9; Task 10 consolidates.
- **Review Focus mapping:** source safety Task 5/6/10; imported project integrity Task 6/10; publishing validity Task 1/2/10; format gate/ledger parity Task 2/9/10; deterministic parsing Task 3/6/10.
- **Task order:** 1→2; 3→4 (types before services UI? Task 4 independent); 5→6; 7 after 4/5/6; 8/9 after 7; 10 last.
