# Novel Studio M36 — L1 Dropped Context Item Details Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authors expand each trimmed L1 review run in the chapter review panel to see the concrete context entries that were dropped to fit the token budget, not just the per-category counts added in M32.

**Architecture:** No schema migration (`project.db` v9, `library.db` v5), no new dependencies, IPC unchanged at 102. Core adds `L1ContextTrimDroppedItems` (`recentSummaries`, `foreshadows`, `claims`, `knowledge`, `worldFacts`, `anchors: string[]`) and an optional `droppedItems?: L1ContextTrimDroppedItems` on `L1ContextTrimView`, with a strict `L1ContextTrimDroppedItemsSchema` and `L1ContextTrimViewSchema.droppedItems` optional so trims persisted before M36 still parse. `buildBudgetedL1ReviewPrompt` records a human-readable label for every dropped item in its original order and returns it as `droppedItems`; `ChapterReviewService.run` copies it onto the trim object persisted in `review_runs.context_trim_json` (the existing defensive parser in `ConsistencyRepository` then accepts both legacy and new shapes). `ChapterReviewPanel` keeps the existing one-line summary span and adds a `查看丢弃明细` / `收起明细` toggle button (only when the run is trimmed and has at least one non-empty detail group) that expands a per-category list inside the run row.

**Tech Stack:** TypeScript 5.9, Zod, Vitest, React 19 + plain CSS design tokens; SQLite/Drizzle read path unchanged.

**Spec:** README M35 deferral “L1 被丢弃条目明细展示” (M36 short design approved in conversation, 2026-12-19).

## Global Constraints

- Chinese copy; no Tailwind; no new dependencies; `project.db` v9 / `library.db` v5 unchanged; IPC stays 102 (no handler/contract changes).
- Core: `L1ContextTrimDroppedItems` and `L1ContextTrimView.droppedItems?`; strict schema for the nested object, every field `z.array(z.string())`; `droppedItems` optional on the view (missing = legacy row, `null`/malformed = invalid).
- Prompt labels (exact formats):
  - `recentSummaries`: `第 ${chapterOrder} 章《${chapterTitle}》`
  - `foreshadows`: `title`
  - `anchors`: `title`
  - `worldFacts` / `claims`: `主体：${entityLabel(subjectId)}；谓词：${predicate}；对象：${entityLabel(objectId)}；值：${value ?? '无'}`
  - `knowledge`: `角色：${entityLabel(characterId)}；目标：${entityLabel(targetId)}；内容：${propositionText ?? '无'}`
  - `styleProfile` has no detail entry (still only `dropped.styleProfile: true`).
- Recorded order: dropped summaries are the oldest ones first (prompt order); items dropped from the end of other categories are reported in their original array order (ascending index), not reversed. Untrimmed runs return all six arrays empty. Trimming order, prompt text, and `dropped` counts are unchanged.
- UI: existing `.review-run-trim` summary text stays byte-identical; toggle labels `查看丢弃明细` / `收起明细`; group labels in order `摘要、伏笔、传闻、认知、事实、锚点`, rendering only non-empty groups as `${label}：${items.join('、')}`; legacy trims without `droppedItems` and style-profile-only trims show no toggle.
- Tests: core `schemas.test.ts`; server `prompts.test.ts` + `chapterReviewService.test.ts`; UI `ChapterReviewPanel.test.tsx`. No `api.ts`/`mockApi.ts` contract changes (field is optional).
- Docs: README stage M36, intro paragraph, smoke step 62 (quit renumbered 63), `## M36 范围与限制`, M35 deferral annotation, 设计与技术栈 M1–M36; `docs/02-data-model.md` §4.43 and §4.42 annotation; closeout file.

## Review Focus

- Legacy M32/M35 `context_trim_json` rows with no `droppedItems` key: schema must accept them, UI must still show the count summary with no toggle, and invalid/malformed `droppedItems` (null, missing key, non-string element, extra key) must reject the whole trim to `contextTrim: null` as before.
- Trimmed runs where only the style profile was dropped (all detail arrays empty) or untrimmed runs carrying empty arrays: summary still renders (including `文风已省略` where applicable), but no `查看丢弃明细` button appears.
- Partial trims must list exactly the dropped entries in stable order: oldest summaries dropped first; foreshadows/facts/anchors dropped from the tail and listed in ascending original order.
- Entity names in fact/claim/knowledge labels must resolve through `input.entities`, matching the prompt's `name（id）` format with `无` for null ids.

