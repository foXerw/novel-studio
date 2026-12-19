import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  ChapterContextPreviewSchema,
  ChapterListItemSchema,
  ChapterRevisionViewSchema,
  ChapterViewSchema,
  countCharacters,
  newId,
  nowIso,
  type BlueprintDraft,
  type ChapterTime,
  type ChapterView,
  type ExtractedEvent,
  type ExtractedFact,
  type ExtractedForeshadow,
  type ExtractedKnowledge,
  type ExtractionCandidate,
  type FactPredicate,
  type L0Issue,
  type StoryContract
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { ChapterContextService } from '../services/chapterContext'
import { BlueprintRepository } from './blueprintRepository'
import { ChapterRepository } from './chapterRepository'
import { ConsistencyRepository } from './consistencyRepository'
import { insertChangeSetInTx } from './impactRepository'

const storyContract: StoryContract = {
  genre: '奇幻',
  tone: '温暖而神秘',
  themes: ['成长', '身份认同'],
  audience: '青少年与成年奇幻读者',
  endingDirection: '少年接受光影共存，选择守护两个世界'
}

/**
 * Two-volume/three-chapter plan used by every materialization test. The plan
 * repository assigns root plan-item orders 0/1 and chapter orders 0/1 within
 * each parent, so materialized chapter order must be volume order then
 * plan-item order: 雨夜, 无光之城, 守光会.
 */
function makeDraft(): BlueprintDraft {
  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: { ...storyContract, themes: [...storyContract.themes] },
    // Entities are reference targets for extracted facts/events/knowledge; the
    // chapter fixtures only use their ids.
    entities: [
      {
        key: 'hero',
        type: 'character',
        name: '林昼',
        aliases: ['影子少年'],
        summary: '能听见影子说话的失忆少年'
      },
      {
        key: 'city',
        type: 'location',
        name: '无光之城',
        aliases: [],
        summary: '被抹去的王国残影'
      },
      {
        key: 'key',
        type: 'item',
        name: '青铜钥匙',
        aliases: [],
        summary: '开启无光之城的钥匙'
      }
    ],
    bibleEntries: [],
    anchors: [
      {
        title: '雨夜初遇',
        description: '少年第一次听见影子说话',
        type: 'event',
        hardness: 'must'
      }
    ],
    plan: [
      {
        key: 'v1',
        level: 'volume',
        title: '第一卷 雨夜启程',
        summary: '少年发现自己能与影子对话。',
        beats: [],
        children: [
          {
            key: 'v1c1',
            level: 'chapter',
            title: '第一章 雨夜',
            summary: '少年第一次听见影子说话。',
            beats: ['雨夜相遇', '影子开口'],
            children: []
          },
          {
            key: 'v1c2',
            level: 'chapter',
            title: '第二章 无光之城',
            summary: '少年跟随影子进入被抹去的城市。',
            beats: ['踏入城门'],
            children: []
          }
        ]
      },
      {
        key: 'v2',
        level: 'volume',
        title: '第二卷 守光会',
        summary: '守光会的阴影浮出水面。',
        beats: [],
        children: [
          {
            key: 'v2c1',
            level: 'chapter',
            title: '第三章 守光会',
            summary: '少年直面守光会的秘密。',
            beats: ['会面', '真相'],
            children: []
          }
        ]
      }
    ]
  }
}

interface ChapterFixture {
  dir: string
  sqlite: SqliteDatabase
  chapters: ChapterRepository
  blueprint: BlueprintRepository
  projectId: string
  /** Current `project.ledger_version`. */
  projectLedgerVersion(): number
}

/**
 * Creates a project database plus an approved two-volume/three-chapter plan.
 * Approval flows through `BlueprintRepository` so the fixture exercises the
 * same `plan_items.status` state the real app produces.
 */
function createChapterFixture(
  options: { planStatus?: 'approved' | 'proposed' } = {}
): ChapterFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-chapter-repo-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)

  const projectId = newId()
  const now = nowIso()
  sqlite
    .prepare<[string, string, string, string]>(
      'INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
    )
    .run(projectId, '测试项目', now, now)

  const blueprint = new BlueprintRepository(sqlite)
  const blueprintView = blueprint.saveDraft(makeDraft())
  if (options.planStatus !== 'proposed') {
    for (const anchor of blueprintView.anchors.filter((item) => item.hardness === 'must')) {
      blueprint.approveAnchor(anchor.id)
    }
    blueprint.approve()
  }

  return {
    dir,
    sqlite,
    chapters: new ChapterRepository(sqlite),
    blueprint,
    projectId,
    projectLedgerVersion(): number {
      return (
        sqlite
          .prepare<[], { ledger_version: number }>('SELECT ledger_version FROM project')
          .get()?.ledger_version ?? 0
      )
    }
  }
}

