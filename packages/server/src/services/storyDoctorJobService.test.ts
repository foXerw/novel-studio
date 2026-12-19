import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type AiRoutingFeature,
  type FactPredicate,
  type JobRecord,
  type NarrativeMode,
  type StoryDoctorAiResult,
  type TruthStatus
} from '@novel-studio/core'
import { afterEach, describe, expect, it } from 'vitest'
import { STORY_DOCTOR_PROMPT_VERSION_ID } from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiProvider
} from '../ai/types'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { ChapterRepository } from '../repositories/chapterRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import { StoryDoctorRepository } from '../repositories/storyDoctorRepository'
import { StoryDoctorJobService } from './storyDoctorJobService'
import { StoryDoctorService } from './storyDoctorService'

const HERO_ID = 'entity-hero'
const CITY_ID = 'entity-city'
const KEY_ID = 'entity-key'
const CHAPTER_1 = 'chapter-1'
const CHAPTER_2 = 'chapter-2'
const CHAPTER_3 = 'chapter-3'
const REV_1 = 'rev-chapter-1'
const REV_2 = 'rev-chapter-2'
const BASE_TIME = '2026-01-01T00:00:00.000Z'

interface JobFixture {
  dir: string
  projectSqlite: SqliteDatabase
  librarySqlite: SqliteDatabase
  projectId: string
  doctorService: StoryDoctorService
  jobs: JobRunner
  usage: UsageRepository
}

interface FixtureOptions {
  canonChapters?: boolean
}

interface RunRow {
  id: string
  message: string
  interpretation: string
  status: string
  model: string | null
  prompt_version_id: string | null
  input_tokens: number
  output_tokens: number
  created_at: string
  resolved_at: string | null
}

interface ProposalRow {
  id: string
  run_id: string
  chapter_id: string
  action: string
  fact_id: string | null
  payload_json: string
  reason: string
  explanation: string
  confidence: number
  status: string
  override_id: string | null
  change_set_id: string | null
  resolved_at: string | null
}

interface FactSeed {
  id: string
  subjectId: string | null
  predicate: FactPredicate
  objectId?: string | null
  value?: string | null
  revealedInChapterId?: string | null
  revealedInOrder?: number | null
  assertedInChapterId?: string | null
  sourceRevisionId?: string | null
  sourceQuote?: string | null
  narrativeMode?: NarrativeMode
  truthStatus?: TruthStatus
}

const activeFixtures: JobFixture[] = []

