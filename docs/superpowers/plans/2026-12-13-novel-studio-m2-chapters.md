# Novel Studio M2 — First Chapter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate, edit, and atomically finalize the first chapter from an approved blueprint, with deterministic context assembly and draft/canon separation.

**Architecture:** M2 adds project schema v2 (`volumes`, `chapters`, `chapter_revisions`, `summaries`). Approved blueprint chapter plan items are materialized into chapters; a context assembler builds a budgeted prompt from the approved plan, Bible, anchors, and prior **canon** summaries; a structured AI job creates a draft revision and a draft summary; an editor autosaves the draft; canon commit atomically promotes the revision and summary, increments `ledger_version`, and excludes all drafts from later context.

**Tech Stack:** Electron 33 + electron-vite, React 19, TypeScript 5.9 strict, SQLite (better-sqlite3 + Drizzle), Zod, Vercel AI SDK 6, Vitest + Testing Library, npm workspaces. No new dependencies in M2.

**Spec:** `docs/01-design.md` §6.2–6.4, §8.1–8.5; `docs/02-data-model.md` §3.2, §4.1, §4.5, §4.8; `docs/03-ui-design.md` §4.2–4.3, §5.3–5.6; `docs/04-user-guide.md` §5–8. M1 is merged at `127b465`; M1 behavior and R17 remain binding.

## Global Constraints

- TypeScript strict; no `any` in exported APIs; every IPC input and output is Zod-validated in the main process; renderer never receives plaintext AI keys.
- `chapter_revisions.content_text` is the single source of truth; Markdown text only. Drafts never enter later chapter context; only `status='canon'` revisions and `status='active'` summaries do.
- Canon commit is one SQLite transaction: revise the old canon, promote the new revision, promote its summary, update the chapter, increment `project.ledger_version`, and write `audit_log`. No partial commit.
- M2 does not implement facts, knowledge, events, L0/L1 review, impact analysis, canon revision, or export. Canon checks are limited to: revision is a draft, content is non-empty, a draft summary exists, the chapter has an approved plan item, and the chapter is not already canon.
- The approved blueprint is the M2 plan. No AI planning call, rolling-plan proposal, plan-change proposal, or plan editing after chapter materialization. Materializing chapters locks blueprint regeneration.
- Editor is a Markdown textarea with debounced autosave. TipTap, streaming generation, inline AI rewrite, scene offsets, and local undo history are M4+; document these as M2 limitations.
- Chapter generation is non-streaming structured output `{ content, summary }`; one repair retry on invalid output; usage is recorded for every provider call that returns usage (R14).
- UI copy is Chinese; use the existing paper/ink/cinnabar design tokens in `packages/ui/src/styles/tokens.css` and the existing component patterns. No Tailwind.
- R17/R18 remain: a live generation job blocks project open/close/delete; persisted orphan jobs do not block navigation.
- Project schema migration is forward-only. Existing v1 project DBs must migrate to v2 without losing data; newer schemas still refuse with `SCHEMA_TOO_NEW`.

## Review Focus

1. **Draft leakage:** after chapter 1 is finalized and chapter 2 is generated, chapter 2's context must include chapter 1's active summary and canon ending, never a draft summary or draft revision. Test in Task 6 and Task 12.
2. **Autosave vs. commit race:** clicking 定稿 with unsaved edits must flush the draft first; an autosave that lands after commit must not modify the canon revision; a second commit must be rejected. Tests in Task 3 and Task 10.
3. **Failure/cancel atomicity:** invalid AI output gets one repair retry then a typed error; cancel/failure must not create a partial revision or summary; an already-canon chapter cannot be regenerated in M2. Tests in Task 7 and Task 8.
4. **Materialization safety:** repeated `chapters.list`, partially approved plans, legacy M1 projects approved before v2, and blueprint regeneration after chapters exist must not duplicate, reorder, or delete authored chapters. Tests in Task 2.
5. **Context budget and empty data:** anchors and the chapter plan are never dropped; oversized summaries/entities/Bible drop in the documented order; projects with no Bible/entities/summaries still generate. Test in Task 6 and Task 12.

---

### Task 1: Project schema v2, chapter domain types, character count

**Files:**
- Create: `packages/server/src/db/migrations/project/002_chapters.sql`
- Modify: `packages/server/src/db/projectMigrations.ts`
- Modify: `packages/server/src/db/projectSchema.ts`
- Modify: `packages/core/src/enums.ts`, `packages/core/src/types.ts`, `packages/core/src/schemas.ts`, `packages/core/src/index.ts`
- Create: `packages/core/src/text.ts`, `packages/core/src/text.test.ts`
- Test: `packages/server/src/db/projectMigrations.test.ts`, `packages/core/src/schemas.test.ts`

**Interfaces:**
- Produces: `CHAPTER_STATUSES`, `CHAPTER_REVISION_STATUSES`, `CHAPTER_REVISION_SOURCES`, `SUMMARY_STATUSES`; types `ChapterStatus`, `ChapterRevisionStatus`, `ChapterRevisionSource`, `ChapterPlan`, `ChapterListItem`, `ChapterRevisionView`, `ChapterView`, `ChapterDraft`, `ChapterContextSection`, `ChapterContextPreview`, `ChapterGenerateInput`, `ChapterUpdateDraftInput`, `ChapterCommitInput`; `ChapterDraftSchema`, `ChapterListItemSchema`, `ChapterRevisionViewSchema`, `ChapterViewSchema`, `ChapterContextSectionSchema`, `ChapterContextPreviewSchema`; `countCharacters(text: string): number`; Drizzle tables `volumes`, `chapters`, `chapterRevisions`, `summaries`.
- Migration v2 tables follow `docs/02-data-model.md` §4.1/§4.5 with these M2 decisions: `volumes.id` and `chapters.id` are the approved plan item ids (`REFERENCES plan_items(id) ON DELETE RESTRICT`); `chapters.order` is globally dense and unique; `summaries.status` adds `draft` (staging before canon) while the partial unique index still covers only `active`; `scenes`, facts, and review tables stay out of M2.

- [ ] **Step 1: Write the failing migration and domain tests**

Add to `projectMigrations.test.ts`:

