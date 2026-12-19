import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError } from '@novel-studio/core'
import { afterEach, describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { ExportRepository } from './exportRepository'

const BASE_TIME = '2026-01-01T00:00:00.000Z'
const LATER_TIME = '2026-01-02T00:00:00.000Z'

interface Fixture {
  dir: string
  sqlite: SqliteDatabase
  repo: ExportRepository
}

const activeFixtures: Fixture[] = []

afterEach(() => {
  for (const fixture of activeFixtures.splice(0)) {
    fixture.sqlite.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

function createFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-export-repo-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  const fixture: Fixture = { dir, sqlite, repo: new ExportRepository(sqlite) }
  activeFixtures.push(fixture)
  return fixture
}

function insertProject(
  sqlite: SqliteDatabase,
  overrides: {
    id?: string
    title?: string
    genre?: string | null
    premise?: string | null
    targetLength?: number | null
  } = {}
): void {
  sqlite
    .prepare<
      [string, string, string | null, string | null, number | null, string, string]
    >(
      `INSERT INTO project (id, title, genre, premise, target_length, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      overrides.id ?? 'project-1',
      overrides.title ?? '星海拾遗',
      overrides.genre === undefined ? '奇幻' : overrides.genre,
      overrides.premise === undefined ? '少年寻找失落之星。' : overrides.premise,
      overrides.targetLength === undefined ? 120000 : overrides.targetLength,
      BASE_TIME,
      BASE_TIME
    )
}

interface PlanItemSeed {
  id: string
  parentId?: string | null
  level?: 'volume' | 'arc' | 'chapter'
  order: number
  title: string
  summary?: string | null
  beatsJson?: string | null
  status?: 'proposed' | 'approved' | 'superseded'
  createdAt?: string
}

function insertPlanItem(sqlite: SqliteDatabase, item: PlanItemSeed): void {
  sqlite
    .prepare<
      [
        string,
        string | null,
        string,
        number,
        string,
        string | null,
        string | null,
        string,
        string,
        string
      ]
    >(
      `INSERT INTO plan_items (
         id, parent_id, level, "order", title, summary, beats_json, status, source,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'user', ?, ?)`
    )
    .run(
      item.id,
      item.parentId ?? null,
      item.level ?? 'chapter',
      item.order,
      item.title,
      item.summary ?? null,
      item.beatsJson === undefined ? null : item.beatsJson,
      item.status ?? 'approved',
      item.createdAt ?? BASE_TIME,
      item.createdAt ?? BASE_TIME
    )
}

interface VolumeSeed {
  id: string
  title: string
  order: number
  summary?: string | null
  status?: 'planned' | 'drafting' | 'done'
}

function insertVolume(sqlite: SqliteDatabase, volume: VolumeSeed): void {
  sqlite
    .prepare<
      [string, string, number, string | null, string, string, string]
    >(
      `INSERT INTO volumes (id, title, "order", summary, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      volume.id,
      volume.title,
      volume.order,
      volume.summary ?? null,
      volume.status ?? 'planned',
      BASE_TIME,
      BASE_TIME
    )
}

interface ChapterSeed {
  id: string
  volumeId?: string | null
  order: number
  title: string
  status?: 'planned' | 'drafting' | 'reviewing' | 'canon'
  canonRevisionId?: string | null
  wordCount?: number
}

function insertChapter(sqlite: SqliteDatabase, chapter: ChapterSeed): void {
  sqlite
    .prepare<
      [
        string,
        string | null,
        number,
        string,
        string,
        string | null,
        number,
        string,
        string
      ]
    >(
      `INSERT INTO chapters (
         id, volume_id, "order", title, status, canon_revision_id, word_count,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      chapter.id,
      chapter.volumeId ?? null,
      chapter.order,
      chapter.title,
      chapter.status ?? 'canon',
      chapter.canonRevisionId ?? null,
      chapter.wordCount ?? 0,
      BASE_TIME,
      BASE_TIME
    )
}

interface RevisionSeed {
  id: string
  chapterId: string
  revisionNo?: number
  contentText: string
  status?: 'draft' | 'canon' | 'superseded'
  wordCount?: number
}

function insertRevision(sqlite: SqliteDatabase, revision: RevisionSeed): void {
  sqlite
    .prepare<[string, string, number, string, string, number, string]>(
      `INSERT INTO chapter_revisions (
         id, chapter_id, revision_no, content_text, source, status, word_count, created_at
       ) VALUES (?, ?, ?, ?, 'ai', ?, ?, ?)`
    )
    .run(
      revision.id,
      revision.chapterId,
      revision.revisionNo ?? 1,
      revision.contentText,
      revision.status ?? 'draft',
      revision.wordCount ?? 1,
      BASE_TIME
    )
}

interface SummarySeed {
  id: string
  scope?: 'chapter' | 'volume' | 'arc' | 'book'
  targetId: string
  level?: number
  content: string
  version?: number
  status?: 'draft' | 'active' | 'superseded'
  createdAt?: string
}

function insertSummary(sqlite: SqliteDatabase, summary: SummarySeed): void {
  sqlite
    .prepare<
      [
        string,
        string,
        string,
        number,
        string,
        number,
        string,
        string,
        string
      ]
    >(
      `INSERT INTO summaries (
         id, scope, target_id, level, content, version, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      summary.id,
      summary.scope ?? 'chapter',
      summary.targetId,
      summary.level ?? 1,
      summary.content,
      summary.version ?? 1,
      summary.status ?? 'active',
      summary.createdAt ?? BASE_TIME,
      summary.createdAt ?? BASE_TIME
    )
}

interface EntitySeed {
  id: string
  type?: string
  name: string
  aliasesJson?: string
  summary?: string | null
  status?: 'active' | 'merged' | 'deleted'
}

function insertEntity(sqlite: SqliteDatabase, entity: EntitySeed): void {
  sqlite
    .prepare<
      [string, string, string, string, string | null, string, string, string]
    >(
      `INSERT INTO entities (id, type, name, aliases_json, summary, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entity.id,
      entity.type ?? 'character',
      entity.name,
      entity.aliasesJson ?? '[]',
      entity.summary ?? null,
      entity.status ?? 'active',
      BASE_TIME,
      BASE_TIME
    )
}

interface BibleEntrySeed {
  id: string
  entityId?: string | null
  kind?: 'trait' | 'rule' | 'axiom' | 'constraint' | 'background' | 'voice' | 'other'
  title?: string | null
  content: string
  status?: 'active' | 'superseded'
}

function insertBibleEntry(sqlite: SqliteDatabase, entry: BibleEntrySeed): void {
  sqlite
    .prepare<
      [string, string | null, string, string | null, string, string, string, string]
    >(
      `INSERT INTO bible_entries (
         id, entity_id, kind, title, content, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.id,
      entry.entityId ?? null,
      entry.kind ?? 'trait',
      entry.title ?? null,
      entry.content,
      entry.status ?? 'active',
      BASE_TIME,
      BASE_TIME
    )
}

interface AnchorSeed {
  id: string
  title: string
  description?: string | null
  type?: 'event' | 'relationship' | 'ending' | 'state' | 'scene'
  hardness?: 'must' | 'should'
  status?: 'planned' | 'achieved' | 'changed' | 'abandoned'
  approvedAt?: string | null
}

function insertAnchor(sqlite: SqliteDatabase, anchor: AnchorSeed): void {
  sqlite
    .prepare<
      [
        string,
        string,
        string | null,
        string,
        string,
        string,
        string | null,
        string,
        string
      ]
    >(
      `INSERT INTO anchors (
         id, title, description, type, hardness, status, approved_at,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      anchor.id,
      anchor.title,
      anchor.description ?? null,
      anchor.type ?? 'event',
      anchor.hardness ?? 'must',
      anchor.status ?? 'planned',
      anchor.approvedAt ?? null,
      BASE_TIME,
      BASE_TIME
    )
}

interface FactSeed {
  id: string
  subjectId?: string | null
  predicate?: string
  objectId?: string | null
  valueJson?: string | null
  validFromTick?: number | null
  validToTick?: number | null
  assertedInChapterId?: string | null
  revealedInOrder: number
  sourceQuote?: string | null
  truthStatus?: 'true' | 'claim' | 'belief' | 'unknown' | 'contradicted'
  narrativeMode?:
    | 'reality'
    | 'flashback'
    | 'dream'
    | 'vision'
    | 'hypothetical'
    | 'in_world_fiction'
    | 'unreliable'
  status?: 'active' | 'superseded' | 'retconned'
}

function insertFact(sqlite: SqliteDatabase, fact: FactSeed): void {
  sqlite
    .prepare<
      [
        string,
        string | null,
        string,
        string | null,
        string | null,
        number | null,
        number | null,
        string | null,
        number,
        string | null,
        string,
        string,
        string,
        string,
        string
      ]
    >(
      `INSERT INTO facts (
         id, subject_id, predicate, object_id, value_json, valid_from_tick,
         valid_to_tick, asserted_in_chapter_id, revealed_in_order, source_quote,
         narrative_mode, truth_status, status, confidence, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.9, ?, ?)`
    )
    .run(
      fact.id,
      fact.subjectId ?? null,
      fact.predicate ?? 'alive',
      fact.objectId ?? null,
      fact.valueJson ?? null,
      fact.validFromTick ?? null,
      fact.validToTick ?? null,
      fact.assertedInChapterId ?? null,
      fact.revealedInOrder,
      fact.sourceQuote ?? null,
      fact.narrativeMode ?? 'reality',
      fact.truthStatus ?? 'true',
      fact.status ?? 'active',
      BASE_TIME,
      BASE_TIME
    )
}

interface ForeshadowSeed {
  id: string
  title: string
  description?: string | null
  status?: 'open' | 'resolved' | 'abandoned'
  plantedChapterId?: string | null
  resolvedChapterId?: string | null
  dueByChapterId?: string | null
  setupQuote?: string | null
  payoffQuote?: string | null
  createdAt?: string
}

function insertForeshadow(sqlite: SqliteDatabase, foreshadow: ForeshadowSeed): void {
  sqlite
    .prepare<
      [
        string,
        string,
        string | null,
        string,
        string | null,
        string | null,
        string | null,
        string | null,
        string | null,
        string,
        string
      ]
    >(
      `INSERT INTO foreshadows (
         id, title, description, status, planted_chapter_id, resolved_chapter_id,
         due_by_chapter_id, setup_quote, payoff_quote, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      foreshadow.id,
      foreshadow.title,
      foreshadow.description ?? null,
      foreshadow.status ?? 'open',
      foreshadow.plantedChapterId ?? null,
      foreshadow.resolvedChapterId ?? null,
      foreshadow.dueByChapterId ?? null,
      foreshadow.setupQuote ?? null,
      foreshadow.payoffQuote ?? null,
      foreshadow.createdAt ?? BASE_TIME,
      foreshadow.createdAt ?? BASE_TIME
    )
}

function seedFullDataset(sqlite: SqliteDatabase): void {
  insertProject(sqlite)

  // Plan items are inserted so `(order, rowid)` ordering is observable.
  insertPlanItem(sqlite, {
    id: 'volume-1',
    level: 'volume',
    order: 1,
    title: '第一卷 启程',
    summary: '卷一规划',
    beatsJson: JSON.stringify(['启程']),
    status: 'approved'
  })
  insertPlanItem(sqlite, {
    id: 'chapter-1',
    parentId: 'volume-1',
    level: 'chapter',
    order: 1,
    title: '第一章 雨夜',
    summary: '雨夜相遇。',
    beatsJson: JSON.stringify(['相遇', '影子开口']),
    status: 'approved'
  })
  insertPlanItem(sqlite, {
    id: 'volume-2',
    level: 'volume',
    order: 2,
    title: '第二卷 归途',
    summary: null,
    beatsJson: null,
    status: 'approved'
  })
  insertPlanItem(sqlite, {
    id: 'chapter-2',
    parentId: 'volume-2',
    level: 'chapter',
    order: 2,
    title: '第二章 无光之城',
    summary: null,
    beatsJson: JSON.stringify(['踏入城门']),
    status: 'approved'
  })
  insertPlanItem(sqlite, {
    id: 'chapter-3',
    parentId: 'volume-2',
    level: 'chapter',
    order: 3,
    title: '第三章 草稿',
    summary: null,
    beatsJson: null,
    status: 'approved'
  })
  insertPlanItem(sqlite, {
    id: 'plan-arc',
    level: 'arc',
    order: 3,
    title: '暗线：影子的来历',
    summary: null,
    beatsJson: '{"broken":true}',
    status: 'proposed'
  })
  insertPlanItem(sqlite, {
    id: 'chapter-4',
    parentId: 'volume-2',
    level: 'chapter',
    order: 4,
    title: '第四章 星落',
    summary: null,
    beatsJson: null,
    status: 'approved'
  })

  // Volumes are inserted out of order to verify `order ASC`.
  insertVolume(sqlite, { id: 'volume-2', title: '第二卷 归途', order: 2, summary: null })
  insertVolume(sqlite, {
    id: 'volume-1',
    title: '第一卷 启程',
    order: 1,
    summary: '启程摘要。',
    status: 'drafting'
  })

  // Canon chapters, one draft chapter, and one canon chapter without a volume.
  insertChapter(sqlite, {
    id: 'chapter-2',
    volumeId: 'volume-2',
    order: 2,
    title: '第二章 无光之城',
    status: 'canon',
    canonRevisionId: 'rev-2-current',
    wordCount: 100
  })
  insertChapter(sqlite, {
    id: 'chapter-4',
    order: 4,
    title: '第四章 星落',
    status: 'canon',
    canonRevisionId: 'rev-4-current',
    wordCount: 30
  })
  insertChapter(sqlite, {
    id: 'chapter-3',
    volumeId: 'volume-2',
    order: 3,
    title: '第三章 草稿',
    status: 'drafting',
    canonRevisionId: null,
    wordCount: 0
  })
  insertChapter(sqlite, {
    id: 'chapter-1',
    volumeId: 'volume-1',
    order: 1,
    title: '第一章 雨夜',
    status: 'canon',
    canonRevisionId: 'rev-1-current',
    wordCount: 42
  })

  insertRevision(sqlite, {
    id: 'rev-1-old',
    chapterId: 'chapter-1',
    revisionNo: 1,
    contentText: '旧版定稿正文，不应导出。',
    status: 'superseded',
    wordCount: 10
  })
  insertRevision(sqlite, {
    id: 'rev-1-current',
    chapterId: 'chapter-1',
    revisionNo: 2,
    contentText: '  雨夜降临。\n\n影子开口了。  \n',
    status: 'canon',
    wordCount: 99
  })
  insertRevision(sqlite, {
    id: 'rev-2-current',
    chapterId: 'chapter-2',
    contentText: '第二章正文。',
    status: 'canon',
    wordCount: 101
  })
  insertRevision(sqlite, {
    id: 'rev-3-draft',
    chapterId: 'chapter-3',
    contentText: '草稿正文。',
    status: 'draft',
    wordCount: 5
  })
  insertRevision(sqlite, {
    id: 'rev-4-current',
    chapterId: 'chapter-4',
    contentText: '第四章正文。',
    status: 'canon',
    wordCount: 32
  })

  // Only active level-1 chapter summaries of canon chapters are exported.
  insertSummary(sqlite, {
    id: 'sum-c2-active',
    targetId: 'chapter-2',
    content: '第二章摘要：踏入无光之城。',
    version: 1,
    status: 'active',
    createdAt: BASE_TIME
  })
  insertSummary(sqlite, {
    id: 'sum-c1-draft',
    targetId: 'chapter-1',
    level: 1,
    content: '草稿摘要，不应导出。',
    status: 'draft'
  })
  insertSummary(sqlite, {
    id: 'sum-c1-superseded',
    targetId: 'chapter-1',
    content: '旧摘要。',
    status: 'superseded'
  })
  insertSummary(sqlite, {
    id: 'sum-c1-level-2',
    targetId: 'chapter-1',
    level: 2,
    content: '二级摘要。',
    status: 'active'
  })
  insertSummary(sqlite, {
    id: 'sum-v1-active',
    scope: 'volume',
    targetId: 'volume-1',
    content: '卷摘要。',
    status: 'active'
  })
  insertSummary(sqlite, {
    id: 'sum-c3-active',
    targetId: 'chapter-3',
    content: '草稿章摘要。',
    status: 'active'
  })
  insertSummary(sqlite, {
    id: 'sum-c1-active',
    targetId: 'chapter-1',
    content: '第一章摘要：雨夜相遇。',
    version: 2,
    status: 'active',
    createdAt: LATER_TIME
  })

  insertEntity(sqlite, {
    id: 'entity-hero',
    type: 'character',
    name: '林昼',
    aliasesJson: JSON.stringify(['影子少年', '昼']),
    summary: '失忆少年，能听见影子说话。'
  })
  insertEntity(sqlite, {
    id: 'entity-loc',
    type: 'location',
    name: '沉星城',
    aliasesJson: '{"not":"an-array"}',
    summary: null
  })

  insertBibleEntry(sqlite, {
    id: 'bible-1',
    entityId: 'entity-hero',
    kind: 'trait',
    title: null,
    content: '能听见影子说话。',
    status: 'active'
  })
  insertBibleEntry(sqlite, {
    id: 'bible-2',
    entityId: null,
    kind: 'rule',
    title: '影子的规则',
    content: '影子在暗处才能开口。',
    status: 'superseded'
  })

  insertAnchor(sqlite, {
    id: 'anchor-1',
    title: '雨夜初遇',
    description: null,
    type: 'event',
    hardness: 'must',
    status: 'achieved',
    approvedAt: LATER_TIME
  })
  insertAnchor(sqlite, {
    id: 'anchor-2',
    title: '影子身份揭晓',
    description: '林昼得知影子是自己失去的记忆。',
    type: 'ending',
    hardness: 'should',
    status: 'planned',
    approvedAt: null
  })

  // Facts: inactive rows at lower orders are excluded; same-order ties use rowid.
  insertFact(sqlite, {
    id: 'fact-superseded',
    subjectId: 'entity-hero',
    predicate: 'alive',
    valueJson: JSON.stringify('旧事实'),
    revealedInOrder: 0,
    status: 'superseded'
  })
  insertFact(sqlite, {
    id: 'fact-retconned',
    subjectId: 'entity-hero',
    predicate: 'alive',
    valueJson: null,
    revealedInOrder: 0,
    status: 'retconned'
  })
  insertFact(sqlite, {
    id: 'fact-active-1',
    subjectId: 'entity-hero',
    predicate: 'has_ability',
    objectId: null,
    valueJson: JSON.stringify('影语'),
    validFromTick: 1,
    validToTick: null,
    assertedInChapterId: 'chapter-1',
    revealedInOrder: 2,
    sourceQuote: '他听见影子低语。',
    truthStatus: 'true',
    narrativeMode: 'reality',
    status: 'active'
  })
  insertFact(sqlite, {
    id: 'fact-active-2',
    subjectId: 'entity-hero',
    predicate: 'located_at',
    objectId: 'entity-loc',
    valueJson: null,
    validFromTick: null,
    validToTick: 10,
    assertedInChapterId: 'chapter-1',
    revealedInOrder: 1,
    sourceQuote: null,
    truthStatus: 'claim',
    narrativeMode: 'dream',
    status: 'active'
  })
  insertFact(sqlite, {
    id: 'fact-active-3',
    subjectId: null,
    predicate: 'relation',
    objectId: null,
    valueJson: '{"raw":1}',
    validFromTick: null,
    validToTick: null,
    assertedInChapterId: null,
    revealedInOrder: 1,
    sourceQuote: '众所周知。',
    truthStatus: 'unknown',
    narrativeMode: 'reality',
    status: 'active'
  })

  // Foreshadows are inserted out of `created_at` order to verify sorting.
  insertForeshadow(sqlite, {
    id: 'f-resolved',
    title: '影子的真名',
    description: '影子最终说出真名。',
    status: 'resolved',
    plantedChapterId: 'chapter-1',
    resolvedChapterId: 'chapter-2',
    dueByChapterId: 'chapter-2',
    setupQuote: '影子开口了。',
    payoffQuote: '他叫林昼。',
    createdAt: LATER_TIME
  })
  insertForeshadow(sqlite, {
    id: 'f-open-2',
    title: '沉星城的钟声',
    description: null,
    status: 'open',
    plantedChapterId: 'chapter-2',
    resolvedChapterId: null,
    dueByChapterId: 'chapter-4',
    setupQuote: '远处传来钟声。',
    payoffQuote: null,
    createdAt: BASE_TIME
  })
  insertForeshadow(sqlite, {
    id: 'f-open-1',
    title: '无光之城的守光会',
    description: '守光会掌握着影子的秘密。',
    status: 'abandoned',
    plantedChapterId: 'chapter-2',
    resolvedChapterId: null,
    dueByChapterId: null,
    setupQuote: null,
    payoffQuote: null,
    createdAt: BASE_TIME
  })
}

describe('ExportRepository', () => {
  it('exports the last approved body, count and summary while a revision is open', () => {
    const { sqlite, repo } = createFixture()
    seedFullDataset(sqlite)
    sqlite.prepare("UPDATE chapters SET status='drafting', word_count=8 WHERE id='chapter-1'").run()
    insertRevision(sqlite, {
      id: 'work', chapterId: 'chapter-1', revisionNo: 3, contentText: '尚未定稿', wordCount: 8
    })
    const snapshot = repo.collectSnapshot()
    expect(snapshot.chapters.map(row => row.order)).toEqual([1, 2, 4])
    expect(snapshot.chapters[0]).toMatchObject({
      content: '  雨夜降临。\n\n影子开口了。  \n', wordCount: 99, summary: '第一章摘要：雨夜相遇。'
    })
  })

  it('collects the full deterministic snapshot of project data', () => {
    const fixture = createFixture()
    seedFullDataset(fixture.sqlite)

    const snapshot = fixture.repo.collectSnapshot()

    expect(snapshot.project).toEqual({
      id: 'project-1',
      title: '星海拾遗',
      genre: '奇幻',
      premise: '少年寻找失落之星。',
      targetLength: 120000
    })

    expect(snapshot.volumes).toEqual([
      { id: 'volume-1', title: '第一卷 启程', order: 1, summary: '启程摘要。' },
      { id: 'volume-2', title: '第二卷 归途', order: 2, summary: null }
    ])

    expect(snapshot.planItems).toEqual([
      {
        id: 'volume-1',
        parentId: null,
        level: 'volume',
        order: 1,
        title: '第一卷 启程',
        summary: '卷一规划',
        beats: ['启程'],
        status: 'approved'
      },
      {
        id: 'chapter-1',
        parentId: 'volume-1',
        level: 'chapter',
        order: 1,
        title: '第一章 雨夜',
        summary: '雨夜相遇。',
        beats: ['相遇', '影子开口'],
        status: 'approved'
      },
      {
        id: 'volume-2',
        parentId: null,
        level: 'volume',
        order: 2,
        title: '第二卷 归途',
        summary: null,
        beats: [],
        status: 'approved'
      },
      {
        id: 'chapter-2',
        parentId: 'volume-2',
        level: 'chapter',
        order: 2,
        title: '第二章 无光之城',
        summary: null,
        beats: ['踏入城门'],
        status: 'approved'
      },
      {
        id: 'chapter-3',
        parentId: 'volume-2',
        level: 'chapter',
        order: 3,
        title: '第三章 草稿',
        summary: null,
        beats: [],
        status: 'approved'
      },
      {
        id: 'plan-arc',
        parentId: null,
        level: 'arc',
        order: 3,
        title: '暗线：影子的来历',
        summary: null,
        beats: [],
        status: 'proposed'
      },
      {
        id: 'chapter-4',
        parentId: 'volume-2',
        level: 'chapter',
        order: 4,
        title: '第四章 星落',
        summary: null,
        beats: [],
        status: 'approved'
      }
    ])

    expect(snapshot.entities).toEqual([
      {
        id: 'entity-hero',
        type: 'character',
        name: '林昼',
        aliases: ['影子少年', '昼'],
        summary: '失忆少年，能听见影子说话。',
        status: 'active'
      },
      {
        id: 'entity-loc',
        type: 'location',
        name: '沉星城',
        aliases: [],
        summary: '',
        status: 'active'
      }
    ])

    expect(snapshot.bibleEntries).toEqual([
      {
        id: 'bible-1',
        entityId: 'entity-hero',
        kind: 'trait',
        title: '',
        content: '能听见影子说话。',
        status: 'active'
      },
      {
        id: 'bible-2',
        entityId: null,
        kind: 'rule',
        title: '影子的规则',
        content: '影子在暗处才能开口。',
        status: 'superseded'
      }
    ])

    expect(snapshot.anchors).toEqual([
      {
        id: 'anchor-1',
        title: '雨夜初遇',
        description: '',
        type: 'event',
        hardness: 'must',
        status: 'achieved',
        approvedAt: LATER_TIME
      },
      {
        id: 'anchor-2',
        title: '影子身份揭晓',
        description: '林昼得知影子是自己失去的记忆。',
        type: 'ending',
        hardness: 'should',
        status: 'planned',
        approvedAt: null
      }
    ])

    expect(snapshot.chapters).toEqual([
      {
        id: 'chapter-1',
        order: 1,
        title: '第一章 雨夜',
        volumeId: 'volume-1',
        volumeTitle: '第一卷 启程',
        wordCount: 42,
        summary: '第一章摘要：雨夜相遇。',
        content: '  雨夜降临。\n\n影子开口了。  \n'
      },
      {
        id: 'chapter-2',
        order: 2,
        title: '第二章 无光之城',
        volumeId: 'volume-2',
        volumeTitle: '第二卷 归途',
        wordCount: 100,
        summary: '第二章摘要：踏入无光之城。',
        content: '第二章正文。'
      },
      {
        id: 'chapter-4',
        order: 4,
        title: '第四章 星落',
        volumeId: null,
        volumeTitle: null,
        wordCount: 30,
        summary: null,
        content: '第四章正文。'
      }
    ])

    expect(snapshot.facts).toEqual([
      {
        id: 'fact-active-2',
        subjectId: 'entity-hero',
        predicate: 'located_at',
        objectId: 'entity-loc',
        value: null,
        truthStatus: 'claim',
        narrativeMode: 'dream',
        validFromTick: null,
        validToTick: 10,
        assertedInChapterId: 'chapter-1',
        revealedInOrder: 1,
        sourceQuote: null
      },
      {
        id: 'fact-active-3',
        subjectId: null,
        predicate: 'relation',
        objectId: null,
        value: '{"raw":1}',
        truthStatus: 'unknown',
        narrativeMode: 'reality',
        validFromTick: null,
        validToTick: null,
        assertedInChapterId: null,
        revealedInOrder: 1,
        sourceQuote: '众所周知。'
      },
      {
        id: 'fact-active-1',
        subjectId: 'entity-hero',
        predicate: 'has_ability',
        objectId: null,
        value: '影语',
        truthStatus: 'true',
        narrativeMode: 'reality',
        validFromTick: 1,
        validToTick: null,
        assertedInChapterId: 'chapter-1',
        revealedInOrder: 2,
        sourceQuote: '他听见影子低语。'
      }
    ])

    expect(snapshot.foreshadows).toEqual([
      {
        id: 'f-open-2',
        title: '沉星城的钟声',
        description: null,
        status: 'open',
        plantedChapterId: 'chapter-2',
        resolvedChapterId: null,
        dueByChapterId: 'chapter-4',
        setupQuote: '远处传来钟声。',
        payoffQuote: null
      },
      {
        id: 'f-open-1',
        title: '无光之城的守光会',
        description: '守光会掌握着影子的秘密。',
        status: 'abandoned',
        plantedChapterId: 'chapter-2',
        resolvedChapterId: null,
        dueByChapterId: null,
        setupQuote: null,
        payoffQuote: null
      },
      {
        id: 'f-resolved',
        title: '影子的真名',
        description: '影子最终说出真名。',
        status: 'resolved',
        plantedChapterId: 'chapter-1',
        resolvedChapterId: 'chapter-2',
        dueByChapterId: 'chapter-2',
        setupQuote: '影子开口了。',
        payoffQuote: '他叫林昼。'
      }
    ])

    expect(snapshot.summaries).toEqual([
      {
        chapterId: 'chapter-1',
        order: 1,
        title: '第一章 雨夜',
        content: '第一章摘要：雨夜相遇。',
        version: 2
      },
      {
        chapterId: 'chapter-2',
        order: 2,
        title: '第二章 无光之城',
        content: '第二章摘要：踏入无光之城。',
        version: 1
      }
    ])
  })

  it('returns null project fields and empty collections for a bare project', () => {
    const fixture = createFixture()
    insertProject(fixture.sqlite, {
      id: 'bare-project',
      title: '空白项目',
      genre: null,
      premise: null,
      targetLength: null
    })

    expect(fixture.repo.collectSnapshot()).toEqual({
      project: {
        id: 'bare-project',
        title: '空白项目',
        genre: null,
        premise: null,
        targetLength: null
      },
      volumes: [],
      planItems: [],
      entities: [],
      bibleEntries: [],
      anchors: [],
      chapters: [],
      facts: [],
      foreshadows: [],
      summaries: []
    })
  })

  it('throws NOT_FOUND when the project row is missing', () => {
    const fixture = createFixture()

    let error: unknown
    try {
      fixture.repo.collectSnapshot()
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(AppError)
    expect(error).toMatchObject({ code: 'NOT_FOUND', message: '项目不存在' })
  })

  it('throws INTERNAL when a canon chapter has no canon revision pointer', () => {
    const fixture = createFixture()
    insertProject(fixture.sqlite)
    insertPlanItem(fixture.sqlite, {
      id: 'chapter-1',
      order: 1,
      title: '第一章 雨夜',
      status: 'approved'
    })
    insertChapter(fixture.sqlite, {
      id: 'chapter-1',
      order: 1,
      title: '第一章 雨夜',
      status: 'canon',
      canonRevisionId: null
    })

    let error: unknown
    try {
      fixture.repo.collectSnapshot()
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(AppError)
    expect(error).toMatchObject({ code: 'INTERNAL', message: '定稿章节缺少定稿正文' })
  })

  it('throws INTERNAL when a canon chapter points at a missing revision', () => {
    const fixture = createFixture()
    insertProject(fixture.sqlite)
    insertPlanItem(fixture.sqlite, {
      id: 'chapter-1',
      order: 1,
      title: '第一章 雨夜',
      status: 'approved'
    })
    insertChapter(fixture.sqlite, {
      id: 'chapter-1',
      order: 1,
      title: '第一章 雨夜',
      status: 'canon',
      canonRevisionId: 'missing-revision'
    })

    let error: unknown
    try {
      fixture.repo.collectSnapshot()
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(AppError)
    expect(error).toMatchObject({ code: 'INTERNAL', message: '定稿章节缺少定稿正文' })
  })
})