afterEach(() => {
  for (const fixture of activeFixtures.splice(0)) {
    fixture.projectSqlite.close()
    fixture.librarySqlite.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

function run(sqlite: SqliteDatabase, sql: string, ...params: unknown[]): void {
  sqlite.prepare<unknown[]>(sql).run(...params)
}

function queryRows<T>(sqlite: SqliteDatabase, sql: string, ...params: unknown[]): T[] {
  return sqlite.prepare<unknown[], T>(sql).all(...params)
}

function queryRow<T>(
  sqlite: SqliteDatabase,
  sql: string,
  ...params: unknown[]
): T | undefined {
  return sqlite.prepare<unknown[], T>(sql).get(...params)
}

function insertProject(sqlite: SqliteDatabase, projectId: string): void {
  run(
    sqlite,
    `INSERT INTO project (id, title, story_contract_json, created_at, updated_at)
     VALUES (?, '测试项目', '{}', ?, ?)`,
    projectId,
    BASE_TIME,
    BASE_TIME
  )
}

function insertEntity(
  sqlite: SqliteDatabase,
  seed: { id: string; type: string; name: string; aliases?: string[] }
): void {
  run(
    sqlite,
    `INSERT INTO entities (id, type, name, aliases_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?)`,
    seed.id,
    seed.type,
    seed.name,
    JSON.stringify(seed.aliases ?? []),
    BASE_TIME,
    BASE_TIME
  )
}

function insertChapter(
  sqlite: SqliteDatabase,
  seed: {
    id: string
    order: number
    title: string
    status: 'drafting' | 'canon'
    withCanonRevision: boolean
  }
): void {
  run(
    sqlite,
    `INSERT INTO plan_items
       (id, level, "order", title, status, source, created_at, updated_at)
     VALUES (?, 'chapter', ?, ?, 'approved', 'user', ?, ?)`,
    seed.id,
    seed.order,
    seed.title,
    BASE_TIME,
    BASE_TIME
  )
  run(
    sqlite,
    `INSERT INTO chapters
       (id, "order", title, status, consistency_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'ok', ?, ?)`,
    seed.id,
    seed.order,
    seed.title,
    seed.status,
    BASE_TIME,
    BASE_TIME
  )
  if (!seed.withCanonRevision) {
    return
  }
  const revisionId = `rev-${seed.id}`
  run(
    sqlite,
    `INSERT INTO chapter_revisions
       (id, chapter_id, revision_no, content_text, source, status, word_count,
        created_at, approved_at)
     VALUES (?, ?, 1, ?, 'human', 'canon', ?, ?, ?)`,
    revisionId,
    seed.id,
    `第${seed.order}章《${seed.title}》正文。`,
    seed.title.length + 4,
    BASE_TIME,
    BASE_TIME
  )
  run(
    sqlite,
    'UPDATE chapters SET canon_revision_id = ? WHERE id = ?',
    revisionId,
    seed.id
  )
}

function insertSummary(
  sqlite: SqliteDatabase,
  seed: { id: string; targetId: string; content: string }
): void {
  run(
    sqlite,
    `INSERT INTO summaries
       (id, scope, target_id, level, content, version, status, created_at, updated_at)
     VALUES (?, 'chapter', ?, 1, ?, 1, 'active', ?, ?)`,
    seed.id,
    seed.targetId,
    seed.content,
    BASE_TIME,
    BASE_TIME
  )
}

function insertFact(sqlite: SqliteDatabase, seed: FactSeed): void {
  const valueJson =
    seed.value === undefined || seed.value === null ? null : JSON.stringify(seed.value)
  run(
    sqlite,
    `INSERT INTO facts (
       id, subject_id, predicate, object_id, value_json, valid_from_tick, valid_to_tick,
       time_precision, revealed_in_chapter_id, revealed_in_order, asserted_in_chapter_id,
       source_revision_id, source_quote, narrative_mode, truth_status, confidence, status,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 'unknown', ?, ?, ?, ?, ?, ?, ?, 0.9, 'active', ?, ?)`,
    seed.id,
    seed.subjectId,
    seed.predicate,
    seed.objectId ?? null,
    valueJson,
    seed.revealedInChapterId ?? null,
    seed.revealedInOrder ?? null,
    seed.assertedInChapterId ?? null,
    seed.sourceRevisionId ?? null,
    seed.sourceQuote ?? null,
    seed.narrativeMode ?? 'reality',
    seed.truthStatus ?? 'true',
    BASE_TIME,
    BASE_TIME
  )
}

function createFixture(options: FixtureOptions = {}): JobFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-story-doctor-jobs-'))
  const projectSqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(projectSqlite)
  const librarySqlite = openSqlite(join(dir, 'library.db'))
  applyLibraryMigrations(librarySqlite)

  const projectId = newId()
  const now = nowIso()
  insertProject(projectSqlite, projectId)
  librarySqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(projectId, '测试项目', join(dir, 'project-1'), now, now)

  insertEntity(projectSqlite, {
    id: HERO_ID,
    type: 'character',
    name: '林昼',
    aliases: ['昼哥', '猎人']
  })
  insertEntity(projectSqlite, { id: CITY_ID, type: 'location', name: '无光之城' })
  insertEntity(projectSqlite, { id: KEY_ID, type: 'item', name: '青铜钥匙' })

  const canonChapters = options.canonChapters !== false
  insertChapter(projectSqlite, {
    id: CHAPTER_1,
    order: 1,
    title: '雨夜',
    status: canonChapters ? 'canon' : 'drafting',
    withCanonRevision: canonChapters
  })
  insertChapter(projectSqlite, {
    id: CHAPTER_2,
    order: 2,
    title: '无光之城',
    status: canonChapters ? 'canon' : 'drafting',
    withCanonRevision: canonChapters
  })
  insertChapter(projectSqlite, {
    id: CHAPTER_3,
    order: 3,
    title: '草稿章',
    status: 'drafting',
    withCanonRevision: false
  })

  if (canonChapters) {
    insertSummary(projectSqlite, {
      id: 'summary-ch1',
      targetId: CHAPTER_1,
      content: '林昼在雨夜觉醒灵视。'
    })
    insertSummary(projectSqlite, {
      id: 'summary-ch2',
      targetId: CHAPTER_2,
      content: '林昼来到无光之城。'
    })
    insertFact(projectSqlite, {
      id: 'fact-ability',
      subjectId: HERO_ID,
      predicate: 'has_ability',
      value: '灵视',
      revealedInChapterId: CHAPTER_1,
      revealedInOrder: 1,
      assertedInChapterId: CHAPTER_1,
      sourceRevisionId: REV_1,
      sourceQuote: '林昼拥有灵视。'
    })
    insertFact(projectSqlite, {
      id: 'fact-use',
      subjectId: HERO_ID,
      predicate: 'uses_ability',
      value: '灵视',
      revealedInChapterId: CHAPTER_2,
      revealedInOrder: 2,
      assertedInChapterId: CHAPTER_2,
      sourceRevisionId: REV_2,
      sourceQuote: '林昼使用灵视。'
    })
    const derived = new ImpactRepository(projectSqlite).rebuildRuleDependencies()
    if (derived !== 1) {
      throw new Error(`测试夹具应生成 1 条依赖边，实际 ${derived}`)
    }
  }

  const doctor = new StoryDoctorRepository(projectSqlite)
  const facts = new FactOverrideRepository(projectSqlite)
  const chapters = new ChapterRepository(projectSqlite)
  const doctorService = new StoryDoctorService({
    projectId,
    chapters,
    doctor,
    facts
  })
  const fixture: JobFixture = {
    dir,
    projectSqlite,
    librarySqlite,
    projectId,
    doctorService,
    jobs: new JobRunner(projectSqlite),
    usage: new UsageRepository(librarySqlite)
  }
  activeFixtures.push(fixture)
  return fixture
}

function createJobService(
  fixture: JobFixture,
  provider: AiProvider,
  options: { model?: string; providerId?: string; features?: AiRoutingFeature[] } = {}
): StoryDoctorJobService {
  const model = options.model ?? 'test-model'
  const providerId = options.providerId ?? 'provider-1'
  return new StoryDoctorJobService({
    projectId: fixture.projectId,
    doctorService: fixture.doctorService,
    jobs: fixture.jobs,
    usage: fixture.usage,
    resolveAi: async (feature: AiRoutingFeature) => {
      options.features?.push(feature)
      return { provider, model, providerId }
    }
  })
}

function suppressResponse(interpretation = '移除灵视设定'): StoryDoctorAiResult {
  return {
    interpretation,
    corrections: [
      {
        action: 'suppress',
        chapterId: CHAPTER_1,
        factId: 'fact-ability',
        reason: '林昼并未觉醒灵视',
        explanation: '作者明确第 1 章不应出现灵视设定',
        confidence: 0.95
      }
    ]
  }
}

function countJobs(fixture: JobFixture): number {
  const row = fixture.projectSqlite
    .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM jobs')
    .get()
  return row?.count ?? 0
}

function rawTarget(
  fixture: JobFixture,
  jobId: string
): { target_type: string | null; target_id: string | null } | undefined {
  return fixture.projectSqlite
    .prepare<[string], { target_type: string | null; target_id: string | null }>(
      'SELECT target_type, target_id FROM jobs WHERE id = ?'
    )
    .get(jobId)
}

function readRuns(fixture: JobFixture): RunRow[] {
  return queryRows<RunRow>(
    fixture.projectSqlite,
    'SELECT * FROM story_doctor_runs ORDER BY rowid'
  )
}

function readProposals(fixture: JobFixture, runId: string): ProposalRow[] {
  return queryRows<ProposalRow>(
    fixture.projectSqlite,
    'SELECT * FROM fact_corrections WHERE run_id = ? ORDER BY rowid',
    runId
  )
}

function countRows(fixture: JobFixture, table: 'story_doctor_runs' | 'fact_corrections'): number {
  const row = fixture.projectSqlite
    .prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)
    .get()
  return row?.count ?? 0
}

function factStatus(fixture: JobFixture, factId: string): string | undefined {
  return queryRow<{ status: string }>(
    fixture.projectSqlite,
    'SELECT status FROM facts WHERE id = ?',
    factId
  )?.status
}

function snapshotChapterContent(fixture: JobFixture): {
  chapters: Record<string, unknown>[]
  revisions: Record<string, unknown>[]
  summaries: Record<string, unknown>[]
} {
  return {
    chapters: queryRows<Record<string, unknown>>(
      fixture.projectSqlite,
      'SELECT id, status, canon_revision_id, summary_id FROM chapters ORDER BY rowid'
    ),
    revisions: queryRows<Record<string, unknown>>(
      fixture.projectSqlite,
      `SELECT id, chapter_id, revision_no, content_text, status, word_count, approved_at
       FROM chapter_revisions ORDER BY rowid`
    ),
    summaries: queryRows<Record<string, unknown>>(
      fixture.projectSqlite,
      `SELECT id, scope, target_id, level, content, version, status
       FROM summaries ORDER BY rowid`
    )
  }
}

function captureError(action: () => unknown): unknown {
  try {
    action()
  } catch (error) {
    return error
  }
  throw new Error('Expected an AppError')
}

function expectAppError(error: unknown, code: string, message: string): void {
  expect(error).toBeInstanceOf(AppError)
  expect((error as AppError).code).toBe(code)
  expect((error as AppError).message).toBe(message)
}

async function waitFor<T>(
  probe: () => T | null | undefined | false,
  label: string,
  timeoutMs = 3000
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = probe()
    if (value) {
      return value
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等待超时：${label}`)
}

function waitForJob(
  fixture: JobFixture,
  id: string,
  status: JobRecord['status']
): Promise<JobRecord> {
  return waitFor(
    () => {
      const job = fixture.jobs.get(id)
      return job?.status === status ? job : null
    },
    `任务状态 ${status}`
  )
}

/** A provider that blocks until its request signal is aborted. */
class HangingProvider implements AiProvider {
  private startedResolve!: () => void
  private settledResolve!: () => void
  readonly started: Promise<void>
  readonly settled: Promise<void>

  constructor() {
    this.started = new Promise<void>((resolve) => {
      this.startedResolve = resolve
    })
    this.settled = new Promise<void>((resolve) => {
      this.settledResolve = resolve
    })
  }

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    this.startedResolve()
    try {
      await new Promise<never>((_, reject) => {
        const abort = () => reject(new AppError('AI_CANCELLED', 'AI 请求已取消'))
        if (req.signal?.aborted === true) {
          abort()
          return
        }
        req.signal?.addEventListener('abort', abort, { once: true })
      })
      throw new Error('unreachable')
    } finally {
      this.settledResolve()
    }
  }

  async testConnection(): Promise<void> {
    // Unused in these tests.
  }
}

describe('StoryDoctorJobService validation', () => {
  it('rejects blank, overly long, and no-canon requests before creating a job', () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    const jobService = createJobService(fixture, provider)

    expectAppError(
      captureError(() => jobService.startProposal({ message: '   ' })),
      'INVALID_INPUT',
      '请描述要修正的内容'
    )
    expectAppError(
      captureError(() => jobService.startProposal({ message: 'a'.repeat(2001) })),
      'INVALID_INPUT',
      '描述不能超过 2000 字'
    )
    expect(countJobs(fixture)).toBe(0)
    expect(provider.calls).toHaveLength(0)
    expect(readRuns(fixture)).toHaveLength(0)

    const noCanon = createFixture({ canonChapters: false })
    const noCanonProvider = new FakeAiProvider()
    const noCanonService = createJobService(noCanon, noCanonProvider)
    expectAppError(
      captureError(() => noCanonService.startProposal({ message: '移除灵视' })),
      'INVALID_INPUT',
      '尚无已定稿章节，无法使用故事医生'
    )
    expect(countJobs(noCanon)).toBe(0)
    expect(noCanonProvider.calls).toHaveLength(0)
    expect(readRuns(noCanon)).toHaveLength(0)
  })
})

describe('StoryDoctorJobService.startProposal', () => {
  it('starts a story_doctor project job and records project-scoped usage', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(suppressResponse(), {
      inputTokens: 60,
      outputTokens: 20,
      cachedTokens: 7
    })
    // A usage row with no project attribution must not leak into project views.
    fixture.usage.record({ feature: 'story_doctor', inputTokens: 1, outputTokens: 1 })
    const chaptersBefore = snapshotChapterContent(fixture)
    const jobService = createJobService(fixture, provider)

    const job = jobService.startProposal({ message: '  移除林昼的灵视  ' })
    expect(job).toMatchObject({ type: 'story_doctor', status: 'queued', progress: 0 })
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({ message: '移除林昼的灵视' })
    expect(rawTarget(fixture, job.id)).toEqual({
      target_type: 'project',
      target_id: fixture.projectId
    })

    const done = await waitForJob(fixture, job.id, 'done')
    expect(done.progress).toBe(1)
    const output = JSON.parse(done.outputJson ?? 'null') as { runId: string }
    expect(output).toEqual({ runId: expect.any(String) })

    const runs = readRuns(fixture)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      id: output.runId,
      message: '移除林昼的灵视',
      interpretation: '移除灵视设定',
      status: 'proposed',
      model: 'test-model',
      prompt_version_id: STORY_DOCTOR_PROMPT_VERSION_ID,
      input_tokens: 60,
      output_tokens: 20,
      resolved_at: null
    })
    const proposals = readProposals(fixture, output.runId)
    expect(proposals).toHaveLength(1)
    expect(proposals[0]).toMatchObject({
      chapter_id: CHAPTER_1,
      action: 'suppress',
      fact_id: 'fact-ability',
      status: 'proposed'
    })

    const usageRows = fixture.usage.list(fixture.projectId)
    expect(usageRows).toHaveLength(1)
    expect(usageRows[0]).toMatchObject({
      projectId: fixture.projectId,
      feature: 'story_doctor',
      providerId: 'provider-1',
      model: 'test-model',
      inputTokens: 60,
      outputTokens: 20,
      cachedTokens: 7
    })
    expect(fixture.usage.list('other-project')).toEqual([])
    expect(fixture.usage.list()).toHaveLength(2)
    expect(fixture.usage.summary(fixture.projectId).byFeature).toEqual([
      { feature: 'story_doctor', inputTokens: 60, outputTokens: 20, costEstimate: 0, unpricedCalls: 1 }
    ])

    const prompt = provider.calls[0]?.prompt ?? ''
    expect(prompt).toContain('移除林昼的灵视')
    expect(prompt).toContain('[fact-ability]')
    expect(snapshotChapterContent(fixture)).toEqual(chaptersBefore)
  })

  it('records usage for every provider call including a validation retry', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      { interpretation: '坏输出', corrections: 'not-an-array' },
      { inputTokens: 100, outputTokens: 50, cachedTokens: 10 }
    )
    provider.enqueue(suppressResponse('修复后的解读'), {
      inputTokens: 120,
      outputTokens: 60,
      cachedTokens: 5
    })
    const chaptersBefore = snapshotChapterContent(fixture)
    const jobService = createJobService(fixture, provider)

    const job = jobService.startProposal({ message: '移除林昼的灵视' })
    const done = await waitForJob(fixture, job.id, 'done')
    const output = JSON.parse(done.outputJson ?? 'null') as { runId: string }
    expect(output.runId).toEqual(expect.any(String))

    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[1]?.prompt).toContain('上一次输出未通过结构校验')
    const runs = readRuns(fixture)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      id: output.runId,
      interpretation: '修复后的解读',
      status: 'proposed',
      input_tokens: 220,
      output_tokens: 110
    })

    const usageRows = fixture.usage.list(fixture.projectId)
    expect(usageRows).toHaveLength(2)
    expect(usageRows.every((row) => row.feature === 'story_doctor')).toBe(true)
    expect(usageRows.every((row) => row.projectId === fixture.projectId)).toBe(true)
    expect(usageRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          inputTokens: 100,
          outputTokens: 50,
          cachedTokens: 10
        }),
        expect.objectContaining({
          inputTokens: 120,
          outputTokens: 60,
          cachedTokens: 5
        })
      ])
    )
    expect(usageRows.reduce((total, row) => total + row.inputTokens, 0)).toBe(220)
    expect(usageRows.reduce((total, row) => total + row.outputTokens, 0)).toBe(110)
    expect(snapshotChapterContent(fixture)).toEqual(chaptersBefore)
  })

  it('fails the job without persisting a run when the AI returns no corrections', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      { interpretation: '无需修正', corrections: [] },
      { inputTokens: 30, outputTokens: 10 }
    )
    const chaptersBefore = snapshotChapterContent(fixture)
    const jobService = createJobService(fixture, provider)

    const job = jobService.startProposal({ message: '检查设定' })
    const errored = await waitForJob(fixture, job.id, 'error')
    expect(errored.error).toBe(
      '未能从当前账本中定位到需要修正的事实，请补充实体或章节信息后重试'
    )
    expect(errored.outputJson).toBeUndefined()
    expect(countRows(fixture, 'story_doctor_runs')).toBe(0)
    expect(countRows(fixture, 'fact_corrections')).toBe(0)
    expect(factStatus(fixture, 'fact-ability')).toBe('active')

    const usageRows = fixture.usage.list(fixture.projectId)
    expect(usageRows).toHaveLength(1)
    expect(usageRows[0]).toMatchObject({
      projectId: fixture.projectId,
      feature: 'story_doctor',
      providerId: 'provider-1',
      model: 'test-model',
      inputTokens: 30,
      outputTokens: 10
    })
    expect(snapshotChapterContent(fixture)).toEqual(chaptersBefore)
  })

  it('fails the job without persisting a run when corrections conflict on the same fact', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    const response: StoryDoctorAiResult = {
      interpretation: '移除并替换灵视',
      corrections: [
        {
          action: 'suppress',
          chapterId: CHAPTER_1,
          factId: 'fact-ability',
          reason: '移除灵视',
          explanation: '作者明确灵视不应存在',
          confidence: 0.9
        },
        {
          action: 'replace',
          chapterId: CHAPTER_1,
          factId: 'fact-ability',
          patch: { value: '新灵视' },
          reason: '替换灵视',
          explanation: '作者希望替换灵视',
          confidence: 0.9
        }
      ]
    }
    provider.enqueue(response, { inputTokens: 30, outputTokens: 10 })
    const chaptersBefore = snapshotChapterContent(fixture)
    const jobService = createJobService(fixture, provider)

    const job = jobService.startProposal({ message: '修正灵视' })
    const errored = await waitForJob(fixture, job.id, 'error')
    expect(errored.error).toBe('故事医生返回的修正提案无效，请重试')
    expect(errored.outputJson).toBeUndefined()
    expect(countRows(fixture, 'story_doctor_runs')).toBe(0)
    expect(countRows(fixture, 'fact_corrections')).toBe(0)
    expect(factStatus(fixture, 'fact-ability')).toBe('active')
    expect(snapshotChapterContent(fixture)).toEqual(chaptersBefore)
    expect(provider.calls).toHaveLength(1)

    const usageRows = fixture.usage.list(fixture.projectId)
    expect(usageRows).toHaveLength(1)
    expect(usageRows[0]).toMatchObject({
      projectId: fixture.projectId,
      feature: 'story_doctor',
      providerId: 'provider-1',
      model: 'test-model',
      inputTokens: 30,
      outputTokens: 10
    })
  })

  it('fails the job when structured output exhausts its repair retry', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      { interpretation: '坏输出', corrections: 'not-an-array' },
      { inputTokens: 5, outputTokens: 2 }
    )
    provider.enqueue(
      { interpretation: '仍然是坏输出', corrections: 42 },
      { inputTokens: 6, outputTokens: 3 }
    )
    const jobService = createJobService(fixture, provider)

    const job = jobService.startProposal({ message: '移除灵视' })
    const errored = await waitForJob(fixture, job.id, 'error')
    expect(errored.error).toContain('AI 生成的故事医生不符合结构要求')
    expect(countRows(fixture, 'story_doctor_runs')).toBe(0)
    expect(countRows(fixture, 'fact_corrections')).toBe(0)
    expect(provider.calls).toHaveLength(2)

    const usageRows = fixture.usage.list(fixture.projectId)
    expect(usageRows).toHaveLength(2)
    expect(usageRows.every((row) => row.feature === 'story_doctor')).toBe(true)
    expect(usageRows.every((row) => row.projectId === fixture.projectId)).toBe(true)
  })

  it('fails the job without usage when the provider throws before reporting tokens', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    const chaptersBefore = snapshotChapterContent(fixture)
    const jobService = createJobService(fixture, provider)

    const job = jobService.startProposal({ message: '移除灵视' })
    const errored = await waitForJob(fixture, job.id, 'error')
    expect(errored.error).toContain('FakeAiProvider')
    expect(countRows(fixture, 'story_doctor_runs')).toBe(0)
    expect(fixture.usage.list(fixture.projectId)).toEqual([])
    expect(snapshotChapterContent(fixture)).toEqual(chaptersBefore)
  })

  it('cancels a running story doctor job without persisting a run or usage', async () => {
    const fixture = createFixture()
    const provider = new HangingProvider()
    const chaptersBefore = snapshotChapterContent(fixture)
    const jobService = createJobService(fixture, provider)

    const job = jobService.startProposal({ message: '移除灵视' })
    expect(job).toMatchObject({ type: 'story_doctor', status: 'queued' })
    await provider.started

    const cancelled = fixture.jobs.cancel(job.id)
    expect(cancelled.status).toBe('cancelled')
    await provider.settled
    await new Promise((resolve) => setTimeout(resolve, 20))

    const final = fixture.jobs.get(job.id)
    expect(final?.status).toBe('cancelled')
    expect(final?.outputJson).toBeUndefined()
    expect(final?.error).toBeUndefined()
    expect(countRows(fixture, 'story_doctor_runs')).toBe(0)
    expect(countRows(fixture, 'fact_corrections')).toBe(0)
    expect(fixture.usage.list(fixture.projectId)).toEqual([])
    expect(snapshotChapterContent(fixture)).toEqual(chaptersBefore)
  })
  it('resolves the story_doctor feature for proposals', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(suppressResponse(), { inputTokens: 10, outputTokens: 5 })
    const features: AiRoutingFeature[] = []
    const service = createJobService(fixture, provider, { features })
    const job = service.startProposal({ message: '移除林昼的灵视' })
    await waitForJob(fixture, job.id, 'done')
    expect(features).toEqual(['story_doctor'])
  })

})