---

### Task 1: Core contract and schema

**Files:**
- Modify: `packages/core/src/types.ts` (near `L1ContextTrimDropped` / `L1ContextTrimView`)
- Modify: `packages/core/src/schemas.ts` (type import list; near `L1ContextTrimDroppedSchema` / `L1ContextTrimViewSchema`)
- Test: `packages/core/src/schemas.test.ts`

**Interfaces:**
- Produces: `L1ContextTrimDroppedItems { recentSummaries: string[]; foreshadows: string[]; claims: string[]; knowledge: string[]; worldFacts: string[]; anchors: string[] }`; `L1ContextTrimView.droppedItems?: L1ContextTrimDroppedItems`; `L1ContextTrimDroppedItemsSchema`; updated `L1ContextTrimViewSchema`.

- [ ] **Step 1: Add the failing schema tests**

In `packages/core/src/schemas.test.ts`, import `L1ContextTrimDroppedItems` (type) and `L1ContextTrimDroppedItemsSchema` (value). Keep `validL1ContextTrim` unchanged (it doubles as the legacy fixture). Add next to it:

```ts
const validDroppedItems: L1ContextTrimDroppedItems = {
  recentSummaries: ['第 1 章《第一章 雨夜》', '第 2 章《第二章 无光之城》'],
  foreshadows: ['青铜钥匙的秘密'],
  claims: [],
  knowledge: [
    '角色：林昼（entity-1）；目标：无；内容：影拥有王国记忆',
    '角色：林昼（entity-1）；目标：无；内容：进入无光之城',
    '角色：林昼（entity-1）；目标：无；内容：钥匙发光'
  ],
  worldFacts: [
    '主体：林昼（entity-1）；谓词：has_ability；对象：无；值：看见灵视',
    '主体：林昼（entity-1）；谓词：located_at；对象：无；值：钟楼',
    '主体：影（entity-2）；谓词：knows；对象：无；值：王国真相',
    '主体：林昼（entity-1）；谓词：has_item；对象：无；值：青铜钥匙'
  ],
  anchors: ['雨夜初遇']
}
```

Add a test in `describe('ReviewRunViewSchema', ...)`:

```ts
it('accepts dropped item details on a trim summary and keeps legacy trims valid', () => {
  const withItems: L1ContextTrimView = { ...validL1ContextTrim, droppedItems: validDroppedItems }
  expect(L1ContextTrimViewSchema.parse(withItems)).toEqual(withItems)
  expect(L1ContextTrimDroppedItemsSchema.parse(validDroppedItems)).toEqual(validDroppedItems)

  const legacy = { ...validL1ContextTrim }
  const parsedLegacy = L1ContextTrimViewSchema.parse(legacy)
  expect(parsedLegacy).toEqual(legacy)
  expect('droppedItems' in parsedLegacy).toBe(false)
})
```

In the existing `rejects negative tokens, unknown statuses, and malformed context trims` test, append to `invalidTrims`:

```ts
{ ...validL1ContextTrim, droppedItems: null },
{ ...validL1ContextTrim, droppedItems: { ...validDroppedItems, anchors: '雨夜初遇' } },
{ ...validL1ContextTrim, droppedItems: { ...validDroppedItems, foreshadows: [1] } },
{
  ...validL1ContextTrim,
  droppedItems: {
    recentSummaries: [],
    foreshadows: [],
    claims: [],
    knowledge: [],
    worldFacts: []
  }
},
{ ...validL1ContextTrim, droppedItems: { ...validDroppedItems, extra: [] } }
```

and add:

```ts
expect(
  L1ContextTrimDroppedItemsSchema.safeParse({ ...validDroppedItems, claims: [null] }).success
).toBe(false)
```

- [ ] **Step 2: Run the test to verify RED**

Run: `npm test -w @novel-studio/core -- src/schemas.test.ts`
Expected: FAIL — `L1ContextTrimDroppedItemsSchema` has no export / new valid trim is rejected for the unknown `droppedItems` key.

- [ ] **Step 3: Implement the types and schema**

