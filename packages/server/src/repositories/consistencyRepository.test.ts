import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  CandidateViewSchema,
  newId,
  nowIso,
  type ExtractionCandidate,
  type L0Issue,
  type NarrativeMode,
  type TruthStatus
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import {
  candidateFingerprint,
  ConsistencyRepository,
  INTERRUPTED_ANALYSIS_ERROR
} from './consistencyRepository'

interface Fixture {
  dir: string
  sqlite: SqliteDatabase
  repo: ConsistencyRepository
}

function createFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-consistency-repo-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  return { dir, sqlite, repo: new ConsistencyRepository(sqlite) }
}

function dispose(fixture: Fixture): void {
  fixture.sqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function insertEntity(sqlite: SqliteDatabase, id: string, name = id): void {
  const now = nowIso()
  sqlite
    .prepare<[string, string, string, string]>(
      `INSERT INTO entities (id, type, name, aliases_json, status, created_at, updated_at)
       VALUES (?, 'character', ?, '[]', 'active', ?, ?)`
    )
    .run(id, name, now, now)
}

function insertChapter(sqlite: SqliteDatabase, id: string, order: number, title = id): void {
  const now = nowIso()
  sqlite
    .prepare<[string, number, string, string, string]>(
      `INSERT INTO plan_items (id, level, "order", title, status, source, created_at, updated_at)
       VALUES (?, 'chapter', ?, ?, 'approved', 'user', ?, ?)`
    )
    .run(id, order, title, now, now)
  sqlite
    .prepare<[string, number, string, string, string]>(
      `INSERT INTO chapters (id, "order", title, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(id, order, title, now, now)
}

function insertRevision(
  sqlite: SqliteDatabase,
  id: string,
  chapterId: string,
  revisionNo = 1,
  status: 'draft' | 'canon' = 'draft'
): void {
  const now = nowIso()
  sqlite
    .prepare<[string, string, number, string, string]>(
      `INSERT INTO chapter_revisions
         (id, chapter_id, revision_no, content_text, source, status, word_count, created_at)
       VALUES (?, ?, ?, '正文', 'ai', ?, 2, ?)`
    )
    .run(id, chapterId, revisionNo, status, now)
}

function countRows(sqlite: SqliteDatabase, table: string): number {
  const row = sqlite.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()
  return row?.count ?? 0
}

interface FactSeed {
  id: string
  subjectId: string | null
  predicate?: string
  objectId?: string | null
  value?: string | null
  validFromTick?: number | null
  validToTick?: number | null
  revealedInOrder: number
  sourceQuote?: string | null
  narrativeMode?: NarrativeMode
  truthStatus?: TruthStatus
  status?: 'active' | 'superseded' | 'retconned'
}

function insertFact(sqlite: SqliteDatabase, seed: FactSeed): void {
  const now = nowIso()
  sqlite
    .prepare<
      [string, string | null, string, string | null, string | null, number | null, number | null, number, string | null, string, string, string, string, string]
    >(
      `INSERT INTO facts
         (id, subject_id, predicate, object_id, value_json, valid_from_tick, valid_to_tick,
          revealed_in_order, source_quote, narrative_mode, truth_status, status, confidence,
          created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.9, ?, ?)`
    )
    .run(
      seed.id,
      seed.subjectId,
      seed.predicate ?? 'alive',
      seed.objectId ?? null,
      seed.value === undefined || seed.value === null ? null : JSON.stringify(seed.value),
      seed.validFromTick ?? null,
      seed.validToTick ?? null,
      seed.revealedInOrder,
      seed.sourceQuote ?? null,
      seed.narrativeMode ?? 'reality',
      seed.truthStatus ?? 'true',
      seed.status ?? 'active',
      now,
      now
    )
}

function insertReveal(
  sqlite: SqliteDatabase,
  factId: string,
  chapterId: string,
  order: number,
  truthStatus: TruthStatus,
  narrativeMode: NarrativeMode = 'reality'
): void {
  sqlite
    .prepare<[string, string, string, number, string, string, string]>(
      `INSERT INTO fact_reveals (id, fact_id, chapter_id, "order", truth_status, narrative_mode, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(newId(), factId, chapterId, order, truthStatus, narrativeMode, nowIso())
}

interface KnowledgeSeed {
  id: string
  characterId: string
  learnedInOrder: number
  learnedAtTick?: number | null
  status?: 'knows' | 'forgets' | 'false_belief' | 'suspects'
}

function insertKnowledge(sqlite: SqliteDatabase, seed: KnowledgeSeed): void {
  const now = nowIso()
  sqlite
    .prepare<[string, string, number | null, number, string, string, string]>(
      `INSERT INTO knowledge
         (id, character_id, target_type, learned_at_tick, learned_in_order, status, confidence,
          created_at, updated_at)
       VALUES (?, ?, 'entity', ?, ?, ?, 0.9, ?, ?)`
    )
    .run(seed.id, seed.characterId, seed.learnedAtTick ?? null, seed.learnedInOrder, seed.status ?? 'knows', now, now)
}

interface ForeshadowSeed {
  id: string
  title: string
  plantedChapterId: string | null
  dueByChapterId?: string | null
  status?: 'open' | 'resolved' | 'abandoned'
}

function insertForeshadow(sqlite: SqliteDatabase, seed: ForeshadowSeed): void {
  const now = nowIso()
  sqlite
    .prepare<[string, string, string | null, string | null, string, string, string]>(
      `INSERT INTO foreshadows
         (id, title, planted_chapter_id, due_by_chapter_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(seed.id, seed.title, seed.plantedChapterId, seed.dueByChapterId ?? null, seed.status ?? 'open', now, now)
}

function factCandidate(
  subjectId: string
): Extract<ExtractionCandidate, { kind: 'fact' }> {
  return {
    kind: 'fact',
    data: {
      subjectId,
      predicate: 'has_ability',
      objectId: null,
      value: '影语',
      validFromTick: null,
      validToTick: null,
      timePrecision: 'unknown',
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '他听见影子低语。',
      confidence: 0.92
    }
  }
}

function eventCandidate(
  confidence = 0.81
): Extract<ExtractionCandidate, { kind: 'event' }> {
  return {
    kind: 'event',
    data: {
      title: '雨夜相遇',
      description: '林昼在雨夜听见影子开口。',
      participantIds: ['entity-hero'],
      locationId: null,
      storyTick: 10,
      narrativeMode: 'reality',
      truthStatus: 'true',
      quote: '雨夜里，影子第一次开口。',
      confidence
    }
  }
}

function knowledgeCandidate(
  confidence = 0.86
): Extract<ExtractionCandidate, { kind: 'knowledge' }> {
  return {
    kind: 'knowledge',
    data: {
      characterId: 'entity-hero',
      targetType: 'entity',
      targetId: 'entity-city',
      propositionText: null,
      learnedAtTick: 10,
      status: 'knows',
      quote: '他想起了无光之城。',
      confidence
    }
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

/**
 * Marks an extraction run completed. Candidate listing/resolution targets the
 * latest completed run, so tests that inspect the working set must finish the
 * run they saved (stats are irrelevant unless asserted).
 */
function completeRun(fixture: Fixture, runId: string): void {
  fixture.repo.completeExtractionRun(runId, {
    chapterTime: { label: null, startTick: null, endTick: null },
    total: 0,
    pending: 0,
    accepted: 0,
    rejected: 0
  })
}

function blockerIssue(overrides: Partial<L0Issue> = {}): L0Issue {
  return {
    severity: 'blocker',
    category: 'consistency',
    title: '能力冲突',
    description: '角色使用了尚未获得的能力。',
    suggestion: '补充能力来源或修改本章。',
    anchorQuote: '他听见影子低语。',
    dedupKey: 'l0:ability:entity-hero',
    targetType: 'fact',
    targetId: null,
    ...overrides
  }
}

describe('ConsistencyRepository extraction runs and candidates', () => {
  it('starts a run and saves every candidate kind as pending without writing Canon tables', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero', '林昼')
      insertEntity(fixture.sqlite, 'entity-city', '无光之城')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: 'model-x',
        promptVersionId: 'chapter.extract.v1'
      })
      expect(runId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      )

      const run = fixture.sqlite
        .prepare<[string], { status: string; model: string; prompt_version_id: string; started_at: string | null }>(
          'SELECT status, model, prompt_version_id, started_at FROM extraction_runs WHERE id = ?'
        )
        .get(runId)
      expect(run).toMatchObject({
        status: 'running',
        model: 'model-x',
        prompt_version_id: 'chapter.extract.v1'
      })
      expect(run?.started_at).not.toBeNull()

      const candidates: ExtractionCandidate[] = [
        factCandidate('entity-hero'),
        {
          kind: 'event',
          data: {
            title: '雨夜相遇',
            description: '林昼在雨夜听见影子开口。',
            participantIds: ['entity-hero'],
            locationId: null,
            storyTick: 10,
            narrativeMode: 'reality',
            truthStatus: 'true',
            quote: '雨夜里，影子第一次开口。',
            confidence: 0.81
          }
        },
        {
          kind: 'knowledge',
          data: {
            characterId: 'entity-hero',
            targetType: 'entity',
            targetId: 'entity-city',
            propositionText: null,
            learnedAtTick: 10,
            status: 'knows',
            quote: '他想起了无光之城。',
            confidence: 0.86
          }
        },
        {
          kind: 'foreshadow',
          data: {
            action: 'plant',
            title: '断裂的剑',
            description: '雨中断裂的剑。',
            relatedEntityIds: ['entity-hero'],
            dueByChapterOrder: 4,
            quote: '断剑插在雨中。',
            confidence: 0.7
          }
        }
      ]

      fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', candidates)
      completeRun(fixture, runId)

      const rows = fixture.sqlite
        .prepare<[], { kind: string; status: string; payload_json: string; confidence: number; source_quote: string; resolved_at: string | null }>(
          'SELECT kind, status, payload_json, confidence, source_quote, resolved_at FROM fact_candidates ORDER BY rowid'
        )
        .all()
      expect(rows.map((row) => row.kind)).toEqual(['fact', 'event', 'knowledge', 'foreshadow'])
      expect(rows.every((row) => row.status === 'pending')).toBe(true)
      expect(rows.every((row) => row.resolved_at === null)).toBe(true)
      expect(rows.map((row) => row.confidence)).toEqual([0.92, 0.81, 0.86, 0.7])
      expect(rows.map((row) => row.source_quote)).toEqual([
        '他听见影子低语。',
        '雨夜里，影子第一次开口。',
        '他想起了无光之城。',
        '断剑插在雨中。'
      ])

      // The view lists the newest candidate first; one analysis batch shares a
      // timestamp, so insertion order is reversed.
      const listed = fixture.repo.listCandidates('chapter-1', 'revision-1')
      expect(listed).toHaveLength(4)
      expect(listed.map((view) => view.kind)).toEqual([
        'foreshadow',
        'knowledge',
        'event',
        'fact'
      ])
      expect(listed[3].payload.data).toEqual(candidates[0].data)
      expect(listed[2].payload.data).toEqual(candidates[1].data)
      expect(listed.every((view) => CandidateViewSchema.safeParse(view).success)).toBe(true)

      for (const table of ['facts', 'events', 'knowledge', 'foreshadows', 'foreshadow_links']) {
        expect(countRows(fixture.sqlite, table)).toBe(0)
      }
    } finally {
      dispose(fixture)
    }
  })

  it('rejects prior pending candidates for the revision and inserts the new pending rows', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertEntity(fixture.sqlite, 'entity-city')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      insertChapter(fixture.sqlite, 'chapter-2', 2)
      insertRevision(fixture.sqlite, 'revision-2', 'chapter-2')

      const firstRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(firstRun, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero'),
        {
          kind: 'event',
          data: {
            title: '旧事件',
            description: '旧事件',
            participantIds: [],
            locationId: null,
            storyTick: null,
            narrativeMode: 'reality',
            truthStatus: 'true',
            quote: '旧事件发生。',
            confidence: 0.8
          }
        }
      ])
      completeRun(fixture, firstRun)

      const otherRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-2',
        revisionId: 'revision-2',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(otherRun, 'chapter-2', 'revision-2', [factCandidate('entity-city')])
      completeRun(fixture, otherRun)

      const secondRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(secondRun, 'chapter-1', 'revision-1', [factCandidate('entity-city')])
      completeRun(fixture, secondRun)

      const firstRevisionRows = fixture.sqlite
        .prepare<[], { status: string; resolved_at: string | null; extraction_run_id: string }>(
          "SELECT status, resolved_at, extraction_run_id FROM fact_candidates WHERE revision_id = 'revision-1' ORDER BY rowid"
        )
        .all()
      expect(firstRevisionRows.map((row) => row.status)).toEqual([
        'rejected',
        'rejected',
        'pending'
      ])
      expect(firstRevisionRows[0].resolved_at).not.toBeNull()
      expect(firstRevisionRows[1].resolved_at).not.toBeNull()
      expect(firstRevisionRows[2].resolved_at).toBeNull()
      expect(firstRevisionRows[2].extraction_run_id).toBe(secondRun)

      // A different revision keeps its pending candidates.
      const otherRevisionRows = fixture.sqlite
        .prepare<[], { status: string }>(
          "SELECT status FROM fact_candidates WHERE revision_id = 'revision-2'"
        )
        .all()
      expect(otherRevisionRows.map((row) => row.status)).toEqual(['pending'])
      // Only the newest completed batch is the working set; the two earlier
      // rows stay in the table as history.
      const listed = fixture.repo.listCandidates('chapter-1', 'revision-1')
      expect(listed).toHaveLength(1)
      expect(listed[0]).toMatchObject({
        status: 'pending',
        payload: { kind: 'fact', data: { subjectId: 'entity-city' } }
      })
    } finally {
      dispose(fixture)
    }
  })

  it('records completion stats, failure state, and per-revision analysis status', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const completedRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: 'model-x',
        promptVersionId: 'chapter.extract.v1'
      })
      fixture.repo.completeExtractionRun(completedRun, {
        chapterTime: { label: '第一夜', startTick: 100, endTick: 200 },
        total: 4,
        pending: 2,
        accepted: 1,
        rejected: 1
      })

      const completed = fixture.sqlite
        .prepare<[string], { status: string; stats_json: string; finished_at: string | null; error: string | null }>(
          'SELECT status, stats_json, finished_at, error FROM extraction_runs WHERE id = ?'
        )
        .get(completedRun)
      expect(completed?.status).toBe('done')
      expect(completed?.finished_at).not.toBeNull()
      expect(completed?.error).toBeNull()
      expect(JSON.parse(completed!.stats_json)).toEqual({
        chapterTime: { label: '第一夜', startTick: 100, endTick: 200 },
        total: 4,
        pending: 2,
        accepted: 1,
        rejected: 1
      })

      const failedRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.failExtractionRun(failedRun, 'provider timeout')
      const failed = fixture.sqlite
        .prepare<[string], { status: string; error: string; finished_at: string | null }>(
          'SELECT status, error, finished_at FROM extraction_runs WHERE id = ?'
        )
        .get(failedRun)
      expect(failed).toMatchObject({ status: 'error', error: 'provider timeout' })
      expect(failed?.finished_at).not.toBeNull()

      fixture.repo.setAnalysisStatus('chapter-1', 'revision-1', 'running')
      const running = fixture.sqlite
        .prepare<[string], { analysis_status: string; analysis_error: string | null }>(
          'SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get('revision-1')
      expect(running).toEqual({ analysis_status: 'running', analysis_error: null })

      fixture.repo.setAnalysisStatus('chapter-1', 'revision-1', 'error', '抽取失败')
      const errored = fixture.sqlite
        .prepare<[string], { analysis_status: string; analysis_error: string | null }>(
          'SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get('revision-1')
      expect(errored).toEqual({ analysis_status: 'error', analysis_error: '抽取失败' })

      fixture.repo.setAnalysisStatus('chapter-1', 'revision-1', 'ready')
      const ready = fixture.sqlite
        .prepare<[string], { analysis_status: string; analysis_error: string | null }>(
          'SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get('revision-1')
      expect(ready).toEqual({ analysis_status: 'ready', analysis_error: null })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ConsistencyRepository.getAnalysis', () => {
  it('returns null when the chapter or its current revision is missing', () => {
    const fixture = createFixture()
    try {
      expect(fixture.repo.getAnalysis('missing-chapter')).toBeNull()

      insertChapter(fixture.sqlite, 'chapter-empty', 1)
      expect(fixture.repo.getAnalysis('chapter-empty')).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('returns candidate counts, open L0 issues, and the extraction chapter time', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const empty = fixture.repo.getAnalysis('chapter-1')
      expect(empty).toEqual({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        status: 'none',
        extractionRunId: null,
        candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 },
        issues: [],
        chapterTime: null
      })

      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: 'model-x',
        promptVersionId: 'chapter.extract.v1'
      })
      fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero'),
        factCandidate('entity-hero'),
        factCandidate('entity-hero')
      ])
      fixture.repo.completeExtractionRun(runId, {
        chapterTime: { label: '第一夜', startTick: 100, endTick: 200 },
        total: 3,
        pending: 1,
        accepted: 1,
        rejected: 1
      })
      const candidateIds = fixture.repo.listCandidates('chapter-1', 'revision-1').map((row) => row.id)
      const now = nowIso()
      fixture.sqlite
        .prepare<[string, string]>(
          "UPDATE fact_candidates SET status = 'accepted', resolved_at = ? WHERE id = ?"
        )
        .run(now, candidateIds[0])
      fixture.sqlite
        .prepare<[string, string]>(
          "UPDATE fact_candidates SET status = 'rejected', resolved_at = ? WHERE id = ?"
        )
        .run(now, candidateIds[1])

      fixture.repo.saveL0Run('chapter-1', 'revision-1', [
        blockerIssue(),
        blockerIssue({
          severity: 'medium',
          category: 'timeline',
          title: '时间待确认',
          dedupKey: 'l0:timeline:chapter',
          targetType: 'chapter',
          targetId: 'chapter-1'
        })
      ])
      fixture.repo.setAnalysisStatus('chapter-1', 'revision-1', 'ready')

      expect(fixture.repo.getAnalysis('chapter-1')).toEqual({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        status: 'ready',
        extractionRunId: runId,
        candidates: { total: 3, pending: 1, accepted: 1, rejected: 1 },
        issues: [
          blockerIssue(),
          blockerIssue({
            severity: 'medium',
            category: 'timeline',
            title: '时间待确认',
            dedupKey: 'l0:timeline:chapter',
            targetType: 'chapter',
            targetId: 'chapter-1'
          })
        ],
        chapterTime: { label: '第一夜', startTick: 100, endTick: 200 }
      })
    } finally {
      dispose(fixture)
    }
  })

  it('reads the canon revision of a committed chapter instead of a newer draft', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-canon', 'chapter-1', 1, 'canon')
      insertRevision(fixture.sqlite, 'revision-draft', 'chapter-1', 2, 'draft')
      fixture.sqlite
        .prepare<[string]>("UPDATE chapters SET status = 'canon', canon_revision_id = ? WHERE id = 'chapter-1'")
        .run('revision-canon')
      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET analysis_status = 'ready' WHERE id = ?")
        .run('revision-canon')
      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET analysis_status = 'stale' WHERE id = ?")
        .run('revision-draft')

      const analysis = fixture.repo.getAnalysis('chapter-1')
      expect(analysis?.revisionId).toBe('revision-canon')
      expect(analysis?.status).toBe('ready')
    } finally {
      dispose(fixture)
    }
  })

  it('follows a newer revision draft while the chapter is drafting', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-canon', 'chapter-1', 1, 'canon')
      insertRevision(fixture.sqlite, 'revision-draft', 'chapter-1', 2, 'draft')
      fixture.sqlite
        .prepare<[string]>(
          "UPDATE chapters SET status = 'drafting', canon_revision_id = ? WHERE id = 'chapter-1'"
        )
        .run('revision-canon')
      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET analysis_status = 'ready' WHERE id = ?")
        .run('revision-canon')
      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET analysis_status = 'stale' WHERE id = ?")
        .run('revision-draft')

      expect(fixture.repo.getAnalysis('chapter-1')).toMatchObject({
        revisionId: 'revision-draft',
        status: 'stale'
      })
    } finally {
      dispose(fixture)
    }
  })

  it('ignores leftover drafts at or below the canon revision while drafting', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-leftover', 'chapter-1', 1, 'draft')
      insertRevision(fixture.sqlite, 'revision-canon', 'chapter-1', 2, 'canon')
      insertRevision(fixture.sqlite, 'revision-active', 'chapter-1', 3, 'draft')
      fixture.sqlite
        .prepare<[string]>(
          "UPDATE chapters SET status = 'drafting', canon_revision_id = ? WHERE id = 'chapter-1'"
        )
        .run('revision-canon')
      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET analysis_status = 'ready' WHERE id = ?")
        .run('revision-canon')
      fixture.sqlite
        .prepare<[string]>("UPDATE chapter_revisions SET analysis_status = 'stale' WHERE id = ?")
        .run('revision-active')

      expect(fixture.repo.getAnalysis('chapter-1')).toMatchObject({
        revisionId: 'revision-active',
        status: 'stale'
      })

      // With no draft newer than canon, resolution falls back to the canon
      // revision rather than picking the older leftover draft.
      fixture.sqlite
        .prepare<[string]>('DELETE FROM chapter_revisions WHERE id = ?')
        .run('revision-active')
      expect(fixture.repo.getAnalysis('chapter-1')).toMatchObject({
        revisionId: 'revision-canon',
        status: 'ready'
      })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ConsistencyRepository L0 runs', () => {
  it('returns only open L0 blockers for the revision', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      fixture.repo.saveL0Run('chapter-1', 'revision-1', [
        blockerIssue(),
        blockerIssue({ severity: 'high', dedupKey: 'l0:foreshadow:overdue', category: 'foreshadow' })
      ])

      // An L1 blocker for the same revision is a different layer and must not leak in.
      const now = nowIso()
      fixture.sqlite
        .prepare<[string, string]>(
          `INSERT INTO review_runs (id, scope, target_id, revision_id, layer, status, created_at)
           VALUES (?, 'chapter', 'chapter-1', 'revision-1', 'L1', 'done', ?)`
        )
        .run('l1-run', now)
      fixture.sqlite
        .prepare<[string, string, string]>(
          `INSERT INTO review_issues
             (id, run_id, severity, category, title, status, created_at, updated_at)
           VALUES ('l1-issue', ?, 'blocker', 'character', 'L1 问题', 'open', ?, ?)`
        )
        .run('l1-run', now, now)

      expect(fixture.repo.listOpenBlockers('chapter-1', 'revision-1')).toEqual([blockerIssue()])
    } finally {
      dispose(fixture)
    }
  })

  it('creates one L0 review run and supersedes prior open L0 issues for the revision', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const firstRunId = fixture.repo.saveL0Run('chapter-1', 'revision-1', [
        blockerIssue(),
        blockerIssue({
          severity: 'high',
          category: 'foreshadow',
          title: '伏笔逾期',
          dedupKey: 'l0:foreshadow:overdue',
          targetType: 'foreshadow',
          targetId: 'foreshadow-1'
        })
      ])
      const secondRunId = fixture.repo.saveL0Run('chapter-1', 'revision-1', [
        blockerIssue({
          severity: 'medium',
          category: 'timeline',
          title: '时间待确认',
          dedupKey: 'l0:timeline:chapter',
          targetType: 'chapter',
          targetId: 'chapter-1'
        })
      ])
      expect(secondRunId).not.toBe(firstRunId)

      const runs = fixture.sqlite
        .prepare<[], { id: string; layer: string; target_id: string; revision_id: string; status: string }>(
          'SELECT id, layer, target_id, revision_id, status FROM review_runs ORDER BY rowid'
        )
        .all()
      expect(runs).toEqual([
        {
          id: firstRunId,
          layer: 'L0',
          target_id: 'chapter-1',
          revision_id: 'revision-1',
          status: 'done'
        },
        {
          id: secondRunId,
          layer: 'L0',
          target_id: 'chapter-1',
          revision_id: 'revision-1',
          status: 'done'
        }
      ])

      const issues = fixture.sqlite
        .prepare<[], { run_id: string; title: string; status: string }>(
          'SELECT run_id, title, status FROM review_issues ORDER BY rowid'
        )
        .all()
      expect(issues).toEqual([
        { run_id: firstRunId, title: '能力冲突', status: 'dismissed' },
        { run_id: firstRunId, title: '伏笔逾期', status: 'dismissed' },
        { run_id: secondRunId, title: '时间待确认', status: 'open' }
      ])

      expect(fixture.repo.listOpenBlockers('chapter-1', 'revision-1')).toEqual([])
      expect(fixture.repo.getAnalysis('chapter-1')?.issues).toEqual([
        blockerIssue({
          severity: 'medium',
          category: 'timeline',
          title: '时间待确认',
          dedupKey: 'l0:timeline:chapter',
          targetType: 'chapter',
          targetId: 'chapter-1'
        })
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('ConsistencyRepository.stateSlice', () => {
  it('loads facts and applies reveal order, tick validity, and truth buckets', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero', '林昼')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertChapter(fixture.sqlite, 'chapter-2', 2)

      insertFact(fixture.sqlite, {
        id: 'fact-01-world',
        subjectId: 'entity-hero',
        predicate: 'alive',
        value: 'true',
        revealedInOrder: 1,
        sourceQuote: '林昼还活着。'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-02-later',
        subjectId: 'entity-hero',
        predicate: 'located_at',
        value: '无光之城',
        revealedInOrder: 2,
        sourceQuote: '他抵达了无光之城。'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-03-bounded',
        subjectId: 'entity-hero',
        predicate: 'status',
        value: '受伤',
        validFromTick: 100,
        validToTick: 200,
        revealedInOrder: 1,
        sourceQuote: '他受了伤。'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-04-claim',
        subjectId: 'entity-hero',
        predicate: 'relation',
        value: '敌人',
        revealedInOrder: 1,
        truthStatus: 'claim',
        sourceQuote: '“我们是敌人。”'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-05-revealed-claim',
        subjectId: 'entity-hero',
        predicate: 'owns',
        value: '断剑',
        revealedInOrder: 1,
        truthStatus: 'true',
        sourceQuote: '他握着断剑。'
      })
      insertReveal(fixture.sqlite, 'fact-05-revealed-claim', 'chapter-1', 1, 'claim')
      insertFact(fixture.sqlite, {
        id: 'fact-06-revealed-true',
        subjectId: 'entity-hero',
        predicate: 'has_ability',
        value: '影语',
        revealedInOrder: 1,
        truthStatus: 'claim',
        sourceQuote: '他听见影子说话。'
      })
      insertReveal(fixture.sqlite, 'fact-06-revealed-true', 'chapter-2', 2, 'true')
      insertFact(fixture.sqlite, {
        id: 'fact-07-dream',
        subjectId: 'entity-hero',
        predicate: 'alive',
        value: 'false',
        revealedInOrder: 1,
        narrativeMode: 'dream',
        sourceQuote: '梦里他死去了。'
      })
      insertFact(fixture.sqlite, {
        id: 'fact-08-superseded',
        subjectId: 'entity-hero',
        predicate: 'goal',
        value: '复仇',
        revealedInOrder: 1,
        status: 'superseded',
        sourceQuote: '他要复仇。'
      })

      const firstChapter = fixture.repo.stateSlice(1, null)
      expect(firstChapter).toMatchObject({ chapterOrder: 1, storyTick: null })
      expect(firstChapter.worldFacts.map((row) => row.id)).toEqual([
        'fact-01-world',
        'fact-03-bounded'
      ])
      expect(firstChapter.claims.map((row) => row.id)).toEqual([
        'fact-04-claim',
        'fact-05-revealed-claim',
        'fact-06-revealed-true'
      ])

      const inWindow = fixture.repo.stateSlice(1, 150)
      expect(inWindow.worldFacts.map((row) => row.id)).toEqual(['fact-01-world', 'fact-03-bounded'])

      const afterWindow = fixture.repo.stateSlice(1, 250)
      expect(afterWindow.worldFacts.map((row) => row.id)).toEqual(['fact-01-world'])

      const secondChapter = fixture.repo.stateSlice(2, 150)
      expect(secondChapter.worldFacts.map((row) => row.id)).toEqual([
        'fact-01-world',
        'fact-03-bounded',
        'fact-06-revealed-true',
        'fact-02-later'
      ])
      expect(secondChapter.claims.map((row) => row.id)).toEqual([
        'fact-04-claim',
        'fact-05-revealed-claim'
      ])
      expect(secondChapter.worldFacts[0]).toMatchObject({
        subjectId: 'entity-hero',
        predicate: 'alive',
        value: 'true',
        sourceQuote: '林昼还活着。',
        revealedInOrder: 1
      })
    } finally {
      dispose(fixture)
    }
  })

  it('loads knowledge by learned order and tick plus open foreshadows by plant order', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero', '林昼')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertChapter(fixture.sqlite, 'chapter-2', 2)
      insertChapter(fixture.sqlite, 'chapter-3', 3)

      insertKnowledge(fixture.sqlite, { id: 'knowledge-01', characterId: 'entity-hero', learnedInOrder: 1 })
      insertKnowledge(fixture.sqlite, {
        id: 'knowledge-02',
        characterId: 'entity-hero',
        learnedInOrder: 2,
        status: 'suspects'
      })
      insertKnowledge(fixture.sqlite, {
        id: 'knowledge-03',
        characterId: 'entity-hero',
        learnedInOrder: 1,
        status: 'forgets'
      })
      insertKnowledge(fixture.sqlite, {
        id: 'knowledge-04',
        characterId: 'entity-hero',
        learnedInOrder: 1,
        learnedAtTick: 500
      })

      insertForeshadow(fixture.sqlite, {
        id: 'foreshadow-01',
        title: '断裂的剑',
        plantedChapterId: 'chapter-1',
        dueByChapterId: 'chapter-2'
      })
      insertForeshadow(fixture.sqlite, {
        id: 'foreshadow-02',
        title: '影子的名字',
        plantedChapterId: 'chapter-1',
        status: 'resolved'
      })
      insertForeshadow(fixture.sqlite, {
        id: 'foreshadow-03',
        title: '王国的真相',
        plantedChapterId: 'chapter-3'
      })

      const firstChapter = fixture.repo.stateSlice(1, 150)
      expect(firstChapter.knowledge.map((row) => row.id)).toEqual(['knowledge-01'])
      expect(firstChapter.foreshadows.map((row) => row.id)).toEqual(['foreshadow-01'])

      const firstChapterLateTick = fixture.repo.stateSlice(1, 600)
      expect(firstChapterLateTick.knowledge.map((row) => row.id)).toEqual([
        'knowledge-01',
        'knowledge-04'
      ])

      const secondChapter = fixture.repo.stateSlice(2, 150)
      expect(secondChapter.knowledge.map((row) => row.id)).toEqual([
        'knowledge-01',
        'knowledge-02'
      ])
      expect(secondChapter.foreshadows.map((row) => row.id)).toEqual(['foreshadow-01'])
      expect(secondChapter.foreshadows[0]).toMatchObject({
        title: '断裂的剑',
        plantedInOrder: 1,
        dueByOrder: 2,
        status: 'open'
      })

      const thirdChapter = fixture.repo.stateSlice(3, null)
      expect(thirdChapter.knowledge.map((row) => row.id)).toEqual([
        'knowledge-01',
        'knowledge-04',
        'knowledge-02'
      ])
      expect(thirdChapter.foreshadows.map((row) => row.id)).toEqual([
        'foreshadow-01',
        'foreshadow-03'
      ])
    } finally {
      dispose(fixture)
    }
  })
})

describe('ConsistencyRepository.completeAnalysis', () => {
  it('rolls back candidates, L0 rows, run completion, and ready when any write fails', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      fixture.repo.setAnalysisStatus('chapter-1', 'revision-1', 'running')
      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })

      // Bypasses the TS union to force a review_issues CHECK violation after
      // the candidate insert, proving the whole attempt rolls back.
      const invalidIssue = {
        ...blockerIssue(),
        severity: 'invalid-severity' as L0Issue['severity']
      }

      expect(() =>
        fixture.repo.completeAnalysis({
          runId,
          chapterId: 'chapter-1',
          revisionId: 'revision-1',
          expectedContent: '正文',
          candidates: [factCandidate('entity-hero')],
          issues: [invalidIssue],
          stats: {
            chapterTime: { label: '第一夜', startTick: 1, endTick: 2 },
            total: 1,
            pending: 1,
            accepted: 0,
            rejected: 0
          }
        })
      ).toThrow()

      // Every partial write was rolled back; the revision/run stay running for
      // the caller's failure bookkeeping.
      expect(countRows(fixture.sqlite, 'fact_candidates')).toBe(0)
      expect(countRows(fixture.sqlite, 'review_runs')).toBe(0)
      expect(countRows(fixture.sqlite, 'review_issues')).toBe(0)
      const revision = fixture.sqlite
        .prepare<[string], { analysis_status: string; analysis_error: string | null }>(
          'SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get('revision-1')
      expect(revision).toEqual({ analysis_status: 'running', analysis_error: null })
      const run = fixture.sqlite
        .prepare<[string], { status: string; stats_json: string | null }>(
          'SELECT status, stats_json FROM extraction_runs WHERE id = ?'
        )
        .get(runId)
      expect(run).toEqual({ status: 'running', stats_json: null })

      fixture.repo.failAnalysis({
        runId,
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        error: '写入失败'
      })
      expect(
        fixture.sqlite
          .prepare<[], { analysis_status: string; analysis_error: string | null }>(
            "SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = 'revision-1'"
          )
          .get()
      ).toEqual({ analysis_status: 'error', analysis_error: '写入失败' })
      expect(
        fixture.sqlite
          .prepare<[], { status: string; error: string | null }>(
            'SELECT status, error FROM extraction_runs'
          )
          .get()
      ).toEqual({ status: 'error', error: '写入失败' })
    } finally {
      dispose(fixture)
    }
  })

  it('fails orphaned running analyses in one transaction and reports the revision count', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      fixture.repo.setAnalysisStatus('chapter-1', 'revision-1', 'running')
      const interruptedRunId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })

      insertChapter(fixture.sqlite, 'chapter-2', 2)
      insertRevision(fixture.sqlite, 'revision-2', 'chapter-2')
      fixture.repo.setAnalysisStatus('chapter-2', 'revision-2', 'ready')
      const doneRunId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-2',
        revisionId: 'revision-2',
        model: null,
        promptVersionId: null
      })
      fixture.repo.completeExtractionRun(doneRunId, {
        chapterTime: { label: null, startTick: null, endTick: null },
        total: 0,
        pending: 0,
        accepted: 0,
        rejected: 0
      })

      expect(fixture.repo.recoverInterruptedAnalyses()).toBe(1)

      expect(fixture.repo.getAnalysis('chapter-1')).toMatchObject({ status: 'error' })
      const revision = fixture.sqlite
        .prepare<[], { analysis_status: string; analysis_error: string | null }>(
          "SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = 'revision-1'"
        )
        .get()
      expect(revision).toEqual({
        analysis_status: 'error',
        analysis_error: INTERRUPTED_ANALYSIS_ERROR
      })
      expect(fixture.repo.getAnalysis('chapter-2')).toMatchObject({ status: 'ready' })

      const runs = fixture.sqlite
        .prepare<
          [],
          { id: string; status: string; error: string | null; finished_at: string | null }
        >('SELECT id, status, error, finished_at FROM extraction_runs ORDER BY rowid')
        .all()
      expect(runs[0]).toMatchObject({
        id: interruptedRunId,
        status: 'error',
        error: INTERRUPTED_ANALYSIS_ERROR
      })
      expect(runs[0]?.finished_at).not.toBeNull()
      expect(runs[1]).toMatchObject({ id: doneRunId, status: 'done', error: null })

      // Idempotent: a second runtime construction finds nothing running.
      expect(fixture.repo.recoverInterruptedAnalyses()).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('keeps a stale revision stale and error-free when failure bookkeeping runs', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      fixture.repo.setAnalysisStatus('chapter-1', 'revision-1', 'running')
      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })

      // A concurrent autosave wins the race.
      fixture.sqlite
        .prepare<[string]>(
          "UPDATE chapter_revisions SET analysis_status = 'stale', analysis_error = NULL WHERE id = ?"
        )
        .run('revision-1')

      fixture.repo.failAnalysis({
        runId,
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        error: '正文已变化，请重新分析'
      })

      expect(
        fixture.sqlite
          .prepare<[], { analysis_status: string; analysis_error: string | null }>(
            "SELECT analysis_status, analysis_error FROM chapter_revisions WHERE id = 'revision-1'"
          )
          .get()
      ).toEqual({ analysis_status: 'stale', analysis_error: null })
      expect(
        fixture.sqlite
          .prepare<[], { status: string }>('SELECT status FROM extraction_runs')
          .get()
      ).toEqual({ status: 'error' })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ConsistencyRepository candidate views and resolution', () => {
  it('lists only the latest completed run candidates newest first with parsed payloads', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertEntity(fixture.sqlite, 'entity-city')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const firstRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(firstRun, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero'),
        eventCandidate()
      ])
      completeRun(fixture, firstRun)

      const secondRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(secondRun, 'chapter-1', 'revision-1', [knowledgeCandidate()])
      completeRun(fixture, secondRun)

      const views = fixture.repo.listCandidates('chapter-1')
      expect(views.map((view) => [view.kind, view.status])).toEqual([
        ['knowledge', 'pending']
      ])
      // The superseded batch remains persisted as history, rejected on write.
      const history = fixture.sqlite
        .prepare<[string], { status: string }>(
          "SELECT status FROM fact_candidates WHERE extraction_run_id = ? ORDER BY rowid"
        )
        .all(firstRun)
      expect(history.map((row) => row.status)).toEqual(['rejected', 'rejected'])
      expect(views[0]).toMatchObject({
        kind: 'knowledge',
        payload: {
          kind: 'knowledge',
          data: {
            characterId: 'entity-hero',
            targetId: 'entity-city',
            quote: '他想起了无光之城。'
          }
        },
        confidence: 0.86,
        sourceQuote: '他想起了无光之城。',
        status: 'pending'
      })
      expect(views[0]?.id).toEqual(expect.any(String))
      expect(views[0]?.createdAt).toEqual(expect.any(String))
      expect(views.every((view) => CandidateViewSchema.safeParse(view).success)).toBe(true)
    } finally {
      dispose(fixture)
    }
  })

  it('falls back to the payload confidence when the wrapper column is null', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero')
      ])
      completeRun(fixture, runId)

      fixture.sqlite.prepare('UPDATE fact_candidates SET confidence = NULL').run()
      expect(fixture.repo.listCandidates('chapter-1')[0]?.confidence).toBe(0.92)
    } finally {
      dispose(fixture)
    }
  })

  it('scopes the list to the current revision and validates a supplied revision', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertChapter(fixture.sqlite, 'chapter-2', 2)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-2', 'chapter-1', 2)
      insertRevision(fixture.sqlite, 'revision-3', 'chapter-2', 1)

      const firstRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(firstRun, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero')
      ])
      completeRun(fixture, firstRun)
      const currentRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-2',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(currentRun, 'chapter-1', 'revision-2', [eventCandidate()])
      completeRun(fixture, currentRun)
      const foreignRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-2',
        revisionId: 'revision-3',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(foreignRun, 'chapter-2', 'revision-3', [knowledgeCandidate()])
      completeRun(fixture, foreignRun)

      expect(fixture.repo.listCandidates('chapter-1').map((view) => view.kind)).toEqual(['event'])
      expect(
        fixture.repo.listCandidates('chapter-1', 'revision-2').map((view) => view.kind)
      ).toEqual(['event'])

      const stale = captureAppError(() =>
        fixture.repo.listCandidates('chapter-1', 'revision-1')
      )
      expect(stale.code).toBe('INVALID_INPUT')
      expect(stale.message).toBe('只能查看当前版本的候选')

      const foreign = captureAppError(() =>
        fixture.repo.listCandidates('chapter-1', 'revision-3')
      )
      expect(foreign.code).toBe('INVALID_INPUT')
      expect(foreign.message).toBe('版本不属于该章节')

      const missingChapter = captureAppError(() => fixture.repo.listCandidates('missing'))
      expect(missingChapter.code).toBe('NOT_FOUND')
      expect(missingChapter.message).toBe('章节不存在')

      const missingRevision = captureAppError(() =>
        fixture.repo.listCandidates('chapter-1', 'missing-revision')
      )
      expect(missingRevision.code).toBe('NOT_FOUND')
      expect(missingRevision.message).toBe('版本不存在')
    } finally {
      dispose(fixture)
    }
  })

  it('lists canon revision candidates but rejects resolving them until M5', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1', 1, 'canon')
      fixture.sqlite
        .prepare<[string]>(
          "UPDATE chapters SET status = 'canon', canon_revision_id = ? WHERE id = 'chapter-1'"
        )
        .run('revision-1')
      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero')
      ])
      completeRun(fixture, runId)

      const views = fixture.repo.listCandidates('chapter-1')
      expect(views).toHaveLength(1)

      for (const action of [
        () => fixture.repo.acceptCandidate(views[0]!.id),
        () => fixture.repo.rejectCandidate(views[0]!.id)
      ]) {
        const error = captureAppError(action)
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('已定稿章节的候选暂不能处理，请在「事实」页纠正已入账事实')
      }
      expect(fixture.repo.listCandidates('chapter-1')[0]?.status).toBe('pending')
    } finally {
      dispose(fixture)
    }
  })

  it('resolves and flips accepted/rejected candidates idempotently on the current draft', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero'),
        factCandidate('entity-hero'),
        factCandidate('entity-hero')
      ])
      completeRun(fixture, runId)
      const views = fixture.repo.listCandidates('chapter-1')
      const [first, second] = views

      const accepted = fixture.repo.acceptCandidate(first!.id)
      expect(accepted).toMatchObject({ id: first!.id, status: 'accepted' })
      expect(CandidateViewSchema.safeParse(accepted).success).toBe(true)
      const acceptedResolvedAt = fixture.sqlite
        .prepare<[string], { resolved_at: string | null }>(
          'SELECT resolved_at FROM fact_candidates WHERE id = ?'
        )
        .get(first!.id)?.resolved_at
      expect(acceptedResolvedAt).not.toBeNull()

      // Repeating the same resolution is a no-op and keeps `resolved_at`.
      const acceptedAgain = fixture.repo.acceptCandidate(first!.id)
      expect(acceptedAgain.status).toBe('accepted')
      expect(
        fixture.sqlite
          .prepare<[string], { resolved_at: string | null }>(
            'SELECT resolved_at FROM fact_candidates WHERE id = ?'
          )
          .get(first!.id)?.resolved_at
      ).toBe(acceptedResolvedAt)

      const rejected = fixture.repo.rejectCandidate(second!.id)
      expect(rejected).toMatchObject({ id: second!.id, status: 'rejected' })
      expect(fixture.repo.rejectCandidate(second!.id).status).toBe('rejected')

      // R18: a resolved draft candidate can still be flipped.
      const flippedToRejected = fixture.repo.rejectCandidate(first!.id)
      expect(flippedToRejected).toMatchObject({ id: first!.id, status: 'rejected' })
      const flippedToAccepted = fixture.repo.acceptCandidate(second!.id)
      expect(flippedToAccepted).toMatchObject({ id: second!.id, status: 'accepted' })
      expect(
        fixture.repo.listCandidates('chapter-1').map((view) => view.status)
      ).toEqual(['rejected', 'accepted', 'pending'])

      const missing = captureAppError(() => fixture.repo.acceptCandidate('missing-candidate'))
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('候选不存在')
    } finally {
      dispose(fixture)
    }
  })

  it('builds a normalized semantic fingerprint that ignores quote and confidence', () => {
    const fact = factCandidate('entity-hero')
    expect(candidateFingerprint(fact)).toBe('fact|entity-hero|has_ability||影语')
    const changedFact = factCandidate('entity-hero')
    changedFact.data.quote = '完全不同的引文。'
    changedFact.data.confidence = 0.1
    expect(candidateFingerprint(changedFact)).toBe(candidateFingerprint(fact))

    const event = eventCandidate()
    event.data.title = '  雨夜   相遇 '
    event.data.participantIds = ['entity-shadow', 'entity-hero']
    const sameEvent = eventCandidate()
    sameEvent.data.title = '雨夜 相遇'
    sameEvent.data.participantIds = ['entity-hero', 'entity-shadow']
    sameEvent.data.quote = '另一段引文。'
    sameEvent.data.description = '改写后的描述。'
    sameEvent.data.confidence = 0.2
    expect(candidateFingerprint(event)).toBe(
      'event|雨夜 相遇|entity-hero,entity-shadow|'
    )
    expect(candidateFingerprint(sameEvent)).toBe(candidateFingerprint(event))

    const knowledge = knowledgeCandidate()
    knowledge.data.propositionText = '  他   知道 '
    expect(candidateFingerprint(knowledge)).toBe(
      'knowledge|entity-hero|entity|entity-city|他 知道'
    )

    const foreshadow: ExtractionCandidate = {
      kind: 'foreshadow',
      data: {
        action: 'plant',
        title: '  断裂   的剑 ',
        description: '',
        relatedEntityIds: [],
        dueByChapterOrder: null,
        quote: '断剑插在雨中。',
        confidence: 0.5
      }
    }
    expect(candidateFingerprint(foreshadow)).toBe('foreshadow|plant|断裂 的剑')
  })

  it('carries prior accepted and rejected decisions into a re-saved batch', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const firstRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(firstRun, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero'),
        eventCandidate()
      ])
      completeRun(fixture, firstRun)
      const [firstEvent, firstFact] = fixture.repo.listCandidates('chapter-1')
      expect(fixture.repo.acceptCandidate(firstFact!.id).status).toBe('accepted')
      expect(fixture.repo.rejectCandidate(firstEvent!.id).status).toBe('rejected')
      const firstFactRow = fixture.sqlite
        .prepare<[string], { status: string; resolved_at: string | null }>(
          'SELECT status, resolved_at FROM fact_candidates WHERE id = ?'
        )
        .get(firstFact!.id)!
      const firstEventRow = fixture.sqlite
        .prepare<[string], { status: string; resolved_at: string | null }>(
          'SELECT status, resolved_at FROM fact_candidates WHERE id = ?'
        )
        .get(firstEvent!.id)!
      expect(firstFactRow.resolved_at).not.toBeNull()
      expect(firstEventRow.resolved_at).not.toBeNull()

      // Same semantics, different quote/confidence/description (the edit that
      // triggered re-analysis). Fingerprints must match, decisions must carry.
      const secondRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      const refactoredFact = factCandidate('entity-hero')
      refactoredFact.data.quote = '修改后的正文引文。'
      refactoredFact.data.confidence = 0.2
      const refactoredEvent = eventCandidate(0.42)
      refactoredEvent.data.description = '修改后的事件描述。'
      refactoredEvent.data.quote = '修改后的事件引文。'
      fixture.repo.saveCandidates(secondRun, 'chapter-1', 'revision-1', [
        refactoredFact,
        refactoredEvent
      ])
      completeRun(fixture, secondRun)

      const carried = fixture.repo.listCandidates('chapter-1')
      expect(carried.map((view) => [view.kind, view.status])).toEqual([
        ['event', 'rejected'],
        ['fact', 'accepted']
      ])
      const carriedFactRow = fixture.sqlite
        .prepare<[string], { status: string; resolved_at: string | null; extraction_run_id: string }>(
          'SELECT status, resolved_at, extraction_run_id FROM fact_candidates WHERE id = ?'
        )
        .get(carried[1]!.id)!
      expect(carriedFactRow).toEqual({
        status: 'accepted',
        resolved_at: firstFactRow.resolved_at,
        extraction_run_id: secondRun
      })
      const carriedEventRow = fixture.sqlite
        .prepare<[string], { status: string; resolved_at: string | null; extraction_run_id: string }>(
          'SELECT status, resolved_at, extraction_run_id FROM fact_candidates WHERE id = ?'
        )
        .get(carried[0]!.id)!
      expect(carriedEventRow).toEqual({
        status: 'rejected',
        resolved_at: firstEventRow.resolved_at,
        extraction_run_id: secondRun
      })

      // The first batch stays intact as history, no longer in the working set.
      const history = fixture.sqlite
        .prepare<[string], { status: string }>(
          'SELECT status FROM fact_candidates WHERE extraction_run_id = ? ORDER BY rowid'
        )
        .all(firstRun)
      expect(history.map((row) => row.status)).toEqual(['accepted', 'rejected'])
    } finally {
      dispose(fixture)
    }
  })

  it('drops decisions for candidates the re-analysis no longer produces and scopes counts', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const firstRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(firstRun, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero'),
        eventCandidate()
      ])
      completeRun(fixture, firstRun)
      const [firstEvent, firstFact] = fixture.repo.listCandidates('chapter-1')
      fixture.repo.acceptCandidate(firstFact!.id)
      fixture.repo.rejectCandidate(firstEvent!.id)

      // A different fact value is a different semantic candidate: pending again.
      const secondRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      const differentFact = factCandidate('entity-hero')
      differentFact.data.value = '另一种能力'
      fixture.repo.saveCandidates(secondRun, 'chapter-1', 'revision-1', [differentFact])
      completeRun(fixture, secondRun)

      const second = fixture.repo.listCandidates('chapter-1')
      expect(second.map((view) => view.status)).toEqual(['pending'])
      expect(fixture.repo.getAnalysis('chapter-1')).toMatchObject({
        extractionRunId: secondRun,
        candidates: { total: 1, pending: 1, accepted: 0, rejected: 0 }
      })

      // An empty re-analysis leaves an empty working set; old decisions are
      // dropped because those candidates no longer exist.
      const thirdRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(thirdRun, 'chapter-1', 'revision-1', [])
      completeRun(fixture, thirdRun)
      expect(fixture.repo.listCandidates('chapter-1')).toEqual([])
      expect(fixture.repo.getAnalysis('chapter-1')).toMatchObject({
        extractionRunId: thirdRun,
        candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 }
      })
    } finally {
      dispose(fixture)
    }
  })

  it('does not turn auto-superseded pending rows into author rejections across batches', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const saveCompletedBatch = (): void => {
        const runId = fixture.repo.startExtractionRun({
          chapterId: 'chapter-1',
          revisionId: 'revision-1',
          model: null,
          promptVersionId: null
        })
        fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', [
          factCandidate('entity-hero'),
          eventCandidate()
        ])
        completeRun(fixture, runId)
      }

      // R19: superseded pending rows are not author rejections. Without the
      // working-set scope, batch 3 would inherit batch 1's auto-rejection.
      for (let batch = 1; batch <= 3; batch += 1) {
        saveCompletedBatch()
        expect(
          fixture.repo.listCandidates('chapter-1').map((view) => view.status)
        ).toEqual(['pending', 'pending'])
      }

      // Raw history keeps the auto-supersession, only the latest batch pending.
      expect(
        fixture.sqlite
          .prepare<[], { status: string }>(
            'SELECT status FROM fact_candidates ORDER BY rowid'
          )
          .all()
          .map((row) => row.status)
      ).toEqual(['rejected', 'rejected', 'rejected', 'rejected', 'pending', 'pending'])
      expect(fixture.repo.getAnalysis('chapter-1')?.candidates).toEqual({
        total: 2,
        pending: 2,
        accepted: 0,
        rejected: 0
      })
    } finally {
      dispose(fixture)
    }
  })

  it('carries an author acceptance through consecutive batches with its resolvedAt', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const saveCompletedBatch = (): string => {
        const runId = fixture.repo.startExtractionRun({
          chapterId: 'chapter-1',
          revisionId: 'revision-1',
          model: null,
          promptVersionId: null
        })
        fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', [
          factCandidate('entity-hero'),
          eventCandidate()
        ])
        completeRun(fixture, runId)
        return runId
      }

      const firstRun = saveCompletedBatch()
      const firstFact = fixture.repo
        .listCandidates('chapter-1')
        .find((view) => view.kind === 'fact')!
      expect(fixture.repo.acceptCandidate(firstFact.id).status).toBe('accepted')
      const resolvedAt = fixture.sqlite
        .prepare<[string], { resolved_at: string | null }>(
          'SELECT resolved_at FROM fact_candidates WHERE id = ?'
        )
        .get(firstFact.id)?.resolved_at
      expect(resolvedAt).not.toBeNull()

      for (let batchIndex = 0; batchIndex < 2; batchIndex += 1) {
        saveCompletedBatch()
        const views = fixture.repo.listCandidates('chapter-1')
        expect(views.map((view) => [view.kind, view.status])).toEqual([
          ['event', 'pending'],
          ['fact', 'accepted']
        ])
        const carriedFact = views.find((view) => view.kind === 'fact')!
        expect(
          fixture.sqlite
            .prepare<[string], { status: string; resolved_at: string | null }>(
              'SELECT status, resolved_at FROM fact_candidates WHERE id = ?'
            )
            .get(carriedFact.id)
        ).toEqual({ status: 'accepted', resolved_at: resolvedAt })
        // The carried acceptance remains the latest batch's working set.
        expect(fixture.repo.getAnalysis('chapter-1')?.candidates).toEqual({
          total: 2,
          pending: 1,
          accepted: 1,
          rejected: 0
        })
      }

      // Batch 1's accepted row and every superseded event stay as history.
      expect(
        fixture.sqlite
          .prepare<[string], { status: string }>(
            'SELECT status FROM fact_candidates WHERE extraction_run_id = ? ORDER BY rowid'
          )
          .all(firstRun)
          .map((row) => row.status)
      ).toEqual(['accepted', 'rejected'])
    } finally {
      dispose(fixture)
    }
  })

  it('does not resurrect a dropped decision when the candidate reappears later', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertEntity(fixture.sqlite, 'entity-city')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const saveCompletedBatch = (candidates: ExtractionCandidate[]): string => {
        const runId = fixture.repo.startExtractionRun({
          chapterId: 'chapter-1',
          revisionId: 'revision-1',
          model: null,
          promptVersionId: null
        })
        fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', candidates)
        completeRun(fixture, runId)
        return runId
      }

      const firstRun = saveCompletedBatch([
        factCandidate('entity-hero'),
        factCandidate('entity-city')
      ])
      const hero = fixture.repo
        .listCandidates('chapter-1')
        .find(
          (view) =>
            view.payload.kind === 'fact' &&
            view.payload.data.subjectId === 'entity-hero'
        )!
      expect(fixture.repo.acceptCandidate(hero.id).status).toBe('accepted')

      // Hero is absent: its decision is dropped because that candidate no
      // longer exists in the new working set.
      saveCompletedBatch([factCandidate('entity-city')])
      saveCompletedBatch([factCandidate('entity-hero'), factCandidate('entity-city')])

      const third = fixture.repo.listCandidates('chapter-1')
      expect(third.map((view) => view.status)).toEqual(['pending', 'pending'])
      const thirdHero = third.find(
        (view) =>
          view.payload.kind === 'fact' &&
          view.payload.data.subjectId === 'entity-hero'
      )!
      expect(thirdHero.status).toBe('pending')
      // The original acceptance remains history but never resurrects.
      expect(
        fixture.sqlite
          .prepare<[string], { status: string }>(
            'SELECT status FROM fact_candidates WHERE extraction_run_id = ? ORDER BY rowid'
          )
          .all(firstRun)
          .map((row) => row.status)
      ).toEqual(['accepted', 'rejected'])
    } finally {
      dispose(fixture)
    }
  })

  it('refuses to resolve candidates from an older completed extraction run', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertEntity(fixture.sqlite, 'entity-city')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')

      const firstRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(firstRun, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero')
      ])
      completeRun(fixture, firstRun)
      const oldCandidateId = fixture.repo.listCandidates('chapter-1')[0]!.id

      const secondRun = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(secondRun, 'chapter-1', 'revision-1', [eventCandidate()])
      completeRun(fixture, secondRun)

      // The old row is not part of the working set anymore.
      expect(fixture.repo.listCandidates('chapter-1').map((view) => view.kind)).toEqual([
        'event'
      ])
      for (const action of [
        () => fixture.repo.acceptCandidate(oldCandidateId),
        () => fixture.repo.rejectCandidate(oldCandidateId)
      ]) {
        const error = captureAppError(action)
        expect(error.code).toBe('INVALID_INPUT')
        expect(error.message).toBe('只能处理当前抽取批次的候选')
      }
      // The superseded pending row became rejected when the new batch was
      // written; the refused resolution must not have touched it further.
      expect(
        fixture.sqlite
          .prepare<[string], { status: string }>('SELECT status FROM fact_candidates WHERE id = ?')
          .get(oldCandidateId)
      ).toEqual({ status: 'rejected' })

      // Candidates from the latest completed run still resolve.
      const current = fixture.repo.listCandidates('chapter-1')[0]!
      expect(fixture.repo.acceptCandidate(current.id).status).toBe('accepted')
    } finally {
      dispose(fixture)
    }
  })

  it('resolves a candidate id to its chapter and revision scope', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero')
      ])
      completeRun(fixture, runId)
      const candidateId = fixture.repo.listCandidates('chapter-1')[0]!.id

      expect(fixture.repo.getCandidateScope(candidateId)).toEqual({
        chapterId: 'chapter-1',
        revisionId: 'revision-1'
      })

      const missing = captureAppError(() => fixture.repo.getCandidateScope('missing-candidate'))
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('候选不存在')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects resolving a candidate from an older draft revision', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-2', 'chapter-1', 2)
      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero')
      ])
      completeRun(fixture, runId)
      const candidateId = fixture.sqlite
        .prepare<[], { id: string }>('SELECT id FROM fact_candidates')
        .get()!.id

      const error = captureAppError(() => fixture.repo.acceptCandidate(candidateId))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('只能处理当前草稿版本的候选')
      expect(
        fixture.sqlite
          .prepare<[], { status: string }>('SELECT status FROM fact_candidates')
          .get()
      ).toEqual({ status: 'pending' })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects resolving candidates from leftover drafts at or below the canon revision', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-leftover', 'chapter-1', 1, 'draft')
      insertRevision(fixture.sqlite, 'revision-canon', 'chapter-1', 2, 'canon')
      fixture.sqlite
        .prepare<[string]>(
          "UPDATE chapters SET status = 'drafting', canon_revision_id = ? WHERE id = 'chapter-1'"
        )
        .run('revision-canon')
      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-leftover',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-leftover', [
        factCandidate('entity-hero')
      ])
      completeRun(fixture, runId)
      const candidateId = fixture.sqlite
        .prepare<[], { id: string }>('SELECT id FROM fact_candidates')
        .get()!.id

      const error = captureAppError(() => fixture.repo.acceptCandidate(candidateId))
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('只能处理当前草稿版本的候选')
      expect(
        fixture.sqlite
          .prepare<[], { status: string }>('SELECT status FROM fact_candidates')
          .get()
      ).toEqual({ status: 'pending' })
    } finally {
      dispose(fixture)
    }
  })

  it('surfaces corrupt payloads as typed errors instead of ZodError', () => {
    const fixture = createFixture()
    try {
      insertEntity(fixture.sqlite, 'entity-hero')
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      const runId = fixture.repo.startExtractionRun({
        chapterId: 'chapter-1',
        revisionId: 'revision-1',
        model: null,
        promptVersionId: null
      })
      fixture.repo.saveCandidates(runId, 'chapter-1', 'revision-1', [
        factCandidate('entity-hero')
      ])
      completeRun(fixture, runId)
      fixture.sqlite
        .prepare<[string]>('UPDATE fact_candidates SET payload_json = ?')
        .run(JSON.stringify({ subjectId: 42 }))

      const listError = captureAppError(() => fixture.repo.listCandidates('chapter-1'))
      expect(listError.code).toBe('INVALID_INPUT')
      expect(listError.message).toBe('抽取候选数据损坏，请重新分析')

      const candidateId = fixture.sqlite
        .prepare<[], { id: string }>('SELECT id FROM fact_candidates')
        .get()!.id
      const acceptError = captureAppError(() => fixture.repo.acceptCandidate(candidateId))
      expect(acceptError.code).toBe('INVALID_INPUT')
      expect(acceptError.message).toBe('抽取候选数据损坏，请重新分析')
      expect(
        fixture.sqlite
          .prepare<[], { status: string }>('SELECT status FROM fact_candidates')
          .get()
      ).toEqual({ status: 'pending' })
    } finally {
      dispose(fixture)
    }
  })
})

function seedBlockerIssue(
  fixture: Fixture,
  chapterId: string,
  revisionId: string,
  title = '能力冲突'
): string {
  fixture.repo.saveL0Run(chapterId, revisionId, [
    blockerIssue({ title, dedupKey: `l0:${chapterId}:${revisionId}` })
  ])
  const issue = fixture.repo
    .listReviewIssues(chapterId, revisionId)
    .find((candidate) => candidate.status === 'open')
  if (issue === undefined) {
    throw new Error('测试夹具缺少 L0 blocker')
  }
  return issue.id
}

describe('ConsistencyRepository review exceptions', () => {
  it('creates an issue exception and maps exception fields onto review issues', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      fixture.repo.saveL0Run('chapter-1', 'revision-1', [
        blockerIssue(),
        blockerIssue({ severity: 'high', dedupKey: 'l0:warning', title: 'L0 警告' })
      ])
      const issues = fixture.repo.listReviewIssues('chapter-1', 'revision-1')
      const blocker = issues.find((issue) => issue.severity === 'blocker')!
      const warning = issues.find((issue) => issue.severity === 'high')!

      const exceptionId = fixture.repo.createExceptionForIssue({
        issueId: blocker.id,
        reason: '作者确认旧设定优先',
        scope: 'chapter'
      })

      const raw = fixture.sqlite
        .prepare<
          [string],
          {
            id: string
            target_type: string
            target_id: string
            reason: string
            scope: string
            created_by: string
            created_at: string
            revoked_at: string | null
          }
        >(
          `SELECT id, target_type, target_id, reason, scope, created_by, created_at, revoked_at
           FROM consistency_exceptions WHERE id = ?`
        )
        .get(exceptionId)
      expect(raw).toMatchObject({
        id: exceptionId,
        target_type: 'issue',
        target_id: blocker.id,
        reason: '作者确认旧设定优先',
        scope: 'chapter',
        created_by: 'user',
        revoked_at: null
      })
      expect(Number.isFinite(Date.parse(raw!.created_at))).toBe(true)

      const mapped = fixture.repo
        .listReviewIssues('chapter-1', 'revision-1')
        .find((issue) => issue.id === blocker.id)
      expect(mapped).toMatchObject({
        status: 'exception',
        resolutionReason: '作者确认旧设定优先',
        exceptionId,
        exceptionScope: 'chapter'
      })
      const mappedWarning = fixture.repo
        .listReviewIssues('chapter-1', 'revision-1')
        .find((issue) => issue.id === warning.id)
      expect(mappedWarning).toMatchObject({
        status: 'open',
        resolutionReason: null,
        exceptionId: null,
        exceptionScope: null
      })
      expect(fixture.repo.listActiveExceptionsForChapter('chapter-1')).toEqual([
        { id: exceptionId, reason: '作者确认旧设定优先', scope: 'chapter' }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('revokes an exception, reopens its issue, and rejects repeat or unknown revokes', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      const issueId = seedBlockerIssue(fixture, 'chapter-1', 'revision-1')
      const exceptionId = fixture.repo.createExceptionForIssue({
        issueId,
        reason: '临时例外',
        scope: 'book'
      })

      expect(fixture.repo.revokeException(exceptionId)).toEqual({ chapterId: 'chapter-1' })

      const raw = fixture.sqlite
        .prepare<[string], { revoked_at: string | null }>(
          'SELECT revoked_at FROM consistency_exceptions WHERE id = ?'
        )
        .get(exceptionId)
      expect(raw?.revoked_at).toEqual(expect.any(String))

      const reopened = fixture.repo
        .listReviewIssues('chapter-1', 'revision-1')
        .find((issue) => issue.id === issueId)
      expect(reopened).toMatchObject({
        status: 'open',
        resolutionReason: null,
        exceptionId: null,
        exceptionScope: null
      })
      expect(fixture.repo.listActiveExceptionsForChapter('chapter-1')).toEqual([])

      const repeat = captureAppError(() => fixture.repo.revokeException(exceptionId))
      expect(repeat.code).toBe('INVALID_INPUT')
      expect(repeat.message).toBe('例外已撤销')

      const unknown = captureAppError(() => fixture.repo.revokeException('missing-exception'))
      expect(unknown.code).toBe('NOT_FOUND')
      expect(unknown.message).toBe('例外不存在')
    } finally {
      dispose(fixture)
    }
  })

  it('lists active chapter-scoped exceptions for their chapter and book-scoped for all chapters', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertChapter(fixture.sqlite, 'chapter-2', 2)
      insertChapter(fixture.sqlite, 'chapter-3', 3)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      insertRevision(fixture.sqlite, 'revision-2', 'chapter-2')
      insertRevision(fixture.sqlite, 'revision-3', 'chapter-3')

      const firstIssue = seedBlockerIssue(fixture, 'chapter-1', 'revision-1')
      const secondIssue = seedBlockerIssue(fixture, 'chapter-2', 'revision-2')
      const thirdIssue = seedBlockerIssue(fixture, 'chapter-3', 'revision-3')

      const firstId = fixture.repo.createExceptionForIssue({
        issueId: firstIssue,
        reason: '第一章例外',
        scope: 'chapter'
      })
      const bookId = fixture.repo.createExceptionForIssue({
        issueId: secondIssue,
        reason: '全书例外',
        scope: 'book'
      })
      const thirdId = fixture.repo.createExceptionForIssue({
        issueId: thirdIssue,
        reason: '第三章例外',
        scope: 'chapter'
      })

      // A revoked exception never reaches any chapter's context.
      insertRevision(fixture.sqlite, 'revision-1b', 'chapter-1', 2)
      const revokedIssue = seedBlockerIssue(fixture, 'chapter-1', 'revision-1b')
      const revokedId = fixture.repo.createExceptionForIssue({
        issueId: revokedIssue,
        reason: '已撤销例外',
        scope: 'book'
      })
      fixture.repo.revokeException(revokedId)

      // Volume scope has no mapping in M5 and is excluded.
      insertRevision(fixture.sqlite, 'revision-1c', 'chapter-1', 3)
      const volumeIssue = seedBlockerIssue(fixture, 'chapter-1', 'revision-1c')
      fixture.repo.createExceptionForIssue({
        issueId: volumeIssue,
        reason: '卷例外',
        scope: 'volume'
      })

      expect(fixture.repo.listActiveExceptionsForChapter('chapter-1')).toEqual([
        { id: firstId, reason: '第一章例外', scope: 'chapter' },
        { id: bookId, reason: '全书例外', scope: 'book' }
      ])
      expect(fixture.repo.listActiveExceptionsForChapter('chapter-2')).toEqual([
        { id: bookId, reason: '全书例外', scope: 'book' }
      ])
      expect(fixture.repo.listActiveExceptionsForChapter('chapter-3')).toEqual([
        { id: bookId, reason: '全书例外', scope: 'book' },
        { id: thirdId, reason: '第三章例外', scope: 'chapter' }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('carries active L0 exceptions onto matching re-analysis issues across runs and revisions until revoked', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      fixture.repo.saveL0Run('chapter-1', 'revision-1', [blockerIssue()])
      const firstIssue = fixture.repo.listReviewIssues('chapter-1', 'revision-1')[0]!
      expect(firstIssue.status).toBe('open')
      const exceptionId = fixture.repo.createExceptionForIssue({
        issueId: firstIssue.id,
        reason: '梦境设定',
        scope: 'chapter'
      })

      // Same-revision re-analysis carries the exception; nothing is duplicated.
      fixture.repo.saveL0Run('chapter-1', 'revision-1', [blockerIssue()])
      const sameRevisionIssues = fixture.repo.listReviewIssues('chapter-1', 'revision-1')
      expect(
        sameRevisionIssues.find((issue) => issue.id !== firstIssue.id)
      ).toMatchObject({
        status: 'exception',
        exceptionId,
        exceptionScope: 'chapter',
        resolutionReason: '梦境设定'
      })
      expect(fixture.repo.listOpenBlockers('chapter-1', 'revision-1')).toEqual([])
      expect(countRows(fixture.sqlite, 'consistency_exceptions')).toBe(1)

      // A new revision of the same chapter carries it too.
      insertRevision(fixture.sqlite, 'revision-2', 'chapter-1', 2)
      fixture.repo.saveL0Run('chapter-1', 'revision-2', [blockerIssue()])
      const newRevisionIssues = fixture.repo.listReviewIssues('chapter-1', 'revision-2')
      expect(newRevisionIssues).toHaveLength(1)
      expect(newRevisionIssues[0]).toMatchObject({
        status: 'exception',
        exceptionId,
        exceptionScope: 'chapter',
        resolutionReason: '梦境设定'
      })
      expect(fixture.repo.listOpenBlockers('chapter-1', 'revision-2')).toEqual([])
      expect(fixture.repo.listActiveExceptionsForChapter('chapter-1')).toEqual([
        { id: exceptionId, reason: '梦境设定', scope: 'chapter' }
      ])
      expect(countRows(fixture.sqlite, 'consistency_exceptions')).toBe(1)

      // Revoking reopens every linked issue, and later analysis does not carry it.
      expect(fixture.repo.revokeException(exceptionId)).toEqual({ chapterId: 'chapter-1' })
      const reopened = fixture.repo.listReviewIssues('chapter-1', 'revision-2')[0]!
      expect(reopened).toMatchObject({
        status: 'open',
        exceptionId: null,
        exceptionScope: null,
        resolutionReason: null
      })
      expect(fixture.repo.listOpenBlockers('chapter-1', 'revision-2')).toHaveLength(1)
      expect(fixture.repo.listActiveExceptionsForChapter('chapter-1')).toEqual([])

      fixture.repo.saveL0Run('chapter-1', 'revision-2', [blockerIssue()])
      const afterRevoke = fixture.repo.listReviewIssues('chapter-1', 'revision-2')
      const openIssue = afterRevoke.find((issue) => issue.status === 'open')!
      expect(openIssue).toMatchObject({
        status: 'open',
        exceptionId: null,
        exceptionScope: null,
        resolutionReason: null
      })
      expect(afterRevoke.some((issue) => issue.status === 'exception')).toBe(false)

      // Re-excepting creates a new exception row and unblocks again.
      const newExceptionId = fixture.repo.createExceptionForIssue({
        issueId: openIssue.id,
        reason: '新理由',
        scope: 'book'
      })
      expect(newExceptionId).not.toBe(exceptionId)
      expect(countRows(fixture.sqlite, 'consistency_exceptions')).toBe(2)
      expect(fixture.repo.listOpenBlockers('chapter-1', 'revision-2')).toEqual([])
      expect(fixture.repo.listActiveExceptionsForChapter('chapter-1')).toEqual([
        { id: newExceptionId, reason: '新理由', scope: 'book' }
      ])
      expect(
        fixture.repo
          .listReviewIssues('chapter-1', 'revision-2')
          .find((issue) => issue.id === openIssue.id)
      ).toMatchObject({
        status: 'exception',
        exceptionId: newExceptionId,
        exceptionScope: 'book',
        resolutionReason: '新理由'
      })
    } finally {
      dispose(fixture)
    }
  })

  it('carries the latest active exception when duplicate dedup keys exist', () => {
    const fixture = createFixture()
    try {
      insertChapter(fixture.sqlite, 'chapter-1', 1)
      insertRevision(fixture.sqlite, 'revision-1', 'chapter-1')
      insertRevision(fixture.sqlite, 'revision-2', 'chapter-1', 2)
      fixture.repo.saveL0Run('chapter-1', 'revision-1', [blockerIssue()])
      fixture.repo.saveL0Run('chapter-1', 'revision-2', [blockerIssue()])
      const firstIssue = fixture.repo.listReviewIssues('chapter-1', 'revision-1')[0]!
      const secondIssue = fixture.repo.listReviewIssues('chapter-1', 'revision-2')[0]!
      fixture.repo.createExceptionForIssue({
        issueId: firstIssue.id,
        reason: '旧例外',
        scope: 'chapter'
      })
      const latestExceptionId = fixture.repo.createExceptionForIssue({
        issueId: secondIssue.id,
        reason: '新例外',
        scope: 'book'
      })

      insertRevision(fixture.sqlite, 'revision-3', 'chapter-1', 3)
      fixture.repo.saveL0Run('chapter-1', 'revision-3', [blockerIssue()])

      expect(fixture.repo.listReviewIssues('chapter-1', 'revision-3')[0]).toMatchObject({
        status: 'exception',
        exceptionId: latestExceptionId,
        exceptionScope: 'book',
        resolutionReason: '新例外'
      })
    } finally {
      dispose(fixture)
    }
  })
})
