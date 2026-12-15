import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  ReviewInboxViewSchema,
  type ChapterConsistencyStatus,
  type ChapterStatus,
  type ConsistencyExceptionScope,
  type ReviewIssueCategory,
  type ReviewIssueSeverity,
  type ReviewIssueStatus,
  type ReviewLayer,
  type ReviewRunStatus,
  type ReviewScope,
  type StoryContract
} from '@novel-studio/core'
import { afterEach, describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import {
  L2_REPLACED_RESOLUTION_REASON,
  L3_REPLACED_RESOLUTION_REASON,
  ReviewInboxRepository,
  type LongReviewIssueInput
} from './reviewInboxRepository'

const BASE_TIME = '2026-01-01T00:00:00.000Z'

interface Fixture {
  dir: string
  sqlite: SqliteDatabase
  projectId: string
  repo: ReviewInboxRepository
}

interface FixtureOptions {
  projectId?: string
  title?: string
  premise?: string | null
  storyContractJson?: string | null
  withProject?: boolean
}

const activeFixtures: Fixture[] = []

afterEach(() => {
  for (const fixture of activeFixtures.splice(0)) {
    fixture.sqlite.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

function createFixture(options: FixtureOptions = {}): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-review-inbox-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  const projectId = options.projectId ?? 'project-1'
  if (options.withProject !== false) {
    sqlite
      .prepare<[string, string, string | null, string | null, string, string]>(
        `INSERT INTO project (id, title, premise, story_contract_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        projectId,
        options.title ?? '测试项目',
        options.premise ?? null,
        options.storyContractJson ?? null,
        BASE_TIME,
        BASE_TIME
      )
  }
  const fixture: Fixture = {
    dir,
    sqlite,
    projectId,
    repo: new ReviewInboxRepository(sqlite)
  }
  activeFixtures.push(fixture)
  return fixture
}

function seedPlanItem(
  sqlite: SqliteDatabase,
  item: {
    id: string
    level?: 'volume' | 'chapter'
    order: number
    title: string
    summary?: string | null
    beatsJson?: string | null
  }
): void {
  sqlite
    .prepare<[string, string, number, string, string | null, string | null, string, string]>(
      `INSERT INTO plan_items (
         id, level, "order", title, summary, beats_json, status, source, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'approved', 'user', ?, ?)`
    )
    .run(
      item.id,
      item.level ?? 'chapter',
      item.order,
      item.title,
      item.summary ?? null,
      item.beatsJson ?? null,
      BASE_TIME,
      BASE_TIME
    )
}

function seedVolume(
  sqlite: SqliteDatabase,
  volume: {
    id: string
    title: string
    order: number
    summary?: string | null
    status?: 'planned' | 'drafting' | 'done'
  }
): void {
  seedPlanItem(sqlite, {
    id: volume.id,
    level: 'volume',
    order: volume.order,
    title: volume.title
  })
  sqlite
    .prepare<[string, string, number, string | null, string, string, string]>(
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

function seedChapter(
  sqlite: SqliteDatabase,
  chapter: {
    id: string
    volumeId?: string | null
    order: number
    title: string
    status?: ChapterStatus
    consistencyStatus?: ChapterConsistencyStatus
    planTitle?: string
    planSummary?: string | null
    planBeats?: string[] | null
    planBeatsJson?: string | null
  }
): void {
  const beatsJson =
    chapter.planBeatsJson !== undefined
      ? chapter.planBeatsJson
      : chapter.planBeats === undefined
        ? JSON.stringify(['开端', '转折'])
        : chapter.planBeats === null
          ? null
          : JSON.stringify(chapter.planBeats)
  seedPlanItem(sqlite, {
    id: chapter.id,
    level: 'chapter',
    order: chapter.order,
    title: chapter.planTitle ?? chapter.title,
    summary: chapter.planSummary ?? null,
    beatsJson
  })
  sqlite
    .prepare<[string, string | null, number, string, string, string, string, string]>(
      `INSERT INTO chapters (
         id, volume_id, "order", title, status, consistency_status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      chapter.id,
      chapter.volumeId ?? null,
      chapter.order,
      chapter.title,
      chapter.status ?? 'planned',
      chapter.consistencyStatus ?? 'ok',
      BASE_TIME,
      BASE_TIME
    )
}

/** Deletes a chapter's plan row with FK checks disabled to model corrupt history. */
function removePlanItem(sqlite: SqliteDatabase, planItemId: string): void {
  sqlite.pragma('foreign_keys = OFF')
  try {
    sqlite.prepare('DELETE FROM plan_items WHERE id = ?').run(planItemId)
  } finally {
    sqlite.pragma('foreign_keys = ON')
  }
}

function seedSummary(
  sqlite: SqliteDatabase,
  summary: {
    id?: string
    scope?: 'chapter' | 'volume' | 'arc' | 'book'
    targetId: string
    level?: number
    content: string
    status?: 'draft' | 'active' | 'superseded'
  }
): void {
  sqlite
    .prepare<[string, string, string, number, string, string, string, string]>(
      `INSERT INTO summaries (
         id, scope, target_id, level, content, version, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      summary.id ?? newId(),
      summary.scope ?? 'chapter',
      summary.targetId,
      summary.level ?? 1,
      summary.content,
      summary.status ?? 'active',
      BASE_TIME,
      BASE_TIME
    )
}

interface SeedRunInput {
  id: string
  layer: ReviewLayer
  scope: ReviewScope
  targetId: string
  revisionId?: string | null
  status?: ReviewRunStatus
  model?: string | null
  promptVersionId?: string | null
  inputTokens?: number
  outputTokens?: number
  createdAt?: string
  startedAt?: string | null
  finishedAt?: string | null
  error?: string | null
}

function seedRun(sqlite: SqliteDatabase, run: SeedRunInput): void {
  sqlite
    .prepare<
      [
        string,
        string,
        string,
        string | null,
        string,
        string,
        string | null,
        number,
        number,
        string | null,
        string | null,
        string | null,
        string,
        string | null
      ]
    >(
      `INSERT INTO review_runs (
         id, scope, target_id, revision_id, layer, preset, status, model,
         input_tokens, output_tokens, started_at, finished_at, error, created_at,
         prompt_version_id
       ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      run.id,
      run.scope,
      run.targetId,
      run.revisionId ?? null,
      run.layer,
      run.status ?? 'done',
      run.model ?? null,
      run.inputTokens ?? 0,
      run.outputTokens ?? 0,
      run.startedAt === undefined ? BASE_TIME : run.startedAt,
      run.finishedAt ?? null,
      run.error ?? null,
      run.createdAt ?? BASE_TIME,
      run.promptVersionId ?? null
    )
}

interface SeedIssueInput {
  id: string
  runId: string
  severity?: ReviewIssueSeverity
  category?: ReviewIssueCategory
  title?: string
  description?: string | null
  suggestion?: string | null
  anchorQuote?: string | null
  status?: ReviewIssueStatus
  resolutionReason?: string | null
  dedupKey?: string | null
  exceptionId?: string | null
  targetType?: string | null
  targetId?: string | null
  createdAt?: string
  updatedAt?: string
}

function seedIssue(sqlite: SqliteDatabase, issue: SeedIssueInput): void {
  sqlite
    .prepare<
      [
        string,
        string,
        string,
        string,
        string,
        string | null,
        string | null,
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
      `INSERT INTO review_issues (
         id, run_id, severity, category, title, description, suggestion, anchor_quote,
         status, resolution_reason, dedup_key, exception_id, target_type, target_id,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      issue.id,
      issue.runId,
      issue.severity ?? 'high',
      issue.category ?? 'consistency',
      issue.title ?? '问题标题',
      issue.description === undefined ? '问题描述' : issue.description,
      issue.suggestion === undefined ? '修改建议' : issue.suggestion,
      issue.anchorQuote ?? null,
      issue.status ?? 'open',
      issue.resolutionReason ?? null,
      issue.dedupKey ?? null,
      issue.exceptionId ?? null,
      issue.targetType ?? null,
      issue.targetId ?? null,
      issue.createdAt ?? BASE_TIME,
      issue.updatedAt ?? BASE_TIME
    )
}

function seedException(
  sqlite: SqliteDatabase,
  exception: {
    id: string
    issueId: string
    scope: ConsistencyExceptionScope
    reason?: string
    revokedAt?: string | null
  }
): void {
  sqlite
    .prepare<[string, string, string, string, string, string | null]>(
      `INSERT INTO consistency_exceptions (
         id, target_type, target_id, reason, scope, created_by, created_at, revoked_at
       ) VALUES (?, 'issue', ?, ?, ?, 'user', ?, ?)`
    )
    .run(
      exception.id,
      exception.issueId,
      exception.reason ?? '作者例外',
      exception.scope,
      BASE_TIME,
      exception.revokedAt ?? null
    )
}

function seedForeshadow(
  sqlite: SqliteDatabase,
  foreshadow: {
    id: string
    title: string
    description?: string | null
    plantedChapterId?: string | null
    dueByChapterId?: string | null
    status?: 'open' | 'resolved' | 'abandoned'
    importance?: 'low' | 'medium' | 'high'
    createdAt?: string
  }
): void {
  const createdAt = foreshadow.createdAt ?? BASE_TIME
  sqlite
    .prepare<
      [
        string,
        string,
        string | null,
        string | null,
        string | null,
        string,
        string,
        string,
        string
      ]
    >(
      `INSERT INTO foreshadows (
         id, title, description, planted_chapter_id, due_by_chapter_id, status,
         importance, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      foreshadow.id,
      foreshadow.title,
      foreshadow.description ?? null,
      foreshadow.plantedChapterId ?? null,
      foreshadow.dueByChapterId ?? null,
      foreshadow.status ?? 'open',
      foreshadow.importance ?? 'medium',
      createdAt,
      createdAt
    )
}

function getRunRow(sqlite: SqliteDatabase, id: string): RunDbRow | undefined {
  return sqlite.prepare<[string], RunDbRow>('SELECT * FROM review_runs WHERE id = ?').get(id)
}

interface RunDbRow {
  id: string
  scope: string
  target_id: string
  revision_id: string | null
  layer: string
  preset: string | null
  status: string
  model: string | null
  input_tokens: number
  output_tokens: number
  started_at: string | null
  finished_at: string | null
  error: string | null
  created_at: string
  prompt_version_id: string | null
}

interface IssueDbRow {
  id: string
  run_id: string
  severity: string
  category: string
  title: string
  description: string | null
  suggestion: string | null
  anchor_quote: string | null
  anchor_para_index: number | null
  anchor_start: number | null
  anchor_end: number | null
  status: string
  resolution_reason: string | null
  dedup_key: string | null
  exception_id: string | null
  target_type: string | null
  target_id: string | null
  created_at: string
  updated_at: string
}

function getIssueRow(sqlite: SqliteDatabase, id: string): IssueDbRow | undefined {
  return sqlite
    .prepare<[string], IssueDbRow>('SELECT * FROM review_issues WHERE id = ?')
    .get(id)
}

function listIssueRows(sqlite: SqliteDatabase, runId: string): IssueDbRow[] {
  return sqlite
    .prepare<[string], IssueDbRow>(
      'SELECT * FROM review_issues WHERE run_id = ? ORDER BY rowid ASC'
    )
    .all(runId)
}

function countIssues(sqlite: SqliteDatabase): number {
  return (
    sqlite
      .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM review_issues')
      .get()?.count ?? 0
  )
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

function makeLongIssue(overrides: Partial<LongReviewIssueInput> = {}): LongReviewIssueInput {
  return {
    severity: 'medium',
    category: 'pacing',
    title: '节奏问题',
    description: '描述',
    suggestion: '建议',
    chapterOrder: null,
    confidence: 0.7,
    dedupKey: 'l2:key',
    chapterId: null,
    ...overrides
  }
}

describe('review inbox replacement constants', () => {
  it('exports the exact L2 and L3 replacement reasons', () => {
    expect(L2_REPLACED_RESOLUTION_REASON).toBe('已被新一轮卷级审阅替换')
    expect(L3_REPLACED_RESOLUTION_REASON).toBe('已被新一轮全书审阅替换')
  })
})

describe('ReviewInboxRepository.startLongReviewRun', () => {
  it('starts an L2 volume run as running with zero tokens and no revision or preset', () => {
    const fixture = createFixture()

    const runId = fixture.repo.startLongReviewRun({
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      model: 'model-l2',
      promptVersionId: 'volume.reviewL2.v1'
    })
    const row = getRunRow(fixture.sqlite, runId)

    expect(row).toMatchObject({
      id: runId,
      scope: 'volume',
      target_id: 'volume-1',
      revision_id: null,
      layer: 'L2',
      preset: null,
      status: 'running',
      model: 'model-l2',
      prompt_version_id: 'volume.reviewL2.v1',
      input_tokens: 0,
      output_tokens: 0,
      finished_at: null,
      error: null
    })
    expect(row?.created_at).toBeTruthy()
    expect(row?.started_at).toBe(row?.created_at)
  })

  it('starts an L3 book run targeting the project', () => {
    const fixture = createFixture()

    const runId = fixture.repo.startLongReviewRun({
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId,
      model: 'model-l3',
      promptVersionId: 'book.reviewL3.v1'
    })
    const row = getRunRow(fixture.sqlite, runId)

    expect(row).toMatchObject({
      scope: 'book',
      target_id: fixture.projectId,
      revision_id: null,
      layer: 'L3',
      preset: null,
      status: 'running',
      model: 'model-l3',
      prompt_version_id: 'book.reviewL3.v1',
      input_tokens: 0,
      output_tokens: 0,
      finished_at: null,
      error: null
    })
  })
})

describe('ReviewInboxRepository.completeLongReview', () => {
  it('inserts issues as open with chapter targets and completes the run with tokens', () => {
    const fixture = createFixture()
    const runId = fixture.repo.startLongReviewRun({
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      model: 'model-l2',
      promptVersionId: 'volume.reviewL2.v1'
    })

    fixture.repo.completeLongReview({
      runId,
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      inputTokens: 321,
      outputTokens: 123,
      issues: [
        makeLongIssue({
          severity: 'high',
          category: 'pacing',
          title: '节奏拖沓',
          description: '前松后紧',
          suggestion: '压缩过渡',
          chapterOrder: 2,
          confidence: 0.82,
          dedupKey: 'l2:volume-1:pacing:节奏拖沓',
          chapterId: 'chapter-2'
        }),
        makeLongIssue({
          severity: 'low',
          category: 'foreshadow',
          title: '伏笔松散',
          description: '铺垫不足',
          suggestion: '补一处暗示',
          chapterOrder: null,
          confidence: 0.5,
          dedupKey: 'l2:volume-1:foreshadow:伏笔松散',
          chapterId: null
        })
      ]
    })

    const rows = listIssueRows(fixture.sqlite, runId)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      run_id: runId,
      severity: 'high',
      category: 'pacing',
      title: '节奏拖沓',
      description: '前松后紧',
      suggestion: '压缩过渡',
      anchor_quote: null,
      anchor_para_index: null,
      anchor_start: null,
      anchor_end: null,
      status: 'open',
      resolution_reason: null,
      dedup_key: 'l2:volume-1:pacing:节奏拖沓',
      exception_id: null,
      target_type: 'chapter',
      target_id: 'chapter-2'
    })
    expect(rows[1]).toMatchObject({
      run_id: runId,
      severity: 'low',
      category: 'foreshadow',
      title: '伏笔松散',
      anchor_quote: null,
      status: 'open',
      resolution_reason: null,
      dedup_key: 'l2:volume-1:foreshadow:伏笔松散',
      target_type: null,
      target_id: null
    })
    for (const row of rows) {
      expect(row.created_at).toBeTruthy()
      expect(row.created_at).not.toBe(BASE_TIME)
      expect(row.updated_at).toBe(row.created_at)
    }

    const run = getRunRow(fixture.sqlite, runId)
    expect(run).toMatchObject({
      status: 'done',
      input_tokens: 321,
      output_tokens: 123,
      error: null
    })
    expect(run?.finished_at).toBeTruthy()
    expect(run?.finished_at).not.toBe(BASE_TIME)
  })

  it('closes prior open issues and completes the run even when the new issue list is empty', () => {
    const fixture = createFixture()
    seedRun(fixture.sqlite, {
      id: 'prior-run',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1'
    })
    seedIssue(fixture.sqlite, {
      id: 'prior-open',
      runId: 'prior-run',
      status: 'open',
      dedupKey: 'old-key'
    })
    const runId = fixture.repo.startLongReviewRun({
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      model: 'model-l2',
      promptVersionId: 'volume.reviewL2.v1'
    })

    fixture.repo.completeLongReview({
      runId,
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      inputTokens: 50,
      outputTokens: 0,
      issues: []
    })

    expect(getIssueRow(fixture.sqlite, 'prior-open')).toMatchObject({
      status: 'dismissed',
      resolution_reason: L2_REPLACED_RESOLUTION_REASON
    })
    expect(getIssueRow(fixture.sqlite, 'prior-open')?.updated_at).not.toBe(BASE_TIME)
    expect(listIssueRows(fixture.sqlite, runId)).toEqual([])
    expect(getRunRow(fixture.sqlite, runId)).toMatchObject({
      status: 'done',
      input_tokens: 50,
      output_tokens: 0,
      error: null
    })
  })

  it('rejects unknown, mismatched, and non-running completions without writing', () => {
    const fixture = createFixture()
    const runningId = fixture.repo.startLongReviewRun({
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      model: 'model-l2',
      promptVersionId: 'volume.reviewL2.v1'
    })
    seedRun(fixture.sqlite, {
      id: 'prior-run',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1'
    })
    seedIssue(fixture.sqlite, {
      id: 'prior-open',
      runId: 'prior-run',
      status: 'open',
      dedupKey: 'prior-key'
    })

    const rejectedInputs = [
      {
        runId: 'missing-run',
        layer: 'L2' as const,
        scope: 'volume' as const,
        targetId: 'volume-1'
      },
      { runId: runningId, layer: 'L3' as const, scope: 'volume' as const, targetId: 'volume-1' },
      { runId: runningId, layer: 'L2' as const, scope: 'book' as const, targetId: 'volume-1' },
      { runId: runningId, layer: 'L2' as const, scope: 'volume' as const, targetId: 'volume-2' }
    ]
    for (const input of rejectedInputs) {
      const error = captureAppError(() =>
        fixture.repo.completeLongReview({
          ...input,
          inputTokens: 10,
          outputTokens: 5,
          issues: [makeLongIssue({ dedupKey: 'must-not-insert' })]
        })
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('审阅任务状态已变化，请重新运行审阅')
    }

    expect(getIssueRow(fixture.sqlite, 'prior-open')).toMatchObject({
      status: 'open',
      updated_at: BASE_TIME
    })
    expect(listIssueRows(fixture.sqlite, runningId)).toEqual([])
    expect(getRunRow(fixture.sqlite, runningId)).toMatchObject({
      status: 'running',
      input_tokens: 0,
      output_tokens: 0,
      finished_at: null
    })

    fixture.repo.completeLongReview({
      runId: runningId,
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      inputTokens: 20,
      outputTokens: 10,
      issues: [makeLongIssue({ dedupKey: 'first' })]
    })
    const again = captureAppError(() =>
      fixture.repo.completeLongReview({
        runId: runningId,
        layer: 'L2',
        scope: 'volume',
        targetId: 'volume-1',
        inputTokens: 99,
        outputTokens: 99,
        issues: [makeLongIssue({ dedupKey: 'second' })]
      })
    )
    expect(again.code).toBe('INVALID_INPUT')
    expect(again.message).toBe('审阅任务状态已变化，请重新运行审阅')
    expect(listIssueRows(fixture.sqlite, runningId)).toHaveLength(1)
    expect(getRunRow(fixture.sqlite, runningId)).toMatchObject({
      status: 'done',
      input_tokens: 20,
      output_tokens: 10
    })

    seedRun(fixture.sqlite, {
      id: 'failed-run',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      status: 'error',
      error: '模型失败'
    })
    const failedError = captureAppError(() =>
      fixture.repo.completeLongReview({
        runId: 'failed-run',
        layer: 'L2',
        scope: 'volume',
        targetId: 'volume-1',
        inputTokens: 1,
        outputTokens: 1,
        issues: [makeLongIssue({ dedupKey: 'late' })]
      })
    )
    expect(failedError.code).toBe('INVALID_INPUT')
    expect(listIssueRows(fixture.sqlite, 'failed-run')).toEqual([])
  })

  it('closes every prior open L2 issue for the same layer and target as replaced', () => {
    const fixture = createFixture()
    seedRun(fixture.sqlite, {
      id: 'prior-run-1',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1'
    })
    seedRun(fixture.sqlite, {
      id: 'prior-run-2',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1'
    })
    seedRun(fixture.sqlite, {
      id: 'other-volume-run',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-2'
    })
    seedRun(fixture.sqlite, {
      id: 'other-layer-run',
      layer: 'L3',
      scope: 'book',
      targetId: 'volume-1'
    })
    seedIssue(fixture.sqlite, {
      id: 'open-1',
      runId: 'prior-run-1',
      status: 'open',
      dedupKey: 'open-1'
    })
    seedIssue(fixture.sqlite, {
      id: 'dismissed-by-author',
      runId: 'prior-run-1',
      status: 'dismissed',
      resolutionReason: '作者驳回',
      dedupKey: 'author-key'
    })
    seedIssue(fixture.sqlite, {
      id: 'excepted',
      runId: 'prior-run-1',
      status: 'exception',
      resolutionReason: '作者例外',
      dedupKey: 'exception-key'
    })
    seedIssue(fixture.sqlite, {
      id: 'open-2',
      runId: 'prior-run-2',
      status: 'open',
      dedupKey: 'open-2'
    })
    seedIssue(fixture.sqlite, {
      id: 'other-volume-open',
      runId: 'other-volume-run',
      status: 'open',
      dedupKey: 'other-volume'
    })
    seedIssue(fixture.sqlite, {
      id: 'other-layer-open',
      runId: 'other-layer-run',
      status: 'open',
      dedupKey: 'other-layer'
    })
    const runId = fixture.repo.startLongReviewRun({
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      model: 'model-l2',
      promptVersionId: 'volume.reviewL2.v1'
    })

    fixture.repo.completeLongReview({
      runId,
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      inputTokens: 10,
      outputTokens: 5,
      issues: [makeLongIssue({ dedupKey: 'new-key' })]
    })

    for (const id of ['open-1', 'open-2']) {
      const row = getIssueRow(fixture.sqlite, id)
      expect(row).toMatchObject({
        status: 'dismissed',
        resolution_reason: L2_REPLACED_RESOLUTION_REASON
      })
      expect(row?.updated_at).not.toBe(BASE_TIME)
    }
    expect(getIssueRow(fixture.sqlite, 'dismissed-by-author')).toMatchObject({
      status: 'dismissed',
      resolution_reason: '作者驳回',
      updated_at: BASE_TIME
    })
    expect(getIssueRow(fixture.sqlite, 'excepted')).toMatchObject({
      status: 'exception',
      resolution_reason: '作者例外',
      updated_at: BASE_TIME
    })
    expect(getIssueRow(fixture.sqlite, 'other-volume-open')).toMatchObject({
      status: 'open',
      updated_at: BASE_TIME
    })
    expect(getIssueRow(fixture.sqlite, 'other-layer-open')).toMatchObject({
      status: 'open',
      updated_at: BASE_TIME
    })
    const created = listIssueRows(fixture.sqlite, runId)
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ status: 'open', dedup_key: 'new-key' })
  })

  it('uses the L3 replacement reason for book runs and leaves L2 issues open', () => {
    const fixture = createFixture()
    seedRun(fixture.sqlite, {
      id: 'prior-l3-run',
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId
    })
    seedRun(fixture.sqlite, {
      id: 'same-target-l2-run',
      layer: 'L2',
      scope: 'volume',
      targetId: fixture.projectId
    })
    seedIssue(fixture.sqlite, {
      id: 'prior-l3-open',
      runId: 'prior-l3-run',
      status: 'open',
      dedupKey: 'l3-old'
    })
    seedIssue(fixture.sqlite, {
      id: 'same-target-l2-open',
      runId: 'same-target-l2-run',
      status: 'open',
      dedupKey: 'l2-open'
    })
    const runId = fixture.repo.startLongReviewRun({
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId,
      model: 'model-l3',
      promptVersionId: 'book.reviewL3.v1'
    })

    fixture.repo.completeLongReview({
      runId,
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId,
      inputTokens: 10,
      outputTokens: 5,
      issues: [makeLongIssue({ dedupKey: 'l3-new' })]
    })

    expect(getIssueRow(fixture.sqlite, 'prior-l3-open')).toMatchObject({
      status: 'dismissed',
      resolution_reason: L3_REPLACED_RESOLUTION_REASON
    })
    expect(getIssueRow(fixture.sqlite, 'same-target-l2-open')).toMatchObject({
      status: 'open',
      updated_at: BASE_TIME
    })
  })
})

describe('ReviewInboxRepository.failLongReviewRun', () => {
  it('marks a running run error by default and keeps spent tokens', () => {
    const fixture = createFixture()
    const runId = fixture.repo.startLongReviewRun({
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      model: 'model-l2',
      promptVersionId: 'volume.reviewL2.v1'
    })

    fixture.repo.failLongReviewRun({
      runId,
      error: '模型失败',
      inputTokens: 120,
      outputTokens: 30
    })

    const row = getRunRow(fixture.sqlite, runId)
    expect(row).toMatchObject({
      status: 'error',
      error: '模型失败',
      input_tokens: 120,
      output_tokens: 30,
      layer: 'L2',
      scope: 'volume',
      target_id: 'volume-1'
    })
    expect(row?.finished_at).toBeTruthy()
    expect(row?.finished_at).not.toBe(BASE_TIME)
  })

  it('supports a cancelled status', () => {
    const fixture = createFixture()
    const runId = fixture.repo.startLongReviewRun({
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId,
      model: 'model-l3',
      promptVersionId: 'book.reviewL3.v1'
    })

    fixture.repo.failLongReviewRun({
      runId,
      status: 'cancelled',
      error: '已取消',
      inputTokens: 7,
      outputTokens: 2
    })

    expect(getRunRow(fixture.sqlite, runId)).toMatchObject({
      status: 'cancelled',
      error: '已取消',
      input_tokens: 7,
      output_tokens: 2
    })
  })

  it('ignores runs that are not running and unknown ids', () => {
    const fixture = createFixture()
    seedRun(fixture.sqlite, {
      id: 'done-run',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      status: 'done',
      inputTokens: 5,
      outputTokens: 6,
      finishedAt: BASE_TIME,
      error: null
    })
    fixture.repo.failLongReviewRun({
      runId: 'done-run',
      error: '迟到失败',
      inputTokens: 99,
      outputTokens: 99
    })
    expect(getRunRow(fixture.sqlite, 'done-run')).toMatchObject({
      status: 'done',
      error: null,
      input_tokens: 5,
      output_tokens: 6,
      finished_at: BASE_TIME
    })

    const runningId = fixture.repo.startLongReviewRun({
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      model: 'model-l2',
      promptVersionId: 'volume.reviewL2.v1'
    })
    fixture.repo.failLongReviewRun({
      runId: runningId,
      error: '第一次失败',
      inputTokens: 8,
      outputTokens: 4
    })
    fixture.repo.failLongReviewRun({
      runId: runningId,
      status: 'cancelled',
      error: '第二次失败',
      inputTokens: 100,
      outputTokens: 100
    })
    expect(getRunRow(fixture.sqlite, runningId)).toMatchObject({
      status: 'error',
      error: '第一次失败',
      input_tokens: 8,
      output_tokens: 4
    })

    expect(() =>
      fixture.repo.failLongReviewRun({
        runId: 'missing-run',
        error: '无此任务',
        inputTokens: 1,
        outputTokens: 1
      })
    ).not.toThrow()
  })
})

describe('ReviewInboxRepository.listDismissedKeys', () => {
  it('returns author-dismissed keys for the layer/target and excludes replacement dismissals', () => {
    const fixture = createFixture()
    seedRun(fixture.sqlite, {
      id: 'l2-run',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1'
    })
    seedIssue(fixture.sqlite, {
      id: 'author',
      runId: 'l2-run',
      status: 'dismissed',
      resolutionReason: '作者驳回',
      dedupKey: 'author-key'
    })
    seedIssue(fixture.sqlite, {
      id: 'null-reason',
      runId: 'l2-run',
      status: 'dismissed',
      resolutionReason: null,
      dedupKey: 'null-reason-key'
    })
    seedIssue(fixture.sqlite, {
      id: 'replaced',
      runId: 'l2-run',
      status: 'dismissed',
      resolutionReason: L2_REPLACED_RESOLUTION_REASON,
      dedupKey: 'replaced-key'
    })
    seedIssue(fixture.sqlite, {
      id: 'open',
      runId: 'l2-run',
      status: 'open',
      resolutionReason: null,
      dedupKey: 'open-key'
    })
    seedIssue(fixture.sqlite, {
      id: 'exception',
      runId: 'l2-run',
      status: 'exception',
      resolutionReason: '例外',
      dedupKey: 'exception-key'
    })
    seedIssue(fixture.sqlite, {
      id: 'no-key',
      runId: 'l2-run',
      status: 'dismissed',
      resolutionReason: '作者驳回',
      dedupKey: null
    })
    seedIssue(fixture.sqlite, {
      id: 'second-author',
      runId: 'l2-run',
      status: 'dismissed',
      resolutionReason: '另一个理由',
      dedupKey: 'second-key'
    })

    seedRun(fixture.sqlite, {
      id: 'l2-other-volume',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-2'
    })
    seedIssue(fixture.sqlite, {
      id: 'other-volume',
      runId: 'l2-other-volume',
      status: 'dismissed',
      resolutionReason: '作者驳回',
      dedupKey: 'other-volume-key'
    })

    seedRun(fixture.sqlite, {
      id: 'l3-run',
      layer: 'L3',
      scope: 'book',
      targetId: 'project-1'
    })
    seedIssue(fixture.sqlite, {
      id: 'l3-author',
      runId: 'l3-run',
      status: 'dismissed',
      resolutionReason: '作者驳回',
      dedupKey: 'l3-author-key'
    })
    seedIssue(fixture.sqlite, {
      id: 'l3-replaced',
      runId: 'l3-run',
      status: 'dismissed',
      resolutionReason: L3_REPLACED_RESOLUTION_REASON,
      dedupKey: 'l3-replaced-key'
    })
    seedIssue(fixture.sqlite, {
      id: 'l3-null-reason',
      runId: 'l3-run',
      status: 'dismissed',
      resolutionReason: null,
      dedupKey: 'l3-null-key'
    })

    seedRun(fixture.sqlite, {
      id: 'l3-other-target',
      layer: 'L3',
      scope: 'book',
      targetId: 'volume-1'
    })
    seedIssue(fixture.sqlite, {
      id: 'other-layer',
      runId: 'l3-other-target',
      status: 'dismissed',
      resolutionReason: '作者驳回',
      dedupKey: 'other-layer-key'
    })

    expect(fixture.repo.listDismissedKeys('L2', 'volume-1')).toEqual([
      'author-key',
      'null-reason-key',
      'second-key'
    ])
    expect(fixture.repo.listDismissedKeys('L3', 'project-1')).toEqual([
      'l3-author-key',
      'l3-null-key'
    ])
    expect(fixture.repo.listDismissedKeys('L2', 'missing')).toEqual([])
    expect(fixture.repo.listDismissedKeys('L3', 'volume-1')).toEqual(['other-layer-key'])
  })
})

describe('ReviewInboxRepository.getIssue and dismissIssue', () => {
  it('returns the issue with its run layer and null when unknown', () => {
    const fixture = createFixture()
    seedRun(fixture.sqlite, {
      id: 'l2-run',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1'
    })
    seedIssue(fixture.sqlite, {
      id: 'issue-l2',
      runId: 'l2-run',
      severity: 'medium',
      status: 'open'
    })
    seedRun(fixture.sqlite, {
      id: 'l0-run',
      layer: 'L0',
      scope: 'chapter',
      targetId: 'chapter-1'
    })
    seedIssue(fixture.sqlite, {
      id: 'issue-l0',
      runId: 'l0-run',
      severity: 'blocker',
      status: 'exception'
    })

    expect(fixture.repo.getIssue('issue-l2')).toEqual({
      id: 'issue-l2',
      layer: 'L2',
      severity: 'medium',
      status: 'open'
    })
    expect(fixture.repo.getIssue('issue-l0')).toEqual({
      id: 'issue-l0',
      layer: 'L0',
      severity: 'blocker',
      status: 'exception'
    })
    expect(fixture.repo.getIssue('missing')).toBeNull()
  })

  it('marks an issue dismissed with the reason and timestamp, ignoring unknown ids', () => {
    const fixture = createFixture()
    seedRun(fixture.sqlite, {
      id: 'l2-run',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1'
    })
    seedIssue(fixture.sqlite, {
      id: 'issue-1',
      runId: 'l2-run',
      status: 'open',
      title: '节奏问题',
      dedupKey: 'l2:key'
    })

    fixture.repo.dismissIssue('issue-1', '重复问题')

    const row = getIssueRow(fixture.sqlite, 'issue-1')
    expect(row).toMatchObject({
      run_id: 'l2-run',
      title: '节奏问题',
      dedup_key: 'l2:key',
      status: 'dismissed',
      resolution_reason: '重复问题'
    })
    expect(row?.updated_at).not.toBe(BASE_TIME)
    expect(fixture.repo.getIssue('issue-1')).toEqual({
      id: 'issue-1',
      layer: 'L2',
      severity: 'high',
      status: 'dismissed'
    })

    expect(() => fixture.repo.dismissIssue('missing', '理由')).not.toThrow()
    expect(countIssues(fixture.sqlite)).toBe(1)
  })
})

describe('ReviewInboxRepository.getInbox', () => {
  it('returns an empty inbox when nothing exists', () => {
    const fixture = createFixture()

    const inbox = fixture.repo.getInbox()

    expect(inbox).toEqual({ issues: [], runs: [], volumes: [], staleChapterCount: 0 })
    expect(ReviewInboxViewSchema.parse(inbox)).toEqual(inbox)
  })

  it('maps issues across L0-L3 with chapter/volume resolution, exception fields, and runs/volumes', () => {
    const fixture = createFixture({ title: '星海拾遗' })
    seedVolume(fixture.sqlite, { id: 'volume-2', title: '第二卷 远航', order: 1 })
    seedVolume(fixture.sqlite, {
      id: 'volume-1',
      title: '第一卷 启程',
      order: 0,
      summary: '卷一总纲'
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-1',
      volumeId: 'volume-1',
      order: 1,
      title: '第一章 雨夜',
      status: 'canon'
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-2',
      volumeId: 'volume-1',
      order: 2,
      title: '第二章 灯火',
      status: 'drafting',
      consistencyStatus: 'stale'
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-3',
      volumeId: 'volume-2',
      order: 3,
      title: '第三章 离港',
      status: 'canon',
      consistencyStatus: 'repairing'
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-4',
      volumeId: 'volume-2',
      order: 4,
      title: '第四章 暗礁',
      status: 'planned'
    })

    seedRun(fixture.sqlite, {
      id: 'run-l0',
      layer: 'L0',
      scope: 'chapter',
      targetId: 'chapter-1',
      revisionId: 'revision-1',
      status: 'done'
    })
    seedRun(fixture.sqlite, {
      id: 'run-l1',
      layer: 'L1',
      scope: 'chapter',
      targetId: 'chapter-2',
      revisionId: 'revision-2',
      status: 'done',
      model: 'model-l1',
      promptVersionId: 'chapter.reviewL1.v1',
      inputTokens: 10,
      outputTokens: 5,
      createdAt: '2026-01-02T00:00:00.000Z',
      finishedAt: '2026-01-02T00:00:10.000Z'
    })
    seedRun(fixture.sqlite, {
      id: 'run-l2',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      status: 'done',
      model: 'model-l2',
      promptVersionId: 'volume.reviewL2.v1',
      inputTokens: 100,
      outputTokens: 20,
      createdAt: '2026-01-03T00:00:00.000Z',
      finishedAt: '2026-01-03T00:01:00.000Z'
    })
    seedRun(fixture.sqlite, {
      id: 'run-l3',
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId,
      status: 'error',
      model: 'model-l3',
      promptVersionId: 'book.reviewL3.v1',
      inputTokens: 200,
      outputTokens: 0,
      createdAt: '2026-01-04T00:00:00.000Z',
      finishedAt: '2026-01-04T00:05:00.000Z',
      error: '模型失败'
    })
    seedException(fixture.sqlite, {
      id: 'exception-1',
      issueId: 'issue-l0',
      scope: 'chapter',
      reason: '作者声明例外'
    })

    seedIssue(fixture.sqlite, {
      id: 'issue-l0',
      runId: 'run-l0',
      severity: 'blocker',
      category: 'consistency',
      title: '硬冲突',
      description: null,
      suggestion: null,
      anchorQuote: '原文引文',
      status: 'exception',
      resolutionReason: '作者声明例外',
      dedupKey: null,
      exceptionId: 'exception-1',
      targetType: 'chapter',
      targetId: 'chapter-1',
      createdAt: '2026-01-01T00:01:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'issue-l1',
      runId: 'run-l1',
      severity: 'high',
      category: 'pacing',
      title: '节奏',
      description: 'L1 描述',
      suggestion: 'L1 建议',
      anchorQuote: null,
      status: 'open',
      dedupKey: 'l1:dedup',
      targetType: null,
      targetId: null,
      createdAt: '2026-01-01T00:02:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'issue-l2-chapter',
      runId: 'run-l2',
      severity: 'medium',
      category: 'character',
      title: '人物动机',
      description: 'L2 章描述',
      suggestion: 'L2 章建议',
      status: 'open',
      dedupKey: 'l2:chapter',
      targetType: 'chapter',
      targetId: 'chapter-2',
      createdAt: '2026-01-01T00:03:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'issue-l2-volume',
      runId: 'run-l2',
      severity: 'low',
      category: 'plan',
      title: '卷规划',
      description: 'L2 卷描述',
      suggestion: 'L2 卷建议',
      status: 'open',
      dedupKey: 'l2:volume',
      targetType: null,
      targetId: null,
      createdAt: '2026-01-01T00:04:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'issue-l3-chapter',
      runId: 'run-l3',
      severity: 'info',
      category: 'style',
      title: '全书文风',
      description: 'L3 章描述',
      suggestion: 'L3 章建议',
      status: 'open',
      dedupKey: 'l3:chapter',
      targetType: 'chapter',
      targetId: 'chapter-3',
      createdAt: '2026-01-01T00:05:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'issue-l3-none',
      runId: 'run-l3',
      severity: 'high',
      category: 'continuity',
      title: '全书结构',
      description: 'L3 描述',
      suggestion: 'L3 建议',
      status: 'open',
      dedupKey: 'l3:none',
      targetType: null,
      targetId: null,
      createdAt: '2026-01-01T00:06:00.000Z'
    })

    const inbox = fixture.repo.getInbox()
    expect(ReviewInboxViewSchema.parse(inbox)).toEqual(inbox)
    const issueById = new Map(inbox.issues.map((issue) => [issue.id, issue]))

    expect(issueById.get('issue-l0')).toEqual({
      id: 'issue-l0',
      runId: 'run-l0',
      layer: 'L0',
      severity: 'blocker',
      category: 'consistency',
      title: '硬冲突',
      description: '',
      suggestion: '',
      anchorQuote: '原文引文',
      status: 'exception',
      dedupKey: '',
      resolutionReason: '作者声明例外',
      exceptionId: 'exception-1',
      exceptionScope: 'chapter',
      createdAt: '2026-01-01T00:01:00.000Z',
      chapterId: 'chapter-1',
      chapterTitle: '第一章 雨夜',
      volumeId: 'volume-1',
      volumeTitle: '第一卷 启程'
    })
    expect(issueById.get('issue-l1')).toEqual({
      id: 'issue-l1',
      runId: 'run-l1',
      layer: 'L1',
      severity: 'high',
      category: 'pacing',
      title: '节奏',
      description: 'L1 描述',
      suggestion: 'L1 建议',
      anchorQuote: null,
      status: 'open',
      dedupKey: 'l1:dedup',
      resolutionReason: null,
      exceptionId: null,
      exceptionScope: null,
      createdAt: '2026-01-01T00:02:00.000Z',
      chapterId: 'chapter-2',
      chapterTitle: '第二章 灯火',
      volumeId: 'volume-1',
      volumeTitle: '第一卷 启程'
    })
    expect(issueById.get('issue-l2-chapter')).toMatchObject({
      layer: 'L2',
      description: 'L2 章描述',
      suggestion: 'L2 章建议',
      chapterId: 'chapter-2',
      chapterTitle: '第二章 灯火',
      volumeId: 'volume-1',
      volumeTitle: '第一卷 启程'
    })
    expect(issueById.get('issue-l2-volume')).toMatchObject({
      layer: 'L2',
      chapterId: null,
      chapterTitle: null,
      volumeId: 'volume-1',
      volumeTitle: '第一卷 启程'
    })
    expect(issueById.get('issue-l3-chapter')).toMatchObject({
      layer: 'L3',
      chapterId: 'chapter-3',
      chapterTitle: '第三章 离港',
      volumeId: 'volume-2',
      volumeTitle: '第二卷 远航'
    })
    expect(issueById.get('issue-l3-none')).toMatchObject({
      layer: 'L3',
      chapterId: null,
      chapterTitle: null,
      volumeId: null,
      volumeTitle: null
    })

    expect(inbox.volumes).toEqual([
      { id: 'volume-1', title: '第一卷 启程', order: 0, canonChapterCount: 1 },
      { id: 'volume-2', title: '第二卷 远航', order: 1, canonChapterCount: 1 }
    ])
    expect(inbox.staleChapterCount).toBe(2)
    expect(inbox.runs).toEqual([
      {
        id: 'run-l3',
        layer: 'L3',
        scope: 'book',
        targetId: 'project-1',
        targetTitle: '星海拾遗',
        status: 'error',
        model: 'model-l3',
        promptVersionId: 'book.reviewL3.v1',
        inputTokens: 200,
        outputTokens: 0,
        createdAt: '2026-01-04T00:00:00.000Z',
        finishedAt: '2026-01-04T00:05:00.000Z'
      },
      {
        id: 'run-l2',
        layer: 'L2',
        scope: 'volume',
        targetId: 'volume-1',
        targetTitle: '第一卷 启程',
        status: 'done',
        model: 'model-l2',
        promptVersionId: 'volume.reviewL2.v1',
        inputTokens: 100,
        outputTokens: 20,
        createdAt: '2026-01-03T00:00:00.000Z',
        finishedAt: '2026-01-03T00:01:00.000Z'
      }
    ])
  })

  it('orders issues open first, then severity rank, created_at desc, and rowid desc', () => {
    const fixture = createFixture()
    seedRun(fixture.sqlite, {
      id: 'run-l1',
      layer: 'L1',
      scope: 'chapter',
      targetId: 'chapter-x'
    })

    seedIssue(fixture.sqlite, {
      id: 'open-blocker-old',
      runId: 'run-l1',
      severity: 'blocker',
      status: 'open',
      createdAt: '2026-01-01T00:00:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'open-high-new',
      runId: 'run-l1',
      severity: 'high',
      status: 'open',
      createdAt: '2026-01-02T00:00:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'open-high-old',
      runId: 'run-l1',
      severity: 'high',
      status: 'open',
      createdAt: '2026-01-01T00:00:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'open-medium-first',
      runId: 'run-l1',
      severity: 'medium',
      status: 'open',
      createdAt: '2026-01-02T00:00:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'open-medium-second',
      runId: 'run-l1',
      severity: 'medium',
      status: 'open',
      createdAt: '2026-01-02T00:00:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'open-low',
      runId: 'run-l1',
      severity: 'low',
      status: 'open',
      createdAt: '2026-01-03T00:00:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'open-info',
      runId: 'run-l1',
      severity: 'info',
      status: 'open',
      createdAt: '2026-01-03T00:00:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'dismissed-blocker-new',
      runId: 'run-l1',
      severity: 'blocker',
      status: 'dismissed',
      resolutionReason: '作者驳回',
      createdAt: '2026-01-05T00:00:00.000Z'
    })
    seedIssue(fixture.sqlite, {
      id: 'open-blocker-new',
      runId: 'run-l1',
      severity: 'blocker',
      status: 'open',
      createdAt: '2026-01-01T00:00:00.000Z'
    })

    const inbox = fixture.repo.getInbox()

    expect(inbox.issues.map((issue) => issue.id)).toEqual([
      'open-blocker-new',
      'open-blocker-old',
      'open-high-new',
      'open-high-old',
      'open-medium-second',
      'open-medium-first',
      'open-low',
      'open-info',
      'dismissed-blocker-new'
    ])
  })

  it('lists L2/L3 runs newest first with volume/project titles and excludes L0/L1 runs', () => {
    const fixture = createFixture({ title: '项目名' })
    seedVolume(fixture.sqlite, { id: 'volume-1', title: '卷一', order: 0 })
    seedRun(fixture.sqlite, {
      id: 'run-l0',
      layer: 'L0',
      scope: 'chapter',
      targetId: 'chapter-1'
    })
    seedRun(fixture.sqlite, {
      id: 'run-l1',
      layer: 'L1',
      scope: 'chapter',
      targetId: 'chapter-1'
    })
    seedRun(fixture.sqlite, {
      id: 'run-l2-old',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-1',
      status: 'running',
      model: 'model-old',
      promptVersionId: 'prompt-old',
      inputTokens: 7,
      outputTokens: 8,
      startedAt: '2026-01-01T00:00:00.000Z',
      finishedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z'
    })
    seedRun(fixture.sqlite, {
      id: 'run-l3',
      layer: 'L3',
      scope: 'book',
      targetId: fixture.projectId,
      status: 'done',
      model: 'model-l3',
      promptVersionId: 'book.reviewL3.v1',
      inputTokens: 50,
      outputTokens: 25,
      createdAt: '2026-01-02T00:00:00.000Z',
      finishedAt: '2026-01-02T00:01:00.000Z'
    })
    seedRun(fixture.sqlite, {
      id: 'run-l2-missing-volume',
      layer: 'L2',
      scope: 'volume',
      targetId: 'volume-missing',
      status: 'cancelled',
      model: 'model-missing',
      promptVersionId: 'prompt-missing',
      inputTokens: 1,
      outputTokens: 2,
      createdAt: '2026-01-02T00:00:00.000Z',
      finishedAt: '2026-01-02T00:02:00.000Z'
    })

    const inbox = fixture.repo.getInbox()

    expect(ReviewInboxViewSchema.parse(inbox)).toEqual(inbox)
    expect(inbox.runs.map((run) => run.id)).toEqual([
      'run-l2-missing-volume',
      'run-l3',
      'run-l2-old'
    ])
    expect(inbox.runs).toEqual([
      {
        id: 'run-l2-missing-volume',
        layer: 'L2',
        scope: 'volume',
        targetId: 'volume-missing',
        targetTitle: null,
        status: 'cancelled',
        model: 'model-missing',
        promptVersionId: 'prompt-missing',
        inputTokens: 1,
        outputTokens: 2,
        createdAt: '2026-01-02T00:00:00.000Z',
        finishedAt: '2026-01-02T00:02:00.000Z'
      },
      {
        id: 'run-l3',
        layer: 'L3',
        scope: 'book',
        targetId: 'project-1',
        targetTitle: '项目名',
        status: 'done',
        model: 'model-l3',
        promptVersionId: 'book.reviewL3.v1',
        inputTokens: 50,
        outputTokens: 25,
        createdAt: '2026-01-02T00:00:00.000Z',
        finishedAt: '2026-01-02T00:01:00.000Z'
      },
      {
        id: 'run-l2-old',
        layer: 'L2',
        scope: 'volume',
        targetId: 'volume-1',
        targetTitle: '卷一',
        status: 'running',
        model: 'model-old',
        promptVersionId: 'prompt-old',
        inputTokens: 7,
        outputTokens: 8,
        createdAt: '2026-01-01T00:00:00.000Z',
        finishedAt: null
      }
    ])
  })
})

describe('ReviewInboxRepository.getVolumeReviewScope', () => {
  it('returns null when the volume does not exist', () => {
    const fixture = createFixture()

    expect(fixture.repo.getVolumeReviewScope('missing-volume')).toBeNull()
  })

  it('maps ordered chapters with canon-only summaries, stale flags, plan fields, and counts', () => {
    const fixture = createFixture({ title: '长夜书', premise: '一个关于长夜的故事' })
    seedVolume(fixture.sqlite, { id: 'volume-2', title: '第二卷', order: 1 })
    seedVolume(fixture.sqlite, {
      id: 'volume-1',
      title: '第一卷',
      order: 0,
      summary: '第一卷总纲'
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-4',
      volumeId: 'volume-1',
      order: 4,
      title: '第四章 归途',
      status: 'canon',
      planTitle: '计划四',
      planSummary: null,
      planBeats: []
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-2',
      volumeId: 'volume-1',
      order: 2,
      title: '第二章 风雪',
      status: 'canon',
      consistencyStatus: 'stale',
      planTitle: '计划二',
      planSummary: '计划摘要二',
      planBeats: ['节拍甲', '节拍乙']
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-1',
      volumeId: 'volume-1',
      order: 1,
      title: '第一章 启程',
      status: 'canon',
      planTitle: '计划一',
      planSummary: '计划摘要一',
      planBeats: ['开端']
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-draft',
      volumeId: 'volume-1',
      order: 3,
      title: '草稿章',
      status: 'drafting',
      consistencyStatus: 'repairing',
      planTitle: '草稿计划',
      planSummary: '草稿摘要',
      planBeats: ['草稿节拍']
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-other',
      volumeId: 'volume-2',
      order: 5,
      title: '别卷章',
      status: 'canon',
      consistencyStatus: 'stale',
      planTitle: '别卷计划',
      planSummary: '别卷计划摘要',
      planBeats: ['别卷节拍']
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-1',
      content: '第一章摘要'
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-1',
      content: '第一章草稿摘要',
      status: 'draft'
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-2',
      content: '第二章摘要'
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-2',
      level: 2,
      content: '第二章二级摘要'
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-draft',
      content: '草稿章摘要'
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-other',
      content: '别卷摘要'
    })

    const scope = fixture.repo.getVolumeReviewScope('volume-1')

    const expectedChapters = [
      {
        id: 'chapter-1',
        order: 1,
        title: '第一章 启程',
        status: 'canon',
        summary: '第一章摘要',
        stale: false,
        planTitle: '计划一',
        planSummary: '计划摘要一',
        planBeats: ['开端']
      },
      {
        id: 'chapter-2',
        order: 2,
        title: '第二章 风雪',
        status: 'canon',
        summary: '第二章摘要',
        stale: true,
        planTitle: '计划二',
        planSummary: '计划摘要二',
        planBeats: ['节拍甲', '节拍乙']
      },
      {
        id: 'chapter-draft',
        order: 3,
        title: '草稿章',
        status: 'drafting',
        summary: null,
        stale: true,
        planTitle: '草稿计划',
        planSummary: '草稿摘要',
        planBeats: ['草稿节拍']
      },
      {
        id: 'chapter-4',
        order: 4,
        title: '第四章 归途',
        status: 'canon',
        summary: null,
        stale: false,
        planTitle: '计划四',
        planSummary: null,
        planBeats: []
      }
    ]
    expect(scope).toEqual({
      projectTitle: '长夜书',
      projectPremise: '一个关于长夜的故事',
      volume: {
        id: 'volume-1',
        title: '第一卷',
        order: 0,
        summary: '第一卷总纲',
        chapters: expectedChapters
      },
      chapters: expectedChapters,
      staleChapterCount: 2
    })
    expect(scope?.volume.chapters).toEqual(scope?.chapters)

    const second = fixture.repo.getVolumeReviewScope('volume-2')
    expect(second?.projectTitle).toBe('长夜书')
    expect(second?.volume.summary).toBeNull()
    expect(second?.chapters.map((chapter) => chapter.id)).toEqual(['chapter-other'])
    expect(second?.staleChapterCount).toBe(1)
  })

  it('decodes corrupt or non-array beats safely and returns null plan fields without a plan row', () => {
    const fixture = createFixture()
    seedVolume(fixture.sqlite, { id: 'volume-edge', title: '边界卷', order: 0 })
    seedChapter(fixture.sqlite, {
      id: 'chapter-bad-beats',
      volumeId: 'volume-edge',
      order: 1,
      title: '坏节拍',
      status: 'canon',
      planTitle: '坏计划',
      planSummary: null,
      planBeatsJson: '{bad json'
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-object-beats',
      volumeId: 'volume-edge',
      order: 2,
      title: '对象节拍',
      status: 'canon',
      planTitle: '对象计划',
      planSummary: '对象摘要',
      planBeatsJson: '{"beats":["一"]}'
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-mixed-beats',
      volumeId: 'volume-edge',
      order: 3,
      title: '混合节拍',
      status: 'canon',
      planTitle: '混合计划',
      planSummary: null,
      planBeatsJson: '["一", 3, null, "二"]'
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-no-plan',
      volumeId: 'volume-edge',
      order: 4,
      title: '无计划章',
      status: 'canon',
      planTitle: '待删计划',
      planSummary: '待删摘要',
      planBeats: ['待删节拍']
    })
    removePlanItem(fixture.sqlite, 'chapter-no-plan')
    seedChapter(fixture.sqlite, {
      id: 'chapter-null-beats',
      volumeId: 'volume-edge',
      order: 5,
      title: '空节拍',
      status: 'canon',
      planTitle: '空计划',
      planSummary: '空计划摘要',
      planBeatsJson: null
    })

    const scope = fixture.repo.getVolumeReviewScope('volume-edge')

    expect(scope?.chapters).toEqual([
      {
        id: 'chapter-bad-beats',
        order: 1,
        title: '坏节拍',
        status: 'canon',
        summary: null,
        stale: false,
        planTitle: '坏计划',
        planSummary: null,
        planBeats: []
      },
      {
        id: 'chapter-object-beats',
        order: 2,
        title: '对象节拍',
        status: 'canon',
        summary: null,
        stale: false,
        planTitle: '对象计划',
        planSummary: '对象摘要',
        planBeats: []
      },
      {
        id: 'chapter-mixed-beats',
        order: 3,
        title: '混合节拍',
        status: 'canon',
        summary: null,
        stale: false,
        planTitle: '混合计划',
        planSummary: null,
        planBeats: ['一', '二']
      },
      {
        id: 'chapter-no-plan',
        order: 4,
        title: '无计划章',
        status: 'canon',
        summary: null,
        stale: false,
        planTitle: null,
        planSummary: null,
        planBeats: []
      },
      {
        id: 'chapter-null-beats',
        order: 5,
        title: '空节拍',
        status: 'canon',
        summary: null,
        stale: false,
        planTitle: '空计划',
        planSummary: '空计划摘要',
        planBeats: []
      }
    ])
  })

  it('falls back to an empty title and null premise when the project row is missing', () => {
    const fixture = createFixture({ withProject: false })
    seedVolume(fixture.sqlite, { id: 'volume-1', title: '第一卷', order: 0 })
    seedChapter(fixture.sqlite, {
      id: 'chapter-1',
      volumeId: 'volume-1',
      order: 1,
      title: '第一章',
      status: 'canon',
      consistencyStatus: 'stale'
    })

    const scope = fixture.repo.getVolumeReviewScope('volume-1')

    expect(scope).toMatchObject({
      projectTitle: '',
      projectPremise: null,
      staleChapterCount: 1
    })
    expect(scope?.volume.id).toBe('volume-1')
    expect(scope?.chapters).toHaveLength(1)
  })
})

describe('ReviewInboxRepository.listAllForeshadows', () => {
  it('returns open, resolved, and abandoned rows ordered by created_at then rowid with all fields', () => {
    const fixture = createFixture()
    seedChapter(fixture.sqlite, { id: 'chapter-1', order: 1, title: '第一章' })
    seedChapter(fixture.sqlite, { id: 'chapter-2', order: 2, title: '第二章' })
    seedForeshadow(fixture.sqlite, {
      id: 'f-open-late',
      title: '晚开放伏笔',
      description: '晚开放描述',
      status: 'open',
      plantedChapterId: 'chapter-1',
      dueByChapterId: 'chapter-2',
      importance: 'high',
      createdAt: '2026-01-03T00:00:00.000Z'
    })
    seedForeshadow(fixture.sqlite, {
      id: 'f-resolved',
      title: '已回收伏笔',
      description: null,
      status: 'resolved',
      plantedChapterId: 'chapter-1',
      dueByChapterId: 'chapter-2',
      importance: 'medium',
      createdAt: '2026-01-02T00:00:00.000Z'
    })
    seedForeshadow(fixture.sqlite, {
      id: 'f-abandoned-first',
      title: '先放弃伏笔',
      description: '先放弃描述',
      status: 'abandoned',
      plantedChapterId: 'chapter-2',
      dueByChapterId: null,
      importance: 'low',
      createdAt: '2026-01-02T00:00:00.000Z'
    })
    seedForeshadow(fixture.sqlite, {
      id: 'f-abandoned-second',
      title: '后放弃伏笔',
      description: '后放弃描述',
      status: 'abandoned',
      plantedChapterId: null,
      dueByChapterId: 'chapter-1',
      importance: 'medium',
      createdAt: '2026-01-02T00:00:00.000Z'
    })

    expect(fixture.repo.listAllForeshadows()).toEqual([
      {
        title: '已回收伏笔',
        description: null,
        status: 'resolved',
        plantedInOrder: 1,
        dueByOrder: 2,
        importance: 'medium'
      },
      {
        title: '先放弃伏笔',
        description: '先放弃描述',
        status: 'abandoned',
        plantedInOrder: 2,
        dueByOrder: null,
        importance: 'low'
      },
      {
        title: '后放弃伏笔',
        description: '后放弃描述',
        status: 'abandoned',
        plantedInOrder: null,
        dueByOrder: 1,
        importance: 'medium'
      },
      {
        title: '晚开放伏笔',
        description: '晚开放描述',
        status: 'open',
        plantedInOrder: 1,
        dueByOrder: 2,
        importance: 'high'
      }
    ])
  })

  it('returns an empty list when there are no foreshadows', () => {
    const fixture = createFixture()

    expect(fixture.repo.listAllForeshadows()).toEqual([])
  })
})

describe('ReviewInboxRepository.getBookReviewScope', () => {
  it('maps ordered volumes and chapters with canon-only summaries, plan fields, and stale counts', () => {
    const storyContract: StoryContract = {
      genre: '科幻',
      tone: '温暖而克制',
      themes: ['成长', '告别'],
      audience: '青年',
      endingDirection: '温暖收束'
    }
    const fixture = createFixture({
      title: '星海',
      premise: '捡到会说话的旧船',
      storyContractJson: JSON.stringify(storyContract)
    })
    seedVolume(fixture.sqlite, { id: 'volume-2', title: '第二卷 远航', order: 1 })
    seedVolume(fixture.sqlite, {
      id: 'volume-1',
      title: '第一卷 启程',
      order: 0,
      summary: '卷一总纲'
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-3',
      volumeId: 'volume-2',
      order: 2,
      title: '第三章',
      status: 'canon',
      consistencyStatus: 'stale',
      planTitle: '计划三',
      planSummary: null,
      planBeats: ['高潮']
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-1',
      volumeId: 'volume-1',
      order: 1,
      title: '第一章',
      status: 'canon',
      planTitle: '计划一',
      planSummary: '计划摘要一',
      planBeats: ['开端']
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-4',
      volumeId: 'volume-2',
      order: 4,
      title: '第四章',
      status: 'canon',
      planTitle: '计划四',
      planSummary: '计划摘要四',
      planBeats: []
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-2',
      volumeId: 'volume-1',
      order: 3,
      title: '第二章',
      status: 'drafting',
      consistencyStatus: 'repairing',
      planTitle: '计划二',
      planSummary: '计划摘要二',
      planBeats: ['转折']
    })
    seedChapter(fixture.sqlite, {
      id: 'chapter-orphan',
      volumeId: null,
      order: 5,
      title: '孤儿章',
      status: 'canon',
      consistencyStatus: 'stale',
      planTitle: '孤儿计划',
      planSummary: null,
      planBeats: []
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-1',
      content: '第一章摘要'
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-2',
      content: '第二章草稿摘要'
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-3',
      content: '第三章摘要'
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-4',
      content: '第四章草稿摘要',
      status: 'draft'
    })
    seedSummary(fixture.sqlite, {
      targetId: 'chapter-orphan',
      content: '孤儿摘要'
    })

    const scope = fixture.repo.getBookReviewScope()

    expect(scope).toEqual({
      projectTitle: '星海',
      premise: '捡到会说话的旧船',
      storyContract,
      volumes: [
        {
          id: 'volume-1',
          title: '第一卷 启程',
          order: 0,
          summary: '卷一总纲',
          chapters: [
            {
              id: 'chapter-1',
              order: 1,
              title: '第一章',
              status: 'canon',
              summary: '第一章摘要',
              stale: false,
              planTitle: '计划一',
              planSummary: '计划摘要一',
              planBeats: ['开端']
            },
            {
              id: 'chapter-2',
              order: 3,
              title: '第二章',
              status: 'drafting',
              summary: null,
              stale: true,
              planTitle: '计划二',
              planSummary: '计划摘要二',
              planBeats: ['转折']
            }
          ]
        },
        {
          id: 'volume-2',
          title: '第二卷 远航',
          order: 1,
          summary: null,
          chapters: [
            {
              id: 'chapter-3',
              order: 2,
              title: '第三章',
              status: 'canon',
              summary: '第三章摘要',
              stale: true,
              planTitle: '计划三',
              planSummary: null,
              planBeats: ['高潮']
            },
            {
              id: 'chapter-4',
              order: 4,
              title: '第四章',
              status: 'canon',
              summary: null,
              stale: false,
              planTitle: '计划四',
              planSummary: '计划摘要四',
              planBeats: []
            }
          ]
        }
      ],
      staleChapterCount: 3
    })
  })

  it('parses and normalizes story_contract_json with null for absent or corrupt values', () => {
    const fixture = createFixture()
    const updateStoryContract = (raw: string | null): void => {
      fixture.sqlite
        .prepare<[string | null]>('UPDATE project SET story_contract_json = ?')
        .run(raw)
    }
    const cases: Array<[string | null, StoryContract | null]> = [
      [null, null],
      ['{bad json', null],
      ['"not-an-object"', null],
      ['42', null],
      ['null', null],
      ['[]', null],
      ['{}', { genre: '', tone: '', themes: [], audience: '', endingDirection: '' }],
      [
        JSON.stringify({ genre: '奇幻' }),
        { genre: '奇幻', tone: '', themes: [], audience: '', endingDirection: '' }
      ],
      [
        JSON.stringify({
          genre: '悬疑',
          tone: '冷峻',
          themes: ['成长', 7, null, '背叛'],
          audience: '成年读者',
          endingDirection: '反转',
          extra: true
        }),
        {
          genre: '悬疑',
          tone: '冷峻',
          themes: ['成长', '背叛'],
          audience: '成年读者',
          endingDirection: '反转'
        }
      ],
      [
        JSON.stringify({
          genre: '科幻',
          tone: '温暖',
          themes: ['希望'],
          audience: '青年',
          endingDirection: '开放'
        }),
        {
          genre: '科幻',
          tone: '温暖',
          themes: ['希望'],
          audience: '青年',
          endingDirection: '开放'
        }
      ]
    ]

    for (const [raw, expected] of cases) {
      updateStoryContract(raw)
      const scope = fixture.repo.getBookReviewScope()
      expect(scope.storyContract).toEqual(expected)
      expect(scope.premise).toBeNull()
      expect(scope.volumes).toEqual([])
      expect(scope.staleChapterCount).toBe(0)
    }

    fixture.sqlite.prepare('UPDATE project SET premise = ?').run('新的前提')
    expect(fixture.repo.getBookReviewScope().premise).toBe('新的前提')
  })

  it('returns empty defaults when the project row is missing', () => {
    const fixture = createFixture({ withProject: false })

    expect(fixture.repo.getBookReviewScope()).toEqual({
      projectTitle: '',
      premise: null,
      storyContract: null,
      volumes: [],
      staleChapterCount: 0
    })
    expect(fixture.repo.getInbox()).toEqual({
      issues: [],
      runs: [],
      volumes: [],
      staleChapterCount: 0
    })
  })
})