In `packages/core/src/types.ts`, add before `L1ContextTrimView`:

```ts
/** Human-readable identifiers of trimmed L1 context items, grouped by section (M36). */
export interface L1ContextTrimDroppedItems {
  recentSummaries: string[]
  foreshadows: string[]
  claims: string[]
  knowledge: string[]
  worldFacts: string[]
  anchors: string[]
}
```

and add to `L1ContextTrimView`:

```ts
  /** Dropped item labels; absent on trims persisted before M36. */
  droppedItems?: L1ContextTrimDroppedItems
```

In `packages/core/src/schemas.ts`, add `L1ContextTrimDroppedItems` to the `types` import block and add before `L1ContextTrimViewSchema`:

```ts
export const L1ContextTrimDroppedItemsSchema: z.ZodType<L1ContextTrimDroppedItems> = z
  .object({
    recentSummaries: z.array(z.string()),
    foreshadows: z.array(z.string()),
    claims: z.array(z.string()),
    knowledge: z.array(z.string()),
    worldFacts: z.array(z.string()),
    anchors: z.array(z.string())
  })
  .strict()
```

and add `droppedItems: L1ContextTrimDroppedItemsSchema.optional()` to `L1ContextTrimViewSchema` (keep `.strict()`).

- [ ] **Step 4: Run the test and typecheck to verify GREEN**