```ts
it('migrates v1 to v2 with chapter, volume, revision, and summary tables', () => {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-migrations-v2-'))
  const db = openSqlite(join(dir, 'project.db'))
  try {
    applyProjectMigrations(db)
    const tables = db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((row) => row.name)
    expect(tables).toEqual(
      expect.arrayContaining([
        'volumes',
        'chapters',
        'chapter_revisions',
        'summaries',
        'plan_items',
        'schema_migrations'
      ])
    )
    expect(
      db.prepare<[], { version: number }>('SELECT MAX(version) AS version FROM schema_migrations').get()
    ).toEqual({ version: 2 })
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
```

Add to `schemas.test.ts` a valid chapter view/draft fixture and assert:

```ts
expect(ChapterDraftSchema.parse({ content: '雨落在城墙上。', summary: '守夜人发现钟声停了。' }))
  .toEqual({ content: '雨落在城墙上。', summary: '守夜人发现钟声停了。' })
expect(ChapterDraftSchema.safeParse({ content: '', summary: 'x' }).success).toBe(false)
expect(ChapterContextPreviewSchema.parse(preview)).toEqual(preview)
```

Add `text.test.ts`:

```ts
expect(countCharacters('雨夜，钟声停了。')).toBe(8) // punctuation counts, whitespace does not
expect(countCharacters('hello 世界\n')).toBe(7)   // Latin letters are characters too
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/db/projectMigrations.test.ts && npm test -w @novel-studio/core -- src/schemas.test.ts src/text.test.ts`
Expected: FAIL — v2 tables/version 2 and the new exports do not exist.

- [ ] **Step 3: Implement the migration, types, schemas, and count helper**

Create `002_chapters.sql` with:

- `volumes`: id PK/FK plan_items, title, order UNIQUE, summary, status `planned|drafting|done`, timestamps.
- `chapters`: id PK/FK plan_items, volume_id FK volumes, order UNIQUE, title, status `planned|drafting|reviewing|canon`, canon_revision_id, consistency_status `ok|stale|repairing`, stale_since, verified_ledger_version, pov_entity_id FK entities, narrator_type `limited|omniscient|unreliable`, story-time fields, target_word_count, word_count, summary_id, timestamps.
- `chapter_revisions`: columns from data model §4.1; `UNIQUE(chapter_id, revision_no)`, partial unique index on `(chapter_id) WHERE status='canon'`, indexes on chapter/status/parent/root.
- `summaries`: columns from data model §4.5 with `status IN ('draft','active','superseded')` and partial unique `(scope,target_id,level) WHERE status='active'`.

Add the four Drizzle table definitions to `projectSchema.ts`, append migration 2 in `projectMigrations.ts`, and export the new core types/schemas from `packages/core/src/index.ts`. Implement `countCharacters` as `Array.from(text.replace(/\s/g, '')).length`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w @novel-studio/server -- src/db/projectMigrations.test.ts && npm test -w @novel-studio/core`
Expected: PASS; existing migration tests and all core tests still green.

- [ ] **Step 5: Commit**

```bash
git add packages/core packages/server/src/db
git commit -m "feat: add M2 chapter schema and domain types"
```

---

### Task 2: Materialize approved chapters, list/get, and lock blueprint regeneration

**Files:**
- Create: `packages/server/src/repositories/chapterRepository.ts`
- Modify: `packages/server/src/repositories/index.ts`
- Modify: `packages/server/src/repositories/blueprintRepository.ts`
- Test: `packages/server/src/repositories/chapterRepository.test.ts`, `packages/server/src/repositories/blueprintRepository.test.ts`

**Interfaces:**
- Consumes: Task 1 tables and `ChapterListItem`, `ChapterView`, `ChapterPlan`.
- Produces: `class ChapterRepository { constructor(sqlite: SqliteDatabase); materializeFromPlan(): number; list(): ChapterListItem[]; get(chapterId: string): ChapterView }`.
- `materializeFromPlan()` reads only `plan_items.status='approved'` volume/chapter rows, inserts missing volumes/chapters with `ON CONFLICT DO NOTHING`, assigns `chapters.order` densely by volume order then plan-item order, and returns the number of inserted rows. It never updates or deletes existing chapters.
- `BlueprintRepository.saveDraft` throws `AppError('INVALID_INPUT', '已有章节草稿或定稿，不能重新生成蓝图')` when any chapter row exists. `updatePlanItem` throws `AppError('INVALID_INPUT', '章节已开始生成，不能直接修改规划')` once chapters exist, so the chapter tree cannot drift from its plan item.

- [ ] **Step 1: Write the failing repository tests**

```ts
it('materializes approved volume/chapter plan items once with dense order', () => {
  const fixture = createChapterFixture() // project DB + an approved 2-volume/3-chapter plan
  expect(fixture.chapters.materializeFromPlan()).toBe(5) // 2 volumes + 3 chapters
  expect(fixture.chapters.list().map((chapter) => [chapter.order, chapter.title])).toEqual([
    [1, '第一章 雨夜'],
    [2, '第二章 无光之城'],
    [3, '第三章 守光会']
  ])
  expect(fixture.chapters.materializeFromPlan()).toBe(0)
  expect(fixture.chapters.list()).toHaveLength(3)
})

it('does not materialize proposed plan items', () => {
  const fixture = createChapterFixture({ planStatus: 'proposed' })
  expect(fixture.chapters.materializeFromPlan()).toBe(0)
  expect(fixture.chapters.list()).toEqual([])
})

it('returns plan beats and the volume title in one chapter view', () => {
  const fixture = createChapterFixture()
  fixture.chapters.materializeFromPlan()
  const first = fixture.chapters.list()[0]!
  expect(fixture.chapters.get(first.id)).toMatchObject({
    chapter: { title: '第一章 雨夜', status: 'planned', wordCount: 0 },
    plan: { title: '第一章 雨夜', summary: '少年第一次听见影子说话。', beats: ['雨夜相遇', '影子开口'] },
    revision: null,
    summary: null
  })
})