function dispose(fixture: ChapterFixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

/** Materialized chapter fixture: the starting state for every draft-flow test. */
function createMaterializedFixture(): ChapterFixture {
  const fixture = createChapterFixture()
  fixture.chapters.materializeFromPlan()
  return fixture
}

const draftMeta = {
  model: 'm',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

interface RawAuditRow {
  entity_type: string
  entity_id: string | null
  action: string
  actor: string
  before_json: string | null
  after_json: string | null
  model: string | null
  prompt_version_id: string | null
  reason: string | null
  created_at: string
}

function readAuditRows(sqlite: SqliteDatabase): RawAuditRow[] {
  return sqlite
    .prepare<[], RawAuditRow>(
      `SELECT entity_type, entity_id, action, actor, before_json, after_json, model,
              prompt_version_id, reason, created_at
       FROM audit_log ORDER BY rowid`
    )
    .all()
}

/** Id of an approved blueprint entity, by its unique name. */
function entityIdByName(sqlite: SqliteDatabase, name: string): string {
  const row = sqlite
    .prepare<[string], { id: string }>('SELECT id FROM entities WHERE name = ?')
    .get(name)
  if (row === undefined) {
    throw new Error(`测试蓝图缺少实体：${name}`)
  }
  return row.id
}

const DEFAULT_CHAPTER_TIME: ChapterTime = { label: '雨夜', startTick: 10, endTick: 12 }

interface CandidateEntityIds {
  hero: string
  city: string
  key: string
}

function candidateEntityIds(fixture: ChapterFixture): CandidateEntityIds {
  return {
    hero: entityIdByName(fixture.sqlite, '林昼'),
    city: entityIdByName(fixture.sqlite, '无光之城'),
    key: entityIdByName(fixture.sqlite, '青铜钥匙')
  }
}

/** One high-confidence candidate of every kind plus one low-confidence fact. */
function mixedConfidenceCandidates(ids: CandidateEntityIds): ExtractionCandidate[] {
  return [
    {
      kind: 'fact',
      data: {
        subjectId: ids.hero,
        predicate: 'has_ability',
        objectId: null,
        value: '听见影子说话',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '雨落在城墙上',
        confidence: 0.92
      }
    },
    {
      kind: 'fact',
      data: {
        subjectId: ids.hero,
        predicate: 'owns',
        objectId: ids.key,
        value: null,
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '钟声的结尾',
        confidence: 0.5
      }
    },
    {
      kind: 'event',
      data: {
        title: '雨夜低语',
        description: '林昼在雨夜听见影子说话。',
        participantIds: [ids.hero],
        locationId: ids.city,
        storyTick: 10,
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '钟声的结尾',
        confidence: 0.9
      }
    },
    {
      kind: 'knowledge',
      data: {
        characterId: ids.hero,
        targetType: 'entity',
        targetId: ids.city,
        propositionText: null,
        learnedAtTick: 10,
        status: 'knows',
        quote: '雨落在城墙上',
        confidence: 0.85
      }
    },
    {
      kind: 'foreshadow',
      data: {
        action: 'plant',
        title: '青铜钥匙的秘密',
        description: '钥匙会开启无光之城。',
        relatedEntityIds: [ids.hero, ids.key],
        dueByChapterOrder: 2,
        quote: '钟声的结尾',
        confidence: 0.8
      }
    }
  ]
}

function makeL0Issue(overrides: Partial<L0Issue> & Pick<L0Issue, 'severity'>): L0Issue {
  return {
    severity: overrides.severity,
    category: overrides.category ?? 'consistency',
    title: overrides.title ?? '测试冲突',
    description: overrides.description ?? '测试冲突描述。',
    suggestion: overrides.suggestion ?? '修改正文。',
    anchorQuote: overrides.anchorQuote ?? null,
    dedupKey: overrides.dedupKey ?? 'l0:test',
    targetType: overrides.targetType ?? 'chapter',
    targetId: overrides.targetId ?? null
  }
}

interface ReadyAnalysisOptions {
  candidates?: readonly ExtractionCandidate[]
  issues?: readonly L0Issue[]
  chapterTime?: ChapterTime
}

/**
 * Runs the real analysis persistence path for a draft revision: `running`, a
 * started extraction run, then one atomic `completeAnalysis` that stores the
 * candidates/L0 issues, completes the run with stats, and marks it `ready`.
 */
function makeAnalysisReady(
  sqlite: SqliteDatabase,
  chapterId: string,
  revisionId: string,
  options: ReadyAnalysisOptions = {}
): void {
  const consistency = new ConsistencyRepository(sqlite)
  const candidates = [...(options.candidates ?? [])]
  const issues = [...(options.issues ?? [])]
  const chapterTime = options.chapterTime ?? DEFAULT_CHAPTER_TIME
  const revision = sqlite
    .prepare<[string], { content_text: string }>(
      'SELECT content_text FROM chapter_revisions WHERE id = ?'
    )
    .get(revisionId)
  if (revision === undefined) {
    throw new Error('测试版本不存在')
  }

  consistency.setAnalysisStatus(chapterId, revisionId, 'running')
  const runId = consistency.startExtractionRun({
    chapterId,
    revisionId,
    model: 'analysis-model',
    promptVersionId: 'chapter.extract.v1'
  })
  consistency.completeAnalysis({
    runId,
    chapterId,
    revisionId,
    expectedContent: revision.content_text,
    candidates,
    issues,
    stats: {
      chapterTime,
      total: candidates.length,
      pending: candidates.length,
      accepted: 0,
      rejected: 0
    }
  })
}

interface DraftFixtureOptions extends ReadyAnalysisOptions {
  /** Skip the ready analysis; the revision stays `none`. Defaults to true. */
  analyze?: boolean
}

interface DraftFixture extends ChapterFixture {
  chapterId: string
  revisionId: string
  /** Current `project.ledger_version`. */
  projectLedgerVersion(): number
  /** Raw `audit_log` rows, keeping their snake_case column names. */
  auditRows(): RawAuditRow[]
  /**
   * Builds the invalid state the real API cannot produce — a draft revision
   * with no matching staged summary — then attempts to commit it.
   */
  commitWithoutSummary(): void
}

/**
 * Materialized fixture with one AI draft on the first chapter. The draft is
 * analyzed and `ready` by default because Canon commit requires it; tests that
 * exercise the gate pass `analyze: false`.
 */
function createDraftFixture(options: DraftFixtureOptions = {}): DraftFixture {
  const fixture = createMaterializedFixture()
  const chapterId = fixture.chapters.list()[0]!.id
  const draft = fixture.chapters.createDraft(
    chapterId,
    { content: '雨落在城墙上，钟声的结尾。', summary: '第一章摘要。' },
    draftMeta
  )
  const revisionId = draft.revision!.id
  if (options.analyze !== false) {
    makeAnalysisReady(fixture.sqlite, chapterId, revisionId, options)
  }

  return {
    ...fixture,
    chapterId,
    revisionId,
    projectLedgerVersion(): number {
      return (
        fixture.sqlite
          .prepare<[], { ledger_version: number }>('SELECT ledger_version FROM project')
          .get()?.ledger_version ?? 0
      )
    },
    auditRows(): RawAuditRow[] {
      return readAuditRows(fixture.sqlite)
    },
    commitWithoutSummary(): void {
      fixture.sqlite
        .prepare<[string]>(
          "UPDATE summaries SET status = 'superseded' WHERE scope = 'chapter' AND target_id = ? AND level = 1 AND status = 'draft'"
        )
        .run(chapterId)
      fixture.chapters.commit(chapterId, revisionId)
    }
  }
}

interface CanonFixture extends ChapterFixture {
  chapterId: string
  canonRevisionId: string
  summaryId: string
  canonContent: string
  canonSummary: string
}

/** Materialized fixture whose first chapter has been committed to canon. */
function createCanonFixture(): CanonFixture {
  const fixture = createMaterializedFixture()
  const chapterId = fixture.chapters.list()[0]!.id
  const canonContent = '雨落在城墙上，钟声的结尾。'
  const canonSummary = '第一章定稿摘要。'
  const draft = fixture.chapters.createDraft(
    chapterId,
    { content: canonContent, summary: canonSummary },
    draftMeta
  )
  makeAnalysisReady(fixture.sqlite, chapterId, draft.revision!.id)
  const committed = fixture.chapters.commit(chapterId, draft.revision!.id)
  return {
    ...fixture,
    chapterId,
    canonRevisionId: committed.revision!.id,
    summaryId: committed.chapter.summaryId!,
    canonContent,
    canonSummary
  }
}

interface CanonWithLeftoverFixture extends CanonFixture {
  leftoverRevisionId: string
}

/**
 * Canon fixture with a historical draft revision older than the canon revision
 * (the state left by committing the newer of multiple drafts).
 */
function createCanonWithLeftoverDraftFixture(): CanonWithLeftoverFixture {
  const fixture = createMaterializedFixture()
  const chapterId = fixture.chapters.list()[0]!.id
  const leftover = fixture.chapters.createDraft(
    chapterId,
    { content: '废弃旧草稿正文。', summary: '废弃旧草稿摘要。' },
    draftMeta
  )
  const canonContent = '雨落在城墙上，钟声的结尾。'
  const canonSummary = '第一章定稿摘要。'
  const draft = fixture.chapters.createDraft(
    chapterId,
    { content: canonContent, summary: canonSummary },
    draftMeta
  )
  makeAnalysisReady(fixture.sqlite, chapterId, draft.revision!.id)
  const committed = fixture.chapters.commit(chapterId, draft.revision!.id)
  return {
    ...fixture,
    chapterId,
    canonRevisionId: committed.revision!.id,
    summaryId: committed.chapter.summaryId!,
    canonContent,
    canonSummary,
    leftoverRevisionId: leftover.revision!.id
  }
}

function captureAppError(action: () => unknown): AppError {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    return error as AppError
  }
  throw new Error('预期抛出 AppError，但没有抛出')
}

interface RawChapterRow {
  id: string
  title: string
  sort_order: number
  volume_id: string | null
  status: string
  consistency_status: string
  verified_ledger_version: number | null
  word_count: number
}

function readChapterRows(sqlite: SqliteDatabase): RawChapterRow[] {
  return sqlite
    .prepare<[], RawChapterRow>(
      'SELECT id, title, "order" AS sort_order, volume_id, status, consistency_status, verified_ledger_version, word_count FROM chapters ORDER BY "order"'
    )
    .all()
}

function countTableRows(sqlite: SqliteDatabase, table: string): number {
  return (
    sqlite.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count ??
    0
  )
}

interface RawRevisionRow {
  id: string
  revision_no: number
  parent_revision_id: string | null
  root_revision_id: string | null
  content_text: string
  format: string
  source: string
  model: string | null
  prompt_version_id: string | null
  context_json: string | null
  status: string
  word_count: number
  diff_summary: string | null
  analysis_status: string
  analysis_error: string | null
  approved_at: string | null
  created_at: string
}

function readChapterRevisionRows(
  sqlite: SqliteDatabase,
  chapterId: string
): RawRevisionRow[] {
  return sqlite
    .prepare<[string], RawRevisionRow>(
      `SELECT id, revision_no, parent_revision_id, root_revision_id, content_text, format,
              source, model, prompt_version_id, context_json, status, word_count, diff_summary,
              analysis_status, analysis_error, approved_at, created_at
       FROM chapter_revisions WHERE chapter_id = ? ORDER BY revision_no`
    )
    .all(chapterId)
}

interface RawSummaryRow {
  id: string
  status: string
  content: string
  version: number
  source_revision_ids_json: string | null
  model: string | null
  created_at: string
  updated_at: string
}

function readChapterSummaryRows(sqlite: SqliteDatabase, chapterId: string): RawSummaryRow[] {
  return sqlite
    .prepare<[string], RawSummaryRow>(
      `SELECT id, status, content, version, source_revision_ids_json, model, created_at, updated_at
       FROM summaries WHERE scope = 'chapter' AND target_id = ? AND level = 1 ORDER BY rowid`
    )
    .all(chapterId)
}

const REVISION_TEST_CONTENT = '雨落在城墙上，钟声的结尾。'

function makeFactCandidate(
  subjectId: string,
  predicate: FactPredicate,
  overrides: Partial<Omit<ExtractedFact, 'subjectId' | 'predicate'>> = {}
): ExtractionCandidate {
  return {
    kind: 'fact',
    data: {
      subjectId,
      predicate,
      objectId: null,
      value: null,
      validFromTick: null,
      validToTick: null,
      timePrecision: 'unknown',
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '雨落在城墙上',
      confidence: 0.92,
      ...overrides
    }
  }
}

function makeEventCandidate(overrides: Partial<ExtractedEvent> = {}): ExtractionCandidate {
  return {
    kind: 'event',
    data: {
      title: '事件',
      description: '事件描述。',
      participantIds: [],
      locationId: null,
      storyTick: 10,
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '雨落在城墙上',
      confidence: 0.9,
      ...overrides
    }
  }
}

function makeKnowledgeCandidate(
  characterId: string,
  overrides: Partial<Omit<ExtractedKnowledge, 'characterId'>> = {}
): ExtractionCandidate {
  return {
    kind: 'knowledge',
    data: {
      characterId,
      targetType: 'entity',
      targetId: null,
      propositionText: null,
      learnedAtTick: 10,
      status: 'knows',
      quote: '钟声的结尾',
      confidence: 0.85,
      ...overrides
    }
  }
}

function makeForeshadowCandidate(
  action: ExtractedForeshadow['action'],
  title: string,
  overrides: Partial<Omit<ExtractedForeshadow, 'action' | 'title'>> = {}
): ExtractionCandidate {
  return {
    kind: 'foreshadow',
    data: {
      action,
      title,
      description: '伏笔描述。',
      relatedEntityIds: [],
      dueByChapterOrder: null,
      quote: '钟声的结尾',
      confidence: 0.9,
      ...overrides
    }
  }
}

function commitFirstDraft(
  fixture: ChapterFixture,
  chapterId: string,
  candidates: readonly ExtractionCandidate[] = [],
  chapterTime: ChapterTime = DEFAULT_CHAPTER_TIME
): { revisionId: string; view: ChapterView } {
  const draft = fixture.chapters.createDraft(
    chapterId,
    { content: REVISION_TEST_CONTENT, summary: '提交摘要。' },
    draftMeta
  )
  const revisionId = draft.revision!.id
  makeAnalysisReady(fixture.sqlite, chapterId, revisionId, { candidates, chapterTime })
  const view = fixture.chapters.commit(chapterId, revisionId)
  return { revisionId, view }
}

function startAnalyzedRevision(
  fixture: ChapterFixture,
  chapterId: string,
  candidates: readonly ExtractionCandidate[] = [],
  chapterTime: ChapterTime = DEFAULT_CHAPTER_TIME
): string {
  const started = fixture.chapters.startRevision(chapterId)
  const revisionId = started.revision!.id
  makeAnalysisReady(fixture.sqlite, chapterId, revisionId, { candidates, chapterTime })
  return revisionId
}

const ROLLBACK_V1_CONTENT = '第一版正文：雨落。\n\n  空格与“引号”……'
const ROLLBACK_V1_SUMMARY = '第一版摘要。'
const ROLLBACK_V2_CONTENT = '第二版正文：钟声。\n\n  另一个版本……'
const ROLLBACK_V2_SUMMARY = '第二版摘要。'

interface RevisionHistoryFixture extends ChapterFixture {
  chapterId: string
  v1RevisionId: string
  v2RevisionId: string
  v1SummaryId: string
  v2SummaryId: string
  v1Content: string
  v1Summary: string
  v2Content: string
  v2Summary: string
}

/**
 * Materialized fixture whose first chapter has canon revision 2 with revision 1
 * superseded, each with its own summary content, so rollback can prove that
 * the historical summary is chosen over the active one.
 */
function createRevisionHistoryFixture(): RevisionHistoryFixture {
  const fixture = createMaterializedFixture()
  const chapterId = fixture.chapters.list()[0]!.id
  const first = fixture.chapters.createDraft(
    chapterId,
    { content: ROLLBACK_V1_CONTENT, summary: ROLLBACK_V1_SUMMARY },
    draftMeta
  )
  makeAnalysisReady(fixture.sqlite, chapterId, first.revision!.id)
  const firstCommit = fixture.chapters.commit(chapterId, first.revision!.id)

  const second = fixture.chapters.beginRevision(
    chapterId,
    { content: ROLLBACK_V2_CONTENT, summary: ROLLBACK_V2_SUMMARY },
    draftMeta
  )
  makeAnalysisReady(fixture.sqlite, chapterId, second.revision!.id)
  const secondCommit = fixture.chapters.commit(chapterId, second.revision!.id)

  return {
    ...fixture,
    chapterId,
    v1RevisionId: first.revision!.id,
    v2RevisionId: second.revision!.id,
    v1SummaryId: firstCommit.chapter.summaryId!,
    v2SummaryId: secondCommit.chapter.summaryId!,
    v1Content: ROLLBACK_V1_CONTENT,
    v1Summary: ROLLBACK_V1_SUMMARY,
    v2Content: ROLLBACK_V2_CONTENT,
    v2Summary: ROLLBACK_V2_SUMMARY
  }
}

interface SeedSummaryRow {
  id: string
  chapterId: string
  content: string
  sourceRevisionIds: string[]
  version: number
  status: 'draft' | 'superseded'
  model?: string | null
  createdAt: string
  updatedAt?: string
}

/** Inserts a chapter L1 summary row directly to model historical/stale state. */
function seedChapterSummary(sqlite: SqliteDatabase, row: SeedSummaryRow): void {
  sqlite
    .prepare<[string, string, string, string, number, string, string | null, string, string]>(
      `INSERT INTO summaries (
         id, scope, target_id, level, content, source_revision_ids_json, version, status,
         model, created_at, updated_at
       ) VALUES (?, 'chapter', ?, 1, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      row.id,
      row.chapterId,
      row.content,
      JSON.stringify(row.sourceRevisionIds),
      row.version,
      row.status,
      row.model ?? null,
      row.createdAt,
      row.updatedAt ?? row.createdAt
    )
}

interface RawChapterRollbackState {
  id: string
  status: string
  canon_revision_id: string | null
  summary_id: string | null
  word_count: number
  consistency_status: string
  stale_since: string | null
  verified_ledger_version: number | null
}

function readChapterRollbackStates(sqlite: SqliteDatabase): RawChapterRollbackState[] {
  return sqlite
    .prepare<[], RawChapterRollbackState>(
      `SELECT id, status, canon_revision_id, summary_id, word_count, consistency_status,
              stale_since, verified_ledger_version
       FROM chapters ORDER BY "order"`
    )
    .all()
}

interface RollbackDbSnapshot {
  revisionCount: number
  summaryCount: number
  auditCount: number
  chapterStates: RawChapterRollbackState[]
  revisions: RawRevisionRow[]
  summaries: RawSummaryRow[]
}

function snapshotRollbackDb(
  fixture: ChapterFixture,
  chapterId: string
): RollbackDbSnapshot {
  return {
    revisionCount: countTableRows(fixture.sqlite, 'chapter_revisions'),
    summaryCount: countTableRows(fixture.sqlite, 'summaries'),
    auditCount: countTableRows(fixture.sqlite, 'audit_log'),
    chapterStates: readChapterRollbackStates(fixture.sqlite),
    revisions: readChapterRevisionRows(fixture.sqlite, chapterId),
    summaries: readChapterSummaryRows(fixture.sqlite, chapterId)
  }
}

interface DependencyFixture extends ChapterFixture {
  chapterOneId: string
  chapterTwoId: string
  chapterThreeId: string
  chapterOneCanonRevisionId: string
  chapterTwoCanonRevisionId: string
  hasAbilityFactId: string
  usesAbilityFactId: string
}

/**
 * Materialized fixture where chapter 1 has an active `has_ability` fact and
 * chapter 2 has a dependent active `uses_ability` fact (plus the rule edge).
 */
function createDependencyFixture(abilityValue = '灵视'): DependencyFixture {
  const fixture = createMaterializedFixture()
  const [first, second, third] = fixture.chapters.list()
  const hero = entityIdByName(fixture.sqlite, '林昼')
  const firstCommit = commitFirstDraft(fixture, first!.id, [
    makeFactCandidate(hero, 'has_ability', { value: abilityValue })
  ])
  const secondCommit = commitFirstDraft(fixture, second!.id, [
    makeFactCandidate(hero, 'uses_ability', { value: abilityValue })
  ])
  const hasAbilityFactId = fixture.sqlite
    .prepare<[string], { id: string }>(
      `SELECT id FROM facts
       WHERE asserted_in_chapter_id = ? AND predicate = 'has_ability' AND status = 'active'`
    )
    .get(first!.id)?.id
  const usesAbilityFactId = fixture.sqlite
    .prepare<[string], { id: string }>(
      `SELECT id FROM facts
       WHERE asserted_in_chapter_id = ? AND predicate = 'uses_ability' AND status = 'active'`
    )
    .get(second!.id)?.id
  if (hasAbilityFactId === undefined || usesAbilityFactId === undefined) {
    throw new Error('测试依赖夹具缺少事实')
  }
  return {
    ...fixture,
    chapterOneId: first!.id,
    chapterTwoId: second!.id,
    chapterThreeId: third!.id,
    chapterOneCanonRevisionId: firstCommit.revisionId,
    chapterTwoCanonRevisionId: secondCommit.revisionId,
    hasAbilityFactId,
    usesAbilityFactId
  }
}

interface RawFactRow {
  id: string
  subject_id: string | null
  predicate: string
  object_id: string | null
  value_json: string | null
  valid_from_tick: number | null
  valid_to_tick: number | null
  time_precision: string
  revealed_in_chapter_id: string | null
  revealed_in_order: number | null
  asserted_in_chapter_id: string | null
  source_revision_id: string | null
  source_quote: string | null
  narrative_mode: string
  truth_status: string
  confidence: number
  status: string
  superseded_by_id: string | null
  created_at: string
  updated_at: string
}

function readFactRows(sqlite: SqliteDatabase): RawFactRow[] {
  return sqlite.prepare<[], RawFactRow>('SELECT * FROM facts ORDER BY rowid').all()
}

interface RawForeshadowRow {
  id: string
  title: string
  description: string | null
  planted_chapter_id: string | null
  due_by_chapter_id: string | null
  resolved_chapter_id: string | null
  status: string
  importance: string
  related_entity_ids_json: string | null
  setup_quote: string | null
  payoff_quote: string | null
  updated_at: string
}

function readForeshadowRows(sqlite: SqliteDatabase): RawForeshadowRow[] {
  return sqlite.prepare<[], RawForeshadowRow>('SELECT * FROM foreshadows ORDER BY rowid').all()
}

interface RawDependencyRow {
  id: string
  from_fact_id: string
  to_fact_id: string
  relation: string
  confidence: number
  source: string
  status: string
  created_at: string
}

function readDependencyRows(sqlite: SqliteDatabase): RawDependencyRow[] {
  return sqlite
    .prepare<[], RawDependencyRow>('SELECT * FROM fact_dependencies ORDER BY rowid')
    .all()
}

interface RawChangeSetRow {
  id: string
  scope: string
  target_id: string
  base_revision_id: string | null
  new_revision_id: string | null
  status: string
  summary: string | null
  created_at: string
  applied_at: string | null
}

function readChangeSetRows(sqlite: SqliteDatabase): RawChangeSetRow[] {
  return sqlite.prepare<[], RawChangeSetRow>('SELECT * FROM change_sets ORDER BY rowid').all()
}

interface RawImpactItemRow {
  id: string
  change_set_id: string
  target_type: string
  target_id: string
  severity: string
  reason: string
  suggested_fix: string | null
  auto_fixable: number
  status: string
  resolution_reason: string | null
  resolved_at: string | null
  created_at: string
  updated_at: string
}

function readImpactItemRows(sqlite: SqliteDatabase): RawImpactItemRow[] {
  return sqlite.prepare<[], RawImpactItemRow>('SELECT * FROM impact_items ORDER BY rowid').all()
}

interface RawImpactEvidenceRow {
  impact_item_id: string
  evidence_type: string
  evidence_id: string | null
  quote: string | null
}

function readImpactEvidenceRows(sqlite: SqliteDatabase): RawImpactEvidenceRow[] {
  return sqlite
    .prepare<[], RawImpactEvidenceRow>(
      'SELECT impact_item_id, evidence_type, evidence_id, quote FROM impact_evidence ORDER BY rowid'
    )
    .all()
}

interface RawChapterConsistencyRow {
  id: string
  status: string
  canon_revision_id: string | null
  consistency_status: string
  stale_since: string | null
  verified_ledger_version: number | null
  updated_at: string
}

function readChapterConsistencyRows(sqlite: SqliteDatabase): RawChapterConsistencyRow[] {
  return sqlite
    .prepare<[], RawChapterConsistencyRow>(
      `SELECT id, status, canon_revision_id, consistency_status, stale_since,
              verified_ledger_version, updated_at
       FROM chapters ORDER BY "order"`
    )
    .all()
}

interface RawCandidateRow {
  id: string
  revision_id: string
  kind: string
  status: string
  resolved_at: string | null
}

function readCandidateRows(sqlite: SqliteDatabase): RawCandidateRow[] {
  return sqlite
    .prepare<[], RawCandidateRow>(
      'SELECT id, revision_id, kind, status, resolved_at FROM fact_candidates ORDER BY rowid'
    )
    .all()
}

describe('ChapterRepository.materializeFromPlan', () => {
  it('materializes approved volume/chapter plan items once with dense order', () => {
    const fixture = createChapterFixture()
    try {
      expect(fixture.chapters.materializeFromPlan()).toBe(5) // 2 volumes + 3 chapters
      expect(fixture.chapters.list().map((chapter) => [chapter.order, chapter.title])).toEqual([
        [1, '第一章 雨夜'],
        [2, '第二章 无光之城'],
        [3, '第三章 守光会']
      ])
      expect(fixture.chapters.materializeFromPlan()).toBe(0)
      expect(fixture.chapters.list()).toHaveLength(3)

      const chapterRows = readChapterRows(fixture.sqlite)
      expect(chapterRows.map((row) => row.sort_order)).toEqual([1, 2, 3])
      expect(chapterRows.every((row) => row.status === 'planned')).toBe(true)
      expect(chapterRows.every((row) => row.consistency_status === 'ok')).toBe(true)
      expect(chapterRows.every((row) => row.verified_ledger_version === 0)).toBe(true)
      expect(chapterRows.every((row) => row.word_count === 0)).toBe(true)

      // Volume/chapter ids mirror approved plan-item ids; volume order uses the
      // plan item's order.
      const planRows = fixture.sqlite
        .prepare<[], { id: string; title: string; level: string; sort_order: number }>(
          'SELECT id, title, level, "order" AS sort_order FROM plan_items ORDER BY "order", rowid'
        )
        .all()
      const planIdByTitle = new Map(planRows.map((row) => [row.title, row.id]))
      const volumeRows = fixture.sqlite
        .prepare<[], { id: string; title: string; sort_order: number }>(
          'SELECT id, title, "order" AS sort_order FROM volumes ORDER BY "order"'
        )
        .all()
      expect(volumeRows.map((row) => row.id)).toEqual([
        planIdByTitle.get('第一卷 雨夜启程'),
        planIdByTitle.get('第二卷 守光会')
      ])
      expect(volumeRows.map((row) => row.sort_order)).toEqual([0, 1])
      expect(chapterRows.map((row) => row.id)).toEqual([
        planIdByTitle.get('第一章 雨夜'),
        planIdByTitle.get('第二章 无光之城'),
        planIdByTitle.get('第三章 守光会')
      ])
      expect(chapterRows[0]?.volume_id).toBe(planIdByTitle.get('第一卷 雨夜启程'))
      expect(chapterRows[1]?.volume_id).toBe(planIdByTitle.get('第一卷 雨夜启程'))
      expect(chapterRows[2]?.volume_id).toBe(planIdByTitle.get('第二卷 守光会'))

      for (const chapter of fixture.chapters.list()) {
        expect(ChapterListItemSchema.safeParse(chapter).success).toBe(true)
      }
    } finally {
      dispose(fixture)
    }
  })

  it('does not materialize proposed plan items', () => {
    const fixture = createChapterFixture({ planStatus: 'proposed' })
    try {
      expect(fixture.chapters.materializeFromPlan()).toBe(0)
      expect(fixture.chapters.list()).toEqual([])
      const countRows = (table: string): number =>
        fixture.sqlite.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()
          ?.count ?? 0
      expect(countRows('volumes')).toBe(0)
      expect(countRows('chapters')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('inserts a chapter with a null volume when its parent volume is not approved', () => {
    const fixture = createChapterFixture()
    try {
      const firstVolume = fixture.sqlite
        .prepare<[], { id: string }>(
          'SELECT id FROM plan_items WHERE level = \'volume\' ORDER BY "order" LIMIT 1'
        )
        .get()
      expect(firstVolume).toBeDefined()
      fixture.sqlite
        .prepare<[string]>("UPDATE plan_items SET status = 'proposed' WHERE id = ?")
        .run(firstVolume!.id)

      // One approved volume + all three approved chapters.
      expect(fixture.chapters.materializeFromPlan()).toBe(4)

      const rows = fixture.chapters.list()
      expect(rows).toHaveLength(3)
      expect(rows.find((chapter) => chapter.title === '第一章 雨夜')?.volumeId).toBeNull()
      expect(rows.find((chapter) => chapter.title === '第二章 无光之城')?.volumeId).toBeNull()
      const secondVolume = fixture.sqlite
        .prepare<[], { id: string }>(
          'SELECT id FROM plan_items WHERE level = \'volume\' ORDER BY "order" DESC LIMIT 1'
        )
        .get()
      expect(rows.find((chapter) => chapter.title === '第三章 守光会')?.volumeId).toBe(
        secondVolume?.id
      )
      expect(rows.map((chapter) => chapter.order)).toEqual([1, 2, 3])
    } finally {
      dispose(fixture)
    }
  })

  it('never updates existing chapters when the plan item changes', () => {
    const fixture = createChapterFixture()
    try {
      expect(fixture.chapters.materializeFromPlan()).toBe(5)
      fixture.sqlite
        .prepare<[string]>("UPDATE plan_items SET title = ? WHERE title = '第一章 雨夜'")
        .run('第一章 改名')

      expect(fixture.chapters.materializeFromPlan()).toBe(0)
      expect(fixture.chapters.list().map((chapter) => chapter.title)).toEqual([
        '第一章 雨夜',
        '第二章 无光之城',
        '第三章 守光会'
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.list/get', () => {
  it('returns plan beats and the volume title in one chapter view', () => {
    const fixture = createChapterFixture()
    try {
      fixture.chapters.materializeFromPlan()
      const first = fixture.chapters.list()[0]!
      const view = fixture.chapters.get(first.id)
      expect(view).toMatchObject({
        chapter: {
          title: '第一章 雨夜',
          volumeTitle: '第一卷 雨夜启程',
          status: 'planned',
          wordCount: 0
        },
        plan: {
          title: '第一章 雨夜',
          summary: '少年第一次听见影子说话。',
          beats: ['雨夜相遇', '影子开口']
        },
        revision: null,
        summary: null
      })
      expect(view.chapter.id).toBe(first.id)
      expect(view.chapter.order).toBe(1)
      expect(view.chapter.canonRevisionId).toBeNull()
      expect(view.chapter.consistencyStatus).toBe('ok')
      expect(view.chapter.verifiedLedgerVersion).toBe(0)
      expect(ChapterViewSchema.safeParse(view).success).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('throws NOT_FOUND for an unknown chapter', () => {
    const fixture = createChapterFixture()
    try {
      const error = captureAppError(() => fixture.chapters.get('missing'))
      expect(error.code).toBe('NOT_FOUND')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.createDraft', () => {
  it('creates a draft revision and a draft summary; later drafts supersede the old draft summary', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapter = fixture.chapters.list()[0]!
      const first = fixture.chapters.createDraft(
        chapter.id,
        { content: '雨落在城墙上。', summary: '守夜人发现钟声停了。' },
        draftMeta
      )
      expect(first.revision).toMatchObject({
        revisionNo: 1,
        status: 'draft',
        content: '雨落在城墙上。',
        source: 'ai',
        model: 'm',
        promptVersionId: 'chapter.generate.v1',
        wordCount: 7,
        analysisStatus: 'none',
        analysisError: null
      })
      expect(first.summary).toBe('守夜人发现钟声停了。')
      expect(first.chapter.status).toBe('drafting')
      expect(first.chapter.wordCount).toBe(7)
      // The plan title stays authoritative; creating a draft never renames it.
      expect(first.chapter.title).toBe('第一章 雨夜')
      expect(ChapterViewSchema.safeParse(first).success).toBe(true)

      const second = fixture.chapters.createDraft(
        chapter.id,
        { content: '第二稿。', summary: '第二稿摘要。' },
        draftMeta
      )
      expect(second.revision).toMatchObject({
        revisionNo: 2,
        parentRevisionId: first.revision!.id,
        rootRevisionId: first.revision!.id,
        content: '第二稿。'
      })
      expect(second.summary).toBe('第二稿摘要。')
      expect(second.chapter.wordCount).toBe(4)

      const summaries = fixture.sqlite
        .prepare<[], { status: string; content: string }>(
          "SELECT status, content FROM summaries WHERE scope = 'chapter' ORDER BY rowid"
        )
        .all()
      expect(summaries).toEqual([
        { status: 'superseded', content: '守夜人发现钟声停了。' },
        { status: 'draft', content: '第二稿摘要。' }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a draft created after the chapter was committed during the provider await', () => {
    const fixture = createDraftFixture()
    try {
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      const beforeLedger = fixture.projectLedgerVersion()
      const beforeAudit = fixture.auditRows()

      const error = captureAppError(() =>
        fixture.chapters.createDraft(
          fixture.chapterId,
          { content: '迟到的生成正文。', summary: '迟到的生成摘要。' },
          draftMeta
        )
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('已定稿章节不能重新生成')

      // The rejected write is atomic: canon, revisions, summaries, ledger, and
      // audit all stay exactly as the commit left them.
      const view = fixture.chapters.get(fixture.chapterId)
      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: fixture.revisionId,
        wordCount: 13
      })
      expect(view.revision).toMatchObject({ status: 'canon', content: '雨落在城墙上，钟声的结尾。' })
      expect(view.summary).toBe('第一章摘要。')
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger)
      expect(fixture.auditRows()).toEqual(beforeAudit)
      const revisionCount = fixture.sqlite
        .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM chapter_revisions')
        .get()?.count
      expect(revisionCount).toBe(1)
      const summaryRows = fixture.sqlite
        .prepare<[], { status: string }>('SELECT status FROM summaries ORDER BY rowid')
        .all()
      expect(summaryRows).toEqual([{ status: 'active' }])
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.updateDraft', () => {
  it('autosaves only draft revisions and rejects a canon revision', () => {
    const fixture = createDraftFixture()
    try {
      const view = fixture.chapters.updateDraft(
        fixture.chapterId,
        fixture.revisionId,
        '人工改过的正文。'
      )
      expect(view.revision?.content).toBe('人工改过的正文。')
      expect(view.revision?.wordCount).toBe(8)
      expect(view.chapter.wordCount).toBe(8)
      expect(view.summary).toBeNull()

      const missing = captureAppError(() =>
        fixture.chapters.updateDraft(fixture.chapterId, 'missing', 'x')
      )
      expect(missing.code).toBe('NOT_FOUND')

      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId)
      expect(() => fixture.chapters.commit(fixture.chapterId, fixture.revisionId)).toThrow('缺少本章摘要')
      fixture.sqlite.prepare("UPDATE summaries SET content = '新摘要' WHERE status = 'draft'").run()
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      expect(() =>
        fixture.chapters.updateDraft(fixture.chapterId, fixture.revisionId, '迟到的自动保存')
      ).toThrow('已定稿章节不能修改')
    } finally {
      dispose(fixture)
    }
  })

  it('marks a previously analyzed revision stale and clears its error on save', () => {
    const fixture = createDraftFixture()
    try {
      fixture.sqlite
        .prepare<[string]>(
          "UPDATE chapter_revisions SET analysis_status = 'error', analysis_error = '旧错误' WHERE id = ?"
        )
        .run(fixture.revisionId)

      const view = fixture.chapters.updateDraft(
        fixture.chapterId,
        fixture.revisionId,
        '分析后的人工修改。'
      )
      expect(view.revision).toMatchObject({
        analysisStatus: 'stale',
        analysisError: null
      })

      const row = fixture.sqlite
        .prepare<[string], { analysis_status: string; analysis_error: string | null }>(
          'SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get(fixture.revisionId)
      expect(row).toEqual({ analysis_status: 'stale', analysis_error: null })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.startRevision', () => {
  it('branches canon content and summary into a draft revision with a staged summary', () => {
    const fixture = createCanonFixture()
    try {
      const view = fixture.chapters.startRevision(fixture.chapterId)
      expect(ChapterViewSchema.safeParse(view).success).toBe(true)
      const revisionId = view.revision!.id
      expect(revisionId).not.toBe(fixture.canonRevisionId)
      expect(view.revision).toMatchObject({
        chapterId: fixture.chapterId,
        revisionNo: 2,
        parentRevisionId: fixture.canonRevisionId,
        rootRevisionId: fixture.canonRevisionId,
        content: fixture.canonContent,
        format: 'markdown',
        source: 'human',
        model: null,
        promptVersionId: null,
        status: 'draft',
        wordCount: countCharacters(fixture.canonContent),
        analysisStatus: 'none',
        analysisError: null,
        approvedAt: null
      })
      expect(view.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: fixture.canonRevisionId,
        summaryId: fixture.summaryId,
        wordCount: countCharacters(fixture.canonContent)
      })
      expect(view.summary).toBe(fixture.canonSummary)

      const revisions = readChapterRevisionRows(fixture.sqlite, fixture.chapterId)
      expect(revisions).toHaveLength(2)
      expect(revisions[0]).toMatchObject({
        id: fixture.canonRevisionId,
        status: 'canon',
        revision_no: 1
      })
      expect(revisions[1]).toMatchObject({
        id: revisionId,
        status: 'draft',
        revision_no: 2,
        parent_revision_id: fixture.canonRevisionId,
        root_revision_id: fixture.canonRevisionId,
        content_text: fixture.canonContent,
        source: 'human',
        model: null,
        prompt_version_id: null,
        context_json: null,
        word_count: countCharacters(fixture.canonContent),
        analysis_status: 'none',
        analysis_error: null,
        approved_at: null
      })
      expect(revisions[1]!.created_at).not.toBe('')

      const summaries = readChapterSummaryRows(fixture.sqlite, fixture.chapterId)
      expect(summaries).toHaveLength(2)
      expect(summaries[0]).toMatchObject({
        id: fixture.summaryId,
        status: 'active',
        content: fixture.canonSummary
      })
      const stagedSummary = summaries[1]!
      expect(stagedSummary).toMatchObject({
        status: 'draft',
        content: fixture.canonSummary,
        version: 1,
        model: null
      })
      expect(stagedSummary.id).not.toBe(fixture.summaryId)
      expect(JSON.parse(stagedSummary.source_revision_ids_json ?? 'null')).toEqual([revisionId])
      expect(stagedSummary.created_at).not.toBe('')
      expect(stagedSummary.updated_at).not.toBe('')

      // `get()` returns the new draft revision and reads its staged draft summary.
      fixture.sqlite
        .prepare<[string, string]>('UPDATE summaries SET content = ? WHERE id = ?')
        .run('修订中的摘要。', stagedSummary.id)
      const refreshed = fixture.chapters.get(fixture.chapterId)
      expect(refreshed.revision).toMatchObject({ id: revisionId, status: 'draft' })
      expect(refreshed.summary).toBe('修订中的摘要。')
      // The old active summary stays active and untouched.
      expect(
        readChapterSummaryRows(fixture.sqlite, fixture.chapterId).find(
          (row) => row.id === fixture.summaryId
        )
      ).toMatchObject({ status: 'active', content: fixture.canonSummary })
    } finally {
      dispose(fixture)
    }
  })

  it('inherits the lineage root from the canon revision, falling back to the canon id', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapterId = fixture.chapters.list()[0]!.id
      const first = fixture.chapters.createDraft(
        chapterId,
        { content: '第一稿。', summary: '第一稿摘要。' },
        draftMeta
      )
      makeAnalysisReady(fixture.sqlite, chapterId, first.revision!.id)
      fixture.chapters.commit(chapterId, first.revision!.id)

      // Start, edit, and commit a revision so the canon row itself branches.
      const started = fixture.chapters.startRevision(chapterId)
      const secondRevisionId = started.revision!.id
      expect(started.revision).toMatchObject({
        revisionNo: 2,
        parentRevisionId: first.revision!.id,
        rootRevisionId: first.revision!.id
      })
      fixture.chapters.updateDraft(chapterId, secondRevisionId, '第二稿正文。')
      makeAnalysisReady(fixture.sqlite, chapterId, secondRevisionId)
      fixture.sqlite.prepare("UPDATE summaries SET content = '第二稿摘要。' WHERE status='draft' AND content=''").run()
      const committed = fixture.chapters.commit(chapterId, secondRevisionId)
      expect(committed.revision).toMatchObject({
        id: secondRevisionId,
        revisionNo: 2,
        parentRevisionId: first.revision!.id,
        rootRevisionId: first.revision!.id,
        content: '第二稿正文。'
      })

      const view = fixture.chapters.startRevision(chapterId)
      expect(view.revision).toMatchObject({
        revisionNo: 3,
        parentRevisionId: secondRevisionId,
        rootRevisionId: first.revision!.id,
        content: '第二稿正文。'
      })
      expect(view.summary).toBe('第二稿摘要。')
    } finally {
      dispose(fixture)
    }

    // A legacy canon row without a recorded root uses the canon revision id.
    const legacy = createCanonFixture()
    try {
      legacy.sqlite
        .prepare<[string]>('UPDATE chapter_revisions SET root_revision_id = NULL WHERE id = ?')
        .run(legacy.canonRevisionId)
      const view = legacy.chapters.startRevision(legacy.chapterId)
      expect(view.revision).toMatchObject({
        parentRevisionId: legacy.canonRevisionId,
        rootRevisionId: legacy.canonRevisionId
      })
    } finally {
      dispose(legacy)
    }
  })

  it('rejects a second revision start without touching the started draft', () => {
    const fixture = createCanonFixture()
    try {
      const first = fixture.chapters.startRevision(fixture.chapterId)
      const revisionsBefore = readChapterRevisionRows(fixture.sqlite, fixture.chapterId)
      const summariesBefore = readChapterSummaryRows(fixture.sqlite, fixture.chapterId)

      const error = captureAppError(() => fixture.chapters.startRevision(fixture.chapterId))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('章节已有未定稿的草稿')

      expect(readChapterRevisionRows(fixture.sqlite, fixture.chapterId)).toEqual(revisionsBefore)
      expect(readChapterSummaryRows(fixture.sqlite, fixture.chapterId)).toEqual(summariesBefore)
      const view = fixture.chapters.get(fixture.chapterId)
      expect(view.revision).toMatchObject({ id: first.revision!.id, status: 'draft' })
      expect(view.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: fixture.canonRevisionId
      })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects unknown, planned, drafting, and uncanonical chapters', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second] = fixture.chapters.list()
      const missing = captureAppError(() => fixture.chapters.startRevision('missing-chapter'))
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('章节不存在')

      const planned = captureAppError(() => fixture.chapters.startRevision(second!.id))
      expect(planned.code).toBe('INVALID_INPUT')
      expect(planned.message).toBe('只有已定稿章节可以修订')

      fixture.chapters.createDraft(
        first!.id,
        { content: '草稿正文。', summary: '草稿摘要。' },
        draftMeta
      )
      const drafting = captureAppError(() => fixture.chapters.startRevision(first!.id))
      expect(drafting.code).toBe('INVALID_INPUT')
      expect(drafting.message).toBe('只有已定稿章节可以修订')

      // Status canon without a canon revision is equally not revisable.
      fixture.sqlite
        .prepare<[string]>("UPDATE chapters SET status = 'canon', canon_revision_id = NULL WHERE id = ?")
        .run(second!.id)
      const uncanonical = captureAppError(() => fixture.chapters.startRevision(second!.id))
      expect(uncanonical.code).toBe('INVALID_INPUT')
      expect(uncanonical.message).toBe('只有已定稿章节可以修订')
    } finally {
      dispose(fixture)
    }
  })

  it('starts a revision over an older leftover draft revision', () => {
    const fixture = createCanonWithLeftoverDraftFixture()
    try {
      const view = fixture.chapters.startRevision(fixture.chapterId)
      const newRevisionId = view.revision!.id
      expect(view.revision).toMatchObject({
        revisionNo: 3,
        parentRevisionId: fixture.canonRevisionId,
        rootRevisionId: fixture.leftoverRevisionId,
        content: fixture.canonContent,
        source: 'human',
        status: 'draft'
      })
      expect(view.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: fixture.canonRevisionId,
        wordCount: countCharacters(fixture.canonContent)
      })
      expect(view.summary).toBe(fixture.canonSummary)

      // The older leftover draft stays untouched and is ignored; the new draft
      // newer than the canon revision is current.
      const revisions = readChapterRevisionRows(fixture.sqlite, fixture.chapterId)
      expect(revisions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: fixture.leftoverRevisionId,
            status: 'draft',
            revision_no: 1
          }),
          expect.objectContaining({
            id: fixture.canonRevisionId,
            status: 'canon',
            revision_no: 2
          }),
          expect.objectContaining({
            id: newRevisionId,
            status: 'draft',
            revision_no: 3
          })
        ])
      )
      const consistency = new ConsistencyRepository(fixture.sqlite)
      expect(consistency.getAnalysis(fixture.chapterId)).toMatchObject({
        revisionId: newRevisionId,
        status: 'none'
      })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a canon chapter without an active summary without writing', () => {
    const fixture = createCanonFixture()
    try {
      fixture.sqlite
        .prepare<[string, string]>(
          "UPDATE summaries SET status = 'superseded', updated_at = ? WHERE scope = 'chapter' AND target_id = ? AND level = 1 AND status = 'active'"
        )
        .run(nowIso(), fixture.chapterId)
      const revisionsBefore = countTableRows(fixture.sqlite, 'chapter_revisions')
      const summariesBefore = countTableRows(fixture.sqlite, 'summaries')

      const error = captureAppError(() => fixture.chapters.startRevision(fixture.chapterId))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('缺少本章摘要')

      const view = fixture.chapters.get(fixture.chapterId)
      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: fixture.canonRevisionId
      })
      expect(view.revision).toMatchObject({ id: fixture.canonRevisionId, status: 'canon' })
      expect(view.summary).toBeNull()
      expect(countTableRows(fixture.sqlite, 'chapter_revisions')).toBe(revisionsBefore)
      expect(countTableRows(fixture.sqlite, 'summaries')).toBe(summariesBefore)
    } finally {
      dispose(fixture)
    }
  })

  it('lets updateDraft edit the started revision and marks its analysis stale', () => {
    const fixture = createCanonFixture()
    try {
      const started = fixture.chapters.startRevision(fixture.chapterId)
      const revisionId = started.revision!.id
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, revisionId)
      expect(fixture.chapters.get(fixture.chapterId).revision).toMatchObject({
        id: revisionId,
        analysisStatus: 'ready'
      })

      const updated = fixture.chapters.updateDraft(
        fixture.chapterId,
        revisionId,
        '作者改过的正文。'
      )
      expect(updated.revision).toMatchObject({
        id: revisionId,
        content: '作者改过的正文。',
        wordCount: countCharacters('作者改过的正文。'),
        status: 'draft',
        analysisStatus: 'stale',
        analysisError: null
      })
      expect(updated.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: fixture.canonRevisionId,
        wordCount: countCharacters('作者改过的正文。')
      })
      expect(updated.summary).toBeNull()

      const canonRow = readChapterRevisionRows(fixture.sqlite, fixture.chapterId).find(
        (row) => row.id === fixture.canonRevisionId
      )
      expect(canonRow).toMatchObject({
        status: 'canon',
        content_text: fixture.canonContent
      })

      // Consistency reads follow the revision draft as the current revision.
      const consistency = new ConsistencyRepository(fixture.sqlite)
      expect(consistency.getAnalysis(fixture.chapterId)).toMatchObject({
        revisionId,
        status: 'stale'
      })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.beginRevision', () => {
  it('persists caller content, summary, and revision metadata on a canon branch', () => {
    const fixture = createCanonFixture()
    try {
      const context = new ChapterContextService({
        blueprint: fixture.blueprint,
        chapters: fixture.chapters,
        consistency: new ConsistencyRepository(fixture.sqlite)
      })
      const preview = context.preview(fixture.chapterId, '修复下游影响')
      const meta = {
        model: 'repair-model',
        promptVersionId: 'chapter.repair.v1',
        source: 'ai' as const,
        contextJson: JSON.stringify(preview)
      }

      const view = fixture.chapters.beginRevision(
        fixture.chapterId,
        { content: '修复后的正文。', summary: '修复后的摘要。' },
        meta
      )
      expect(ChapterViewSchema.safeParse(view).success).toBe(true)
      const revisionId = view.revision!.id
      expect(revisionId).not.toBe(fixture.canonRevisionId)
      expect(view.revision).toMatchObject({
        chapterId: fixture.chapterId,
        revisionNo: 2,
        parentRevisionId: fixture.canonRevisionId,
        rootRevisionId: fixture.canonRevisionId,
        content: '修复后的正文。',
        source: 'ai',
        model: 'repair-model',
        promptVersionId: 'chapter.repair.v1',
        status: 'draft',
        wordCount: countCharacters('修复后的正文。'),
        analysisStatus: 'none',
        analysisError: null,
        approvedAt: null
      })
      expect(view.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: fixture.canonRevisionId,
        summaryId: fixture.summaryId,
        wordCount: countCharacters('修复后的正文。')
      })
      expect(view.summary).toBe('修复后的摘要。')
      expect(fixture.chapters.getContext(fixture.chapterId)).toEqual(preview)

      const revisions = readChapterRevisionRows(fixture.sqlite, fixture.chapterId)
      expect(revisions).toHaveLength(2)
      expect(revisions[0]).toMatchObject({ id: fixture.canonRevisionId, status: 'canon' })
      const draftRow = revisions[1]!
      expect(draftRow).toMatchObject({
        id: revisionId,
        status: 'draft',
        content_text: '修复后的正文。',
        source: 'ai',
        model: 'repair-model',
        prompt_version_id: 'chapter.repair.v1',
        word_count: countCharacters('修复后的正文。'),
        analysis_status: 'none',
        approved_at: null
      })
      expect(JSON.parse(draftRow.context_json ?? 'null')).toEqual(preview)

      const summaries = readChapterSummaryRows(fixture.sqlite, fixture.chapterId)
      expect(summaries).toHaveLength(2)
      expect(summaries[0]).toMatchObject({
        id: fixture.summaryId,
        status: 'active',
        content: fixture.canonSummary
      })
      expect(summaries[1]).toMatchObject({
        status: 'draft',
        content: '修复后的摘要。',
        version: 1,
        model: 'repair-model'
      })
      expect(JSON.parse(summaries[1]!.source_revision_ids_json ?? 'null')).toEqual([revisionId])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects unknown, planned, and drafting chapters', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second] = fixture.chapters.list()
      const missing = captureAppError(() =>
        fixture.chapters.beginRevision(
          'missing-chapter',
          { content: '正文。', summary: '摘要。' },
          draftMeta
        )
      )
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('章节不存在')

      const planned = captureAppError(() =>
        fixture.chapters.beginRevision(
          second!.id,
          { content: '正文。', summary: '摘要。' },
          draftMeta
        )
      )
      expect(planned.code).toBe('INVALID_INPUT')
      expect(planned.message).toBe('只有已定稿章节可以修订')

      fixture.chapters.createDraft(
        first!.id,
        { content: '草稿正文。', summary: '草稿摘要。' },
        draftMeta
      )
      const drafting = captureAppError(() =>
        fixture.chapters.beginRevision(
          first!.id,
          { content: '正文。', summary: '摘要。' },
          draftMeta
        )
      )
      expect(drafting.code).toBe('INVALID_INPUT')
      expect(drafting.message).toBe('只有已定稿章节可以修订')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects when a draft revision already exists', () => {
    const fixture = createCanonFixture()
    try {
      fixture.chapters.beginRevision(
        fixture.chapterId,
        { content: '第一次修复。', summary: '第一次修复摘要。' },
        draftMeta
      )
      const revisionsBefore = readChapterRevisionRows(fixture.sqlite, fixture.chapterId)

      const error = captureAppError(() =>
        fixture.chapters.beginRevision(
          fixture.chapterId,
          { content: '第二次修复。', summary: '第二次修复摘要。' },
          draftMeta
        )
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('章节已有未定稿的草稿')
      expect(readChapterRevisionRows(fixture.sqlite, fixture.chapterId)).toEqual(revisionsBefore)
      expect(fixture.chapters.get(fixture.chapterId).chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: fixture.canonRevisionId
      })
    } finally {
      dispose(fixture)
    }
  })

  it('starts a revision with caller content over an older leftover draft revision', () => {
    const fixture = createCanonWithLeftoverDraftFixture()
    try {
      const view = fixture.chapters.beginRevision(
        fixture.chapterId,
        { content: '修复后的正文。', summary: '修复后的摘要。' },
        {
          model: 'repair-model',
          promptVersionId: 'chapter.repair.v1',
          source: 'ai',
          contextJson: null
        }
      )
      expect(view.revision).toMatchObject({
        revisionNo: 3,
        parentRevisionId: fixture.canonRevisionId,
        rootRevisionId: fixture.leftoverRevisionId,
        content: '修复后的正文。',
        source: 'ai',
        model: 'repair-model',
        promptVersionId: 'chapter.repair.v1',
        status: 'draft'
      })
      expect(view.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: fixture.canonRevisionId
      })
      expect(view.summary).toBe('修复后的摘要。')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects when the active summary is missing', () => {
    const fixture = createCanonFixture()
    try {
      fixture.sqlite
        .prepare<[string, string]>(
          "UPDATE summaries SET status = 'superseded', updated_at = ? WHERE scope = 'chapter' AND target_id = ? AND level = 1 AND status = 'active'"
        )
        .run(nowIso(), fixture.chapterId)
      const revisionsBefore = countTableRows(fixture.sqlite, 'chapter_revisions')
      const summariesBefore = countTableRows(fixture.sqlite, 'summaries')

      const error = captureAppError(() =>
        fixture.chapters.beginRevision(
          fixture.chapterId,
          { content: '修复正文。', summary: '修复摘要。' },
          draftMeta
        )
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('缺少本章摘要')
      expect(countTableRows(fixture.sqlite, 'chapter_revisions')).toBe(revisionsBefore)
      expect(countTableRows(fixture.sqlite, 'summaries')).toBe(summariesBefore)
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository current revision resolution', () => {
  it('keeps the committed canon revision current after multiple drafts before commit', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapterId = fixture.chapters.list()[0]!.id
      const context = new ChapterContextService({
        blueprint: fixture.blueprint,
        chapters: fixture.chapters,
        consistency: new ConsistencyRepository(fixture.sqlite)
      })
      const firstPreview = context.preview(chapterId, '废弃草稿')
      const first = fixture.chapters.createDraft(
        chapterId,
        { content: '废弃草稿正文。', summary: '废弃草稿摘要。' },
        { ...draftMeta, contextJson: JSON.stringify(firstPreview) }
      )
      const canonPreview = context.preview(chapterId, '定稿版本')
      const second = fixture.chapters.createDraft(
        chapterId,
        { content: '定稿正文。', summary: '定稿摘要。' },
        { ...draftMeta, contextJson: JSON.stringify(canonPreview) }
      )
      makeAnalysisReady(fixture.sqlite, chapterId, second.revision!.id)
      fixture.chapters.commit(chapterId, second.revision!.id)

      // The older draft row survives at status='draft' but is ignored.
      const revisions = readChapterRevisionRows(fixture.sqlite, chapterId)
      expect(revisions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: first.revision!.id, status: 'draft', revision_no: 1 }),
          expect.objectContaining({ id: second.revision!.id, status: 'canon', revision_no: 2 })
        ])
      )

      const view = fixture.chapters.get(chapterId)
      expect(view.revision).toMatchObject({
        id: second.revision!.id,
        status: 'canon',
        content: '定稿正文。'
      })
      expect(view.summary).toBe('定稿摘要。')
      expect(fixture.chapters.getContext(chapterId)).toEqual(canonPreview)
      expect(fixture.chapters.getContext(chapterId, first.revision!.id)).toEqual(firstPreview)

      const consistency = new ConsistencyRepository(fixture.sqlite)
      expect(consistency.getAnalysis(chapterId)).toMatchObject({
        revisionId: second.revision!.id,
        status: 'ready'
      })
      const stale = captureAppError(() =>
        consistency.listCandidates(chapterId, first.revision!.id)
      )
      expect(stale.code).toBe('INVALID_INPUT')
      expect(stale.message).toBe('只能查看当前版本的候选')
      expect(consistency.listCandidates(chapterId, second.revision!.id)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('resolves candidates on a started revision and commits with consistent pointers', () => {
    const fixture = createCanonFixture()
    try {
      const started = fixture.chapters.startRevision(fixture.chapterId)
      const revisionId = started.revision!.id
      const ids = candidateEntityIds(fixture)
      const candidate: ExtractionCandidate = {
        kind: 'fact',
        data: {
          subjectId: ids.hero,
          predicate: 'has_ability',
          objectId: null,
          value: '听见影子说话',
          validFromTick: null,
          validToTick: null,
          timePrecision: 'unknown',
          narrativeMode: 'reality',
          truthStatus: 'true',
          quote: '雨落在城墙上',
          confidence: 0.5
        }
      }
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, revisionId, {
        candidates: [candidate]
      })
      const consistency = new ConsistencyRepository(fixture.sqlite)
      expect(consistency.getAnalysis(fixture.chapterId)).toMatchObject({
        revisionId,
        status: 'ready'
      })
      const [listed] = consistency.listCandidates(fixture.chapterId)
      expect(listed).toBeDefined()
      expect(listed).toMatchObject({ kind: 'fact', status: 'pending' })

      const accepted = consistency.acceptCandidate(listed!.id)
      expect(accepted.status).toBe('accepted')

      const committed = fixture.chapters.commit(fixture.chapterId, revisionId)
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId
      })
      expect(committed.revision).toMatchObject({
        id: revisionId,
        status: 'canon'
      })
      expect(committed.summary).toBe(fixture.canonSummary)
      expect(fixture.chapters.get(fixture.chapterId).revision?.id).toBe(revisionId)
      expect(consistency.getAnalysis(fixture.chapterId)).toMatchObject({
        revisionId,
        status: 'ready'
      })
      expect(consistency.listCandidates(fixture.chapterId).map((item) => item.id)).toEqual([
        listed!.id
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository context sources', () => {
  it('returns only active summaries and the previous canon ending', () => {
    const fixture = createDraftFixture()
    try {
      const chapter1Id = fixture.chapterId
      const chapter2Id = fixture.chapters.list()[1]!.id
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      const committed = fixture.chapters.get(chapter1Id)
      expect(committed.revision).toMatchObject({
        status: 'canon',
        content: '雨落在城墙上，钟声的结尾。'
      })
      expect(committed.summary).toBe('第一章摘要。')
      expect(ChapterViewSchema.safeParse(committed).success).toBe(true)

      fixture.chapters.createDraft(
        chapter2Id,
        { content: '第二章草稿。', summary: '第二章草稿摘要。' },
        draftMeta
      )
      const draftChapter = fixture.chapters.get(chapter2Id)
      expect(draftChapter.revision).toMatchObject({ status: 'draft', content: '第二章草稿。' })
      expect(draftChapter.summary).toBe('第二章草稿摘要。')
      expect(ChapterViewSchema.safeParse(draftChapter).success).toBe(true)

      expect(fixture.chapters.listRecentSummaries(3)).toEqual([
        {
          chapterId: chapter1Id,
          chapterOrder: 1,
          chapterTitle: '第一章 雨夜',
          content: '第一章摘要。'
        }
      ])
      expect(fixture.chapters.previousCanonContent(chapter2Id, 4)).toBe('的结尾。')
      expect(fixture.chapters.previousCanonContent(chapter1Id, 500)).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('bounds the summary window to chapters earlier than the target order', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second, third] = fixture.chapters.list()
      for (const chapter of [first!, second!, third!]) {
        const draft = fixture.chapters.createDraft(
          chapter.id,
          { content: `${chapter.title}正文。`, summary: `${chapter.title}摘要。` },
          draftMeta
        )
        makeAnalysisReady(fixture.sqlite, chapter.id, draft.revision!.id)
        fixture.chapters.commit(chapter.id, draft.revision!.id)
      }

      const summaryFor = (id: string, order: number, title: string) => ({
        chapterId: id,
        chapterOrder: order,
        chapterTitle: title,
        content: `${title}摘要。`
      })

      // Default behavior is unchanged: the latest N active summaries.
      expect(fixture.chapters.listRecentSummaries(2)).toEqual([
        summaryFor(second!.id, 2, '第二章 无光之城'),
        summaryFor(third!.id, 3, '第三章 守光会')
      ])
      // The bound keeps earlier chapters eligible when writing out of order.
      expect(fixture.chapters.listRecentSummaries(2, 3)).toEqual([
        summaryFor(first!.id, 1, '第一章 雨夜'),
        summaryFor(second!.id, 2, '第二章 无光之城')
      ])
      expect(fixture.chapters.listRecentSummaries(1, 2)).toEqual([
        summaryFor(first!.id, 1, '第一章 雨夜')
      ])
      expect(fixture.chapters.listRecentSummaries(3, 1)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('caps recent summaries to the latest canon chapters in narrative order', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second] = fixture.chapters.list()
      const firstDraft = fixture.chapters.createDraft(
        first!.id,
        { content: '第一章正文结尾。', summary: '第一章摘要。' },
        draftMeta
      )
      makeAnalysisReady(fixture.sqlite, first!.id, firstDraft.revision!.id)
      fixture.chapters.commit(first!.id, firstDraft.revision!.id)
      const secondDraft = fixture.chapters.createDraft(
        second!.id,
        { content: '第二章正文结尾。', summary: '第二章摘要。' },
        draftMeta
      )
      makeAnalysisReady(fixture.sqlite, second!.id, secondDraft.revision!.id)
      fixture.chapters.commit(second!.id, secondDraft.revision!.id)

      expect(fixture.chapters.listRecentSummaries(1)).toEqual([
        {
          chapterId: second!.id,
          chapterOrder: 2,
          chapterTitle: '第二章 无光之城',
          content: '第二章摘要。'
        }
      ])
      expect(
        fixture.chapters.listRecentSummaries(10).map((summary) => summary.chapterOrder)
      ).toEqual([1, 2])
      expect(fixture.chapters.previousCanonContent(second!.id, 5)).toBe('正文结尾。')
    } finally {
      dispose(fixture)
    }
  })

  it('returns the nearest earlier canon chapter story time for extraction anchoring', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second, third] = fixture.chapters.list()
      expect(fixture.chapters.getPreviousCanonStoryTime(1)).toBeNull()

      const firstDraft = fixture.chapters.createDraft(
        first!.id,
        { content: '第一章正文。', summary: '第一章摘要。' },
        draftMeta
      )
      makeAnalysisReady(fixture.sqlite, first!.id, firstDraft.revision!.id)
      fixture.chapters.commit(first!.id, firstDraft.revision!.id)

      expect(fixture.chapters.getPreviousCanonStoryTime(2)).toEqual({
        label: DEFAULT_CHAPTER_TIME.label,
        endTick: DEFAULT_CHAPTER_TIME.endTick
      })
      expect(fixture.chapters.getPreviousCanonStoryTime(3)).toEqual({
        label: DEFAULT_CHAPTER_TIME.label,
        endTick: DEFAULT_CHAPTER_TIME.endTick
      })

      const secondDraft = fixture.chapters.createDraft(
        second!.id,
        { content: '第二章正文。', summary: '第二章摘要。' },
        draftMeta
      )
      makeAnalysisReady(fixture.sqlite, second!.id, secondDraft.revision!.id, {
        chapterTime: { label: '第二夜', startTick: 13, endTick: 20 }
      })
      fixture.chapters.commit(second!.id, secondDraft.revision!.id)

      // The nearest earlier canon chapter wins; later drafts never count.
      expect(fixture.chapters.getPreviousCanonStoryTime(3)).toEqual({
        label: '第二夜',
        endTick: 20
      })
      fixture.chapters.createDraft(
        third!.id,
        { content: '第三章正文。', summary: '第三章摘要。' },
        draftMeta
      )
      expect(fixture.chapters.getPreviousCanonStoryTime(3)).toEqual({
        label: '第二夜',
        endTick: 20
      })
      expect(fixture.chapters.getPreviousCanonStoryTime(2)).toEqual({
        label: DEFAULT_CHAPTER_TIME.label,
        endTick: DEFAULT_CHAPTER_TIME.endTick
      })
    } finally {
      dispose(fixture)
    }
  })

  it('exposes the stored chapter story time and null for a missing chapter', () => {
    const fixture = createDraftFixture()
    try {
      // A planned/drafting chapter has no story time until the Canon commit
      // copies the extraction's chapterTime onto the chapter row.
      expect(fixture.chapters.getStoryTime(fixture.chapterId)).toEqual({
        startTick: null,
        endTick: null
      })

      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      expect(fixture.chapters.getStoryTime(fixture.chapterId)).toEqual({
        startTick: DEFAULT_CHAPTER_TIME.startTick,
        endTick: DEFAULT_CHAPTER_TIME.endTick
      })
      expect(fixture.chapters.getStoryTime('missing-chapter')).toBeNull()
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.getContext', () => {
  /** Real assembled preview for a chapter in the fixture's current state. */
  function contextPreview(
    fixture: ChapterFixture,
    chapterId: string,
    instruction?: string
  ) {
    const context = new ChapterContextService({
      blueprint: fixture.blueprint,
      chapters: fixture.chapters,
      consistency: new ConsistencyRepository(fixture.sqlite)
    })
    return context.preview(chapterId, instruction)
  }

  it('round-trips the exact generation preview and reads explicit revisions', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second] = fixture.chapters.list()
      const firstDraft = fixture.chapters.createDraft(
        first!.id,
        { content: '第一章正文。', summary: '第一章摘要。' },
        draftMeta
      )
      makeAnalysisReady(fixture.sqlite, first!.id, firstDraft.revision!.id)
      fixture.chapters.commit(first!.id, firstDraft.revision!.id)

      // Chapter 2's preview spans the plan, the prior summary, and the previous
      // canon ending, so the snapshot has structure beyond one plan section.
      const preview = contextPreview(fixture, second!.id, '节奏快一点')
      expect(preview.sections.map((section) => section.id)).toEqual(
        expect.arrayContaining(['chapter-plan', `summary:${first!.id}`, 'previous-ending'])
      )

      const contextDraft = fixture.chapters.createDraft(
        second!.id,
        { content: '第二章初稿。', summary: '第二章初稿摘要。' },
        { ...draftMeta, contextJson: JSON.stringify(preview) }
      )
      const contextRevisionId = contextDraft.revision!.id

      // The default revision is the latest draft; an explicit id reads that row.
      expect(fixture.chapters.getContext(second!.id)).toEqual(preview)
      expect(fixture.chapters.getContext(second!.id, contextRevisionId)).toEqual(preview)
      expect(
        ChapterContextPreviewSchema.safeParse(fixture.chapters.getContext(second!.id)).success
      ).toBe(true)

      const raw = fixture.sqlite
        .prepare<[string], { context_json: string | null }>(
          'SELECT context_json FROM chapter_revisions WHERE id = ?'
        )
        .get(contextRevisionId)
      expect(JSON.parse(raw!.context_json!)).toEqual(preview)

      // A newer draft becomes current; the older revision's snapshot stays put.
      const nextPreview = contextPreview(fixture, second!.id, '第二稿指令')
      fixture.chapters.createDraft(
        second!.id,
        { content: '第二章二稿。', summary: '第二章二稿摘要。' },
        { ...draftMeta, contextJson: JSON.stringify(nextPreview) }
      )
      expect(fixture.chapters.getContext(second!.id)).toEqual(nextPreview)
      expect(fixture.chapters.getContext(second!.id, contextRevisionId)).toEqual(preview)

      // Missing chapters, missing revisions, and another chapter's revision are
      // all "no snapshot" rather than errors.
      expect(fixture.chapters.getContext('missing')).toBeNull()
      expect(fixture.chapters.getContext(second!.id, 'missing')).toBeNull()
      expect(fixture.chapters.getContext(second!.id, firstDraft.revision!.id)).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('returns null when a revision predates context snapshots', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapterId = fixture.chapters.list()[0]!.id
      // Pre-M4 call shape: meta omits `contextJson`, so the column stays null.
      const draft = fixture.chapters.createDraft(
        chapterId,
        { content: '旧草稿正文。', summary: '旧草稿摘要。' },
        draftMeta
      )
      const row = fixture.sqlite
        .prepare<[string], { context_json: string | null }>(
          'SELECT context_json FROM chapter_revisions WHERE id = ?'
        )
        .get(draft.revision!.id)
      expect(row).toEqual({ context_json: null })

      expect(fixture.chapters.getContext(chapterId)).toBeNull()
      expect(fixture.chapters.getContext(chapterId, draft.revision!.id)).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('returns null for corrupt JSON and schema-invalid snapshots', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapterId = fixture.chapters.list()[0]!.id
      const draft = fixture.chapters.createDraft(
        chapterId,
        { content: '损坏上下文正文。', summary: '损坏上下文摘要。' },
        { ...draftMeta, contextJson: '{"sections": [' }
      )

      expect(fixture.chapters.getContext(chapterId)).toBeNull()
      expect(fixture.chapters.getContext(chapterId, draft.revision!.id)).toBeNull()

      // Valid JSON that fails `ChapterContextPreviewSchema` is equally ignored.
      fixture.sqlite
        .prepare<[string, string]>('UPDATE chapter_revisions SET context_json = ? WHERE id = ?')
        .run(JSON.stringify({ sections: [], totalEstimatedTokens: 0 }), draft.revision!.id)
      expect(fixture.chapters.getContext(chapterId)).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('defaults to the canon revision once committed, not a newer staged draft', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapterId = fixture.chapters.list()[0]!.id
      const canonPreview = contextPreview(fixture, chapterId, '定稿版本')
      const draft = fixture.chapters.createDraft(
        chapterId,
        { content: '定稿正文。', summary: '定稿摘要。' },
        { ...draftMeta, contextJson: JSON.stringify(canonPreview) }
      )
      makeAnalysisReady(fixture.sqlite, chapterId, draft.revision!.id)
      fixture.chapters.commit(chapterId, draft.revision!.id)

      const stagedPreview = contextPreview(fixture, chapterId, '未定稿分支')
      const stagedRevisionId = newId()
      fixture.sqlite
        .prepare<[string, string, number, string, string]>(
          `INSERT INTO chapter_revisions (
             id, chapter_id, revision_no, content_text, format, source, status, word_count, context_json, created_at
           ) VALUES (?, ?, 2, '未定稿分支正文。', 'markdown', 'ai', 'draft', ?, ?, ?)`
        )
        .run(stagedRevisionId, chapterId, 8, JSON.stringify(stagedPreview), nowIso())

      // Canon status wins over the newer draft; explicit ids still read either row.
      expect(fixture.chapters.getContext(chapterId)).toEqual(canonPreview)
      expect(fixture.chapters.getContext(chapterId, draft.revision!.id)).toEqual(canonPreview)
      expect(fixture.chapters.getContext(chapterId, stagedRevisionId)).toEqual(stagedPreview)
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.commit', () => {
  it('commits atomically and exposes the canon revision and active summary', () => {
    const fixture = createDraftFixture()
    try {
      const before = fixture.projectLedgerVersion()
      const view = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: fixture.revisionId,
        wordCount: 13,
        verifiedLedgerVersion: before + 1
      })
      expect(view.revision).toMatchObject({
        id: fixture.revisionId,
        status: 'canon',
        approvedAt: expect.any(String)
      })
      expect(view.summary).toBe('第一章摘要。')
      expect(ChapterViewSchema.safeParse(view).success).toBe(true)
      expect(fixture.projectLedgerVersion()).toBe(before + 1)
      expect(fixture.auditRows()).toContainEqual(
        expect.objectContaining({ entity_type: 'chapter', action: 'approve', actor: 'user' })
      )

      const activeSummary = fixture.sqlite
        .prepare<[], { id: string; status: string; version: number }>(
          "SELECT id, status, version FROM summaries WHERE scope = 'chapter' AND status = 'active'"
        )
        .get()
      expect(activeSummary).toEqual({
        id: view.chapter.summaryId,
        status: 'active',
        version: 1
      })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects empty and whitespace-only drafts without side effects', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapterId = fixture.chapters.list()[0]!.id
      const ledgerVersion = (): number =>
        fixture.sqlite
          .prepare<[], { ledger_version: number }>('SELECT ledger_version FROM project')
          .get()?.ledger_version ?? -1
      const summaryRows = (): { id: string; status: string; content: string }[] =>
        fixture.sqlite
          .prepare<[], { id: string; status: string; content: string }>(
            'SELECT id, status, content FROM summaries ORDER BY rowid'
          )
          .all()
      const beforeLedger = ledgerVersion()
      const beforeAudit = readAuditRows(fixture.sqlite)

      for (const content of ['', '  \n\t ']) {
        const draft = fixture.chapters.createDraft(
          chapterId,
          { content, summary: '空稿摘要。' },
          draftMeta
        )
        // Analysis can succeed on an empty body; commit still rejects it.
        makeAnalysisReady(fixture.sqlite, chapterId, draft.revision!.id)
        const error = captureAppError(() =>
          fixture.chapters.commit(chapterId, draft.revision!.id)
        )
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('正文不能为空，无法定稿')

        const view = fixture.chapters.get(chapterId)
        expect(view.chapter.status).toBe('drafting')
        expect(view.revision).toMatchObject({ id: draft.revision!.id, status: 'draft' })
        expect(ledgerVersion()).toBe(beforeLedger)
        expect(readAuditRows(fixture.sqlite).filter((row) => row.entity_type === 'chapter')).toEqual(
          beforeAudit.filter((row) => row.entity_type === 'chapter')
        )
      }

      // Draft summaries stay staged, never active.
      expect(summaryRows().every((row) => row.status !== 'active')).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a second commit and a draft without a summary', () => {
    const committed = createDraftFixture()
    try {
      committed.chapters.commit(committed.chapterId, committed.revisionId)
      const error = captureAppError(() =>
        committed.chapters.commit(committed.chapterId, committed.revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('章节已经定稿')
    } finally {
      dispose(committed)
    }

    // A separate fixture stages a draft revision without a matching summary.
    const noSummary = createDraftFixture()
    try {
      const before = noSummary.projectLedgerVersion()
      const error = captureAppError(() => noSummary.commitWithoutSummary())
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('缺少本章摘要')
      // The rejected commit is atomic: no canon, ledger, or audit side effects.
      expect(noSummary.chapters.get(noSummary.chapterId).chapter.status).toBe('drafting')
      expect(noSummary.projectLedgerVersion()).toBe(before)
      expect(noSummary.auditRows().filter((row) => row.entity_type === 'chapter')).toEqual([])
    } finally {
      dispose(noSummary)
    }
  })

  it('supersedes the prior canon revision and active summary on a later commit', () => {
    const fixture = createDraftFixture()
    try {
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      const firstLedger = fixture.projectLedgerVersion()
      const firstSummaryId = fixture.chapters.get(fixture.chapterId).chapter.summaryId

      // `createDraft` refuses canon chapters, so stage the legacy re-draft
      // state directly: a second draft revision, its staged summary, and a
      // `drafting` chapter row. This exercises commit's supersession branch.
      const secondRevisionId = newId()
      const secondSummaryId = newId()
      const stagedAt = nowIso()
      fixture.sqlite
        .prepare<[string, string, string, number, string]>(
          `INSERT INTO chapter_revisions (
             id, chapter_id, revision_no, content_text, format, source, status, word_count, created_at
           ) VALUES (?, ?, 2, ?, 'markdown', 'ai', 'draft', ?, ?)`
        )
        .run(secondRevisionId, fixture.chapterId, '第二稿正文。', 6, stagedAt)
      fixture.sqlite
        .prepare<[string, string, string, string, string, string]>(
          `INSERT INTO summaries (
             id, scope, target_id, level, content, source_revision_ids_json,
             version, status, created_at, updated_at
           ) VALUES (?, 'chapter', ?, 1, ?, ?, 1, 'draft', ?, ?)`
        )
        .run(
          secondSummaryId,
          fixture.chapterId,
          '第二稿摘要。',
          JSON.stringify([secondRevisionId]),
          stagedAt,
          stagedAt
        )
      fixture.sqlite
        .prepare<[string]>("UPDATE chapters SET status = 'drafting' WHERE id = ?")
        .run(fixture.chapterId)
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, secondRevisionId)

      const view = fixture.chapters.commit(fixture.chapterId, secondRevisionId)
      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: secondRevisionId,
        verifiedLedgerVersion: firstLedger + 1
      })
      expect(view.summary).toBe('第二稿摘要。')
      expect(fixture.projectLedgerVersion()).toBe(firstLedger + 1)

      const revisions = fixture.sqlite
        .prepare<[], { id: string; status: string }>(
          'SELECT id, status FROM chapter_revisions ORDER BY revision_no'
        )
        .all()
      expect(revisions).toEqual([
        { id: fixture.revisionId, status: 'superseded' },
        { id: secondRevisionId, status: 'canon' }
      ])

      const summaryRows = fixture.sqlite
        .prepare<[], { id: string; content: string; status: string; version: number }>(
          'SELECT id, content, status, version FROM summaries ORDER BY rowid'
        )
        .all()
      expect(summaryRows).toEqual([
        { id: firstSummaryId, content: '第一章摘要。', status: 'superseded', version: 1 },
        { id: view.chapter.summaryId, content: '第二稿摘要。', status: 'active', version: 2 }
      ])
      expect(fixture.auditRows().filter((row) => row.entity_type === 'chapter')).toHaveLength(2)
    } finally {
      dispose(fixture)
    }
  })

  it('treats a draft summary that does not cite the revision as missing', () => {
    const fixture = createDraftFixture()
    try {
      fixture.sqlite
        .prepare<[string, string]>(
          "UPDATE summaries SET source_revision_ids_json = ? WHERE scope = 'chapter' AND target_id = ? AND level = 1 AND status = 'draft'"
        )
        .run(JSON.stringify(['another-revision']), fixture.chapterId)

      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('缺少本章摘要')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects unknown, foreign, non-draft revisions and unapproved plan items', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second] = fixture.chapters.list()
      const draft = fixture.chapters.createDraft(
        first!.id,
        { content: '第一章正文。', summary: '第一章摘要。' },
        draftMeta
      )
      const revisionId = draft.revision!.id

      const missingChapter = captureAppError(() => fixture.chapters.commit('missing', revisionId))
      expect(missingChapter.code).toBe('NOT_FOUND')
      expect(missingChapter.message).toBe('章节不存在')

      const missingRevision = captureAppError(() => fixture.chapters.commit(first!.id, 'missing'))
      expect(missingRevision.code).toBe('NOT_FOUND')
      expect(missingRevision.message).toBe('版本不存在')

      const foreignRevision = captureAppError(() => fixture.chapters.commit(second!.id, revisionId))
      expect(foreignRevision.code).toBe('INVALID_INPUT')
      expect(foreignRevision.message).toBe('版本不属于该章节')

      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET status = 'superseded' WHERE id = ?")
        .run(revisionId)
      const nonDraftRevision = captureAppError(() => fixture.chapters.commit(first!.id, revisionId))
      expect(nonDraftRevision.code).toBe('INVALID_INPUT')
      expect(nonDraftRevision.message).toBe('只能定稿草稿版本')

      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET status = 'draft' WHERE id = ?")
        .run(revisionId)
      makeAnalysisReady(fixture.sqlite, first!.id, revisionId)
      fixture.sqlite
        .prepare<[string]>("UPDATE plan_items SET status = 'proposed' WHERE id = ?")
        .run(first!.id)
      const unapprovedPlan = captureAppError(() => fixture.chapters.commit(first!.id, revisionId))
      expect(unapprovedPlan.code).toBe('INVALID_INPUT')
      expect(unapprovedPlan.message).toBe('章节规划未批准')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.commit analysis gate', () => {
  it('rejects a commit until the revision analysis is ready', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const beforeLedger = fixture.projectLedgerVersion()
      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('请先完成本章分析')

      const view = fixture.chapters.get(fixture.chapterId)
      expect(view.chapter.status).toBe('drafting')
      expect(view.revision).toMatchObject({
        id: fixture.revisionId,
        status: 'draft',
        analysisStatus: 'none'
      })
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger)
      expect(
        fixture
          .auditRows()
          .filter((row) => row.entity_type === 'chapter' && row.action === 'approve')
      ).toEqual([])
      expect(countTableRows(fixture.sqlite, 'facts')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'fact_reveals')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('treats a ready revision with no completed extraction run as not ready', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET analysis_status = 'ready' WHERE id = ?")
        .run(fixture.revisionId)

      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('请先完成本章分析')
      expect(fixture.chapters.get(fixture.chapterId).chapter.status).toBe('drafting')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a commit while an open blocker L0 issue exists', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const ids = candidateEntityIds(fixture)
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates: [mixedConfidenceCandidates(ids)[0]!],
        issues: [makeL0Issue({ severity: 'blocker', dedupKey: 'l0:blocker' })]
      })
      const beforeLedger = fixture.projectLedgerVersion()

      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('本章存在未解决的硬冲突')

      // The rejected commit is atomic and never applies candidates.
      expect(fixture.chapters.get(fixture.chapterId).chapter.status).toBe('drafting')
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger)
      expect(countTableRows(fixture.sqlite, 'facts')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'fact_reveals')).toBe(0)
      const candidates = fixture.sqlite
        .prepare<[], { status: string }>('SELECT status FROM fact_candidates')
        .all()
      expect(candidates).toEqual([{ status: 'pending' }])
    } finally {
      dispose(fixture)
    }
  })

  it('commits when open L0 issues are not blockers', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const ids = candidateEntityIds(fixture)
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates: [mixedConfidenceCandidates(ids)[0]!],
        issues: [makeL0Issue({ severity: 'high', dedupKey: 'l0:high' })]
      })

      const view = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      expect(view.chapter.status).toBe('canon')
      expect(countTableRows(fixture.sqlite, 'facts')).toBe(1)
    } finally {
      dispose(fixture)
    }
  })

  it('allows commit when the open L0 blocker is covered by an active exception', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const ids = candidateEntityIds(fixture)
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates: [mixedConfidenceCandidates(ids)[0]!],
        issues: [makeL0Issue({ severity: 'blocker', dedupKey: 'l0:blocker' })]
      })
      const consistency = new ConsistencyRepository(fixture.sqlite)
      const issue = consistency.listReviewIssues(fixture.chapterId, fixture.revisionId)[0]!
      consistency.createExceptionForIssue({
        issueId: issue.id,
        reason: '作者确认保留',
        scope: 'chapter'
      })

      const view = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      expect(view.chapter.status).toBe('canon')
      expect(countTableRows(fixture.sqlite, 'facts')).toBe(1)
      expect(
        consistency
          .listReviewIssues(fixture.chapterId, fixture.revisionId)
          .find((candidate) => candidate.id === issue.id)
      ).toMatchObject({
        status: 'exception',
        resolutionReason: '作者确认保留',
        exceptionScope: 'chapter'
      })
    } finally {
      dispose(fixture)
    }
  })

  it('re-blocks commit after the exception covering an open L0 blocker is revoked', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const ids = candidateEntityIds(fixture)
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates: [mixedConfidenceCandidates(ids)[0]!],
        issues: [makeL0Issue({ severity: 'blocker', dedupKey: 'l0:blocker' })]
      })
      const consistency = new ConsistencyRepository(fixture.sqlite)
      const issue = consistency.listReviewIssues(fixture.chapterId, fixture.revisionId)[0]!
      const exceptionId = consistency.createExceptionForIssue({
        issueId: issue.id,
        reason: '临时例外',
        scope: 'book'
      })
      consistency.revokeException(exceptionId)

      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('本章存在未解决的硬冲突')
      expect(fixture.chapters.get(fixture.chapterId).chapter.status).toBe('drafting')
      expect(countTableRows(fixture.sqlite, 'facts')).toBe(0)
      expect(
        consistency
          .listReviewIssues(fixture.chapterId, fixture.revisionId)
          .find((candidate) => candidate.id === issue.id)
      ).toMatchObject({
        status: 'open',
        resolutionReason: null,
        exceptionId: null,
        exceptionScope: null
      })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.commit candidate application', () => {
  it('applies high-confidence facts/events/knowledge/plants and leaves low confidence pending', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const ids = candidateEntityIds(fixture)
      const candidates = mixedConfidenceCandidates(ids)
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates,
        chapterTime: { label: '雨夜', startTick: 10, endTick: 12 }
      })
      const chapterOrder = fixture.chapters.get(fixture.chapterId).chapter.order
      const dueChapterId = fixture.chapters.list()[1]!.id
      const beforeLedger = fixture.projectLedgerVersion()

      const view = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: fixture.revisionId,
        storyTimeLabel: '雨夜',
        storyTimeStartTick: 10,
        storyTimeEndTick: 12,
        verifiedLedgerVersion: beforeLedger + 1
      })
      expect(view.revision).toMatchObject({ status: 'canon' })
      expect(view.summary).toBe('第一章摘要。')
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger + 1)

      const factRows = fixture.sqlite
        .prepare<
          [],
          {
            id: string
            subject_id: string
            predicate: string
            object_id: string | null
            value_json: string | null
            valid_from_tick: number | null
            valid_to_tick: number | null
            time_precision: string
            revealed_in_chapter_id: string | null
            revealed_in_order: number | null
            asserted_in_chapter_id: string | null
            source_revision_id: string | null
            source_quote: string | null
            narrative_mode: string
            truth_status: string
            confidence: number
            status: string
          }
        >(
          `SELECT id, subject_id, predicate, object_id, value_json, valid_from_tick, valid_to_tick,
                  time_precision, revealed_in_chapter_id, revealed_in_order, asserted_in_chapter_id,
                  source_revision_id, source_quote, narrative_mode, truth_status, confidence, status
           FROM facts`
        )
        .all()
      expect(factRows).toHaveLength(1)
      const factRow = factRows[0]!
      expect(factRow).toMatchObject({
        subject_id: ids.hero,
        predicate: 'has_ability',
        object_id: null,
        valid_from_tick: null,
        valid_to_tick: null,
        time_precision: 'unknown',
        revealed_in_chapter_id: fixture.chapterId,
        revealed_in_order: chapterOrder,
        asserted_in_chapter_id: fixture.chapterId,
        source_revision_id: fixture.revisionId,
        source_quote: '雨落在城墙上',
        narrative_mode: 'reality',
        truth_status: 'true',
        confidence: 0.92,
        status: 'active'
      })
      expect(factRow.value_json).toBe(JSON.stringify('听见影子说话'))

      const revealRows = fixture.sqlite
        .prepare<
          [],
          {
            fact_id: string
            chapter_id: string
            sort_order: number
            truth_status: string
            narrative_mode: string
            source_revision_id: string | null
          }
        >(
          `SELECT fact_id, chapter_id, "order" AS sort_order, truth_status, narrative_mode, source_revision_id
           FROM fact_reveals`
        )
        .all()
      expect(revealRows).toEqual([
        {
          fact_id: factRow.id,
          chapter_id: fixture.chapterId,
          sort_order: chapterOrder,
          truth_status: 'true',
          narrative_mode: 'reality',
          source_revision_id: fixture.revisionId
        }
      ])

      const eventRows = fixture.sqlite
        .prepare<
          [],
          {
            chapter_id: string
            revision_id: string | null
            story_tick: number | null
            title: string
            participant_ids_json: string | null
            location_id: string | null
            narrative_mode: string
            truth_status: string
            source_quote: string | null
          }
        >(
          `SELECT chapter_id, revision_id, story_tick, title, participant_ids_json,
                  location_id, narrative_mode, truth_status, source_quote
           FROM events`
        )
        .all()
      expect(eventRows).toHaveLength(1)
      expect(eventRows[0]).toMatchObject({
        chapter_id: fixture.chapterId,
        revision_id: fixture.revisionId,
        story_tick: 10,
        title: '雨夜低语',
        location_id: ids.city,
        narrative_mode: 'reality',
        truth_status: 'true',
        source_quote: '钟声的结尾'
      })
      expect(eventRows[0]?.participant_ids_json).toBe(JSON.stringify([ids.hero]))

      const knowledgeRows = fixture.sqlite
        .prepare<
          [],
          {
            character_id: string
            target_type: string
            target_id: string | null
            proposition_text: string | null
            learned_at_tick: number | null
            learned_in_chapter_id: string | null
            learned_in_order: number | null
            status: string
            confidence: number
            source_revision_id: string | null
            source_quote: string | null
          }
        >(
          `SELECT character_id, target_type, target_id, proposition_text, learned_at_tick,
                  learned_in_chapter_id, learned_in_order, status, confidence,
                  source_revision_id, source_quote
           FROM knowledge`
        )
        .all()
      expect(knowledgeRows).toEqual([
        {
          character_id: ids.hero,
          target_type: 'entity',
          target_id: ids.city,
          proposition_text: null,
          learned_at_tick: 10,
          learned_in_chapter_id: fixture.chapterId,
          learned_in_order: chapterOrder,
          status: 'knows',
          confidence: 0.85,
          source_revision_id: fixture.revisionId,
          source_quote: '雨落在城墙上'
        }
      ])

      const foreshadowRows = fixture.sqlite
        .prepare<
          [],
          {
            id: string
            title: string
            planted_chapter_id: string | null
            due_by_chapter_id: string | null
            resolved_chapter_id: string | null
            status: string
            importance: string
            related_entity_ids_json: string | null
            setup_quote: string | null
            payoff_quote: string | null
          }
        >(
          `SELECT id, title, planted_chapter_id, due_by_chapter_id, resolved_chapter_id,
                  status, importance, related_entity_ids_json, setup_quote, payoff_quote
           FROM foreshadows`
        )
        .all()
      expect(foreshadowRows).toHaveLength(1)
      const foreshadowRow = foreshadowRows[0]!
      expect(foreshadowRow).toMatchObject({
        title: '青铜钥匙的秘密',
        planted_chapter_id: fixture.chapterId,
        due_by_chapter_id: dueChapterId,
        resolved_chapter_id: null,
        status: 'open',
        importance: 'medium',
        setup_quote: '钟声的结尾',
        payoff_quote: null
      })
      expect(foreshadowRow.related_entity_ids_json).toBe(JSON.stringify([ids.hero, ids.key]))

      const linkRows = fixture.sqlite
        .prepare<
          [],
          { foreshadow_id: string; chapter_id: string; kind: string; quote: string | null }
        >('SELECT foreshadow_id, chapter_id, kind, quote FROM foreshadow_links ORDER BY rowid')
        .all()
      expect(linkRows).toEqual([
        {
          foreshadow_id: foreshadowRow.id,
          chapter_id: fixture.chapterId,
          kind: 'plant',
          quote: '钟声的结尾'
        }
      ])

      const candidateRows = fixture.sqlite
        .prepare<
          [],
          { kind: string; confidence: number; status: string; resolved_at: string | null }
        >('SELECT kind, confidence, status, resolved_at FROM fact_candidates ORDER BY rowid')
        .all()
      expect(candidateRows.map((row) => [row.kind, row.confidence, row.status])).toEqual([
        ['fact', 0.92, 'accepted'],
        ['fact', 0.5, 'pending'],
        ['event', 0.9, 'accepted'],
        ['knowledge', 0.85, 'accepted'],
        ['foreshadow', 0.8, 'accepted']
      ])
      expect(
        candidateRows
          .filter((row) => row.status === 'accepted')
          .every((row) => row.resolved_at !== null)
      ).toBe(true)
      expect(candidateRows[1]?.resolved_at).toBeNull()

      const runRow = fixture.sqlite
        .prepare<[], { stats_json: string | null }>(
          'SELECT stats_json FROM extraction_runs ORDER BY rowid DESC LIMIT 1'
        )
        .get()
      expect(JSON.parse(runRow!.stats_json!)).toEqual({
        chapterTime: { label: '雨夜', startTick: 10, endTick: 12 },
        total: 5,
        pending: 1,
        accepted: 4,
        rejected: 0
      })
    } finally {
      dispose(fixture)
    }
  })

  it('applies accepted low-confidence candidates and never applies rejected ones', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const ids = candidateEntityIds(fixture)
      const candidates: ExtractionCandidate[] = [
        mixedConfidenceCandidates(ids)[0]!,
        {
          kind: 'fact',
          data: {
            subjectId: ids.city,
            predicate: 'relation',
            objectId: null,
            value: '守夜人',
            validFromTick: null,
            validToTick: null,
            timePrecision: 'unknown',
            narrativeMode: 'reality',
            truthStatus: 'true',
            quote: '低置信事实被接受。',
            confidence: 0.4
          }
        },
        {
          kind: 'event',
          data: {
            title: '被拒绝的高置信事件',
            description: '作者拒绝的事件。',
            participantIds: [],
            locationId: null,
            storyTick: null,
            narrativeMode: 'reality',
            truthStatus: 'true',
            quote: '被拒绝的高置信事件。',
            confidence: 0.9
          }
        },
        {
          kind: 'knowledge',
          data: {
            characterId: ids.hero,
            targetType: 'entity',
            targetId: ids.city,
            propositionText: null,
            learnedAtTick: 10,
            status: 'knows',
            quote: '低置信认知被接受。',
            confidence: 0.6
          }
        },
        {
          kind: 'foreshadow',
          data: {
            action: 'plant',
            title: '未决的低置信伏笔',
            description: '仍待作者确认。',
            relatedEntityIds: [],
            dueByChapterOrder: null,
            quote: '未决的低置信伏笔。',
            confidence: 0.7
          }
        }
      ]
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, { candidates })

      // Resolve before Canon: one low-confidence fact and knowledge accepted,
      // one high-confidence event rejected.
      const consistency = new ConsistencyRepository(fixture.sqlite)
      const views = consistency.listCandidates(fixture.chapterId)
      const lowFact = views.find(
        (view) => view.kind === 'fact' && view.confidence === 0.4
      )!
      const highEvent = views.find((view) => view.kind === 'event')!
      const knowledge = views.find((view) => view.kind === 'knowledge')!
      consistency.acceptCandidate(lowFact.id)
      consistency.acceptCandidate(knowledge.id)
      consistency.rejectCandidate(highEvent.id)

      // Resolution itself never writes the ledger; only Canon commit applies.
      expect(countTableRows(fixture.sqlite, 'facts')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'knowledge')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'events')).toBe(0)

      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      const factRows = fixture.sqlite
        .prepare<[], { confidence: number; status: string }>(
          'SELECT confidence, status FROM facts ORDER BY confidence'
        )
        .all()
      expect(factRows).toEqual([
        { confidence: 0.4, status: 'active' },
        { confidence: 0.92, status: 'active' }
      ])
      const knowledgeRows = fixture.sqlite
        .prepare<[], { confidence: number; status: string }>(
          'SELECT confidence, status FROM knowledge'
        )
        .all()
      expect(knowledgeRows).toEqual([{ confidence: 0.6, status: 'knows' }])
      expect(countTableRows(fixture.sqlite, 'events')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'foreshadows')).toBe(0)

      const candidateRows = fixture.sqlite
        .prepare<[], { kind: string; status: string; resolved_at: string | null }>(
          'SELECT kind, status, resolved_at FROM fact_candidates ORDER BY rowid'
        )
        .all()
      expect(candidateRows.map((row) => [row.kind, row.status])).toEqual([
        ['fact', 'accepted'],
        ['fact', 'accepted'],
        ['event', 'rejected'],
        ['knowledge', 'accepted'],
        ['foreshadow', 'pending']
      ])
      expect(candidateRows[4]?.resolved_at).toBeNull()

      const runRow = fixture.sqlite
        .prepare<[], { stats_json: string | null }>(
          'SELECT stats_json FROM extraction_runs ORDER BY rowid DESC LIMIT 1'
        )
        .get()
      expect(JSON.parse(runRow!.stats_json!)).toMatchObject({
        total: 5,
        pending: 1,
        accepted: 3,
        rejected: 1
      })
    } finally {
      dispose(fixture)
    }
  })

  it('carries an acceptance through re-analysis while high-confidence rows still auto-apply', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const ids = candidateEntityIds(fixture)
      const candidates = mixedConfidenceCandidates(ids)
      const consistency = new ConsistencyRepository(fixture.sqlite)

      // Batch 1: accept the low-confidence fact.
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates
      })
      const firstLow = consistency
        .listCandidates(fixture.chapterId)
        .find((view) => view.kind === 'fact' && view.confidence === 0.5)!
      expect(consistency.acceptCandidate(firstLow.id).status).toBe('accepted')
      const resolvedAt = fixture.sqlite
        .prepare<[string], { resolved_at: string | null }>(
          'SELECT resolved_at FROM fact_candidates WHERE id = ?'
        )
        .get(firstLow.id)?.resolved_at
      expect(resolvedAt).not.toBeNull()

      // Batches 2 and 3: the acceptance survives; superseded pending rows must
      // stay pending in the new working set (R19), not become ghost rejections.
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates
      })
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates
      })
      const views = consistency.listCandidates(fixture.chapterId)
      expect(
        views.map((view) => [view.kind, view.confidence, view.status])
      ).toEqual([
        ['foreshadow', 0.8, 'pending'],
        ['knowledge', 0.85, 'pending'],
        ['event', 0.9, 'pending'],
        ['fact', 0.5, 'accepted'],
        ['fact', 0.92, 'pending']
      ])
      const carriedLow = views.find(
        (view) => view.kind === 'fact' && view.confidence === 0.5
      )!
      expect(
        fixture.sqlite
          .prepare<[string], { status: string; resolved_at: string | null }>(
            'SELECT status, resolved_at FROM fact_candidates WHERE id = ?'
          )
          .get(carriedLow.id)
      ).toEqual({ status: 'accepted', resolved_at: resolvedAt })

      // High-confidence rows were never author-rejected, so commit still
      // auto-applies them alongside the carried acceptance.
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      expect(
        fixture.sqlite
          .prepare<[], { predicate: string; confidence: number }>(
            'SELECT predicate, confidence FROM facts ORDER BY rowid'
          )
          .all()
      ).toEqual([
        { predicate: 'has_ability', confidence: 0.92 },
        { predicate: 'owns', confidence: 0.5 }
      ])
      expect(countTableRows(fixture.sqlite, 'events')).toBe(1)
      expect(countTableRows(fixture.sqlite, 'knowledge')).toBe(1)
      expect(countTableRows(fixture.sqlite, 'foreshadows')).toBe(1)
    } finally {
      dispose(fixture)
    }
  })

  it('plants, mentions by normalized title, and leaves an unmatched mention pending', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const candidates: ExtractionCandidate[] = [
        {
          kind: 'foreshadow',
          data: {
            action: 'plant',
            title: 'The Bronze Key',
            description: '钥匙会开启无光之城。',
            relatedEntityIds: [],
            dueByChapterOrder: null,
            quote: '钟声的结尾',
            confidence: 0.9
          }
        },
        {
          kind: 'foreshadow',
          data: {
            action: 'mention',
            title: '  the bronze key  ',
            description: '钥匙再次被提起。',
            relatedEntityIds: [],
            dueByChapterOrder: null,
            quote: '雨落在城墙上',
            confidence: 0.9
          }
        },
        {
          kind: 'foreshadow',
          data: {
            action: 'mention',
            title: '并不存在的伏笔',
            description: '没有任何埋设。',
            relatedEntityIds: [],
            dueByChapterOrder: null,
            quote: '钟声的结尾',
            confidence: 0.9
          }
        }
      ]
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, { candidates })

      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      const foreshadowRows = fixture.sqlite
        .prepare<
          [],
          { id: string; title: string; status: string; due_by_chapter_id: string | null }
        >('SELECT id, title, status, due_by_chapter_id FROM foreshadows')
        .all()
      expect(foreshadowRows).toHaveLength(1)
      expect(foreshadowRows[0]).toMatchObject({
        title: 'The Bronze Key',
        status: 'open',
        due_by_chapter_id: null
      })

      const linkRows = fixture.sqlite
        .prepare<[], { foreshadow_id: string; kind: string; quote: string | null }>(
          'SELECT foreshadow_id, kind, quote FROM foreshadow_links ORDER BY rowid'
        )
        .all()
      expect(linkRows).toEqual([
        { foreshadow_id: foreshadowRows[0]!.id, kind: 'plant', quote: '钟声的结尾' },
        { foreshadow_id: foreshadowRows[0]!.id, kind: 'mention', quote: '雨落在城墙上' }
      ])

      const candidateRows = fixture.sqlite
        .prepare<[], { status: string }>('SELECT status FROM fact_candidates ORDER BY rowid')
        .all()
      expect(candidateRows).toEqual([
        { status: 'accepted' },
        { status: 'accepted' },
        { status: 'pending' }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('resolves an open foreshadow by normalized title on payoff', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const foreshadowId = newId()
      const plantedAt = nowIso()
      fixture.sqlite
        .prepare<[string, string, string, string, string]>(
          `INSERT INTO foreshadows
             (id, title, planted_chapter_id, status, importance, created_at, updated_at)
           VALUES (?, ?, ?, 'open', 'medium', ?, ?)`
        )
        .run(foreshadowId, '断裂的剑', fixture.chapterId, plantedAt, plantedAt)
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates: [
          {
            kind: 'foreshadow',
            data: {
              action: 'payoff',
              title: '  断裂的剑  ',
              description: '断裂的剑被拔出。',
              relatedEntityIds: [],
              dueByChapterOrder: null,
              quote: '钟声的结尾',
              confidence: 0.9
            }
          }
        ]
      })

      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      const foreshadowRows = fixture.sqlite
        .prepare<
          [string],
          { status: string; resolved_chapter_id: string | null; payoff_quote: string | null }
        >('SELECT status, resolved_chapter_id, payoff_quote FROM foreshadows WHERE id = ?')
        .all(foreshadowId)
      expect(foreshadowRows).toEqual([
        {
          status: 'resolved',
          resolved_chapter_id: fixture.chapterId,
          payoff_quote: '钟声的结尾'
        }
      ])

      const linkRows = fixture.sqlite
        .prepare<
          [],
          { foreshadow_id: string; chapter_id: string; kind: string; quote: string | null }
        >('SELECT foreshadow_id, chapter_id, kind, quote FROM foreshadow_links')
        .all()
      expect(linkRows).toEqual([
        {
          foreshadow_id: foreshadowId,
          chapter_id: fixture.chapterId,
          kind: 'payoff',
          quote: '钟声的结尾'
        }
      ])

      const candidateRow = fixture.sqlite
        .prepare<[], { status: string }>('SELECT status FROM fact_candidates')
        .get()
      expect(candidateRow).toEqual({ status: 'accepted' })
    } finally {
      dispose(fixture)
    }
  })

  it('rolls back every write when a high-confidence payoff has no open plant', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const ids = candidateEntityIds(fixture)
      const factCandidate = mixedConfidenceCandidates(ids)[0]!
      const payoffCandidate: ExtractionCandidate = {
        kind: 'foreshadow',
        data: {
          action: 'payoff',
          title: '不存在的伏笔',
          description: '没有埋设可以回收。',
          relatedEntityIds: [],
          dueByChapterOrder: null,
          quote: '钟声的结尾',
          confidence: 0.9
        }
      }
      const analysisStats = {
        chapterTime: DEFAULT_CHAPTER_TIME,
        total: 2,
        pending: 2,
        accepted: 0,
        rejected: 0
      }
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates: [factCandidate, payoffCandidate]
      })
      const beforeLedger = fixture.projectLedgerVersion()
      const beforeAudit = fixture.auditRows()

      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      )
      expect(error).toBeInstanceOf(AppError)
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('伏笔回收缺少埋设，请驳回该候选或先补充埋设')

      // The fact inserted before the failure, the chapter/summary/ledger
      // promotion, and the audit row are all rolled back.
      const view = fixture.chapters.get(fixture.chapterId)
      expect(view.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: null
      })
      expect(view.revision).toMatchObject({ status: 'draft' })
      expect(view.summary).toBe('第一章摘要。')
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger)
      expect(fixture.auditRows()).toEqual(beforeAudit)
      const summaryStatuses = fixture.sqlite
        .prepare<[], { status: string }>('SELECT status FROM summaries')
        .all()
      expect(summaryStatuses).toEqual([{ status: 'draft' }])

      for (const table of [
        'facts',
        'fact_reveals',
        'events',
        'knowledge',
        'foreshadows',
        'foreshadow_links'
      ]) {
        expect(countTableRows(fixture.sqlite, table)).toBe(0)
      }

      const candidateRows = fixture.sqlite
        .prepare<[], { status: string; resolved_at: string | null }>(
          'SELECT status, resolved_at FROM fact_candidates ORDER BY rowid'
        )
        .all()
      expect(candidateRows).toEqual([
        { status: 'pending', resolved_at: null },
        { status: 'pending', resolved_at: null }
      ])

      const runRow = fixture.sqlite
        .prepare<[], { stats_json: string | null }>('SELECT stats_json FROM extraction_runs')
        .get()
      expect(JSON.parse(runRow!.stats_json!)).toEqual(analysisStats)
    } finally {
      dispose(fixture)
    }
  })

  it('fails an accepted payoff without a plant, then commits once it is rejected', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const payoffCandidate: ExtractionCandidate = {
        kind: 'foreshadow',
        data: {
          action: 'payoff',
          title: '不存在的伏笔',
          description: '没有埋设可以回收。',
          relatedEntityIds: [],
          dueByChapterOrder: null,
          quote: '钟声的结尾',
          confidence: 0.5
        }
      }
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates: [payoffCandidate]
      })

      // Low confidence means L0 does not block; the author's acceptance is the
      // only reason the apply step sees this payoff.
      const consistency = new ConsistencyRepository(fixture.sqlite)
      const [candidate] = consistency.listCandidates(fixture.chapterId)
      expect(candidate!.status).toBe('pending')
      expect(consistency.acceptCandidate(candidate!.id).status).toBe('accepted')
      expect(fixture.chapters.get(fixture.chapterId).revision?.analysisStatus).toBe('ready')
      expect(consistency.listOpenBlockers(fixture.chapterId, fixture.revisionId)).toEqual([])

      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('伏笔回收缺少埋设，请驳回该候选或先补充埋设')
      expect(fixture.chapters.get(fixture.chapterId).chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: null
      })
      expect(
        fixture.sqlite
          .prepare<[string], { status: string }>(
            'SELECT status FROM fact_candidates WHERE id = ?'
          )
          .get(candidate!.id)
      ).toEqual({ status: 'accepted' })

      // R18 recovery: flipping the resolved draft candidate to rejected lets
      // the same commit succeed without applying the payoff.
      expect(consistency.rejectCandidate(candidate!.id).status).toBe('rejected')
      const committed = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: fixture.revisionId
      })
      expect(countTableRows(fixture.sqlite, 'foreshadows')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'foreshadow_links')).toBe(0)
      expect(
        fixture.sqlite
          .prepare<[string], { status: string }>(
            'SELECT status FROM fact_candidates WHERE id = ?'
          )
          .get(candidate!.id)
      ).toEqual({ status: 'rejected' })
    } finally {
      dispose(fixture)
    }
  })

  it('keeps an accepted unmatched mention visible and lets the author reject it', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const mentionCandidate: ExtractionCandidate = {
        kind: 'foreshadow',
        data: {
          action: 'mention',
          title: '并不存在的伏笔',
          description: '没有任何埋设。',
          relatedEntityIds: [],
          dueByChapterOrder: null,
          quote: '钟声的结尾',
          confidence: 0.5
        }
      }
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates: [mentionCandidate]
      })
      const consistency = new ConsistencyRepository(fixture.sqlite)
      const [candidate] = consistency.listCandidates(fixture.chapterId)
      expect(consistency.acceptCandidate(candidate!.id).status).toBe('accepted')

      // The accepted row stays visible (commit would otherwise leave it in a
      // state the author cannot act on).
      expect(consistency.listCandidates(fixture.chapterId)).toMatchObject([
        { id: candidate!.id, status: 'accepted' }
      ])

      // R18: it can still be flipped to rejected while the revision is a draft.
      expect(consistency.rejectCandidate(candidate!.id).status).toBe('rejected')
      expect(consistency.listCandidates(fixture.chapterId)).toMatchObject([
        { id: candidate!.id, status: 'rejected' }
      ])

      const committed = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      expect(committed.chapter.status).toBe('canon')
      expect(countTableRows(fixture.sqlite, 'foreshadows')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'foreshadow_links')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('reports a corrupt candidate payload as a typed error and rolls back', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const ids = candidateEntityIds(fixture)
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates: [mixedConfidenceCandidates(ids)[0]!]
      })
      fixture.sqlite
        .prepare<[string]>('UPDATE fact_candidates SET payload_json = ?')
        .run(JSON.stringify({ subjectId: 42 }))

      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      )
      expect(error).toBeInstanceOf(AppError)
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('抽取候选数据损坏，请重新分析')

      const view = fixture.chapters.get(fixture.chapterId)
      expect(view.chapter).toMatchObject({ status: 'drafting', canonRevisionId: null })
      expect(view.revision).toMatchObject({ status: 'draft' })
      expect(
        fixture.sqlite.prepare<[], { status: string }>('SELECT status FROM fact_candidates').get()
      ).toEqual({ status: 'pending' })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository revision commit', () => {
  it('replaces superseded facts, records a ready change set, and marks downstream dependents stale', () => {
    const fixture = createDependencyFixture()
    try {
      const beforeLedger = fixture.projectLedgerVersion()
      const revisionId = startAnalyzedRevision(fixture, fixture.chapterOneId, [])
      const view = fixture.chapters.commit(fixture.chapterOneId, revisionId)

      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: beforeLedger + 1
      })
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger + 1)

      const facts = readFactRows(fixture.sqlite)
      const oldFact = facts.find((row) => row.id === fixture.hasAbilityFactId)!
      expect(oldFact.status).toBe('superseded')
      expect(oldFact.superseded_by_id).toBeNull()
      expect(facts.find((row) => row.id === fixture.usesAbilityFactId)?.status).toBe('active')
      expect(readDependencyRows(fixture.sqlite)).toEqual([])

      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets).toHaveLength(1)
      const changeSet = changeSets[0]!
      expect(changeSet).toMatchObject({
        scope: 'chapter',
        target_id: fixture.chapterOneId,
        base_revision_id: fixture.chapterOneCanonRevisionId,
        new_revision_id: revisionId,
        status: 'ready',
        applied_at: null,
        summary: '第1章修订：移除 1 条、变更 0 条、新增 0 条事实，影响 1 个下游章节'
      })

      const items = readImpactItemRows(fixture.sqlite)
      expect(items).toHaveLength(1)
      const item = items[0]!
      expect(item).toMatchObject({
        change_set_id: changeSet.id,
        target_type: 'chapter',
        target_id: fixture.chapterTwoId,
        severity: 'blocker',
        status: 'pending',
        auto_fixable: 1,
        resolution_reason: null,
        resolved_at: null
      })
      expect(item.reason).toContain(
        '第1章《第一章 雨夜》的修订使事实「林昼 拥有能力：灵视」不再成立'
      )
      expect(item.reason).toContain('第2章《第二章 无光之城》仍依赖它（林昼 使用能力：灵视）')
      expect(item.suggested_fix ?? '').toContain('修订第2章《第二章 无光之城》')

      const evidence = readImpactEvidenceRows(fixture.sqlite)
      expect(evidence).toHaveLength(3)
      expect(evidence).toEqual(
        expect.arrayContaining([
          {
            impact_item_id: item.id,
            evidence_type: 'fact',
            evidence_id: fixture.hasAbilityFactId,
            quote: '雨落在城墙上'
          },
          {
            impact_item_id: item.id,
            evidence_type: 'fact',
            evidence_id: fixture.usesAbilityFactId,
            quote: '雨落在城墙上'
          },
          {
            impact_item_id: item.id,
            evidence_type: 'chapter',
            evidence_id: fixture.chapterTwoId,
            quote: null
          }
        ])
      )

      const chapters = readChapterConsistencyRows(fixture.sqlite)
      expect(chapters.find((row) => row.id === fixture.chapterOneId)).toMatchObject({
        status: 'canon',
        canon_revision_id: revisionId,
        consistency_status: 'ok',
        stale_since: null,
        verified_ledger_version: beforeLedger + 1
      })
      const chapterTwo = chapters.find((row) => row.id === fixture.chapterTwoId)!
      expect(chapterTwo.consistency_status).toBe('stale')
      expect(chapterTwo.stale_since).not.toBeNull()
      expect(chapters.find((row) => row.id === fixture.chapterThreeId)).toMatchObject({
        consistency_status: 'ok',
        stale_since: null
      })

      const revisions = readChapterRevisionRows(fixture.sqlite, fixture.chapterOneId)
      expect(
        revisions.find((row) => row.id === fixture.chapterOneCanonRevisionId)?.status
      ).toBe('superseded')
      expect(revisions.find((row) => row.id === revisionId)?.status).toBe('canon')
    } finally {
      dispose(fixture)
    }
  })

  it('supersedes unchanged facts with a superseded_by_id link, writes an applied empty change set, and replaces events/knowledge', () => {
    const fixture = createMaterializedFixture()
    try {
      const ids = candidateEntityIds(fixture)
      const chapterId = fixture.chapters.list()[0]!.id
      const firstCommit = commitFirstDraft(fixture, chapterId, [
        makeFactCandidate(ids.hero, 'has_ability', { value: '灵视' }),
        makeEventCandidate({ title: '旧事件', quote: '雨落在城墙上' }),
        makeKnowledgeCandidate(ids.hero, { targetId: ids.city, quote: '钟声的结尾' })
      ])
      const [oldFact] = readFactRows(fixture.sqlite)
      const oldEventId = fixture.sqlite
        .prepare<[], { id: string }>('SELECT id FROM events')
        .get()!.id
      const oldKnowledgeId = fixture.sqlite
        .prepare<[], { id: string }>('SELECT id FROM knowledge')
        .get()!.id

      const beforeLedger = fixture.projectLedgerVersion()
      const revisionId = startAnalyzedRevision(fixture, chapterId, [
        makeFactCandidate(ids.hero, 'has_ability', { value: '灵视' }),
        makeEventCandidate({ title: '新事件', quote: '钟声的结尾' }),
        makeKnowledgeCandidate(ids.hero, {
          targetId: ids.key,
          propositionText: '新的认知。',
          quote: '雨落在城墙上'
        })
      ])
      const view = fixture.chapters.commit(chapterId, revisionId)

      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: beforeLedger + 1
      })

      const facts = readFactRows(fixture.sqlite)
      expect(facts).toHaveLength(2)
      const superseded = facts.find((row) => row.id === oldFact!.id)!
      const active = facts.find((row) => row.status === 'active')!
      expect(superseded.status).toBe('superseded')
      expect(superseded.superseded_by_id).toBe(active.id)
      expect(active.id).not.toBe(oldFact!.id)
      expect(active.asserted_in_chapter_id).toBe(chapterId)
      expect(active.source_revision_id).toBe(revisionId)

      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets).toHaveLength(1)
      expect(changeSets[0]).toMatchObject({
        scope: 'chapter',
        target_id: chapterId,
        base_revision_id: firstCommit.revisionId,
        new_revision_id: revisionId,
        status: 'applied',
        summary: '第1章修订：移除 0 条、变更 0 条、新增 0 条事实，未影响下游章节'
      })
      expect(changeSets[0]!.applied_at).not.toBeNull()
      expect(readImpactItemRows(fixture.sqlite)).toEqual([])
      expect(readImpactEvidenceRows(fixture.sqlite)).toEqual([])

      const events = fixture.sqlite
        .prepare<[], { id: string; title: string }>('SELECT id, title FROM events')
        .all()
      expect(events).toHaveLength(1)
      expect(events[0]!.id).not.toBe(oldEventId)
      expect(events[0]!.title).toBe('新事件')

      const knowledge = fixture.sqlite
        .prepare<[], { id: string; proposition_text: string | null }>(
          'SELECT id, proposition_text FROM knowledge'
        )
        .all()
      expect(knowledge).toHaveLength(1)
      expect(knowledge[0]!.id).not.toBe(oldKnowledgeId)
      expect(knowledge[0]!.proposition_text).toBe('新的认知。')

      const chapters = readChapterConsistencyRows(fixture.sqlite)
      expect(
        chapters.every(
          (row) => row.consistency_status === 'ok' && row.stale_since === null
        )
      ).toBe(true)
      expect(readDependencyRows(fixture.sqlite)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('produces an impact when a revised fact value changes', () => {
    const fixture = createDependencyFixture('灵视')
    try {
      const hero = entityIdByName(fixture.sqlite, '林昼')
      const beforeLedger = fixture.projectLedgerVersion()
      const revisionId = startAnalyzedRevision(fixture, fixture.chapterOneId, [
        makeFactCandidate(hero, 'has_ability', { value: '预知' })
      ])
      const view = fixture.chapters.commit(fixture.chapterOneId, revisionId)

      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: beforeLedger + 1
      })

      const facts = readFactRows(fixture.sqlite)
      const oldFact = facts.find((row) => row.id === fixture.hasAbilityFactId)!
      const newFact = facts.find(
        (row) =>
          row.status === 'active' && row.asserted_in_chapter_id === fixture.chapterOneId
      )!
      expect(oldFact.status).toBe('superseded')
      expect(oldFact.superseded_by_id).toBeNull()
      expect(newFact.id).not.toBe(oldFact.id)
      expect(newFact.value_json).toBe(JSON.stringify('预知'))

      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets).toHaveLength(1)
      expect(changeSets[0]).toMatchObject({
        status: 'ready',
        summary: '第1章修订：移除 1 条、变更 0 条、新增 1 条事实，影响 1 个下游章节'
      })
      const items = readImpactItemRows(fixture.sqlite)
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        target_id: fixture.chapterTwoId,
        severity: 'blocker',
        status: 'pending'
      })
      expect(items[0]!.reason).toContain('林昼 拥有能力：灵视')
      expect(readDependencyRows(fixture.sqlite)).toEqual([])
      expect(
        readChapterConsistencyRows(fixture.sqlite).find(
          (row) => row.id === fixture.chapterTwoId
        )
      ).toMatchObject({ consistency_status: 'stale' })
    } finally {
      dispose(fixture)
    }
  })

  it('reuses a re-planted foreshadow thread instead of inserting a duplicate', () => {
    const fixture = createMaterializedFixture()
    try {
      const ids = candidateEntityIds(fixture)
      const chapterId = fixture.chapters.list()[0]!.id
      const thirdChapterId = fixture.chapters.list()[2]!.id
      commitFirstDraft(fixture, chapterId, [
        makeForeshadowCandidate('plant', '青铜钥匙的秘密', {
          description: '旧描述。',
          relatedEntityIds: [ids.hero],
          dueByChapterOrder: 2,
          quote: '雨落在城墙上',
          confidence: 0.9
        })
      ])
      const [original] = readForeshadowRows(fixture.sqlite)

      const beforeLedger = fixture.projectLedgerVersion()
      const revisionId = startAnalyzedRevision(fixture, chapterId, [
        makeForeshadowCandidate('plant', '  青铜钥匙的秘密  ', {
          description: '新描述。',
          relatedEntityIds: [ids.hero, ids.key],
          dueByChapterOrder: 3,
          quote: '钟声的结尾',
          confidence: 0.9
        })
      ])
      const view = fixture.chapters.commit(chapterId, revisionId)

      expect(view.chapter).toMatchObject({
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: beforeLedger + 1
      })
      const foreshadows = readForeshadowRows(fixture.sqlite)
      expect(foreshadows).toHaveLength(1)
      expect(foreshadows[0]).toMatchObject({
        id: original!.id,
        title: '青铜钥匙的秘密',
        description: '新描述。',
        due_by_chapter_id: thirdChapterId,
        status: 'open',
        resolved_chapter_id: null,
        setup_quote: '钟声的结尾',
        payoff_quote: null
      })
      expect(foreshadows[0]!.related_entity_ids_json).toBe(
        JSON.stringify([ids.hero, ids.key])
      )
      const links = fixture.sqlite
        .prepare<
          [],
          { foreshadow_id: string; chapter_id: string; kind: string; quote: string | null }
        >('SELECT foreshadow_id, chapter_id, kind, quote FROM foreshadow_links ORDER BY rowid')
        .all()
      expect(links).toEqual([
        {
          foreshadow_id: original!.id,
          chapter_id: chapterId,
          kind: 'plant',
          quote: '钟声的结尾'
        }
      ])
      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets).toHaveLength(1)
      expect(changeSets[0]).toMatchObject({
        status: 'applied',
        summary: '第1章修订：移除 0 条、变更 0 条、新增 0 条事实，未影响下游章节'
      })
      expect(readImpactItemRows(fixture.sqlite)).toEqual([])
      expect(
        readChapterConsistencyRows(fixture.sqlite).every(
          (row) => row.consistency_status === 'ok' && row.stale_since === null
        )
      ).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('abandons an open plant removed by a revision and deletes its plant link', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapterId = fixture.chapters.list()[0]!.id
      commitFirstDraft(fixture, chapterId, [
        makeForeshadowCandidate('plant', '旧伏笔', {
          quote: '雨落在城墙上',
          confidence: 0.9
        })
      ])
      const [planted] = readForeshadowRows(fixture.sqlite)
      expect(planted).toMatchObject({ status: 'open', payoff_quote: null })

      const revisionId = startAnalyzedRevision(fixture, chapterId, [])
      fixture.chapters.commit(chapterId, revisionId)

      expect(readForeshadowRows(fixture.sqlite)).toMatchObject([
        {
          id: planted!.id,
          status: 'abandoned',
          resolved_chapter_id: null,
          payoff_quote: null
        }
      ])
      expect(countTableRows(fixture.sqlite, 'foreshadow_links')).toBe(0)
      expect(readChangeSetRows(fixture.sqlite)[0]).toMatchObject({ status: 'applied' })
      expect(readImpactItemRows(fixture.sqlite)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('reopens an abandoned foreshadow when a later revision re-plants the same title', () => {
    const fixture = createMaterializedFixture()
    try {
      const ids = candidateEntityIds(fixture)
      const chapterId = fixture.chapters.list()[0]!.id
      commitFirstDraft(fixture, chapterId, [
        makeForeshadowCandidate('plant', '青铜钥匙的秘密', {
          description: '初版描述。',
          quote: '雨落在城墙上',
          confidence: 0.9
        })
      ])
      const [original] = readForeshadowRows(fixture.sqlite)

      // First revision removes the plant, abandoning the thread.
      const removalRevisionId = startAnalyzedRevision(fixture, chapterId, [])
      fixture.chapters.commit(chapterId, removalRevisionId)
      expect(readForeshadowRows(fixture.sqlite)).toMatchObject([
        {
          id: original!.id,
          status: 'abandoned',
          resolved_chapter_id: null,
          payoff_quote: null
        }
      ])
      expect(countTableRows(fixture.sqlite, 'foreshadow_links')).toBe(0)

      // Second revision re-plants the same normalized title: reuse + reopen.
      const replantRevisionId = startAnalyzedRevision(fixture, chapterId, [
        makeForeshadowCandidate('plant', '  青铜钥匙的秘密  ', {
          description: '重植描述。',
          relatedEntityIds: [ids.hero, ids.key],
          dueByChapterOrder: 2,
          quote: '钟声的结尾',
          confidence: 0.9
        })
      ])
      const view = fixture.chapters.commit(chapterId, replantRevisionId)
      expect(view.chapter.status).toBe('canon')
      const foreshadows = readForeshadowRows(fixture.sqlite)
      expect(foreshadows).toHaveLength(1)
      expect(foreshadows[0]).toMatchObject({
        id: original!.id,
        status: 'open',
        resolved_chapter_id: null,
        payoff_quote: null,
        description: '重植描述。',
        due_by_chapter_id: fixture.chapters.list()[1]!.id,
        setup_quote: '钟声的结尾'
      })
      expect(foreshadows[0]!.related_entity_ids_json).toBe(
        JSON.stringify([ids.hero, ids.key])
      )
      const links = fixture.sqlite
        .prepare<
          [],
          { foreshadow_id: string; chapter_id: string; kind: string; quote: string | null }
        >('SELECT foreshadow_id, chapter_id, kind, quote FROM foreshadow_links ORDER BY rowid')
        .all()
      expect(links).toEqual([
        {
          foreshadow_id: original!.id,
          chapter_id: chapterId,
          kind: 'plant',
          quote: '钟声的结尾'
        }
      ])
      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets).toHaveLength(2)
      expect(changeSets.find((row) => row.new_revision_id === replantRevisionId)).toMatchObject({
        status: 'applied'
      })
      expect(readImpactItemRows(fixture.sqlite)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('keeps a resolved foreshadow resolved when a re-plant still has a downstream payoff', () => {
    const fixture = createMaterializedFixture()
    try {
      const [chapterOne, chapterTwo] = fixture.chapters.list()
      commitFirstDraft(fixture, chapterOne!.id, [
        makeForeshadowCandidate('plant', '断裂的剑', {
          quote: '雨落在城墙上',
          confidence: 0.9
        })
      ])
      const [original] = readForeshadowRows(fixture.sqlite)
      commitFirstDraft(fixture, chapterTwo!.id, [
        makeForeshadowCandidate('payoff', '断裂的剑', {
          quote: '钟声的结尾',
          confidence: 0.9
        })
      ])

      const revisionId = startAnalyzedRevision(fixture, chapterOne!.id, [
        makeForeshadowCandidate('plant', '断裂的剑', {
          description: '重写描述。',
          quote: '雨落在城墙上',
          confidence: 0.9
        })
      ])
      fixture.chapters.commit(chapterOne!.id, revisionId)

      expect(readForeshadowRows(fixture.sqlite)).toMatchObject([
        {
          id: original!.id,
          status: 'resolved',
          resolved_chapter_id: chapterTwo!.id,
          payoff_quote: '钟声的结尾',
          description: '重写描述。'
        }
      ])
      const links = fixture.sqlite
        .prepare<
          [],
          { foreshadow_id: string; chapter_id: string; kind: string; quote: string | null }
        >('SELECT foreshadow_id, chapter_id, kind, quote FROM foreshadow_links ORDER BY rowid')
        .all()
      expect(links).toHaveLength(2)
      expect(links).toEqual(
        expect.arrayContaining([
          {
            foreshadow_id: original!.id,
            chapter_id: chapterTwo!.id,
            kind: 'payoff',
            quote: '钟声的结尾'
          },
          {
            foreshadow_id: original!.id,
            chapter_id: chapterOne!.id,
            kind: 'plant',
            quote: '雨落在城墙上'
          }
        ])
      )
      expect(readImpactItemRows(fixture.sqlite)).toEqual([])
      expect(
        readChangeSetRows(fixture.sqlite).find((row) => row.new_revision_id === revisionId)
      ).toMatchObject({ status: 'applied' })
    } finally {
      dispose(fixture)
    }
  })

  it('records a high impact when a removed plant still has a downstream payoff', () => {
    const fixture = createMaterializedFixture()
    try {
      const [chapterOne, chapterTwo] = fixture.chapters.list()
      commitFirstDraft(fixture, chapterOne!.id, [
        makeForeshadowCandidate('plant', '断裂的剑', {
          description: '旧伏笔。',
          quote: '雨落在城墙上',
          confidence: 0.9
        })
      ])
      const [foreshadow] = readForeshadowRows(fixture.sqlite)
      commitFirstDraft(fixture, chapterTwo!.id, [
        makeForeshadowCandidate('payoff', '断裂的剑', {
          description: '回收。',
          quote: '钟声的结尾',
          confidence: 0.9
        })
      ])
      expect(readForeshadowRows(fixture.sqlite)[0]).toMatchObject({
        status: 'resolved',
        resolved_chapter_id: chapterTwo!.id,
        payoff_quote: '钟声的结尾'
      })

      const beforeLedger = fixture.projectLedgerVersion()
      const revisionId = startAnalyzedRevision(fixture, chapterOne!.id, [])
      const view = fixture.chapters.commit(chapterOne!.id, revisionId)

      expect(view.chapter).toMatchObject({
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: beforeLedger + 1
      })
      expect(readForeshadowRows(fixture.sqlite)).toMatchObject([
        {
          id: foreshadow!.id,
          status: 'resolved',
          resolved_chapter_id: chapterTwo!.id,
          payoff_quote: '钟声的结尾'
        }
      ])
      const links = fixture.sqlite
        .prepare<
          [],
          { foreshadow_id: string; chapter_id: string; kind: string; quote: string | null }
        >('SELECT foreshadow_id, chapter_id, kind, quote FROM foreshadow_links ORDER BY rowid')
        .all()
      expect(links).toEqual([
        {
          foreshadow_id: foreshadow!.id,
          chapter_id: chapterTwo!.id,
          kind: 'payoff',
          quote: '钟声的结尾'
        }
      ])

      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets).toHaveLength(1)
      expect(changeSets[0]).toMatchObject({
        status: 'ready',
        summary: '第1章修订：移除 0 条、变更 0 条、新增 0 条事实，影响 1 个下游章节'
      })
      const items = readImpactItemRows(fixture.sqlite)
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        change_set_id: changeSets[0]!.id,
        target_type: 'chapter',
        target_id: chapterTwo!.id,
        severity: 'high',
        status: 'pending',
        auto_fixable: 1
      })
      expect(items[0]!.reason).toContain(
        '第1章《第一章 雨夜》的修订移除了伏笔「断裂的剑」的埋设'
      )
      expect(items[0]!.reason).toContain('第2章《第二章 无光之城》的伏笔回收仍依赖它')
      const evidence = readImpactEvidenceRows(fixture.sqlite)
      expect(evidence).toHaveLength(3)
      expect(evidence).toEqual(
        expect.arrayContaining([
          {
            impact_item_id: items[0]!.id,
            evidence_type: 'chapter',
            evidence_id: chapterTwo!.id,
            quote: null
          },
          {
            impact_item_id: items[0]!.id,
            evidence_type: 'quote',
            evidence_id: null,
            quote: '钟声的结尾'
          },
          {
            impact_item_id: items[0]!.id,
            evidence_type: 'chapter',
            evidence_id: chapterOne!.id,
            quote: null
          }
        ])
      )
      const chapters = readChapterConsistencyRows(fixture.sqlite)
      expect(chapters.find((row) => row.id === chapterTwo!.id)).toMatchObject({
        consistency_status: 'stale'
      })
      expect(chapters.find((row) => row.id === chapterOne!.id)).toMatchObject({
        consistency_status: 'ok',
        stale_since: null
      })
    } finally {
      dispose(fixture)
    }
  })

  it('reverts a payoff resolved in the revised chapter when it is no longer paid off', () => {
    const fixture = createMaterializedFixture()
    try {
      const [chapterOne, chapterTwo] = fixture.chapters.list()
      commitFirstDraft(fixture, chapterOne!.id, [
        makeForeshadowCandidate('plant', '断裂的剑', {
          quote: '雨落在城墙上',
          confidence: 0.9
        })
      ])
      const [foreshadow] = readForeshadowRows(fixture.sqlite)
      commitFirstDraft(fixture, chapterTwo!.id, [
        makeForeshadowCandidate('payoff', '断裂的剑', {
          quote: '钟声的结尾',
          confidence: 0.9
        })
      ])
      expect(readForeshadowRows(fixture.sqlite)[0]).toMatchObject({
        status: 'resolved',
        resolved_chapter_id: chapterTwo!.id
      })

      const beforeLedger = fixture.projectLedgerVersion()
      const revisionId = startAnalyzedRevision(fixture, chapterTwo!.id, [])
      const view = fixture.chapters.commit(chapterTwo!.id, revisionId)

      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: revisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: beforeLedger + 1
      })
      expect(readForeshadowRows(fixture.sqlite)).toMatchObject([
        {
          id: foreshadow!.id,
          status: 'open',
          resolved_chapter_id: null,
          payoff_quote: null
        }
      ])
      const links = fixture.sqlite
        .prepare<
          [],
          { foreshadow_id: string; chapter_id: string; kind: string; quote: string | null }
        >('SELECT foreshadow_id, chapter_id, kind, quote FROM foreshadow_links ORDER BY rowid')
        .all()
      expect(links).toEqual([
        {
          foreshadow_id: foreshadow!.id,
          chapter_id: chapterOne!.id,
          kind: 'plant',
          quote: '雨落在城墙上'
        }
      ])
      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets).toHaveLength(1)
      expect(changeSets[0]).toMatchObject({
        scope: 'chapter',
        target_id: chapterTwo!.id,
        status: 'applied',
        summary: '第2章修订：移除 0 条、变更 0 条、新增 0 条事实，未影响下游章节'
      })
      expect(changeSets[0]!.applied_at).not.toBeNull()
      expect(readImpactItemRows(fixture.sqlite)).toEqual([])
      expect(
        readChapterConsistencyRows(fixture.sqlite).every(
          (row) => row.consistency_status === 'ok' && row.stale_since === null
        )
      ).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('abandons a reverted payoff when its plant was already removed from another chapter', () => {
    const fixture = createMaterializedFixture()
    try {
      const [chapterOne, chapterTwo] = fixture.chapters.list()
      commitFirstDraft(fixture, chapterOne!.id, [
        makeForeshadowCandidate('plant', '断裂的剑', {
          quote: '雨落在城墙上',
          confidence: 0.9
        })
      ])
      const [foreshadow] = readForeshadowRows(fixture.sqlite)
      commitFirstDraft(fixture, chapterTwo!.id, [
        makeForeshadowCandidate('payoff', '断裂的剑', {
          quote: '钟声的结尾',
          confidence: 0.9
        })
      ])

      // Chapter 1 revision removes the only plant; the resolved thread stays
      // for impact reporting and targets chapter 2 with a high impact.
      const chapterOneRevision = startAnalyzedRevision(fixture, chapterOne!.id, [])
      fixture.chapters.commit(chapterOne!.id, chapterOneRevision)
      expect(readForeshadowRows(fixture.sqlite)).toMatchObject([
        {
          id: foreshadow!.id,
          status: 'resolved',
          resolved_chapter_id: chapterTwo!.id
        }
      ])
      expect(readImpactItemRows(fixture.sqlite)[0]).toMatchObject({
        target_id: chapterTwo!.id,
        severity: 'high',
        status: 'pending'
      })

      // Repairing chapter 2 removes the payoff. No plant link remains anywhere,
      // so the thread must be abandoned rather than raised as a ghost open row.
      const chapterTwoRevision = startAnalyzedRevision(fixture, chapterTwo!.id, [])
      const view = fixture.chapters.commit(chapterTwo!.id, chapterTwoRevision)
      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: chapterTwoRevision,
        consistencyStatus: 'ok',
        staleSince: null
      })
      expect(view.chapter.verifiedLedgerVersion).toBe(fixture.projectLedgerVersion())
      expect(readForeshadowRows(fixture.sqlite)).toMatchObject([
        {
          id: foreshadow!.id,
          status: 'abandoned',
          resolved_chapter_id: null,
          payoff_quote: null
        }
      ])
      expect(countTableRows(fixture.sqlite, 'foreshadow_links')).toBe(0)
      expect(readImpactItemRows(fixture.sqlite)[0]).toMatchObject({
        status: 'applied',
        resolution_reason: '章节已重新定稿'
      })
      const changeSets = readChangeSetRows(fixture.sqlite)
      const chapterOneSet = changeSets.find(
        (row) => row.new_revision_id === chapterOneRevision
      )!
      expect(chapterOneSet.status).toBe('applied')
      expect(chapterOneSet.applied_at).not.toBeNull()
      const chapterTwoSet = changeSets.find(
        (row) => row.new_revision_id === chapterTwoRevision
      )!
      expect(chapterTwoSet.status).toBe('applied')

      // The abandoned thread never enters subsequent state slices.
      const consistency = new ConsistencyRepository(fixture.sqlite)
      expect(consistency.stateSlice(2, null).foreshadows).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('marks pending impacts targeting a recommitted chapter applied and clears its stale mark', () => {
    const fixture = createDependencyFixture()
    try {
      const firstRevisionId = startAnalyzedRevision(fixture, fixture.chapterOneId, [])
      fixture.chapters.commit(fixture.chapterOneId, firstRevisionId)
      const [firstChangeSet] = readChangeSetRows(fixture.sqlite)
      const [firstItem] = readImpactItemRows(fixture.sqlite)
      expect(firstChangeSet).toMatchObject({ status: 'ready' })
      expect(firstItem).toMatchObject({
        target_id: fixture.chapterTwoId,
        status: 'pending'
      })

      const beforeSecondLedger = fixture.projectLedgerVersion()
      const secondRevisionId = startAnalyzedRevision(fixture, fixture.chapterTwoId, [])
      const view = fixture.chapters.commit(fixture.chapterTwoId, secondRevisionId)

      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: secondRevisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: beforeSecondLedger + 1
      })
      expect(fixture.projectLedgerVersion()).toBe(beforeSecondLedger + 1)

      const items = readImpactItemRows(fixture.sqlite)
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        id: firstItem!.id,
        status: 'applied',
        resolution_reason: '章节已重新定稿'
      })
      expect(items[0]!.resolved_at).not.toBeNull()
      expect(readImpactEvidenceRows(fixture.sqlite)).toHaveLength(3)

      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets).toHaveLength(2)
      const updatedFirst = changeSets.find((row) => row.id === firstChangeSet!.id)!
      expect(updatedFirst.status).toBe('applied')
      expect(updatedFirst.applied_at).not.toBeNull()
      const secondChangeSet = changeSets.find((row) => row.id !== firstChangeSet!.id)!
      expect(secondChangeSet).toMatchObject({
        scope: 'chapter',
        target_id: fixture.chapterTwoId,
        base_revision_id: fixture.chapterTwoCanonRevisionId,
        new_revision_id: secondRevisionId,
        status: 'applied',
        summary: '第2章修订：移除 1 条、变更 0 条、新增 0 条事实，未影响下游章节'
      })
      expect(secondChangeSet.applied_at).not.toBeNull()

      const chapters = readChapterConsistencyRows(fixture.sqlite)
      expect(chapters.find((row) => row.id === fixture.chapterTwoId)).toMatchObject({
        status: 'canon',
        canon_revision_id: secondRevisionId,
        consistency_status: 'ok',
        stale_since: null,
        verified_ledger_version: beforeSecondLedger + 1
      })
      expect(chapters.find((row) => row.id === fixture.chapterOneId)).toMatchObject({
        consistency_status: 'ok',
        stale_since: null
      })
    } finally {
      dispose(fixture)
    }
  })

  it('invalidates a downstream ready draft analysis on upstream revision commit until re-analysis', () => {
    const fixture = createDependencyFixture()
    try {
      const hero = entityIdByName(fixture.sqlite, '林昼')
      const started = fixture.chapters.startRevision(fixture.chapterTwoId)
      const downstreamDraftId = started.revision!.id
      makeAnalysisReady(fixture.sqlite, fixture.chapterTwoId, downstreamDraftId, {
        candidates: [makeFactCandidate(hero, 'uses_ability', { value: '灵视' })]
      })
      const ledgerBeforeUpstream = fixture.projectLedgerVersion()

      const upstreamRevisionId = startAnalyzedRevision(fixture, fixture.chapterOneId, [])
      fixture.chapters.commit(fixture.chapterOneId, upstreamRevisionId)

      // The downstream draft's old-ledger analysis is invalidated; canon revision is untouched.
      const downstreamRevisions = readChapterRevisionRows(fixture.sqlite, fixture.chapterTwoId)
      expect(
        downstreamRevisions.find((row) => row.id === downstreamDraftId)
      ).toMatchObject({
        status: 'draft',
        analysis_status: 'stale',
        analysis_error: null
      })
      expect(
        downstreamRevisions.find((row) => row.id === fixture.chapterTwoCanonRevisionId)
      ).toMatchObject({
        status: 'canon',
        analysis_status: 'ready'
      })

      let chapters = readChapterConsistencyRows(fixture.sqlite)
      const staleChapter = chapters.find((row) => row.id === fixture.chapterTwoId)!
      expect(staleChapter.consistency_status).toBe('stale')
      expect(staleChapter.stale_since).not.toBeNull()
      const impactBefore = readImpactItemRows(fixture.sqlite)
      expect(impactBefore).toHaveLength(1)
      expect(impactBefore[0]).toMatchObject({
        target_id: fixture.chapterTwoId,
        status: 'pending'
      })
      expect(fixture.projectLedgerVersion()).toBe(ledgerBeforeUpstream + 1)

      // Committing the stale-analysis draft is rejected and clears no debt.
      const rejected = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterTwoId, downstreamDraftId)
      )
      expect(rejected.code).toBe('INVALID_INPUT')
      expect(rejected.message).toBe('请先完成本章分析')
      chapters = readChapterConsistencyRows(fixture.sqlite)
      expect(chapters.find((row) => row.id === fixture.chapterTwoId)?.consistency_status).toBe(
        'stale'
      )
      expect(readImpactItemRows(fixture.sqlite)[0]?.status).toBe('pending')
      expect(fixture.projectLedgerVersion()).toBe(ledgerBeforeUpstream + 1)

      // Re-analysis + commit of the downstream draft resolves the debt honestly.
      makeAnalysisReady(fixture.sqlite, fixture.chapterTwoId, downstreamDraftId, {
        candidates: [makeFactCandidate(hero, 'status', { value: '平静' })]
      })
      const ledgerBeforeRecommit = fixture.projectLedgerVersion()
      const view = fixture.chapters.commit(fixture.chapterTwoId, downstreamDraftId)
      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: downstreamDraftId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: ledgerBeforeRecommit + 1
      })
      expect(readImpactItemRows(fixture.sqlite)[0]).toMatchObject({
        status: 'applied',
        resolution_reason: '章节已重新定稿'
      })
      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets.find((row) => row.target_id === fixture.chapterOneId)?.status).toBe(
        'applied'
      )
      expect(
        readChapterRevisionRows(fixture.sqlite, fixture.chapterTwoId).find(
          (row) => row.id === downstreamDraftId
        )
      ).toMatchObject({ status: 'canon', analysis_status: 'ready' })
    } finally {
      dispose(fixture)
    }
  })

  it('rebuilds rule dependencies on a first commit without creating a change set', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const ids = candidateEntityIds(fixture)
      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId, {
        candidates: [
          makeFactCandidate(ids.hero, 'has_ability', { value: '灵视' }),
          makeFactCandidate(ids.hero, 'uses_ability', {
            value: '灵视',
            quote: '钟声的结尾'
          })
        ]
      })
      const beforeLedger = fixture.projectLedgerVersion()
      const view = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: fixture.revisionId,
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: beforeLedger + 1
      })
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger + 1)
      expect(readChangeSetRows(fixture.sqlite)).toEqual([])
      expect(readImpactItemRows(fixture.sqlite)).toEqual([])
      expect(readImpactEvidenceRows(fixture.sqlite)).toEqual([])

      const facts = readFactRows(fixture.sqlite)
      const hasAbility = facts.find((row) => row.predicate === 'has_ability')!
      const usesAbility = facts.find((row) => row.predicate === 'uses_ability')!
      expect(hasAbility.status).toBe('active')
      expect(usesAbility.status).toBe('active')
      expect(readDependencyRows(fixture.sqlite)).toEqual([
        expect.objectContaining({
          from_fact_id: usesAbility.id,
          to_fact_id: hasAbility.id,
          relation: 'requires',
          confidence: 1,
          source: 'rule',
          status: 'active'
        })
      ])
      expect(
        readChapterConsistencyRows(fixture.sqlite).every(
          (row) => row.consistency_status === 'ok' && row.stale_since === null
        )
      ).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('rolls back all new tables, dependencies, stale marks, and ledger version on a late failure', () => {
    const fixture = createDependencyFixture()
    try {
      const hero = entityIdByName(fixture.sqlite, '林昼')
      const revisionId = startAnalyzedRevision(fixture, fixture.chapterOneId, [
        makeFactCandidate(hero, 'has_ability', { value: '预知' })
      ])
      fixture.sqlite.exec(
        "CREATE TRIGGER fail_commit_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'injected commit failure'); END"
      )
      const beforeFacts = readFactRows(fixture.sqlite)
      const beforeDeps = readDependencyRows(fixture.sqlite)
      const beforeChapters = readChapterConsistencyRows(fixture.sqlite)
      const beforeLedger = fixture.projectLedgerVersion()
      const beforeCandidates = readCandidateRows(fixture.sqlite)
      const beforeRevisions = readChapterRevisionRows(fixture.sqlite, fixture.chapterOneId)
      const beforeSummaries = readChapterSummaryRows(fixture.sqlite, fixture.chapterOneId)

      expect(() => fixture.chapters.commit(fixture.chapterOneId, revisionId)).toThrow(
        /injected commit failure/
      )

      expect(readFactRows(fixture.sqlite)).toEqual(beforeFacts)
      expect(readDependencyRows(fixture.sqlite)).toEqual(beforeDeps)
      expect(readChapterConsistencyRows(fixture.sqlite)).toEqual(beforeChapters)
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger)
      expect(readChangeSetRows(fixture.sqlite)).toEqual([])
      expect(readImpactItemRows(fixture.sqlite)).toEqual([])
      expect(readImpactEvidenceRows(fixture.sqlite)).toEqual([])
      expect(readCandidateRows(fixture.sqlite)).toEqual(beforeCandidates)
      expect(readChapterRevisionRows(fixture.sqlite, fixture.chapterOneId)).toEqual(
        beforeRevisions
      )
      expect(readChapterSummaryRows(fixture.sqlite, fixture.chapterOneId)).toEqual(
        beforeSummaries
      )
      expect(countTableRows(fixture.sqlite, 'events')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'knowledge')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'foreshadows')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'foreshadow_links')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('reports malformed candidate JSON as a typed error on a revision commit and rolls back', () => {
    const fixture = createDependencyFixture()
    try {
      const hero = entityIdByName(fixture.sqlite, '林昼')
      const revisionId = startAnalyzedRevision(fixture, fixture.chapterOneId, [
        makeFactCandidate(hero, 'has_ability', { value: '预知' })
      ])
      // Raw invalid JSON would make Drizzle's JSON-mode mapper throw a generic
      // SyntaxError; commit must map it to the author-facing typed error.
      fixture.sqlite
        .prepare<[string, string]>(
          'UPDATE fact_candidates SET payload_json = ? WHERE revision_id = ?'
        )
        .run('{broken json', revisionId)
      const beforeFacts = readFactRows(fixture.sqlite)
      const beforeDeps = readDependencyRows(fixture.sqlite)
      const beforeChapters = readChapterConsistencyRows(fixture.sqlite)
      const beforeLedger = fixture.projectLedgerVersion()
      const beforeCandidates = readCandidateRows(fixture.sqlite)

      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterOneId, revisionId)
      )
      expect(error).toBeInstanceOf(AppError)
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('抽取候选数据损坏，请重新分析')

      expect(readFactRows(fixture.sqlite)).toEqual(beforeFacts)
      expect(readDependencyRows(fixture.sqlite)).toEqual(beforeDeps)
      expect(readChapterConsistencyRows(fixture.sqlite)).toEqual(beforeChapters)
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger)
      expect(readCandidateRows(fixture.sqlite)).toEqual(beforeCandidates)
      expect(readChangeSetRows(fixture.sqlite)).toEqual([])
      expect(readImpactItemRows(fixture.sqlite)).toEqual([])
      expect(readImpactEvidenceRows(fixture.sqlite)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('keeps the commit gate closed on open L0 blockers during a revision commit', () => {
    const fixture = createDependencyFixture()
    try {
      const hero = entityIdByName(fixture.sqlite, '林昼')
      const started = fixture.chapters.startRevision(fixture.chapterOneId)
      const revisionId = started.revision!.id
      makeAnalysisReady(fixture.sqlite, fixture.chapterOneId, revisionId, {
        candidates: [makeFactCandidate(hero, 'has_ability', { value: '预知' })],
        issues: [makeL0Issue({ severity: 'blocker', dedupKey: 'l0:revision-blocker' })]
      })
      const beforeLedger = fixture.projectLedgerVersion()
      const beforeFacts = readFactRows(fixture.sqlite)
      const beforeDeps = readDependencyRows(fixture.sqlite)
      const beforeChapters = readChapterConsistencyRows(fixture.sqlite)
      const beforeCandidates = readCandidateRows(fixture.sqlite)

      const error = captureAppError(() =>
        fixture.chapters.commit(fixture.chapterOneId, revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('本章存在未解决的硬冲突')

      expect(fixture.projectLedgerVersion()).toBe(beforeLedger)
      expect(readFactRows(fixture.sqlite)).toEqual(beforeFacts)
      expect(readDependencyRows(fixture.sqlite)).toEqual(beforeDeps)
      expect(readChapterConsistencyRows(fixture.sqlite)).toEqual(beforeChapters)
      expect(readCandidateRows(fixture.sqlite)).toEqual(beforeCandidates)
      expect(readChangeSetRows(fixture.sqlite)).toEqual([])
      expect(readImpactItemRows(fixture.sqlite)).toEqual([])
      expect(fixture.chapters.get(fixture.chapterOneId).chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: fixture.chapterOneCanonRevisionId
      })
      expect(
        beforeCandidates
          .filter((row) => row.revision_id === revisionId)
          .every((row) => row.status === 'pending')
      ).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('marks pending impacts applied on a first commit and clears the stale mark', () => {
    const fixture = createDraftFixture({ analyze: false })
    try {
      const inserted = insertChangeSetInTx(
        fixture.sqlite,
        {
          scope: 'chapter',
          targetId: 'earlier-chapter',
          baseRevisionId: null,
          newRevisionId: null,
          summary: '先前修订。',
          items: [
            {
              targetType: 'chapter',
              targetId: fixture.chapterId,
              targetChapterId: fixture.chapterId,
              targetChapterOrder: 1,
              targetChapterTitle: '第一章 雨夜',
              severity: 'blocker',
              reason: '先前影响。',
              suggestedFix: '重新定稿。',
              autoFixable: true,
              evidence: []
            }
          ]
        },
        nowIso()
      )
      expect(
        readChapterConsistencyRows(fixture.sqlite).find(
          (row) => row.id === fixture.chapterId
        )
      ).toMatchObject({ consistency_status: 'stale' })

      makeAnalysisReady(fixture.sqlite, fixture.chapterId, fixture.revisionId)
      const beforeLedger = fixture.projectLedgerVersion()
      const view = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      expect(view.chapter).toMatchObject({
        status: 'canon',
        consistencyStatus: 'ok',
        staleSince: null,
        verifiedLedgerVersion: beforeLedger + 1
      })
      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets).toHaveLength(1)
      expect(changeSets[0]).toMatchObject({
        id: inserted.changeSetId,
        status: 'applied'
      })
      expect(changeSets[0]!.applied_at).not.toBeNull()
      const items = readImpactItemRows(fixture.sqlite)
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        id: inserted.itemIds[0],
        status: 'applied',
        resolution_reason: '章节已重新定稿'
      })
      expect(items[0]!.resolved_at).not.toBeNull()
      expect(
        readChapterConsistencyRows(fixture.sqlite).find(
          (row) => row.id === fixture.chapterId
        )
      ).toMatchObject({
        consistency_status: 'ok',
        stale_since: null,
        verified_ledger_version: beforeLedger + 1
      })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.listRevisions', () => {
  it('returns draft, canon, and superseded revisions newest first with full view mapping', () => {
    const fixture = createRevisionHistoryFixture()
    try {
      const started = fixture.chapters.startRevision(fixture.chapterId)
      const revisions = fixture.chapters.listRevisions(fixture.chapterId)
      expect(revisions).toHaveLength(3)
      expect(revisions.map((revision) => revision.revisionNo)).toEqual([3, 2, 1])
      expect(revisions.map((revision) => revision.status)).toEqual([
        'draft',
        'canon',
        'superseded'
      ])
      for (const revision of revisions) {
        expect(revision.chapterId).toBe(fixture.chapterId)
        expect(ChapterRevisionViewSchema.safeParse(revision).success).toBe(true)
      }
      expect(revisions[0]).toMatchObject({
        id: started.revision!.id,
        revisionNo: 3,
        parentRevisionId: fixture.v2RevisionId,
        rootRevisionId: fixture.v1RevisionId,
        content: fixture.v2Content,
        format: 'markdown',
        source: 'human',
        model: null,
        promptVersionId: null,
        status: 'draft',
        wordCount: countCharacters(fixture.v2Content),
        diffSummary: null,
        analysisStatus: 'none',
        analysisError: null,
        approvedAt: null,
        createdAt: expect.any(String)
      })
      expect(revisions[1]).toMatchObject({
        id: fixture.v2RevisionId,
        revisionNo: 2,
        parentRevisionId: fixture.v1RevisionId,
        rootRevisionId: fixture.v1RevisionId,
        content: fixture.v2Content,
        format: 'markdown',
        source: 'ai',
        model: 'm',
        promptVersionId: 'chapter.generate.v1',
        status: 'canon',
        wordCount: countCharacters(fixture.v2Content),
        diffSummary: null,
        analysisStatus: 'ready',
        analysisError: null,
        approvedAt: expect.any(String),
        createdAt: expect.any(String)
      })
      expect(revisions[2]).toMatchObject({
        id: fixture.v1RevisionId,
        revisionNo: 1,
        parentRevisionId: null,
        rootRevisionId: fixture.v1RevisionId,
        content: fixture.v1Content,
        format: 'markdown',
        source: 'ai',
        model: 'm',
        promptVersionId: 'chapter.generate.v1',
        status: 'superseded',
        wordCount: countCharacters(fixture.v1Content),
        diffSummary: null,
        analysisStatus: 'ready',
        analysisError: null,
        approvedAt: expect.any(String),
        createdAt: expect.any(String)
      })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects an unknown chapter', () => {
    const fixture = createMaterializedFixture()
    try {
      const error = captureAppError(() =>
        fixture.chapters.listRevisions('missing-chapter')
      )
      expect(error.code).toBe('NOT_FOUND')
      expect(error.message).toBe('章节不存在')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.rollbackToRevision', () => {
  it('stages a draft copying the target content and historical summary without changing canon', () => {
    const fixture = createRevisionHistoryFixture()
    try {
      const { chapterId, v1RevisionId, v2RevisionId } = fixture
      fixture.sqlite
        .prepare<[string, string]>('UPDATE chapter_revisions SET format = ? WHERE id = ?')
        .run('plain-text', v1RevisionId)
      seedChapterSummary(fixture.sqlite, {
        id: 'stale-draft-summary',
        chapterId,
        content: '待废弃草稿摘要。',
        sourceRevisionIds: [v2RevisionId],
        version: 5,
        status: 'draft',
        createdAt: '2999-01-01T00:00:00.000Z'
      })

      const beforeLedger = fixture.projectLedgerVersion()
      const beforeChapter = readChapterRollbackStates(fixture.sqlite).find(
        (row) => row.id === chapterId
      )!
      const beforeRevisions = readChapterRevisionRows(fixture.sqlite, chapterId)
      const beforeV1 = beforeRevisions.find((row) => row.id === v1RevisionId)!
      const beforeV2 = beforeRevisions.find((row) => row.id === v2RevisionId)!
      const beforeSummaries = readChapterSummaryRows(fixture.sqlite, chapterId)
      const beforeHistorical = beforeSummaries.find((row) => row.id === fixture.v1SummaryId)!
      const beforeActive = beforeSummaries.find((row) => row.id === fixture.v2SummaryId)!

      const view = fixture.chapters.rollbackToRevision(chapterId, v1RevisionId)
      expect(ChapterViewSchema.safeParse(view).success).toBe(true)
      const newRevisionId = view.revision!.id
      const newSummaryId = view.chapter.summaryId!
      expect(newRevisionId).not.toBe(v1RevisionId)
      expect(newRevisionId).not.toBe(v2RevisionId)
      expect(newSummaryId).not.toBe(fixture.v1SummaryId)
      expect(newSummaryId).not.toBe(fixture.v2SummaryId)
      expect(newSummaryId).not.toBe('stale-draft-summary')

      expect(view.revision).toMatchObject({
        id: newRevisionId,
        chapterId,
        revisionNo: 3,
        parentRevisionId: v2RevisionId,
        rootRevisionId: v1RevisionId,
        content: fixture.v1Content,
        format: 'plain-text',
        source: 'human',
        model: null,
        promptVersionId: null,
        status: 'draft',
        wordCount: beforeV1.word_count,
        diffSummary: '回滚自第 1 版',
        analysisStatus: 'none',
        analysisError: null,
        approvedAt: null,
        createdAt: expect.any(String)
      })
      expect(view.revision!.content).toBe(fixture.v1Content)
      expect(view.chapter).toMatchObject({
        status: 'drafting',
        canonRevisionId: v2RevisionId,
        summaryId: newSummaryId,
        wordCount: beforeV1.word_count,
        consistencyStatus: beforeChapter.consistency_status,
        staleSince: beforeChapter.stale_since,
        verifiedLedgerVersion: beforeChapter.verified_ledger_version
      })
      expect(view.summary).toBe(fixture.v1Summary)
      expect(fixture.chapters.get(chapterId)).toEqual(view)

      const revisionsAfter = readChapterRevisionRows(fixture.sqlite, chapterId)
      expect(revisionsAfter).toHaveLength(3)
      const newRevisionRow = revisionsAfter.find((row) => row.id === newRevisionId)!
      expect(newRevisionRow).toMatchObject({
        revision_no: 3,
        parent_revision_id: v2RevisionId,
        root_revision_id: v1RevisionId,
        content_text: fixture.v1Content,
        format: 'plain-text',
        source: 'human',
        model: null,
        prompt_version_id: null,
        context_json: null,
        status: 'draft',
        word_count: beforeV1.word_count,
        diff_summary: '回滚自第 1 版',
        analysis_status: 'none',
        analysis_error: null,
        approved_at: null,
        created_at: expect.any(String)
      })
      expect(newRevisionRow.created_at).not.toBe('')
      expect(revisionsAfter.find((row) => row.id === v1RevisionId)).toEqual(beforeV1)
      expect(revisionsAfter.find((row) => row.id === v2RevisionId)).toEqual(beforeV2)

      const chapterAfter = readChapterRollbackStates(fixture.sqlite).find(
        (row) => row.id === chapterId
      )!
      expect(chapterAfter).toMatchObject({
        status: 'drafting',
        canon_revision_id: v2RevisionId,
        summary_id: newSummaryId,
        word_count: beforeV1.word_count,
        consistency_status: beforeChapter.consistency_status,
        stale_since: beforeChapter.stale_since,
        verified_ledger_version: beforeChapter.verified_ledger_version
      })
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger)

      const summariesAfter = readChapterSummaryRows(fixture.sqlite, chapterId)
      expect(summariesAfter).toHaveLength(4)
      expect(summariesAfter.find((row) => row.id === fixture.v1SummaryId)).toEqual(
        beforeHistorical
      )
      expect(summariesAfter.find((row) => row.id === fixture.v2SummaryId)).toEqual(
        beforeActive
      )
      const supersededDraft = summariesAfter.find((row) => row.id === 'stale-draft-summary')!
      expect(supersededDraft).toMatchObject({
        status: 'superseded',
        content: '待废弃草稿摘要。',
        version: 5
      })
      expect(supersededDraft.updated_at).not.toBe('2999-01-01T00:00:00.000Z')
      const newSummary = summariesAfter.find((row) => row.id === newSummaryId)!
      expect(newSummary).toMatchObject({
        status: 'draft',
        content: fixture.v1Summary,
        version: 6,
        model: null,
        created_at: expect.any(String),
        updated_at: expect.any(String)
      })
      expect(JSON.parse(newSummary.source_revision_ids_json ?? 'null')).toEqual([
        newRevisionId
      ])

      const audits = readAuditRows(fixture.sqlite)
      expect(
        audits.filter(
          (row) => row.entity_type === 'chapter' && row.action === 'approve'
        )
      ).toHaveLength(2)
      const rollbackAudits = audits.filter((row) => row.action === 'rollback')
      expect(rollbackAudits).toHaveLength(1)
      const rollbackAudit = rollbackAudits[0]!
      expect(rollbackAudit).toMatchObject({
        entity_type: 'chapter',
        entity_id: chapterId,
        action: 'rollback',
        actor: 'user',
        model: null,
        prompt_version_id: null,
        reason: '回滚到第 1 版',
        created_at: expect.any(String)
      })
      expect(JSON.parse(rollbackAudit.before_json ?? 'null')).toEqual({
        canonRevisionId: v2RevisionId,
        canonRevisionNo: 2
      })
      expect(JSON.parse(rollbackAudit.after_json ?? 'null')).toEqual({
        revisionId: newRevisionId,
        fromRevisionId: v1RevisionId,
        fromRevisionNo: 1
      })
    } finally {
      dispose(fixture)
    }
  })

  it('falls back to the active summary when no historical summary cites the target', () => {
    const fixture = createRevisionHistoryFixture()
    try {
      fixture.sqlite
        .prepare<[string, string]>(
          'UPDATE summaries SET source_revision_ids_json = ? WHERE id = ?'
        )
        .run(JSON.stringify([fixture.v2RevisionId]), fixture.v1SummaryId)

      const view = fixture.chapters.rollbackToRevision(
        fixture.chapterId,
        fixture.v1RevisionId
      )
      const newRevisionId = view.revision!.id
      expect(view.summary).toBe(fixture.v2Summary)
      const summaries = readChapterSummaryRows(fixture.sqlite, fixture.chapterId)
      const staged = summaries.find((row) => row.id === view.chapter.summaryId)!
      expect(staged).toMatchObject({
        status: 'draft',
        content: fixture.v2Summary,
        version: 3,
        model: null
      })
      expect(JSON.parse(staged.source_revision_ids_json ?? 'null')).toEqual([
        newRevisionId
      ])
      expect(summaries.find((row) => row.id === fixture.v2SummaryId)).toMatchObject({
        status: 'active',
        content: fixture.v2Summary
      })
    } finally {
      dispose(fixture)
    }
  })

  it('prefers the newest historical summary citing the target revision', () => {
    const fixture = createRevisionHistoryFixture()
    try {
      seedChapterSummary(fixture.sqlite, {
        id: 'newer-historical-summary',
        chapterId: fixture.chapterId,
        content: '较新的历史摘要。',
        sourceRevisionIds: [fixture.v1RevisionId],
        version: 4,
        status: 'superseded',
        createdAt: '2030-01-01T00:00:00.000Z'
      })
      const view = fixture.chapters.rollbackToRevision(
        fixture.chapterId,
        fixture.v1RevisionId
      )
      expect(view.summary).toBe('较新的历史摘要。')
      const staged = readChapterSummaryRows(fixture.sqlite, fixture.chapterId).find(
        (row) => row.id === view.chapter.summaryId
      )!
      expect(staged).toMatchObject({
        status: 'draft',
        content: '较新的历史摘要。',
        version: 5,
        model: null
      })
    } finally {
      dispose(fixture)
    }
  })

  it('throws INTERNAL when neither a historical nor active summary exists', () => {
    const fixture = createRevisionHistoryFixture()
    try {
      fixture.sqlite
        .prepare<[string, string]>(
          'UPDATE summaries SET source_revision_ids_json = ? WHERE id = ?'
        )
        .run(JSON.stringify(['unrelated-revision']), fixture.v1SummaryId)
      fixture.sqlite
        .prepare<[string, string]>(
          "UPDATE summaries SET status = 'superseded', updated_at = ? WHERE id = ?"
        )
        .run(nowIso(), fixture.v2SummaryId)
      const before = snapshotRollbackDb(fixture, fixture.chapterId)

      const error = captureAppError(() =>
        fixture.chapters.rollbackToRevision(fixture.chapterId, fixture.v1RevisionId)
      )
      expect(error.code).toBe('INTERNAL')
      expect(error.message).toBe('定稿章节缺少摘要')
      expect(snapshotRollbackDb(fixture, fixture.chapterId)).toEqual(before)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects missing, planned, drafting, and uncanonical chapters without writing', () => {
    const fixture = createRevisionHistoryFixture()
    try {
      const [, second] = fixture.chapters.list()
      const before = snapshotRollbackDb(fixture, fixture.chapterId)

      const missing = captureAppError(() =>
        fixture.chapters.rollbackToRevision('missing-chapter', fixture.v1RevisionId)
      )
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('章节不存在')
      expect(snapshotRollbackDb(fixture, fixture.chapterId)).toEqual(before)

      const planned = captureAppError(() =>
        fixture.chapters.rollbackToRevision(second!.id, fixture.v1RevisionId)
      )
      expect(planned.code).toBe('INVALID_INPUT')
      expect(planned.message).toBe('只有已定稿章节可以回滚')
      expect(snapshotRollbackDb(fixture, fixture.chapterId)).toEqual(before)

      const draft = fixture.chapters.createDraft(
        second!.id,
        { content: '草稿正文。', summary: '草稿摘要。' },
        draftMeta
      )
      const draftingBefore = snapshotRollbackDb(fixture, fixture.chapterId)
      const drafting = captureAppError(() =>
        fixture.chapters.rollbackToRevision(second!.id, draft.revision!.id)
      )
      expect(drafting.code).toBe('INVALID_INPUT')
      expect(drafting.message).toBe('只有已定稿章节可以回滚')
      expect(snapshotRollbackDb(fixture, fixture.chapterId)).toEqual(draftingBefore)

      fixture.sqlite
        .prepare<[string]>(
          "UPDATE chapters SET status = 'canon', canon_revision_id = NULL WHERE id = ?"
        )
        .run(second!.id)
      const nullCanonBefore = snapshotRollbackDb(fixture, fixture.chapterId)
      const nullCanon = captureAppError(() =>
        fixture.chapters.rollbackToRevision(second!.id, draft.revision!.id)
      )
      expect(nullCanon.code).toBe('INVALID_INPUT')
      expect(nullCanon.message).toBe('只有已定稿章节可以回滚')
      expect(snapshotRollbackDb(fixture, fixture.chapterId)).toEqual(nullCanonBefore)

      // Canon status whose canonRevisionId points at another chapter's revision.
      fixture.sqlite
        .prepare<[string, string]>(
          "UPDATE chapters SET status = 'canon', canon_revision_id = ? WHERE id = ?"
        )
        .run(fixture.v1RevisionId, second!.id)
      const foreignCanonBefore = snapshotRollbackDb(fixture, fixture.chapterId)
      const foreignCanon = captureAppError(() =>
        fixture.chapters.rollbackToRevision(second!.id, draft.revision!.id)
      )
      expect(foreignCanon.code).toBe('INVALID_INPUT')
      expect(foreignCanon.message).toBe('只有已定稿章节可以回滚')
      expect(snapshotRollbackDb(fixture, fixture.chapterId)).toEqual(foreignCanonBefore)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects rollback when a newer draft revision exists', () => {
    const fixture = createRevisionHistoryFixture()
    try {
      const started = fixture.chapters.startRevision(fixture.chapterId)
      // Real flow leaves the chapter drafting; force the canon status to prove
      // the pending-draft guard also rejects a header that still says canon.
      fixture.sqlite
        .prepare<[string]>("UPDATE chapters SET status = 'canon' WHERE id = ?")
        .run(fixture.chapterId)
      const before = snapshotRollbackDb(fixture, fixture.chapterId)

      const error = captureAppError(() =>
        fixture.chapters.rollbackToRevision(fixture.chapterId, fixture.v1RevisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('章节已有未定稿的草稿')
      expect(snapshotRollbackDb(fixture, fixture.chapterId)).toEqual(before)
      expect(started.revision).toMatchObject({ status: 'draft', revisionNo: 3 })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects missing, foreign, current canon, and non-superseded targets without writing', () => {
    const fixture = createRevisionHistoryFixture()
    try {
      const { chapterId, v1RevisionId, v2RevisionId } = fixture
      const missingBefore = snapshotRollbackDb(fixture, chapterId)
      const missing = captureAppError(() =>
        fixture.chapters.rollbackToRevision(chapterId, 'missing-revision')
      )
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('版本不存在')
      expect(snapshotRollbackDb(fixture, chapterId)).toEqual(missingBefore)

      const [, second] = fixture.chapters.list()
      const foreign = fixture.chapters.createDraft(
        second!.id,
        { content: '第二章草稿。', summary: '第二章草稿摘要。' },
        draftMeta
      )
      const foreignBefore = snapshotRollbackDb(fixture, chapterId)
      const foreignError = captureAppError(() =>
        fixture.chapters.rollbackToRevision(chapterId, foreign.revision!.id)
      )
      expect(foreignError.code).toBe('NOT_FOUND')
      expect(foreignError.message).toBe('版本不存在')
      expect(snapshotRollbackDb(fixture, chapterId)).toEqual(foreignBefore)

      const canonBefore = snapshotRollbackDb(fixture, chapterId)
      const current = captureAppError(() =>
        fixture.chapters.rollbackToRevision(chapterId, v2RevisionId)
      )
      expect(current.code).toBe('INVALID_INPUT')
      expect(current.message).toBe('目标版本已是当前定稿')
      expect(snapshotRollbackDb(fixture, chapterId)).toEqual(canonBefore)

      // A leftover draft older than the canon revision reaches the status guard.
      const leftover = createCanonWithLeftoverDraftFixture()
      try {
        const leftoverBefore = snapshotRollbackDb(leftover, leftover.chapterId)
        const draftTarget = captureAppError(() =>
          leftover.chapters.rollbackToRevision(
            leftover.chapterId,
            leftover.leftoverRevisionId
          )
        )
        expect(draftTarget.code).toBe('INVALID_INPUT')
        expect(draftTarget.message).toBe('只能回滚到历史定稿版本')
        expect(snapshotRollbackDb(leftover, leftover.chapterId)).toEqual(leftoverBefore)
      } finally {
        dispose(leftover)
      }
      expect(v1RevisionId).not.toBe(v2RevisionId)
    } finally {
      dispose(fixture)
    }
  })

  it('rolls back every change when a later write fails', () => {
    const fixture = createRevisionHistoryFixture()
    try {
      const before = snapshotRollbackDb(fixture, fixture.chapterId)
      const beforeLedger = fixture.projectLedgerVersion()
      fixture.sqlite.exec(
        "CREATE TRIGGER fail_rollback_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'injected rollback failure'); END"
      )

      expect(() =>
        fixture.chapters.rollbackToRevision(fixture.chapterId, fixture.v1RevisionId)
      ).toThrow()
      expect(snapshotRollbackDb(fixture, fixture.chapterId)).toEqual(before)
      expect(fixture.projectLedgerVersion()).toBe(beforeLedger)
      expect(fixture.chapters.get(fixture.chapterId).chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: fixture.v2RevisionId,
        summaryId: fixture.v2SummaryId
      })
    } finally {
      dispose(fixture)
    }
  })

  it('blocks a second rollback after a successful rollback', () => {
    const fixture = createRevisionHistoryFixture()
    try {
      const { chapterId, v1RevisionId } = fixture
      const first = fixture.chapters.rollbackToRevision(chapterId, v1RevisionId)
      const firstRevisionId = first.revision!.id
      expect(fixture.chapters.get(chapterId).revision).toMatchObject({
        id: firstRevisionId,
        status: 'draft'
      })
      const afterFirst = snapshotRollbackDb(fixture, chapterId)

      const second = captureAppError(() =>
        fixture.chapters.rollbackToRevision(chapterId, v1RevisionId)
      )
      expect(second.code).toBe('INVALID_INPUT')
      // The rollback flipped the chapter to drafting, so the canon-status gate
      // fires before the pending-draft guard.
      expect(second.message).toBe('只有已定稿章节可以回滚')
      expect(snapshotRollbackDb(fixture, chapterId)).toEqual(afterFirst)

      // Even if the chapter header is restored to canon, the rollback-created
      // draft newer than the canon revision still blocks a second rollback.
      fixture.sqlite
        .prepare<[string]>("UPDATE chapters SET status = 'canon' WHERE id = ?")
        .run(chapterId)
      const canonSnapshot = snapshotRollbackDb(fixture, chapterId)
      const pending = captureAppError(() =>
        fixture.chapters.rollbackToRevision(chapterId, v1RevisionId)
      )
      expect(pending.code).toBe('INVALID_INPUT')
      expect(pending.message).toBe('章节已有未定稿的草稿')
      expect(snapshotRollbackDb(fixture, chapterId)).toEqual(canonSnapshot)
    } finally {
      dispose(fixture)
    }
  })

  it('analyzes and commits the rollback draft against the previous canon', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first] = fixture.chapters.list()
      const chapterId = first!.id
      const hero = entityIdByName(fixture.sqlite, '林昼')
      const v1Content = '第一版：林昼能听见影子。'
      const v1Summary = '第一版摘要：影子开口。'
      const v2Content = '第二版：林昼失去能力。'
      const v2Summary = '第二版摘要：能力消失。'

      const firstDraft = fixture.chapters.createDraft(
        chapterId,
        { content: v1Content, summary: v1Summary },
        draftMeta
      )
      const v1RevisionId = firstDraft.revision!.id
      makeAnalysisReady(fixture.sqlite, chapterId, v1RevisionId, {
        candidates: [makeFactCandidate(hero, 'has_ability', { value: '听见影子说话' })]
      })
      fixture.chapters.commit(chapterId, v1RevisionId)
      const v1Fact = readFactRows(fixture.sqlite).find((row) => row.status === 'active')!

      const secondDraft = fixture.chapters.beginRevision(
        chapterId,
        { content: v2Content, summary: v2Summary },
        draftMeta
      )
      const v2RevisionId = secondDraft.revision!.id
      makeAnalysisReady(fixture.sqlite, chapterId, v2RevisionId, {
        candidates: [makeFactCandidate(hero, 'has_ability', { value: '灵视' })]
      })
      fixture.chapters.commit(chapterId, v2RevisionId)
      const v2Fact = readFactRows(fixture.sqlite).find(
        (row) => row.source_revision_id === v2RevisionId && row.status === 'active'
      )!
      expect(v2Fact).toBeDefined()
      expect(readFactRows(fixture.sqlite).find((row) => row.id === v1Fact.id)).toMatchObject({
        status: 'superseded'
      })

      const rollback = fixture.chapters.rollbackToRevision(chapterId, v1RevisionId)
      const rollbackRevisionId = rollback.revision!.id
      expect(rollback.revision).toMatchObject({
        revisionNo: 3,
        parentRevisionId: v2RevisionId,
        rootRevisionId: v1RevisionId,
        content: v1Content,
        status: 'draft',
        analysisStatus: 'none'
      })
      expect(rollback.summary).toBe(v1Summary)

      makeAnalysisReady(fixture.sqlite, chapterId, rollbackRevisionId, {
        candidates: [makeFactCandidate(hero, 'has_ability', { value: '听见影子说话' })]
      })
      const committed = fixture.chapters.commit(chapterId, rollbackRevisionId)
      expect(committed.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: rollbackRevisionId
      })
      expect(committed.revision).toMatchObject({
        id: rollbackRevisionId,
        revisionNo: 3,
        parentRevisionId: v2RevisionId,
        rootRevisionId: v1RevisionId,
        content: v1Content,
        status: 'canon'
      })
      expect(committed.revision!.content).toBe(v1Content)
      expect(committed.summary).toBe(v1Summary)

      const facts = readFactRows(fixture.sqlite)
      expect(facts.find((row) => row.id === v1Fact.id)).toMatchObject({ status: 'superseded' })
      expect(facts.find((row) => row.id === v2Fact.id)).toMatchObject({ status: 'superseded' })
      const activeFacts = facts.filter(
        (row) => row.asserted_in_chapter_id === chapterId && row.status === 'active'
      )
      expect(activeFacts).toHaveLength(1)
      expect(activeFacts[0]).toMatchObject({
        predicate: 'has_ability',
        value_json: JSON.stringify('听见影子说话'),
        source_revision_id: rollbackRevisionId
      })

      const changeSets = readChangeSetRows(fixture.sqlite)
      expect(changeSets).toHaveLength(2)
      const rollbackChangeSet = changeSets.find(
        (row) => row.new_revision_id === rollbackRevisionId
      )!
      expect(rollbackChangeSet).toMatchObject({
        scope: 'chapter',
        target_id: chapterId,
        base_revision_id: v2RevisionId,
        new_revision_id: rollbackRevisionId,
        status: 'applied',
        summary: '第1章修订：移除 1 条、变更 0 条、新增 1 条事实，未影响下游章节',
        applied_at: expect.any(String)
      })
      const revisions = readChapterRevisionRows(fixture.sqlite, chapterId)
      expect(revisions.map((row) => [row.revision_no, row.status])).toEqual([
        [1, 'superseded'],
        [2, 'superseded'],
        [3, 'canon']
      ])
      // Superseded history remains intact after the rollback commit.
      expect(revisions.find((row) => row.id === v1RevisionId)?.content_text).toBe(v1Content)
    } finally {
      dispose(fixture)
    }
  })
})

describe('BlueprintRepository chapter lock', () => {
  it('blocks blueprint regeneration and plan-item edits once chapters exist', () => {
    const fixture = createChapterFixture()
    try {
      fixture.chapters.materializeFromPlan()
      expect(() => fixture.blueprint.saveDraft(makeDraft())).toThrow(
        '已有章节草稿或定稿，不能重新生成蓝图'
      )
      const chapterPlanId = fixture.chapters.list()[0]!.id
      expect(() =>
        fixture.blueprint.updatePlanItem(chapterPlanId, { title: '改名' })
      ).toThrow('章节已开始生成，不能直接修改规划')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterRepository.importCanonChapters', () => {
  it('writes canon revisions, active summaries, chapter state and audit rows byte-exact', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second, third] = fixture.chapters.list()
      const firstContent = '# 第一章 雨夜\r\n\r\n雨落在城墙上。\r\n\r\n- **钟声**  \r\n'
      const secondContent = '第二段。\n\n第二段续行。'
      const firstWordCount = countCharacters(firstContent)
      const secondWordCount = countCharacters(secondContent)

      fixture.chapters.importCanonChapters([
        { chapterId: first!.id, content: firstContent, summary: '  雨夜摘要  ' },
        { chapterId: second!.id, content: secondContent, summary: '第二章摘要' }
      ])

      const listed = fixture.chapters.list()
      expect(listed.map((chapter) => chapter.title)).toEqual([
        first!.title,
        second!.title,
        third!.title
      ])
      expect(listed.map((chapter) => chapter.status)).toEqual(['canon', 'canon', 'planned'])
      expect(listed.map((chapter) => chapter.wordCount)).toEqual([
        firstWordCount,
        secondWordCount,
        0
      ])

      const auditRows = readAuditRows(fixture.sqlite)
      const expectations = [
        {
          chapter: first!,
          content: firstContent,
          expectedSummary: '雨夜摘要'
        },
        {
          chapter: second!,
          content: secondContent,
          expectedSummary: '第二章摘要'
        }
      ]

      for (const { chapter, content, expectedSummary } of expectations) {
        const rawRevisions = fixture.sqlite
          .prepare<[string], Record<string, unknown>>(
            'SELECT * FROM chapter_revisions WHERE chapter_id = ? ORDER BY revision_no'
          )
          .all(chapter.id)
        expect(rawRevisions).toHaveLength(1)
        const revision = rawRevisions[0]!
        expect(revision).toMatchObject({
          chapter_id: chapter.id,
          revision_no: 1,
          parent_revision_id: null,
          content_text: content,
          content_json: null,
          format: 'markdown',
          source: 'human',
          model: null,
          prompt_version_id: null,
          context_json: null,
          status: 'canon',
          word_count: countCharacters(content),
          diff_summary: null,
          analysis_status: 'none',
          analysis_error: null,
          approved_at: expect.any(String),
          created_at: expect.any(String)
        })
        expect(revision.root_revision_id).toBe(revision.id)
        expect(revision.approved_at).toBe(revision.created_at)

        const rawSummaries = fixture.sqlite
          .prepare<[string], Record<string, unknown>>(
            "SELECT * FROM summaries WHERE scope = 'chapter' AND target_id = ? AND level = 1"
          )
          .all(chapter.id)
        expect(rawSummaries).toHaveLength(1)
        const summary = rawSummaries[0]!
        expect(summary).toMatchObject({
          target_id: chapter.id,
          content: expectedSummary,
          source_revision_ids_json: JSON.stringify([revision.id]),
          version: 1,
          status: 'active',
          model: null,
          created_at: revision.created_at,
          updated_at: revision.created_at
        })

        const chapterRow = fixture.sqlite
          .prepare<[string], Record<string, unknown>>('SELECT * FROM chapters WHERE id = ?')
          .get(chapter.id)!
        expect(chapterRow).toMatchObject({
          status: 'canon',
          canon_revision_id: revision.id,
          word_count: countCharacters(content),
          summary_id: summary.id,
          consistency_status: 'ok',
          stale_since: null,
          verified_ledger_version: 0,
          updated_at: revision.created_at
        })

        const createAudit = auditRows.find(
          (row) => row.entity_type === 'chapter' && row.entity_id === chapter.id
        )
        expect(createAudit).toMatchObject({
          action: 'create',
          actor: 'user',
          before_json: null,
          after_json: JSON.stringify({ revisionId: revision.id, summaryId: summary.id }),
          model: null,
          prompt_version_id: null,
          reason: '导入手稿',
          created_at: revision.created_at
        })

        const view = fixture.chapters.get(chapter.id)
        expect(view.chapter).toMatchObject({
          status: 'canon',
          canonRevisionId: revision.id,
          wordCount: countCharacters(content),
          summaryId: summary.id,
          consistencyStatus: 'ok',
          staleSince: null,
          verifiedLedgerVersion: 0
        })
        expect(view.plan.title).toBe(chapter.title)
        expect(view.revision).toMatchObject({
          id: revision.id,
          chapterId: chapter.id,
          revisionNo: 1,
          parentRevisionId: null,
          rootRevisionId: revision.id,
          content,
          format: 'markdown',
          source: 'human',
          model: null,
          promptVersionId: null,
          status: 'canon',
          wordCount: countCharacters(content),
          diffSummary: null,
          analysisStatus: 'none',
          analysisError: null,
          createdAt: revision.created_at,
          approvedAt: revision.created_at
        })
        expect(view.summary).toBe(expectedSummary)
        expect(fixture.chapters.listRevisions(chapter.id).map((item) => item.id)).toEqual([
          revision.id
        ])
      }

      expect(readChapterRevisionRows(fixture.sqlite, third!.id)).toEqual([])
      expect(readChapterSummaryRows(fixture.sqlite, third!.id)).toEqual([])
      expect(countTableRows(fixture.sqlite, 'chapter_revisions')).toBe(2)
      expect(countTableRows(fixture.sqlite, 'summaries')).toBe(2)
      expect(
        auditRows.filter((row) => row.entity_type === 'chapter' && row.action === 'create')
      ).toHaveLength(2)
    } finally {
      dispose(fixture)
    }
  })

  it('rolls back the whole batch when a later item is invalid', () => {
    const fixture = createMaterializedFixture()
    try {
      const [first, second] = fixture.chapters.list()
      const error = captureAppError(() =>
        fixture.chapters.importCanonChapters([
          { chapterId: first!.id, content: '第一段。', summary: '第一段摘要。' },
          { chapterId: second!.id, content: '第二段。', summary: '   ' }
        ])
      )
      expect(error).toMatchObject({ code: 'INVALID_INPUT', message: '章节摘要不能为空' })

      for (const chapter of [first!, second!]) {
        expect(readChapterRevisionRows(fixture.sqlite, chapter.id)).toEqual([])
        expect(readChapterSummaryRows(fixture.sqlite, chapter.id)).toEqual([])
        const row = fixture.sqlite
          .prepare<[string], Record<string, unknown>>('SELECT * FROM chapters WHERE id = ?')
          .get(chapter.id)!
        expect(row).toMatchObject({
          status: 'planned',
          canon_revision_id: null,
          summary_id: null,
          word_count: 0,
          stale_since: null,
          verified_ledger_version: 0
        })
      }
      expect(countTableRows(fixture.sqlite, 'chapter_revisions')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'summaries')).toBe(0)
      expect(
        readAuditRows(fixture.sqlite).filter(
          (row) => row.entity_type === 'chapter' && row.action === 'create'
        )
      ).toEqual([])
      expect(fixture.chapters.list().map((chapter) => chapter.status)).toEqual([
        'planned',
        'planned',
        'planned'
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a missing chapter id', () => {
    const fixture = createMaterializedFixture()
    try {
      const error = captureAppError(() =>
        fixture.chapters.importCanonChapters([
          { chapterId: 'missing-chapter', content: '正文。', summary: '摘要。' }
        ])
      )
      expect(error).toMatchObject({ code: 'NOT_FOUND', message: '章节不存在' })
      expect(countTableRows(fixture.sqlite, 'chapter_revisions')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'summaries')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects chapters that are not planned', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapter = fixture.chapters.list()[0]!
      for (const status of ['drafting', 'reviewing', 'canon']) {
        fixture.sqlite
          .prepare<[string, string]>('UPDATE chapters SET status = ? WHERE id = ?')
          .run(status, chapter.id)
        const error = captureAppError(() =>
          fixture.chapters.importCanonChapters([
            { chapterId: chapter.id, content: '正文。', summary: '摘要。' }
          ])
        )
        expect(error).toMatchObject({
          code: 'INVALID_INPUT',
          message: '只能导入到尚未写入正文的章节'
        })
      }
      expect(countTableRows(fixture.sqlite, 'chapter_revisions')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'summaries')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a planned chapter that already has revisions', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapter = fixture.chapters.list()[0]!
      fixture.chapters.createDraft(
        chapter.id,
        { content: '已有草稿。', summary: '已有摘要。' },
        { model: null, promptVersionId: null, source: 'human' }
      )
      fixture.sqlite
        .prepare<[string]>("UPDATE chapters SET status = 'planned' WHERE id = ?")
        .run(chapter.id)

      const error = captureAppError(() =>
        fixture.chapters.importCanonChapters([
          { chapterId: chapter.id, content: '导入正文。', summary: '导入摘要。' }
        ])
      )
      expect(error).toMatchObject({
        code: 'INVALID_INPUT',
        message: '只能导入到尚未写入正文的章节'
      })
      expect(readChapterRevisionRows(fixture.sqlite, chapter.id)).toHaveLength(1)
      expect(readChapterSummaryRows(fixture.sqlite, chapter.id)).toHaveLength(1)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects blank content and summary after trimming whitespace', () => {
    const fixture = createMaterializedFixture()
    try {
      const chapter = fixture.chapters.list()[0]!

      for (const content of ['', ' \n\t ']) {
        const error = captureAppError(() =>
          fixture.chapters.importCanonChapters([
            { chapterId: chapter.id, content, summary: '摘要。' }
          ])
        )
        expect(error).toMatchObject({ code: 'INVALID_INPUT', message: '章节内容不能为空' })
      }

      for (const summary of ['', ' \n\t ']) {
        const error = captureAppError(() =>
          fixture.chapters.importCanonChapters([
            { chapterId: chapter.id, content: '正文。', summary }
          ])
        )
        expect(error).toMatchObject({ code: 'INVALID_INPUT', message: '章节摘要不能为空' })
      }

      expect(countTableRows(fixture.sqlite, 'chapter_revisions')).toBe(0)
      expect(countTableRows(fixture.sqlite, 'summaries')).toBe(0)
      expect(fixture.chapters.list()[0]!.status).toBe('planned')
    } finally {
      dispose(fixture)
    }
  })
})