Run: `npm test -w @novel-studio/core -- src/schemas.test.ts` then `npm run typecheck -w @novel-studio/core`
Expected: all tests pass; typecheck 0 errors.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/types.ts packages/core/src/schemas.ts packages/core/src/schemas.test.ts
git commit -m "feat(core): add dropped L1 context item details contract"
```

---

### Task 2: Server prompt builder and L1 review service

**Files:**
- Modify: `packages/server/src/ai/prompts.ts` (imports; `L1ReviewBudgetResult`; helpers near `formatKnowledgeLine`/`formatStateFactLine`; `buildBudgetedL1ReviewPrompt`)
- Modify: `packages/server/src/services/chapterReviewService.ts` (`run` contextTrim construction)
- Test: `packages/server/src/ai/prompts.test.ts`
- Test: `packages/server/src/services/chapterReviewService.test.ts`

**Interfaces:**
- Consumes: `L1ContextTrimDroppedItems` from `@novel-studio/core` (Task 1).
- Produces: `L1ReviewBudgetResult.droppedItems: L1ContextTrimDroppedItems`; `ChapterReviewService` persists `contextTrim.droppedItems`.

- [ ] **Step 1: Update and add failing prompt tests**

In `packages/server/src/ai/prompts.test.ts`, inside `describe('buildBudgetedL1ReviewPrompt', ...)` add:

```ts
const emptyDroppedItems = {
  recentSummaries: [],
  foreshadows: [],
  claims: [],
  knowledge: [],
  worldFacts: [],
  anchors: []
}
```

Update every exact `toEqual` in that describe block:

- First test (`untouched full prompt`): include `droppedItems: emptyDroppedItems` in `result` expectation.
- `drops the oldest recent summaries first and keeps the nearest ones`: assert
  `expect(result.droppedItems).toEqual({ ...emptyDroppedItems, recentSummaries: ['第 1 章《第1章》'] })`.
- `drops all summaries before touching foreshadows, then stops once it fits`: assert
  ```ts
  expect(result.droppedItems).toEqual({
    ...emptyDroppedItems,
    recentSummaries: ['第 1 章《第1章》', '第 2 章《第2章》', '第 3 章《第3章》'],
    foreshadows: ['伏笔1', '伏笔2']
  })
  ```
- `drops the style profile section before world facts and anchors`: assert `expect(result.droppedItems).toEqual(emptyDroppedItems)`.
- `drops all trimmable context for a tiny budget...`: assert
  ```ts
  expect(result.droppedItems).toEqual({
    recentSummaries: ['第 1 章《第一章 雨夜》', '第 2 章《第二章 无光之城》'],
    foreshadows: ['青铜钥匙的秘密'],
    claims: ['主体：影（shadow-id）；谓词：knows；对象：无；值：被抹去的王国真相'],
    knowledge: ['角色：林昼（hero-id）；目标：影（shadow-id）；内容：影拥有王国记忆'],
    worldFacts: ['主体：林昼（hero-id）；谓词：has_ability；对象：无；值：听见影子说话'],
    anchors: ['雨夜初遇']
  })
  ```
- `leaves already-empty sections with their normal empty markers`: assert `expect(result.droppedItems).toEqual(emptyDroppedItems)`.

In `packages/server/src/services/chapterReviewService.test.ts`:

- In the tiny-budget test (where `trim` is asserted), add:
  ```ts
  expect(trim!.droppedItems).toEqual({
    recentSummaries: ['第 1 章《第一章 雨夜》'],
    foreshadows: [],
    claims: [],
    knowledge: [],
    worldFacts: [],
    anchors: ['雨夜初遇']
  })
  ```
- In `persists an untrimmed context trim summary on the default-budget L1 run`, add `droppedItems` with six empty arrays to the `expect(trim).toEqual({...})` object.
- In the legacy/corrupt stored loop, append `JSON.stringify({ ...trim, droppedItems: { ...trim!.droppedItems, anchors: '雨夜初遇' } })` to the invalid stored values, and before resetting the column to NULL add:
  ```ts
  const legacyTrim = {
    budgetTokens: trim!.budgetTokens,
    estimatedTokens: trim!.estimatedTokens,
    trimmed: trim!.trimmed,
    dropped: trim!.dropped
  }
  fixture.projectSqlite
    .prepare<[string]>("UPDATE review_runs SET context_trim_json = ? WHERE layer = 'L1'")
    .run(JSON.stringify(legacyTrim))
  const legacyRead = service.getView(fixture.chapterId, fixture.revisionId).runs[0]?.contextTrim
  expect(legacyRead).toEqual(legacyTrim)
  expect(legacyRead?.droppedItems).toBeUndefined()
  ```

- [ ] **Step 2: Run the tests to verify RED**

Run: `npm test -w @novel-studio/server -- src/ai/prompts.test.ts src/services/chapterReviewService.test.ts`
Expected: FAIL — `droppedItems` missing from `buildBudgetedL1ReviewPrompt` results and stored trims.

- [ ] **Step 3: Implement dropped item labels in `prompts.ts`**

Add `type L1ContextTrimDroppedItems` to the `@novel-studio/core` import. Extend `L1ReviewBudgetResult`:

```ts
export interface L1ReviewBudgetResult {
  prompt: string
  estimatedTokens: number
  budgetTokens: number
  dropped: L1ReviewDroppedContext
  /** Labels of the dropped items, grouped like `dropped`. */
  droppedItems: L1ContextTrimDroppedItems
}
```

Add helper functions near the other L1 formatters (they reuse `entityLabel`):

```ts
function droppedFactLabel(
  fact: StateSlice['worldFacts'][number],
  entities: ReadonlyMap<string, EntityRow>
): string {
  return `主体：${entityLabel(entities, fact.subjectId)}；谓词：${fact.predicate}；对象：${entityLabel(entities, fact.objectId)}；值：${fact.value ?? '无'}`
}

function droppedKnowledgeLabel(
  item: StateSlice['knowledge'][number],
  entities: ReadonlyMap<string, EntityRow>
): string {
  return `角色：${entityLabel(entities, item.characterId)}；目标：${entityLabel(entities, item.targetId)}；内容：${item.propositionText ?? '无'}`
}