it('blocks blueprint regeneration and plan-item edits once chapters exist', () => {
  const fixture = createChapterFixture()
  fixture.chapters.materializeFromPlan()
  expect(() => fixture.blueprint.saveDraft(validDraft)).toThrow(
    '已有章节草稿或定稿，不能重新生成蓝图'
  )
  const chapterPlanId = fixture.chapters.list()[0]!.id
  expect(() => fixture.blueprint.updatePlanItem(chapterPlanId, { title: '改名' })).toThrow(
    '章节已开始生成，不能直接修改规划'
  )
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/repositories/chapterRepository.test.ts src/repositories/blueprintRepository.test.ts`
Expected: FAIL — `ChapterRepository` and the regeneration guard do not exist.

- [ ] **Step 3: Implement `ChapterRepository` materialize/list/get and the guards**

Use Drizzle queries. Insert volumes before chapters; derive each chapter's `volume_id` from its parent plan item when that parent is a volume-level approved item, otherwise `null`. Use `list()` ordering by `chapters.order`. `get()` joins the plan item by id and returns `NOT_FOUND` for an unknown chapter. Add the `saveDraft` guard before any delete and the `updatePlanItem` guard before its update.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w @novel-studio/server -- src/repositories/chapterRepository.test.ts src/repositories/blueprintRepository.test.ts`
Expected: PASS; existing blueprint repository tests remain green.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/repositories
git commit -m "feat: materialize approved chapters and lock blueprint regeneration"
```

---

### Task 3: Draft revisions, autosave persistence, and context source queries

**Files:**
- Modify: `packages/server/src/repositories/chapterRepository.ts`
- Test: `packages/server/src/repositories/chapterRepository.test.ts`

**Interfaces:**
- Consumes: Task 1 tables, Task 2 repository.
- Produces: `createDraft(chapterId: string, draft: ChapterDraft, meta: { model: string | null; promptVersionId: string | null; source: ChapterRevisionSource }): ChapterView`; `updateDraft(chapterId: string, revisionId: string, content: string): ChapterView`; `listRecentSummaries(limit: number): RecentChapterSummary[]`; `previousCanonContent(chapterId: string, maxChars: number): string | null`.
- `createDraft` is one transaction: allocate `revision_no = max+1`, set `root_revision_id` to the first revision id or the existing root, insert a `draft` chapter revision, supersede prior `draft` summaries for this chapter, insert a `draft` summary with `source_revision_ids_json=[revisionId]`, set chapter `status='drafting'` and `word_count`.
- `updateDraft` updates only a `draft` revision of that chapter and refreshes chapter word count; it rejects canon revisions and canon chapters. It does not regenerate the summary.
- `listRecentSummaries` returns at most `limit` active chapter summaries in narrative order; `previousCanonContent` returns the last `maxChars` characters of the nearest earlier canon chapter's canon revision, or `null`.

- [ ] **Step 1: Write the failing tests**

```ts
it('creates a draft revision and a draft summary; later drafts supersede the old draft summary', () => {
  const fixture = createMaterializedFixture()
  const chapter = fixture.chapters.list()[0]!
  const first = fixture.chapters.createDraft(chapter.id, {
    content: '雨落在城墙上。',
    summary: '守夜人发现钟声停了。'
  }, { model: 'm', promptVersionId: 'chapter.generate.v1', source: 'ai' })
  expect(first.revision).toMatchObject({ revisionNo: 1, status: 'draft', content: '雨落在城墙上。' })
  expect(first.summary).toBe('守夜人发现钟声停了。')
  expect(first.chapter.status).toBe('drafting')

  fixture.chapters.createDraft(chapter.id, { content: '第二稿。', summary: '第二稿摘要。' },
    { model: 'm', promptVersionId: 'chapter.generate.v1', source: 'ai' })
  const summaries = fixture.db
    .prepare("SELECT status, content FROM summaries WHERE scope='chapter' ORDER BY rowid")
    .all()
  expect(summaries).toEqual([{ status: 'superseded', content: '守夜人发现钟声停了。' }, { status: 'draft', content: '第二稿摘要。' }])
})

it('autosaves only draft revisions and rejects a canon revision', () => {
  const fixture = createDraftFixture()
  const view = fixture.chapters.updateDraft(fixture.chapterId, fixture.revisionId, '人工改过的正文。')
  expect(view.revision?.content).toBe('人工改过的正文。')
  expect(() => fixture.chapters.updateDraft(fixture.chapterId, 'missing', 'x')).toThrow()
  fixture.commit()
  expect(() => fixture.chapters.updateDraft(fixture.chapterId, fixture.revisionId, '迟到的自动保存'))
    .toThrow('已定稿章节不能修改')
})

it('returns only active summaries and the previous canon ending', () => {
  // commit chapter 1, create a draft for chapter 2, then assert:
  expect(fixture.chapters.listRecentSummaries(3)).toEqual([
    { chapterId: chapter1Id, chapterOrder: 1, chapterTitle: '第一章 雨夜', content: '第一章摘要。' }
  ])
  expect(fixture.chapters.previousCanonContent(chapter2Id, 4)).toBe('的结尾。')
  expect(fixture.chapters.previousCanonContent(chapter1Id, 500)).toBeNull()
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/repositories/chapterRepository.test.ts`
Expected: FAIL — methods are undefined.

- [ ] **Step 3: Implement draft/update/context queries**

Use a transaction for `createDraft`. `word_count` uses `countCharacters(content)`. `get()` returns the draft summary for a draft revision and the active summary for a canon revision. `updateDraft` throws `AppError('INVALID_INPUT', '已定稿章节不能修改')` when the chapter is canon, and `NOT_FOUND`/`INVALID_INPUT` for a revision that is not this chapter's draft. `listRecentSummaries` joins `summaries` to `chapters` and filters `status='active'`, `scope='chapter'`, `level=1`. `previousCanonContent` joins `chapters` and `chapter_revisions` on `canon_revision_id`, takes the nearest lower `chapters.order`, and slices the tail.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w @novel-studio/server -- src/repositories/chapterRepository.test.ts`
Expected: PASS; existing chapter queries and blueprint tests still green.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/repositories/chapterRepository.ts packages/server/src/repositories/chapterRepository.test.ts
git commit -m "feat: persist chapter drafts, autosaves, and context sources"
```

---

### Task 4: Atomic canon commit and active summary promotion

**Files:**
- Modify: `packages/server/src/repositories/chapterRepository.ts`
- Test: `packages/server/src/repositories/chapterRepository.test.ts`

**Interfaces:**
- Produces: `commit(chapterId: string, revisionId: string): ChapterView`.
- `commit` is one transaction. It verifies the chapter is not already canon, the revision belongs to the chapter and is `draft`, the chapter plan item is approved, and a matching `draft` summary exists. It then: supersedes any old canon revision; promotes the revision to `canon` with `approved_at`; supersedes the old active summary and promotes the draft summary to `active` with the next version; updates `chapters.canon_revision_id`, `status='canon'`, `word_count`, `summary_id`, `verified_ledger_version`; increments `project.ledger_version`; writes an audit row (`entity_type='chapter'`, `action='approve'`, `actor='user'`). It returns the post-commit `ChapterView`.

- [ ] **Step 1: Write the failing tests**

```ts
it('commits atomically and exposes the canon revision and active summary', () => {
  const fixture = createDraftFixture()
  const before = fixture.projectLedgerVersion()
  const view = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
  expect(view.chapter).toMatchObject({ status: 'canon', canonRevisionId: fixture.revisionId })
  expect(view.revision).toMatchObject({ status: 'canon', approvedAt: expect.any(String) })
  expect(view.summary).toBe('第一章摘要。')
  expect(fixture.projectLedgerVersion()).toBe(before + 1)
  expect(fixture.auditRows()).toContainEqual(
    expect.objectContaining({ entity_type: 'chapter', action: 'approve', actor: 'user' })
  )
})

it('rejects a second commit and a draft without a summary', () => {
  const fixture = createDraftFixture()
  fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
  expect(() => fixture.chapters.commit(fixture.chapterId, fixture.revisionId))
    .toThrow('章节已经定稿')
  // a separate fixture with no draft summary:
  expect(() => fixture.commitWithoutSummary()).toThrow('缺少本章摘要')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/repositories/chapterRepository.test.ts`
Expected: FAIL — `commit` is undefined.

- [ ] **Step 3: Implement the commit transaction**

Use `db.transaction`. Re-read the chapter, revision, project, and draft summary inside the transaction. Throw typed `AppError`s before mutating on every precondition. Use `tx.update` for all writes; the project row is a single row. Keep old revisions and summaries, never delete them.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w @novel-studio/server -- src/repositories/chapterRepository.test.ts`
Expected: PASS; draft tests remain green.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/repositories/chapterRepository.ts packages/server/src/repositories/chapterRepository.test.ts
git commit -m "feat: atomically commit canon chapters and summaries"
```

---

### Task 5: Shared structured-generation runner

**Files:**
- Create: `packages/server/src/ai/structured.ts`
- Modify: `packages/server/src/services/blueprintService.ts`
- Test: `packages/server/src/services/blueprintService.test.ts` (existing suite must stay green)

**Interfaces:**
- Produces: `interface StructuredGenerationInput<T> { provider: AiProvider; model: string; schema: ZodType<T>; system: string; prompt: string; label: string; temperature?: number; maxTokens?: number; signal?: AbortSignal; onUsage?: (usage: AiGenerationUsage) => void }` and `generateStructured<T>(input): Promise<T>`.
- The runner owns the existing one-repair-retry behavior, Zod re-validation, typed `AI_INVALID_OUTPUT`/`AI_CANCELLED` mapping, usage reporting for returned and provider-thrown validation failures (R14), and non-fatal telemetry.

- [ ] **Step 1: Run the existing blueprint tests as the failing baseline**

Run: `npm test -w @novel-studio/server -- src/services/blueprintService.test.ts`
Expected: PASS (green baseline before refactor).

- [ ] **Step 2: Add a focused runner test**

Create `packages/server/src/ai/structured.test.ts` with a provider that returns one invalid object then a valid one, asserting `generateStructured` returns the valid value and `onUsage` receives both usages. Reuse the `FakeAiProvider` and `BlueprintIntakeSchema` fixture from `blueprintService.test.ts`.

- [ ] **Step 3: Extract the runner and make `BlueprintService` delegate**

Move `AttemptResult`, validation formatting, abort mapping, usage extraction, and `reportUsage` into `structured.ts`. Keep the public `BlueprintService.intake/generate` signatures unchanged. `BlueprintService` passes `maxTokens` only where the current behavior already does (none); chapter generation will pass `maxTokens: 8000`.

- [ ] **Step 4: Run both suites**

Run: `npm test -w @novel-studio/server -- src/services/blueprintService.test.ts src/ai/structured.test.ts`
Expected: PASS; all blueprint retry/usage/cancel tests unchanged.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/ai/structured.ts packages/server/src/services/blueprintService.ts packages/server/src/services/blueprintService.test.ts packages/server/src/ai/structured.test.ts
git commit -m "refactor: extract shared structured generation runner"
```

---

### Task 6: Budgeted chapter context assembly

**Files:**
- Create: `packages/server/src/services/chapterContext.ts`
- Create: `packages/server/src/ai/tokens.ts`
- Test: `packages/server/src/services/chapterContext.test.ts`

**Interfaces:**
- Consumes: `BlueprintRepository.get(): BlueprintView | null`, `ChapterRepository.get/listRecentSummaries/previousCanonContent`.
- Produces: `class ChapterContextService { constructor(deps: { blueprint: BlueprintRepository; chapters: ChapterRepository; budgetTokens?: number }); preview(chapterId: string, instruction?: string): ChapterContextPreview }` and `estimateTokens(text: string): number` (`Math.ceil(text.length / 2)`).
- Sections in order: `story`, `chapter-plan`, `bible`, `entities`, `anchors`, `summary:<chapterId>` (ascending chapter order, excluding the target chapter), `previous-ending`, `instruction` (only when non-empty). Each section has `id`, `label`, `content`, `estimatedTokens`, `included`.
- Drop order when total exceeds `budgetTokens` (default 12000): oldest summary sections first, then `entities`, then `bible`, then `previous-ending`. Never drop `story`, `chapter-plan`, `anchors`, or `instruction`. Add each dropped section's label to `droppedFor`; if the total still exceeds budget, add `预算仍超出`.
- `preview` throws `BLUEPRINT_NOT_READY` when the blueprint is missing/unapproved or the chapter's plan item is not approved; `NOT_FOUND` for an unknown chapter.

- [ ] **Step 1: Write the failing context tests**

```ts
it('includes the approved plan, Bible, entities, anchors, canon summaries, and previous ending', () => {
  const fixture = createContextFixture({ canonSummary: '第一章摘要。', previousEnding: '钟声在雨里停了。' })
  const preview = fixture.context.preview('chapter-2')
  expect(preview.sections.map((section) => section.id)).toEqual(
    expect.arrayContaining(['story', 'chapter-plan', 'bible', 'entities', 'anchors', 'summary:chapter-1', 'previous-ending'])
  )
  expect(preview.sections.find((section) => section.id === 'chapter-plan')?.content).toContain('影子开口')
  expect(preview.sections.find((section) => section.id === 'previous-ending')?.content).toContain('钟声在雨里停了。')
})

it('never leaks draft summaries or draft revisions into context', () => {
  const fixture = createContextFixture({ draftSummary: '不要注入的草稿摘要。' })
  const preview = fixture.context.preview('chapter-2')
  expect(JSON.stringify(preview)).not.toContain('不要注入的草稿摘要。')
  expect(preview.sections.some((section) => section.id === 'summary:chapter-2')).toBe(false)
})

it('drops oldest summaries first, then entities/Bible, and never drops anchors or plan', () => {
  const fixture = createContextFixture({ budgetTokens: 40, longSummaries: true, longEntities: true, longBible: true })
  const preview = fixture.context.preview('chapter-2')
  const included = new Set(preview.sections.filter((section) => section.included).map((section) => section.id))
  expect(included).toContain('chapter-plan')
  expect(included).toContain('anchors')
  expect(preview.droppedFor[0]).toMatch(/^近章摘要/)
})

it('works with no Bible, entities, or summaries', () => {
  const fixture = createContextFixture({ emptySupplemental: true })
  const preview = fixture.context.preview('chapter-1')
  expect(preview.sections.some((section) => section.id === 'chapter-plan' && section.included)).toBe(true)
  expect(preview.totalEstimatedTokens).toBeGreaterThan(0)
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/services/chapterContext.test.ts`
Expected: FAIL — service does not exist.

- [ ] **Step 3: Implement the assembler and budget**

Build section strings with explicit Chinese labels (`故事核心`, `本章计划`, `Bible 设定`, `实体`, `锚点`, `近章摘要`, `上一章结尾`, `作者指令`). Sort anchors `must` before `should`. Estimate tokens after each section is built. Apply the drop order, recompute totals, and return both included and dropped sections.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w @novel-studio/server -- src/services/chapterContext.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/services/chapterContext.ts packages/server/src/ai/tokens.ts packages/server/src/services/chapterContext.test.ts
git commit -m "feat: assemble budgeted chapter context from approved canon"
```

---

### Task 7: Chapter prompt and generation service

**Files:**
- Modify: `packages/server/src/ai/prompts.ts`
- Create: `packages/server/src/services/chapterService.ts`
- Test: `packages/server/src/services/chapterService.test.ts`, existing prompt tests

**Interfaces:**
- Consumes: Task 3 repository, Task 5 `generateStructured`, Task 6 `ChapterContextService`.
- Produces: `CHAPTER_SYSTEM`, `CHAPTER_PROMPT_VERSION_ID = 'chapter.generate.v1'`, `buildChapterPrompt(preview: ChapterContextPreview): string`; `class ChapterService { constructor(deps: { chapters: ChapterRepository; context: ChapterContextService }); list(): ChapterListItem[]; get(id: string): ChapterView; previewContext(id: string, instruction?: string): ChapterContextPreview; generateDraft(input: { chapterId: string; instruction?: string; provider: AiProvider; model: string; signal?: AbortSignal; onUsage?: (usage: AiGenerationUsage) => void }): Promise<ChapterView>; updateDraft(input: ChapterUpdateDraftInput): ChapterView; commit(input: ChapterCommitInput): ChapterView }`.
- `CHAPTER_SYSTEM` must require JSON only, fields `content` and `summary`, Chinese prose, 2500–3500 Chinese characters for content, 150–250 characters for summary, no Markdown fences, and respect the approved plan/anchors/Bible. `buildChapterPrompt` renders only `included` sections in order, with `## <label>` headers.
- `generateDraft` rejects an already-canon chapter with `INVALID_INPUT`, builds context, calls `generateStructured` (`schema: ChapterDraftSchema`, `maxTokens: 8000`, `label: '章节草稿'`), re-checks `signal.aborted` before persisting, then calls `chapters.createDraft(..., { model, promptVersionId: CHAPTER_PROMPT_VERSION_ID, source: 'ai' })`.

- [ ] **Step 1: Write the failing prompt/service tests**

```ts
it('builds a prompt containing included sections in order and excluding dropped ones', () => {
  const prompt = buildChapterPrompt(fixturePreviewWithDroppedEntities)
  expect(prompt).toContain('## 故事核心')
  expect(prompt).toContain('## 本章计划')
  expect(prompt).toContain('## 锚点')
  expect(prompt).not.toContain('## 实体')
  expect(prompt.indexOf('## 本章计划')).toBeLessThan(prompt.indexOf('## 锚点'))
})

it('retries invalid chapter output once and persists a schema-valid draft', async () => {
  const provider = new FakeAiProvider()
  provider.enqueue({ content: '', summary: '' }, { inputTokens: 5, outputTokens: 2 })
  provider.enqueue({ content: '雨落在城墙上。'.repeat(80), summary: '守夜人发现钟声停了。' }, { inputTokens: 40, outputTokens: 20 })
  const usages: AiGenerationUsage[] = []
  const view = await service.generateDraft({ chapterId, provider, model: 'm', onUsage: (u) => usages.push(u) })
  expect(view.revision?.status).toBe('draft')
  expect(usages).toHaveLength(2)
  expect(provider.calls).toHaveLength(2)
})

it('does not persist a draft when the signal aborts after the provider returns', async () => {
  const controller = new AbortController()
  const fake = new FakeAiProvider()
  fake.enqueue({ content: '内容', summary: '摘要' })
  const provider: AiProvider = {
    generateObject: async (req) => {
      const result = await fake.generateObject(req)
      controller.abort()
      return result
    },
    testConnection: () => fake.testConnection()
  }
  await expect(service.generateDraft({ chapterId, provider, model: 'm', signal: controller.signal }))
    .rejects.toMatchObject({ code: 'AI_CANCELLED' })
  expect(fixture.chapters.get(chapterId).revision).toBeNull()
})

it('rejects generation for an already-canon chapter', async () => {
  const committed = fixture.commitFirstChapter()
  await expect(service.generateDraft({ chapterId: committed, provider: new FakeAiProvider(), model: 'm' }))
    .rejects.toMatchObject({ code: 'INVALID_INPUT' })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/services/chapterService.test.ts`
Expected: FAIL — prompt constants/service do not exist.

- [ ] **Step 3: Implement the prompt and service**

Add `CHAPTER_SYSTEM`, `CHAPTER_PROMPT_VERSION_ID`, and `buildChapterPrompt` to `prompts.ts`. Implement `ChapterService` using the Task 3 repository and Task 5 runner. `list()` calls `chapters.materializeFromPlan()` before `chapters.list()`. `previewContext` delegates to the context service. `updateDraft`/`commit` delegate to the repository with the input fields.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w @novel-studio/server -- src/services/chapterService.test.ts src/services/blueprintService.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/ai/prompts.ts packages/server/src/services/chapterService.ts packages/server/src/services/chapterService.test.ts
git commit -m "feat: generate chapter drafts from assembled context"
```

---

### Task 8: Chapter generation job, IPC channels, and UI client

**Files:**
- Create: `packages/server/src/services/chapterJobService.ts`
- Modify: `packages/server/src/ipc/handlers.ts`
- Modify: `packages/core/src/ipc.ts`
- Modify: `packages/ui/src/lib/api.ts`
- Test: `packages/server/src/services/chapterJobService.test.ts`, `packages/server/src/ipc/handlers.test.ts`, `packages/core/src/ipc.test.ts`, `packages/ui/src/lib/api.test.ts`

**Interfaces:**
- Consumes: Task 7 `ChapterService`, existing `JobRunner`, `UsageRepository`, `AiSettingsService.resolve`.
- Produces: `class ChapterJobService { constructor(deps: { chapters: ChapterService; jobs: JobRunner; usage: UsageRepository; resolveAi: () => Promise<{ provider: AiProvider; model: string; providerId: string }> }); startGenerate(input: ChapterGenerateInput): JobRecord }`.
- New channels: `chapters:list` → `ChapterListItem[]`; `chapters:get` `{chapterId}` → `ChapterView`; `chapters:previewContext` `{chapterId, instruction?}` → `ChapterContextPreview`; `chapters:generate` `{chapterId, instruction?}` → `JobRecord`; `chapters:updateDraft` `{chapterId, revisionId, content}` → `ChapterView`; `chapters:commit` `{chapterId, revisionId}` → `ChapterView`. Total 28 channels.
- A generation job has `type='generation'`, `targetType='chapter'`, `targetId=chapterId`, records usage with feature `generation`, returns `{chapterId, revisionId}` in `outputJson`, and rejects a canon chapter before starting.

- [ ] **Step 1: Write the failing job/IPC tests**

```ts
it('runs a generation job, persists the draft, and records usage', async () => {
  const { jobs, chapters, usage, chapterId } = createJobFixture()
  const job = jobs.startGenerate({ chapterId, instruction: '节奏快一点' })
  await waitForJob(job.id)
  expect(chapters.get(chapterId).revision?.status).toBe('draft')
  expect(usage.list()).toContainEqual(
    expect.objectContaining({ feature: 'generation', inputTokens: 40 })
  )
})

it('does not start a generation job for a canon chapter', () => {
  expect(() => fixture.jobs.startGenerate({ chapterId: fixture.canonChapterId }))
    .toThrow('已定稿章节不能重新生成')
})

it('validates chapter input and returns ChapterView through IPC', async () => {
  const result = await fixture.handlers['chapters:get']({ chapterId: 'p1' })
  expect(result).toMatchObject({ ok: true, data: { chapter: { id: 'p1' } } })
  expect(await fixture.handlers['chapters:get']({})).toEqual({
    ok: false,
    error: { code: 'INVALID_INPUT', message: '输入参数无效' }
  })
})
```

Update the exact-channel test to expect 28 channels and assert every new channel prefix.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/server -- src/services/chapterJobService.test.ts src/ipc/handlers.test.ts && npm test -w @novel-studio/core -- src/ipc.test.ts && npm test -w @novel-studio/ui -- src/lib/api.test.ts`
Expected: FAIL — channels/job/client methods do not exist.

- [ ] **Step 3: Implement the job and boundary**

Construct the chapter service/context/job in `getRuntime()` (shared `JobRunner`). Add Zod input schemas and output schemas; add the six channels to `IpcChannels`/`IpcContract`; add `UiApi.chapters` methods and tests. Keep `blueprintApprove` unchanged; `chapters:list` materializes lazily, so approved M1 projects backfill on first open.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w @novel-studio/server -- src/services/chapterJobService.test.ts src/ipc/handlers.test.ts && npm test -w @novel-studio/core && npm test -w @novel-studio/ui -- src/lib/api.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/ipc.ts packages/server/src packages/ui/src/lib/api.ts
git commit -m "feat: add chapter generation jobs and typed IPC"
```

---

### Task 9: Studio page — approved plan, chapter list, context preview, generation

**Files:**
- Create: `packages/ui/src/pages/StudioPage.tsx`, `packages/ui/src/pages/StudioPage.test.tsx`
- Create: `packages/ui/src/components/ContextPreview.tsx`
- Modify: `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/StudioPage.test.tsx`

**Interfaces:**
- Consumes: `UiApi.chapters.list/previewContext/generate`, `UiApi.jobs.get/cancel`, existing `useJob`, `GenerationProgress`, `EmptyState`.
- Produces: `StudioPage({ api, onOpenChapter, onBlueprint, onBack }: { api: UiApi; onOpenChapter: (chapterId: string) => void; onBlueprint: () => void; onBack: () => void })`.
- Loads `chapters.list()`; selects the first chapter with `status !== 'canon'`, else the last canon chapter. Shows volume-grouped chapter buttons, selected chapter plan (title/summary/beats), a collapsible context preview (section labels + estimated tokens + dropped labels), an optional instruction textarea, and the primary action: `生成本章` / `打开草稿` / `打开定稿`.
- Generation polls the job; cancel is offered while live; done calls `onOpenChapter(selectedId)`; errors show the typed Chinese message and a retry that starts a new job only after the old one is cancelled/terminal.
- Empty list shows “这份蓝图还没有可写的章节” with a button to `onBlueprint`.

- [ ] **Step 1: Write the failing page tests**

```tsx
it('loads chapters, shows the approved beats, and opens a chapter', async () => {
  renderStudio()
  expect(await screen.findByRole('button', { name: /第一章 雨夜/ })).toBeInTheDocument()
  expect(screen.getByText('影子开口')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '打开草稿' }))
  expect(onOpenChapter).toHaveBeenCalledWith('chapter-1')
})

it('shows context counts and starts generation for a planned chapter', async () => {
  renderStudio()
  expect(await screen.findByText(/上下文约/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '生成本章' }))
  await waitFor(() => expect(generate).toHaveBeenCalledWith({ chapterId: 'chapter-1' }))
})

it('shows an empty state that routes to blueprint review', async () => {
  renderStudio({ chapters: [] })
  fireEvent.click(await screen.findByRole('button', { name: '去审阅蓝图' }))
  expect(onBlueprint).toHaveBeenCalled()
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/ui -- src/pages/StudioPage.test.tsx`
Expected: FAIL — page does not exist.

- [ ] **Step 3: Implement the page and context component**

Use the existing `AppShell`/`Topbar`/`Rail`/`Statusbar` patterns. The context preview is read-only and collapsed by default; it must show `总预算 12,000 tokens` and each section's estimate. Add CSS near the blueprint/editor styles using existing tokens.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w @novel-studio/ui -- src/pages/StudioPage.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/ui/src/pages/StudioPage.tsx packages/ui/src/pages/StudioPage.test.tsx packages/ui/src/components/ContextPreview.tsx packages/ui/src/styles/app.css
git commit -m "feat: add chapter studio with context preview and generation"
```

---

### Task 10: Chapter editor — autosave, commit, canon read-only

**Files:**
- Create: `packages/ui/src/pages/ChapterPage.tsx`, `packages/ui/src/pages/ChapterPage.test.tsx`
- Modify: `packages/ui/src/styles/app.css`
- Test: `packages/ui/src/pages/ChapterPage.test.tsx`

**Interfaces:**
- Consumes: `UiApi.chapters.get/updateDraft/commit`.
- Produces: `ChapterPage({ api, chapterId, onBack }: { api: UiApi; chapterId: string; onBack: () => void })`.
- Loads `chapters.get(chapterId)`. Shows the plan title/beats, status, content textarea, live `countCharacters` count, save state (`未修改/保存中/已保存/保存失败`), and a summary panel when present.
- Autosave debounces 600 ms after content changes, only when the chapter is not canon and a draft revision exists. A late save must not overwrite a canon revision (the server rejects it; the UI shows the error and reloads).
- 定稿 first flushes unsaved content (`updateDraft`) and then calls `commit` with the same revision id. While saving/committing, the button is disabled. On success the chapter becomes read-only and shows “已定稿”; on failure the content remains editable.
- Canon chapters render a read-only textarea and no commit button.

- [ ] **Step 1: Write the failing editor tests**

```tsx
it('loads a draft, autosaves after edits, and shows the saved state', async () => {
  renderEditor()
  const textarea = await screen.findByLabelText('正文')
  fireEvent.change(textarea, { target: { value: '人工改过的正文。' } })
  await waitFor(() => expect(updateDraft).toHaveBeenCalledWith({
    chapterId: 'chapter-1', revisionId: 'rev-1', content: '人工改过的正文。'
  }), { timeout: 1500 })
  expect(await screen.findByText('已保存')).toBeInTheDocument()
})

it('flushes unsaved content before commit and then renders canon read-only', async () => {
  renderEditor()
  fireEvent.change(await screen.findByLabelText('正文'), { target: { value: '定稿正文。' } })
  fireEvent.click(screen.getByRole('button', { name: '定稿' }))
  await waitFor(() => expect(updateDraft).toHaveBeenCalled())
  await waitFor(() => expect(commit).toHaveBeenCalledWith({ chapterId: 'chapter-1', revisionId: 'rev-1' }))
  expect(await screen.findByText('已定稿')).toBeInTheDocument()
  expect(screen.getByLabelText('正文')).toHaveAttribute('readonly')
})

it('does not autosave or commit a canon chapter', async () => {
  renderEditor({ canon: true })
  expect(await screen.findByLabelText('正文')).toHaveAttribute('readonly')
  expect(screen.queryByRole('button', { name: '定稿' })).not.toBeInTheDocument()
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/ui -- src/pages/ChapterPage.test.tsx`
Expected: FAIL — page does not exist.

- [ ] **Step 3: Implement the editor**

Track `lastSavedContent`, `saveState`, and a `savingRef`; clear the pending timer on unmount and before commit. Use `updateDraft` response as the new view. On a `UiError` with a canon/INVALID_INPUT message, stop autosave, refetch, and show the error. Add CSS for the editor column and serif body.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w @novel-studio/ui -- src/pages/ChapterPage.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/ui/src/pages/ChapterPage.tsx packages/ui/src/pages/ChapterPage.test.tsx packages/ui/src/styles/app.css
git commit -m "feat: add chapter editor with autosave and atomic commit"
```

---

### Task 11: App navigation — project landing, blueprint approval, studio/editor routing

**Files:**
- Modify: `packages/ui/src/App.tsx`, `packages/ui/src/App.test.tsx`
- Modify: `packages/ui/src/pages/BlueprintPage.tsx` if the approved callback needs a chapter hint
- Test: `packages/ui/src/App.test.tsx`

**Interfaces:**
- Consumes: `UiApi.blueprint.get`, `StudioPage`, `ChapterPage`.
- Produces: `AppView = 'library' | 'new' | 'settings' | 'blueprint' | 'studio' | 'chapter'`; `activeChapterId: string | null`.
- Opening a project calls `projects.open`, then `blueprint.get()`: approved → `studio`, otherwise → `blueprint`. New-project completion stays `blueprint`. Blueprint approval → `studio`. Studio `onOpenChapter` sets `activeChapterId` and view `chapter`. Chapter back → `studio`. Studio back → `library`. All existing banner behavior is preserved.

- [ ] **Step 1: Write the failing navigation tests**

```tsx
it('opens an approved project in the studio and an unapproved one in blueprint review', async () => {
  const api = mockApi({ blueprint: { get: vi.fn().mockResolvedValueOnce(approvedView).mockResolvedValueOnce(null) } })
  render(<App api={api} />)
  fireEvent.click(await screen.findByRole('button', { name: /打开 星海拾荒者/ }))
  expect(await screen.findByText('章节工作室')).toBeInTheDocument()
})

it('routes from blueprint approval to the studio and from a chapter back to the studio', async () => {
  // approve blueprint, assert studio; click a chapter, assert editor; click back, assert studio
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -w @novel-studio/ui -- src/App.test.tsx`
Expected: FAIL — views/routes do not exist.

- [ ] **Step 3: Implement routing**

Keep `activeChapterId` in App. If `projects.open` succeeds but `blueprint.get` fails, show the existing open-error banner and stay in the library. Do not leave an open project without a view.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -w @novel-studio/ui -- src/App.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/ui/src/App.tsx packages/ui/src/App.test.tsx packages/ui/src/pages/BlueprintPage.tsx
git commit -m "feat: route approved projects into the M2 studio"
```

---

### Task 12: End-to-end M2 flow, docs, and M2 closeout

**Files:**
- Create: `packages/server/src/integration/m2Flow.test.ts`
- Modify: `README.md`
- Create: `docs/superpowers/plans/2026-12-13-novel-studio-m2-closeout.md`
- Modify: `docs/02-data-model.md` (M2 implementation notes)
- Test: full suite

**Interfaces:**
- The integration test uses a temp workspace/project DB, a 2-chapter approved blueprint, FakeAiProvider, real repositories/services/jobs, and the same fake resolveAi pattern as `m1Flow.test.ts`.
- It proves: materialize 2 chapters → preview chapter 2 before chapter 1 is canon (no summary) → generate chapter 1 → draft summary present but not used → commit chapter 1 → preview chapter 2 includes the active summary and canon ending → usage rows recorded.

- [ ] **Step 1: Write the failing integration test**

```ts
it('generates and commits chapter 1, then feeds only its canon summary into chapter 2 context', async () => {
  const flow = createM2Flow()
  const chapters = flow.chapterService.list()
  expect(chapters).toHaveLength(2)
  expect(flow.chapterService.previewContext(chapters[1]!.id).sections.some((s) => s.id.startsWith('summary:')))
    .toBe(false)

  const job = flow.chapterJobs.startGenerate({ chapterId: chapters[0]!.id })
  await flow.waitForJob(job.id)
  expect(flow.chapterService.get(chapters[0]!.id).summary).toBe('第一章摘要。')
  expect(flow.chapterService.previewContext(chapters[1]!.id).sections.some((s) => s.id.startsWith('summary:')))
    .toBe(false) // draft summary must not leak

  const draft = flow.chapterService.get(chapters[0]!.id)
  flow.chapterService.commit({ chapterId: chapters[0]!.id, revisionId: draft.revision!.id })
  const after = flow.chapterService.previewContext(chapters[1]!.id)
  expect(after.sections.find((s) => s.id === 'summary:' + chapters[0]!.id)?.content).toContain('第一章摘要。')
  expect(flow.usageRows()).toEqual(expect.arrayContaining([expect.objectContaining({ feature: 'generation' })]))
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npm test -w @novel-studio/server -- src/integration/m2Flow.test.ts`
Expected: FAIL until the M2 services are wired.

- [ ] **Step 3: Implement the integration fixture and docs**

Update README with an “M2 范围与限制” block: approved blueprint is the plan; Markdown textarea editor (TipTap later); non-streaming; no facts/L0/L1/impact/revision/export; one chapter at a time. Add an M2 closeout doc with the gate/evidence template. Add a short M2 notes section to `docs/02-data-model.md` documenting plan-item ids as chapter/volume ids and `summaries.status='draft'` staging.

- [ ] **Step 4: Run the full gates**

Run: `npm run typecheck && npm test && npm run lint && npm run build`
Expected: PASS; report exact counts in the closeout doc.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/integration/m2Flow.test.ts README.md docs/02-data-model.md docs/superpowers/plans/2026-12-13-novel-studio-m2-closeout.md
git commit -m "test: add M2 first-chapter flow and closeout docs"
```

---

## Self-Review

- **Spec coverage:** M2 roadmap items are mapped: plan (approved blueprint materialization + chapter plan view), chapter draft (Tasks 3/7/8), context assembly (Task 6), summaries (Tasks 3/4), draft/Canon (Tasks 3/4), editor (Task 10). First-chapter end-to-end is Task 12. Facts/L0/L1/impact/streaming/TipTap are explicitly out of M2 and documented in Task 12; this is a smaller M2 than the design’s eventual target, not a silent omission.
- **Step scan:** Each task has one test cycle, explicit interfaces, exact files, and a commit. No “handle edge cases” placeholders; edge cases are named in tests (draft leakage, budget, cancel, canon double-commit, empty data).
- **Type consistency:** `ChapterView`, `ChapterListItem`, `ChapterDraft`, `ChapterContextPreview`, `ChapterService`, and `ChapterRepository` signatures are used consistently across Tasks 1–12; `chapterId`/`revisionId` names match IPC input schemas.
- **Review Focus:** All five risks have owning tests: draft leakage Task 6/12; autosave/commit Task 3/10; failure/cancel Task 7/8; materialization Task 2; budget/empty data Task 6/12.
- **Proportion:** The plan is longer than the M2 spec sections because it pins schema, service boundaries, and UI state; no task contains full implementation bodies beyond the test assertions that define behavior.