function l1DroppedItemLabels(
  key: L1CountedContextKey,
  items: readonly unknown[],
  dropCount: number,
  fromStart: boolean,
  entities: ReadonlyMap<string, EntityRow>
): string[] {
  if (dropCount === 0) return []
  const dropped = fromStart ? items.slice(0, dropCount) : items.slice(items.length - dropCount)
  switch (key) {
    case 'recentSummaries':
      return (dropped as RecentChapterSummary[]).map(
        (summary) => `第 ${summary.chapterOrder} 章《${summary.chapterTitle}》`
      )
    case 'foreshadows':
      return (dropped as StateSlice['foreshadows']).map((item) => item.title)
    case 'claims':
      return (dropped as StateSlice['claims']).map((fact) => droppedFactLabel(fact, entities))
    case 'worldFacts':
      return (dropped as StateSlice['worldFacts']).map((fact) => droppedFactLabel(fact, entities))
    case 'knowledge':
      return (dropped as StateSlice['knowledge']).map((item) =>
        droppedKnowledgeLabel(item, entities)
      )
    case 'anchors':
      return (dropped as AnchorRow[]).map((anchor) => anchor.title)
  }
}
```

In `buildBudgetedL1ReviewPrompt`:

- Build `const entityMap = new Map(input.entities.map((entity) => [entity.id, entity]))` once.
- Initialize `const droppedItems: L1ContextTrimDroppedItems = { recentSummaries: [], foreshadows: [], claims: [], knowledge: [], worldFacts: [], anchors: [] }`.
- In `dropCategory`, capture the current `items` array it already reads; wherever `dropped[key] = ...` is assigned (both the all-dropped branch and the binary-search result), also assign `droppedItems[key] = l1DroppedItemLabels(key, items, count, fromStart, entityMap)` using the same `count` value (the `items` read happens before `state` is reassigned).
- Return `{ prompt, estimatedTokens: estimateTokens(prompt), budgetTokens: budget, dropped, droppedItems }`.

The prompt text and trimming decisions must remain identical to M21/M32 (existing prompt equality tests must pass unchanged).

- [ ] **Step 4: Persist details in `ChapterReviewService.run`**

In `packages/server/src/services/chapterReviewService.ts`, extend the `contextTrim` literal:

```ts
const contextTrim: L1ContextTrimView = {
  budgetTokens: budgeted.budgetTokens,
  estimatedTokens: budgeted.estimatedTokens,
  trimmed: isL1ContextTrimmed(budgeted.dropped),
  dropped: { ...budgeted.dropped },
  droppedItems: budgeted.droppedItems
}
```

No repository change is needed: `ConsistencyRepository.listReviewRuns` already parses `context_trim_json` through `L1ContextTrimViewSchema`.

- [ ] **Step 5: Run the tests and typecheck to verify GREEN**

Run: `npm test -w @novel-studio/server -- src/ai/prompts.test.ts src/services/chapterReviewService.test.ts` then `npm run typecheck -w @novel-studio/server`
Expected: all tests pass; typecheck 0 errors. Also run `npm test -w @novel-studio/server -- src/ipc/handlers.test.ts` to confirm the IPC review flows still pass.

- [ ] **Step 6: Commit**

```bash
git add packages/server/src/ai/prompts.ts packages/server/src/ai/prompts.test.ts packages/server/src/services/chapterReviewService.ts packages/server/src/services/chapterReviewService.test.ts
git commit -m "feat(server): persist dropped L1 context item details"
```

---

### Task 3: Review panel details toggle and styles

**Files:**
- Modify: `packages/ui/src/components/ChapterReviewPanel.tsx` (core type import; helpers near `contextTrimSummary`; component state; `renderCost` runs list)
- Modify: `packages/ui/src/styles/app.css` (after `.review-run-trim`)
- Test: `packages/ui/src/components/ChapterReviewPanel.test.tsx`

**Interfaces:**
- Consumes: `L1ContextTrimView.droppedItems` (Task 1) and persisted trims from Task 2.
- Produces: per-run `查看丢弃明细` / `收起明细` toggle (`aria-expanded`, `aria-controls`) and grouped detail list.

- [ ] **Step 1: Write the failing UI tests**

Add two tests to `describe('ChapterReviewPanel', ...)` in `packages/ui/src/components/ChapterReviewPanel.test.tsx`, after `shows L1 context trim summaries for trimmed, untrimmed, and legacy runs`:

```tsx
it('expands and collapses dropped context item details for a trimmed run', async () => {
  await renderPanel({
    view: makeChapterReviewView({
      runs: [
        makeReviewRunView({
          id: 'run-trimmed-details',
          contextTrim: {
            budgetTokens: 16_000,
            estimatedTokens: 18_500,
            trimmed: true,
            dropped: {
              recentSummaries: 1,
              foreshadows: 1,
              claims: 0,
              knowledge: 0,
              worldFacts: 1,
              anchors: 0,
              styleProfile: false
            },
            droppedItems: {
              recentSummaries: ['第 2 章《第二章 无光之城》'],
              foreshadows: ['青铜钥匙的秘密'],
              claims: [],
              knowledge: [],
              worldFacts: ['主体：林昼（entity-1）；谓词：has_ability；对象：无；值：看见灵视'],
              anchors: []
            }
          }
        })
      ]
    })
  })

  fireEvent.click(screen.getByRole('tab', { name: '成本' }))

  const toggle = screen.getByRole('button', { name: '查看丢弃明细' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('摘要：第 2 章《第二章 无光之城》')).not.toBeInTheDocument()

  fireEvent.click(toggle)
  expect(screen.getByRole('button', { name: '收起明细' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(screen.getByText('摘要：第 2 章《第二章 无光之城》')).toBeInTheDocument()
  expect(screen.getByText('伏笔：青铜钥匙的秘密')).toBeInTheDocument()
  expect(
    screen.getByText('事实：主体：林昼（entity-1）；谓词：has_ability；对象：无；值：看见灵视')
  ).toBeInTheDocument()
  expect(screen.queryByText(/^传闻：/)).not.toBeInTheDocument()
  expect(screen.queryByText(/^认知：/)).not.toBeInTheDocument()
  expect(screen.queryByText(/^锚点：/)).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: '收起明细' }))
  expect(screen.getByRole('button', { name: '查看丢弃明细' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
  expect(screen.queryByText('摘要：第 2 章《第二章 无光之城》')).not.toBeInTheDocument()
})

it('shows no details toggle for legacy trims, style-only trims, or untrimmed runs', async () => {
  await renderPanel({
    view: makeChapterReviewView({
      runs: [
        makeReviewRunView({
          id: 'run-legacy-trim',
          contextTrim: {
            budgetTokens: 16_000,
            estimatedTokens: 18_500,
            trimmed: true,
            dropped: {
              recentSummaries: 2,
              foreshadows: 0,
              claims: 0,
              knowledge: 0,
              worldFacts: 0,
              anchors: 0,
              styleProfile: false
            }
          }
        }),
        makeReviewRunView({
          id: 'run-style-only',
          contextTrim: {
            budgetTokens: 16_000,
            estimatedTokens: 17_000,
            trimmed: true,
            dropped: {
              recentSummaries: 0,
              foreshadows: 0,
              claims: 0,
              knowledge: 0,
              worldFacts: 0,
              anchors: 0,
              styleProfile: true
            },
            droppedItems: {
              recentSummaries: [],
              foreshadows: [],
              claims: [],
              knowledge: [],
              worldFacts: [],
              anchors: []
            }
          }
        }),
        makeReviewRunView({
          id: 'run-clean-with-empty-items',
          contextTrim: {
            budgetTokens: 16_000,
            estimatedTokens: 12_000,
            trimmed: false,
            dropped: {
              recentSummaries: 0,
              foreshadows: 0,
              claims: 0,
              knowledge: 0,
              worldFacts: 0,
              anchors: 0,
              styleProfile: false
            },
            droppedItems: {
              recentSummaries: [],
              foreshadows: [],
              claims: [],
              knowledge: [],
              worldFacts: [],
              anchors: []
            }
          }
        })
      ]
    })
  })

  fireEvent.click(screen.getByRole('tab', { name: '成本' }))

  expect(screen.queryByRole('button', { name: '查看丢弃明细' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '收起明细' })).not.toBeInTheDocument()
  expect(
    screen.getByText('上下文已裁剪（估算 18,500 / 预算 16,000 tokens）：摘要 2')
  ).toBeInTheDocument()
  expect(
    screen.getByText('上下文已裁剪（估算 17,000 / 预算 16,000 tokens）：文风已省略')
  ).toBeInTheDocument()
})
```

- [ ] **Step 2: Run the test to verify RED**

Run: `npm test -w @novel-studio/ui -- src/components/ChapterReviewPanel.test.tsx`
Expected: FAIL — no `查看丢弃明细` button is rendered.

- [ ] **Step 3: Implement the toggle in `ChapterReviewPanel.tsx`**

Add `type L1ContextTrimDroppedItems` to the `@novel-studio/core` import. After `contextTrimSummary`, add:

```ts
const TRIM_DETAIL_GROUPS: ReadonlyArray<{
  key: keyof L1ContextTrimDroppedItems
  label: string
}> = [
  { key: 'recentSummaries', label: '摘要' },
  { key: 'foreshadows', label: '伏笔' },
  { key: 'claims', label: '传闻' },
  { key: 'knowledge', label: '认知' },
  { key: 'worldFacts', label: '事实' },
  { key: 'anchors', label: '锚点' }
]

interface TrimDetailGroup {
  key: keyof L1ContextTrimDroppedItems
  label: string
  items: string[]
}

/** Non-empty dropped-item groups in display order; legacy trims have none. */
function contextTrimDetails(trim: L1ContextTrimView): TrimDetailGroup[] {
  const droppedItems = trim.droppedItems
  if (droppedItems === undefined) {
    return []
  }
  return TRIM_DETAIL_GROUPS.flatMap(({ key, label }) => {
    const items = droppedItems[key]
    return items.length > 0 ? [{ key, label, items }] : []
  })
}
```

In the component body add state and a toggle handler:

```ts
const [expandedTrimRunIds, setExpandedTrimRunIds] = useState<string[]>([])
```

```ts
function toggleTrimDetails(runId: string) {
  setExpandedTrimRunIds((ids) =>
    ids.includes(runId) ? ids.filter((id) => id !== runId) : [...ids, runId]
  )
}
```

In the review load effect's reset block (next to `setDismissingIssueId(null)`), add `setExpandedTrimRunIds([])` so changing chapter, revision, refresh token, or retry collapses old rows.

In `renderCost`, convert the `current.runs.map((run) => (` callback to a block body that computes:

```tsx
const trimDetails =
  run.contextTrim !== null ? contextTrimDetails(run.contextTrim) : []
const trimExpanded = expandedTrimRunIds.includes(run.id)
const trimListId = `${idPrefix}-trim-${run.id}`
```

Keep all existing spans unchanged, and after `<span className="review-run-time">{run.createdAt}</span>` render:

```tsx
{trimDetails.length > 0 ? (
  <div className="review-run-trim-details">
    <button
      type="button"
      className="review-run-trim-toggle"
      aria-expanded={trimExpanded}
      aria-controls={trimListId}
      onClick={() => toggleTrimDetails(run.id)}
    >
      {trimExpanded ? '收起明细' : '查看丢弃明细'}
    </button>
    {trimExpanded ? (
      <ul id={trimListId} className="review-run-trim-list">
        {trimDetails.map((group) => (
          <li key={group.key}>{`${group.label}：${group.items.join('、')}`}</li>
        ))}
      </ul>
    ) : null}
  </div>
) : null}
```

- [ ] **Step 4: Add styles**

In `packages/ui/src/styles/app.css`, immediately after the `.review-run-trim` rule, add:

```css
.review-run-trim-details {
  display: flex;
  flex: 1 0 100%;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
  min-width: 0;
}

.review-run-trim-toggle {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink-muted);
  font-size: var(--text-xs);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.review-run-trim-toggle:hover {
  color: var(--ink);
}

.review-run-trim-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding-left: var(--space-4);
  color: var(--ink-muted);
  font-size: var(--text-xs);
  line-height: 1.7;
  overflow-wrap: anywhere;
}
```

- [ ] **Step 5: Run the test and typecheck to verify GREEN**

Run: `npm test -w @novel-studio/ui -- src/components/ChapterReviewPanel.test.tsx` then `npm run typecheck -w @novel-studio/ui`
Expected: all tests pass; typecheck 0 errors.

- [ ] **Step 6: Commit**

```bash
git add packages/ui/src/components/ChapterReviewPanel.tsx packages/ui/src/components/ChapterReviewPanel.test.tsx packages/ui/src/styles/app.css
git commit -m "feat(ui): show dropped L1 context items in review runs"
```

---

### Task 4: Documentation, full gates, closeout

**Files:**
- Modify: `README.md`
- Modify: `docs/02-data-model.md`
- Create: `docs/superpowers/plans/2026-12-19-novel-studio-m36-l1-dropped-context-details-closeout.md`

- [ ] **Step 1: Update `README.md`**

- Stage line near the top: `**M35 L1 审阅上下文预算设置项**` → `**M36 L1 被丢弃上下文条目明细展示**`.
- Intro paragraph: after the M35 sentence (ending `成功 \`L1 上下文预算已保存\`）。`), add: `M36 再加入 L1 被丢弃上下文条目明细展示：`L1ContextTrimView` 新增可选 `droppedItems`（摘要、伏笔、传闻、认知、事实、锚点六类字符串数组，旧运行缺失仍可解析），`buildBudgetedL1ReviewPrompt` 记录被丢弃条目标识并由 `ChapterReviewService` 随 `context_trim_json` 持久化，章节审阅面板“审阅记录”为含明细的已裁剪运行提供 `查看丢弃明细` / `收起明细` 切换并按类别分组展示（无 schema 迁移/IPC 变化/新依赖）。` Also change the closing `留待 M36+。` to `留待 M37+。`.
- Manual smoke: add step 62 (M36) and renumber the quit step from 62 to 63. Step 62 copy: open a project with a finalized chapter and approved anchors, lower the L1 context budget in settings (or use a tiny context), run a chapter L1 review, switch to the 成本 tab, confirm the trimmed run shows `查看丢弃明细`, click it to see grouped entries (`摘要：第 N 章《标题》`, `伏笔：…`, `事实：…` etc., non-empty groups only) and `收起明细`, click again to collapse; confirm SQLite `review_runs.context_trim_json` contains `droppedItems`; confirm an older trim stored without `droppedItems` still shows the summary without the toggle; restore the budget to 16000 and re-run to confirm no toggle on an untrimmed run.
- M35 section `M36+ 推迟`: change leading `L1 被丢弃条目明细展示、精确 tokenizer；` to `精确 tokenizer（L1 被丢弃条目明细展示已在 M36 落地，见下节）；`.
- Add `## M36 范围与限制` after the M35 section, covering: 已实现 (core contract/schema, prompts + service persistence, UI toggle with exact labels and legacy/style-only/no-toggle behavior), 测试 (schemas/prompts/service/UI cases), 限制与边界 (short identifiers only, no full prompt, L1 only, no token estimate/trimming order change), M37+ 推迟 (精确 tokenizer + remaining M36+ items not landed), 手动冒烟（M36，可选）referencing step 62 and the covering tests (`prompts.test.ts`, `chapterReviewService.test.ts`, `schemas.test.ts`, `ChapterReviewPanel.test.tsx`).
- 设计与技术栈: `M1–M35` → `M1–M36`.

- [ ] **Step 2: Update `docs/02-data-model.md`**

- In §4.42, change `M36+ 推迟：L1 被丢弃条目明细展示、精确 tokenizer；` to annotate that dropped-entry details landed in M36 (see §4.43), matching the M35 annotation style.
- Add `### 4.43 M36 L1 被丢弃上下文条目明细展示` before the `---` / `## 5. 关键查询` boundary, documenting: no schema/IPC/dependency changes; core `L1ContextTrimDroppedItems` + optional `L1ContextTrimView.droppedItems` + strict schema; label formats and ordering; prompt builder + service persistence into existing `context_trim_json`; UI toggle behavior and no-toggle cases; limits; M37+ deferrals.

- [ ] **Step 3: Run full gates**

Run: `npm run typecheck && npm test && npm run lint && npm run build`
Expected: typecheck 0 errors; all test files pass (expect previous 105 files / 2048 tests plus the new tests, no failures); lint 0 errors; electron-vite build succeeds. If the known occasional `ChapterPage` timing test flakes, rerun it and the full suite as in prior closeouts.

- [ ] **Step 4: Write the closeout record**

Create `docs/superpowers/plans/2026-12-19-novel-studio-m36-l1-dropped-context-details-closeout.md` following the M35 closeout format: scope/plan link/baseline `919c6e4`/branch `feat/m36-l1-dropped-context-details`/environment; gate result table with actual numbers from Step 3; test-count delta per package; commit summary (plan, core, server, ui, docs); TDD record; out-of-scope/deferred; notes (no Electron manual smoke; native rebuild reminder).

- [ ] **Step 5: Commit docs and closeout**

```bash
git add README.md docs/02-data-model.md docs/superpowers/plans/2026-12-19-novel-studio-m36-l1-dropped-context-details-closeout.md
git commit -m "test: align M36 L1 dropped context details docs"
```

- [ ] **Step 6: Merge and push (repo milestone convention)**

Fast-forward `master` to the feature branch, delete the branch, and push to `origin/master`.
