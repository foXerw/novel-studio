import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  IpcChannels,
  newId,
  nowIso,
  type AiConnectionTestResult,
  type AiSettingsInput,
  type AiSettingsView,
  type BlueprintDraft,
  type ChapterContextPreview,
  type ChapterReviewView,
  type JobRecord,
  type L1IssuePayload,
  type ProjectCreateInput,
  type ProjectSummary
} from '@novel-studio/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeAiProvider } from '../ai/providers/fake'
import { AiSettingsService } from '../ai/settings'
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiProvider,
  AiResolvedProvider
} from '../ai/types'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRepository } from '../jobs/jobRepository'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { MemorySecretStore } from '../secrets/memorySecretStore'
import {
  createIpcHandlers,
  type AiSettingsLike,
  type IpcHandlers,
  type ProjectRegistryLike
} from './handlers'

const RAW_KEY = 'sk-ipc-secret-123456'
const INVALID_INPUT = {
  ok: false,
  error: { code: 'INVALID_INPUT', message: '输入参数无效' }
}
const JOB_RUNNING = {
  ok: false,
  error: { code: 'JOB_RUNNING', message: '当前有生成任务，请先取消或等待' }
}
const NO_ACTIVE_PROJECT = {
  ok: false,
  error: { code: 'NO_ACTIVE_PROJECT', message: '请先打开一个项目' }
}
const INTERNAL = {
  ok: false,
  error: { code: 'INTERNAL', message: '发生内部错误，请稍后重试' }
}
const PROJECT_MISMATCH = {
  ok: false,
  error: { code: 'INVALID_INPUT', message: '项目不匹配，请重新打开项目' }
}

interface ActiveProject {
  summary: ProjectSummary
  db: SqliteDatabase
}

function makeSummary(overrides: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id: 'p1',
    name: '测试项目',
    genre: null,
    status: 'active',
    folderPath: 'C:/workspace/p1',
    wordCount: 0,
    chapterCount: 0,
    lastOpenedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    pinned: false,
    ...overrides
  }
}

class FakeProjectRegistry implements ProjectRegistryLike {
  readonly projects = new Map<string, ProjectSummary>()
  readonly dbs = new Map<string, SqliteDatabase>()
  activeProject: ActiveProject | null = null
  readonly calls = { list: 0, create: 0, open: 0, close: 0, delete: 0, rename: 0 }

  list(): ProjectSummary[] {
    this.calls.list += 1
    return [...this.projects.values()]
  }

  create(input: ProjectCreateInput): ProjectSummary {
    this.calls.create += 1
    const id = `created-${this.calls.create}`
    const summary = makeSummary({ id, name: input.title, genre: input.genre ?? null })
    this.projects.set(id, summary)
    return summary
  }

  open(projectId: string): ProjectSummary {
    this.calls.open += 1
    const summary = this.projects.get(projectId)
    const db = this.dbs.get(projectId)
    if (summary === undefined || db === undefined) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
    this.activeProject = { summary, db }
    return summary
  }

  close(): void {
    this.calls.close += 1
    this.activeProject = null
  }

  delete(projectId: string): void {
    this.calls.delete += 1
    this.projects.delete(projectId)
    this.dbs.delete(projectId)
    if (this.activeProject?.summary.id === projectId) {
      this.activeProject = null
    }
  }

  rename(projectId: string, name: string): ProjectSummary {
    this.calls.rename += 1
    const current = this.projects.get(projectId)
    if (current === undefined) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
    const summary = { ...current, name }
    this.projects.set(projectId, summary)
    if (this.activeProject?.summary.id === projectId) {
      this.activeProject = { ...this.activeProject, summary }
    }
    return summary
  }

  getActive(): ActiveProject | null {
    return this.activeProject
  }
}

/** A provider that blocks in `generateObject` until its request signal aborts. */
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
    // Not used by these tests.
  }
}

/** Minimal AI settings port that resolves to a fixed provider (live-job tests). */
class StubAiSettings implements AiSettingsLike {
  private readonly provider: AiProvider

  constructor(provider: AiProvider) {
    this.provider = provider
  }

  async getView(): Promise<AiSettingsView> {
    throw new Error('stub settings: getView is not used')
  }

  async save(): Promise<AiSettingsView> {
    throw new Error('stub settings: save is not used')
  }

  async clearKey(): Promise<AiSettingsView> {
    throw new Error('stub settings: clearKey is not used')
  }

  async testConnection(): Promise<AiConnectionTestResult> {
    return { ok: true, message: '连接成功' }
  }

  async resolve(): Promise<AiResolvedProvider> {
    return { provider: this.provider, model: 'stub-model', providerId: 'stub-provider' }
  }
}

const DRAFT_META = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

/** Minimal approved blueprint: one must anchor and one volume plan item. */
const CHAPTER_BLUEPRINT: BlueprintDraft = {
  premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
  storyContract: {
    genre: '奇幻',
    tone: '温暖而神秘',
    themes: [],
    audience: '青少年奇幻读者',
    endingDirection: '少年接受光影共存。'
  },
  entities: [],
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
      children: []
    }
  ]
}

interface ProjectDbFixture {
  summary: ProjectSummary
  db: SqliteDatabase
}

function createProjectDb(dir: string, id: string, name: string): ProjectDbFixture {
  const db = openSqlite(join(dir, `${id}.db`))
  applyProjectMigrations(db)
  const now = nowIso()
  db.prepare<[string, string, string, string]>(
    `INSERT INTO project (id, title, story_contract_json, created_at, updated_at)
     VALUES (?, ?, '{}', ?, ?)`
  ).run(id, name, now, now)
  return { summary: makeSummary({ id, name, folderPath: join(dir, id) }), db }
}

interface HandlerFixture {
  dir: string
  library: SqliteDatabase
  projectDbs: SqliteDatabase[]
  registry: FakeProjectRegistry
  handlers: IpcHandlers
  project: ProjectSummary
  secondProject: ProjectSummary
  activeDb: SqliteDatabase
  jobRepo: JobRepository
  usage: UsageRepository
  /** Seeds the approved blueprint and one approved chapter plan item, no chapter row. */
  seedChapterPlan(chapterId: string): void
  /** Seeds the plan item and materializes it into a chapter row. */
  seedChapter(chapterId: string): void
}

interface FixtureOptions {
  aiSettings?: AiSettingsLike
}

function createFixture(options: FixtureOptions = {}): HandlerFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-ipc-'))
  const library = openSqlite(join(dir, 'library.db'))
  applyLibraryMigrations(library)

  const aiSettings =
    options.aiSettings ??
    new AiSettingsService({
      library,
      secretStore: new MemorySecretStore()
    })
  const usage = new UsageRepository(library)

  const registry = new FakeProjectRegistry()
  const first = createProjectDb(dir, 'p1', '测试项目')
  const second = createProjectDb(dir, 'p2', '第二项目')
  for (const entry of [first, second]) {
    registry.projects.set(entry.summary.id, entry.summary)
    registry.dbs.set(entry.summary.id, entry.db)

    // Usage rows are attributed to the active project, so the library needs it.
    const now = nowIso()
    library
      .prepare<[string, string, string, string, string]>(
        `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(entry.summary.id, entry.summary.name, entry.summary.folderPath, now, now)
  }
  registry.activeProject = { summary: first.summary, db: first.db }

  const chapterRepo = new ChapterRepository(first.db)

  function seedChapterPlan(chapterId: string): void {
    const blueprint = new BlueprintRepository(first.db)
    if (blueprint.get() === null) {
      const view = blueprint.saveDraft(CHAPTER_BLUEPRINT)
      for (const anchor of view.anchors) {
        if (anchor.hardness === 'must') {
          blueprint.approveAnchor(anchor.id)
        }
      }
      blueprint.approve()
    }

    const now = nowIso()
    const nextOrder =
      first.db
        .prepare<[], { next: number }>(
          'SELECT COALESCE(MAX("order"), 0) + 1 AS next FROM plan_items'
        )
        .get()?.next ?? 1
    first.db
      .prepare<[string, number, string, string, string, string]>(
        `INSERT INTO plan_items (
           id, level, "order", title, summary, beats_json, status, version, source,
           approved_at, created_at, updated_at
         ) VALUES (?, 'chapter', ?, ?, '', '[]', 'approved', 1, 'user', ?, ?, ?)`
      )
      .run(chapterId, nextOrder, `第${nextOrder}章 测试`, now, now, now)
  }

  function seedChapter(chapterId: string): void {
    seedChapterPlan(chapterId)
    chapterRepo.materializeFromPlan()
  }

  const handlers = createIpcHandlers({
    appInfo: {
      version: '0.1.0',
      platform: 'win32',
      workspaceDir: join(dir, 'workspace')
    },
    registry,
    aiSettings,
    usage
  })

  return {
    dir,
    library,
    projectDbs: [first.db, second.db],
    registry,
    handlers,
    project: first.summary,
    secondProject: second.summary,
    activeDb: first.db,
    jobRepo: new JobRepository(first.db),
    usage,
    seedChapterPlan,
    seedChapter
  }
}

function dispose(fixture: HandlerFixture): void {
  for (const db of fixture.projectDbs) {
    db.close()
  }
  fixture.library.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function countJobs(db: SqliteDatabase): number {
  const row = db.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM jobs').get()
  return row?.count ?? 0
}

/**
 * Marks a draft revision analysis-ready without calling AI so the Canon commit
 * gate is satisfied. The repository tests own candidate application details.
 */
function markAnalysisReady(
  sqlite: SqliteDatabase,
  chapterId: string,
  revisionId: string
): void {
  const now = nowIso()
  sqlite
    .prepare<[string]>(
      "UPDATE chapter_revisions SET analysis_status = 'ready', analysis_error = NULL WHERE id = ?"
    )
    .run(revisionId)
  sqlite
    .prepare<[string, string, string, string, string, string]>(
      `INSERT INTO extraction_runs (
         id, chapter_id, revision_id, status, stats_json, started_at, finished_at
       ) VALUES (?, ?, ?, 'done', ?, ?, ?)`
    )
    .run(
      newId(),
      chapterId,
      revisionId,
      JSON.stringify({
        chapterTime: { label: null, startTick: null, endTick: null },
        total: 0,
        pending: 0,
        accepted: 0,
        rejected: 0
      }),
      now,
      now
    )
}

const REVIEW_CONTENT = '雨夜，林昼在钟楼下听见影说话。他握紧青铜钥匙。'
const REVIEW_QUOTE = '林昼在钟楼下听见影说话'

const CONTEXT_PREVIEW: ChapterContextPreview = {
  sections: [
    {
      id: 'chapter-plan',
      label: '本章规划',
      content: '林昼进入钟楼。',
      estimatedTokens: 12,
      included: true
    }
  ],
  totalEstimatedTokens: 12,
  budgetTokens: 12000,
  droppedFor: []
}

function makeL1Issue(overrides: Partial<L1IssuePayload> = {}): L1IssuePayload {
  return {
    severity: 'medium',
    category: 'pacing',
    title: '节奏偏慢',
    description: '中段信息密度偏低。',
    suggestion: '压缩过场描写。',
    anchorQuote: REVIEW_QUOTE,
    confidence: 0.7,
    ...overrides
  }
}

/** Seeds `/p1`'s chapter with one current draft and returns its revision id. */
function seedReviewDraft(fixture: HandlerFixture, contextJson?: string): string {
  fixture.seedChapter('p1')
  const created = new ChapterRepository(fixture.activeDb).createDraft(
    'p1',
    { content: REVIEW_CONTENT, summary: '林昼在雨夜听见影说话。' },
    contextJson === undefined ? DRAFT_META : { ...DRAFT_META, contextJson }
  )
  return created.revision!.id
}

interface ReviewIssueSeed {
  chapterId: string
  revisionId: string
  layer: 'L0' | 'L1'
  severity: 'blocker' | 'high' | 'medium' | 'low' | 'info'
  title: string
  status?: 'open' | 'dismissed'
}

/** Inserts a finished review run plus one issue, bypassing the AI services. */
function insertReviewIssue(
  sqlite: SqliteDatabase,
  seed: ReviewIssueSeed
): { runId: string; issueId: string } {
  const now = nowIso()
  const runId = newId()
  sqlite
    .prepare<[string, string, string, string, string, string, string]>(
      `INSERT INTO review_runs (
         id, scope, target_id, revision_id, layer, status, started_at, finished_at, created_at
       ) VALUES (?, 'chapter', ?, ?, ?, 'done', ?, ?, ?)`
    )
    .run(runId, seed.chapterId, seed.revisionId, seed.layer, now, now, now)

  const issueId = newId()
  sqlite
    .prepare<[string, string, string, string, string, string, string]>(
      `INSERT INTO review_issues (
         id, run_id, severity, category, title, status, created_at, updated_at
       ) VALUES (?, ?, ?, 'pacing', ?, ?, ?, ?)`
    )
    .run(issueId, runId, seed.severity, seed.title, seed.status ?? 'open', now, now)
  return { runId, issueId }
}

/** Inserts one completed extraction run so candidates can be resolved. */
function insertCompletedExtractionRun(
  sqlite: SqliteDatabase,
  chapterId: string,
  revisionId: string
): string {
  const now = nowIso()
  const extractionRunId = newId()
  sqlite
    .prepare<[string, string, string, string, string, string]>(
      `INSERT INTO extraction_runs (
         id, chapter_id, revision_id, status, stats_json, started_at, finished_at
       ) VALUES (?, ?, ?, 'done', ?, ?, ?)`
    )
    .run(
      extractionRunId,
      chapterId,
      revisionId,
      JSON.stringify({
        chapterTime: { label: null, startTick: null, endTick: null },
        total: 1,
        pending: 1,
        accepted: 0,
        rejected: 0
      }),
      now,
      now
    )
  return extractionRunId
}

/**
 * Inserts a pending fact candidate for the given current draft revision. The
 * default run keeps a single candidate by itself; tests resolving more than one
 * candidate must share one latest completed run (R17).
 */
function insertPendingCandidate(
  sqlite: SqliteDatabase,
  chapterId: string,
  revisionId: string,
  extractionRunId: string = insertCompletedExtractionRun(sqlite, chapterId, revisionId)
): string {
  const now = nowIso()
  const candidateId = newId()
  sqlite
    .prepare<[string, string, string, string, string, number, string, string]>(
      `INSERT INTO fact_candidates (
         id, extraction_run_id, chapter_id, revision_id, kind, payload_json,
         confidence, source_quote, status, created_at
       ) VALUES (?, ?, ?, ?, 'fact', ?, ?, ?, 'pending', ?)`
    )
    .run(
      candidateId,
      extractionRunId,
      chapterId,
      revisionId,
      JSON.stringify({
        subjectId: 'entity-1',
        predicate: 'has_ability',
        objectId: null,
        value: '听见影子说话',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: REVIEW_QUOTE,
        confidence: 0.9
      }),
      0.9,
      REVIEW_QUOTE,
      now
    )
  return candidateId
}

function rawJobTarget(db: SqliteDatabase, jobId: string) {
  return db
    .prepare<[string], { target_type: string | null; target_id: string | null }>(
      'SELECT target_type, target_id FROM jobs WHERE id = ?'
    )
    .get(jobId)
}

async function waitForJob(
  repo: JobRepository,
  id: string,
  status: JobRecord['status'],
  timeoutMs = 2000
): Promise<JobRecord> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const job = repo.get(id)
    if (job?.status === status) {
      return job
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等待任务状态超时：${status}`)
}

describe('createIpcHandlers', () => {
  let fixture: HandlerFixture

  beforeEach(() => {
    fixture = createFixture()
  })

  afterEach(() => {
    dispose(fixture)
  })

  function replaceFixture(options: FixtureOptions = {}): void {
    dispose(fixture)
    fixture = createFixture(options)
  }

  it('registers exactly the 35 contracted channels', () => {
    const channels = [...Object.values(IpcChannels)].sort()
    expect(channels).toHaveLength(35)
    expect(Object.keys(fixture.handlers).sort()).toEqual(channels)
    for (const channel of channels) {
      expect(typeof fixture.handlers[channel]).toBe('function')
    }
    expect((fixture.handlers as Record<string, unknown>)['projects:unknown']).toBeUndefined()
  })

  it('returns app info including the workspace directory', async () => {
    const result = await fixture.handlers[IpcChannels.appGetInfo](undefined)
    expect(result).toEqual({
      ok: true,
      data: {
        version: '0.1.0',
        platform: 'win32',
        workspaceDir: join(fixture.dir, 'workspace')
      }
    })
  })

  it('lists projects through the registry', async () => {
    const result = await fixture.handlers[IpcChannels.projectsList](undefined)
    expect(result).toEqual({ ok: true, data: [fixture.project, fixture.secondProject] })
    expect(fixture.registry.calls.list).toBe(1)
  })

  it('rejects an invalid input envelope with INVALID_INPUT', async () => {
    expect(await fixture.handlers[IpcChannels.projectsList]({ extra: true })).toEqual(
      INVALID_INPUT
    )
    expect(await fixture.handlers[IpcChannels.projectsOpen]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.aiClearKey]({ providerId: '' })).toEqual(
      INVALID_INPUT
    )
    expect(await fixture.handlers[IpcChannels.jobsGet]({ jobId: 42 })).toEqual(INVALID_INPUT)
  })

  it('creates a project and renames it', async () => {
    const createInput: ProjectCreateInput = {
      title: '新故事',
      permissionMode: 'director',
      reviewPreset: 'standard'
    }
    const created = await fixture.handlers[IpcChannels.projectsCreate](createInput)
    expect(created).toMatchObject({ ok: true, data: { name: '新故事', status: 'active' } })
    if (!created.ok) {
      throw new Error('expected project creation to succeed')
    }
    const createdProject = created.data as ProjectSummary

    const renamed = await fixture.handlers[IpcChannels.projectsRename]({
      projectId: createdProject.id,
      name: '改名后的故事'
    })
    expect(renamed).toMatchObject({ ok: true, data: { id: createdProject.id, name: '改名后的故事' } })

    expect(
      await fixture.handlers[IpcChannels.projectsRename]({
        projectId: createdProject.id,
        name: '   '
      })
    ).toEqual(INVALID_INPUT)
  })

  it('never returns a plaintext AI key in settings responses', async () => {
    const input: AiSettingsInput = {
      provider: {
        id: 'provider-1',
        name: 'DeepSeek',
        protocol: 'openai_compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: RAW_KEY,
        defaultModel: 'deepseek-chat'
      }
    }

    const saved = await fixture.handlers[IpcChannels.aiSaveSettings](input)
    expect(saved).toMatchObject({
      ok: true,
      data: { defaultProviderId: 'provider-1', providers: [{ hasKey: true }] }
    })
    expect(JSON.stringify(saved)).not.toContain(RAW_KEY)

    const settings = await fixture.handlers[IpcChannels.aiGetSettings](undefined)
    expect(settings.ok).toBe(true)
    expect(JSON.stringify(settings)).not.toContain(RAW_KEY)
    expect(JSON.stringify(settings)).not.toContain('ipc-secret')
    if (!settings.ok) {
      throw new Error('expected settings to load')
    }
    const view = settings.data as {
      providers: Array<{ hasKey: boolean; keyMask: string | null }>
    }
    expect(view.providers[0]).toMatchObject({ hasKey: true, keyMask: 'sk-…3456' })
  })

  it('maps BLUEPRINT_NOT_READY from the blueprint service', async () => {
    const result = await fixture.handlers[IpcChannels.blueprintApprove](undefined)
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'BLUEPRINT_NOT_READY',
        message: '请先批准全部必选锚点并生成规划'
      }
    })
  })

  it('returns NO_ACTIVE_PROJECT for project-scoped channels', async () => {
    fixture.registry.activeProject = null
    expect(await fixture.handlers[IpcChannels.blueprintGet](undefined)).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.jobsGet]({ jobId: 'any' })).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.blueprintApprove](undefined)).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersList](undefined)).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersGet]({ chapterId: 'p1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({ issueId: 'i1', reason: '误报' })
    ).toEqual(NO_ACTIVE_PROJECT)
    expect(await fixture.handlers[IpcChannels.candidatesAccept]({ candidateId: 'c1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
    expect(await fixture.handlers[IpcChannels.candidatesReject]({ candidateId: 'c1' })).toEqual(
      NO_ACTIVE_PROJECT
    )
  })

  it('returns the empty blueprint as null for a fresh project', async () => {
    const result = await fixture.handlers[IpcChannels.blueprintGet](undefined)
    expect(result).toEqual({ ok: true, data: null })
  })

  it('gets a job record or null', async () => {
    const job = fixture.jobRepo.create({ type: 'blueprint' })

    expect(await fixture.handlers[IpcChannels.jobsGet]({ jobId: job.id })).toEqual({
      ok: true,
      data: job
    })
    expect(await fixture.handlers[IpcChannels.jobsGet]({ jobId: 'missing' })).toEqual({
      ok: true,
      data: null
    })
  })

  it('cancels a job and returns the resulting record', async () => {
    const job = fixture.jobRepo.create({ type: 'blueprint' })

    const result = await fixture.handlers[IpcChannels.jobsCancel]({ jobId: job.id })
    if (!result.ok) {
      throw new Error(`expected cancel to succeed: ${JSON.stringify(result.error)}`)
    }
    expect(result.data).toMatchObject({ id: job.id, status: 'cancelled' })
    expect(fixture.jobRepo.get(job.id)?.status).toBe('cancelled')
  })

  it('maps a missing job to NOT_FOUND', async () => {
    const result = await fixture.handlers[IpcChannels.jobsCancel]({ jobId: 'missing' })
    expect(result).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '任务不存在' }
    })
  })

  it('starts intake against the active project and injects its project id', async () => {
    const result = await fixture.handlers[IpcChannels.blueprintIntake]({
      seed: '雨夜，失忆少年听见影子的低语。'
    })
    if (!result.ok) {
      throw new Error(`expected intake to start: ${JSON.stringify(result.error)}`)
    }
    const job = result.data as JobRecord
    expect(job).toMatchObject({ type: 'blueprint', status: 'queued' })
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
      seed: '雨夜，失忆少年听见影子的低语。',
      projectId: fixture.project.id
    })

    // No provider is configured in the fixture, so `aiSettings.resolve()` fails
    // inside the job; waiting for the terminal row proves the runtime wired it.
    const failed = await waitForJob(fixture.jobRepo, job.id, 'error')
    expect(failed.error).toContain('尚未配置 AI 服务商')
  })

  it('rejects blueprint starts whose projectId does not match the active project', async () => {
    const result = await fixture.handlers[IpcChannels.blueprintIntake]({
      seed: '雨夜，失忆少年听见影子的低语。',
      projectId: fixture.secondProject.id
    })
    expect(result).toEqual(PROJECT_MISMATCH)
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('maps unknown errors to a generic INTERNAL error without leaking details', async () => {
    fixture.registry.list = () => {
      throw new Error('boom sk-secret-stack')
    }

    const result = await fixture.handlers[IpcChannels.projectsList](undefined)
    expect(result).toEqual(INTERNAL)
    expect(JSON.stringify(result)).not.toContain('boom')
    expect(JSON.stringify(result)).not.toContain('sk-secret')
  })

  // R18: rows left queued/running by a previous process must not dead-end
  // navigation after a restart; only a job live in this process blocks.
  it.each(['queued', 'running'] as const)(
    'does not treat a persisted %s job from a previous process as live',
    async (status) => {
      const orphan = fixture.jobRepo.create({ type: 'blueprint' })
      if (status === 'running') {
        fixture.jobRepo.update(orphan.id, { status: 'running', startedAt: nowIso() })
      }

      const opened = await fixture.handlers[IpcChannels.projectsOpen]({
        projectId: fixture.secondProject.id
      })
      expect(opened).toEqual({ ok: true, data: fixture.secondProject })
      expect(fixture.registry.calls.open).toBe(1)

      expect((await fixture.handlers[IpcChannels.projectsClose](undefined)).ok).toBe(true)
      expect(fixture.registry.calls.close).toBe(1)

      expect(
        (
          await fixture.handlers[IpcChannels.projectsDelete]({
            projectId: fixture.secondProject.id
          })
        ).ok
      ).toBe(true)
      expect(fixture.registry.calls.delete).toBe(1)

      // Preserved untouched for M2 resumption.
      expect(fixture.jobRepo.get(orphan.id)?.status).toBe(status)
    }
  )

  it('blocks open/close/delete while a live job is running', async () => {
    const provider = new HangingProvider()
    replaceFixture({ aiSettings: new StubAiSettings(provider) })

    const started = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
    if (!started.ok) {
      throw new Error(`expected intake to start: ${JSON.stringify(started.error)}`)
    }
    const job = started.data as JobRecord
    await provider.started

    const callsBefore = { ...fixture.registry.calls }
    expect(
      await fixture.handlers[IpcChannels.projectsOpen]({ projectId: fixture.secondProject.id })
    ).toEqual(JOB_RUNNING)
    expect(await fixture.handlers[IpcChannels.projectsClose](undefined)).toEqual(JOB_RUNNING)
    expect(
      await fixture.handlers[IpcChannels.projectsDelete]({ projectId: fixture.secondProject.id })
    ).toEqual(JOB_RUNNING)
    expect(fixture.registry.calls).toEqual(callsBefore)
    expect(fixture.registry.activeProject?.summary.id).toBe(fixture.project.id)

    expect((await fixture.handlers[IpcChannels.jobsCancel]({ jobId: job.id })).ok).toBe(true)
    await provider.settled
    await waitForJob(fixture.jobRepo, job.id, 'cancelled')
  })

  it('allows reopening the old project after cancelling a live job and switching', async () => {
    const provider = new HangingProvider()
    replaceFixture({ aiSettings: new StubAiSettings(provider) })

    const started = await fixture.handlers[IpcChannels.blueprintIntake]({ seed: '雨夜' })
    if (!started.ok) {
      throw new Error(`expected intake to start: ${JSON.stringify(started.error)}`)
    }
    const job = started.data as JobRecord
    await provider.started

    expect(
      await fixture.handlers[IpcChannels.projectsOpen]({ projectId: fixture.secondProject.id })
    ).toEqual(JOB_RUNNING)

    const cancelled = await fixture.handlers[IpcChannels.jobsCancel]({ jobId: job.id })
    expect(cancelled).toMatchObject({ ok: true, data: { id: job.id, status: 'cancelled' } })
    await provider.settled

    const switched = await fixture.handlers[IpcChannels.projectsOpen]({
      projectId: fixture.secondProject.id
    })
    expect(switched).toEqual({ ok: true, data: fixture.secondProject })
    expect(fixture.registry.activeProject?.summary.id).toBe(fixture.secondProject.id)

    const reopened = await fixture.handlers[IpcChannels.projectsOpen]({
      projectId: fixture.project.id
    })
    expect(reopened).toEqual({ ok: true, data: fixture.project })
    expect(fixture.registry.activeProject?.summary.id).toBe(fixture.project.id)
  })

  it('materializes approved chapters lazily through chapters:list', async () => {
    fixture.seedChapterPlan('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    expect(chapterRepo.list()).toEqual([])

    const result = await fixture.handlers[IpcChannels.chaptersList](undefined)
    expect(result).toMatchObject({
      ok: true,
      data: [{ id: 'p1', status: 'planned', wordCount: 0 }]
    })
    expect(chapterRepo.list()).toHaveLength(1)
  })

  it('validates chapter input and returns ChapterView through IPC', async () => {
    fixture.seedChapter('p1')

    const result = await fixture.handlers[IpcChannels.chaptersGet]({ chapterId: 'p1' })
    expect(result).toMatchObject({ ok: true, data: { chapter: { id: 'p1' } } })

    expect(await fixture.handlers[IpcChannels.chaptersGet]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersGet]({ chapterId: 'missing' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '章节不存在' }
    })
  })

  it('returns null analysis before a chapter has a revision', async () => {
    fixture.seedChapter('p1')

    expect(await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })).toEqual({
      ok: true,
      data: null
    })
    // An unknown chapter also has no analysis rather than a NOT_FOUND error.
    expect(await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'missing' })).toEqual({
      ok: true,
      data: null
    })
    expect(await fixture.handlers[IpcChannels.chaptersAnalysis]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: '' })).toEqual(
      INVALID_INPUT
    )
    expect(
      await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1', extra: true })
    ).toEqual(INVALID_INPUT)
  })

  it('returns the analysis view for the current revision', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const created = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    const revisionId = created.revision!.id

    const fresh = await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })
    expect(fresh).toEqual({
      ok: true,
      data: {
        chapterId: 'p1',
        revisionId,
        status: 'none',
        extractionRunId: null,
        candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 },
        issues: [],
        chapterTime: null
      }
    })

    markAnalysisReady(fixture.activeDb, 'p1', revisionId)
    const ready = await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })
    expect(ready).toMatchObject({
      ok: true,
      data: {
        chapterId: 'p1',
        revisionId,
        status: 'ready',
        extractionRunId: expect.any(String)
      }
    })
  })

  it('recovers orphaned running analyses when the project runtime is built', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const created = chapterRepo.createDraft(
      'p1',
      { content: '中断的分析正文。', summary: '中断的分析摘要。' },
      DRAFT_META
    )
    const revisionId = created.revision!.id
    const now = nowIso()
    fixture.activeDb
      .prepare<[string]>(
        "UPDATE chapter_revisions SET analysis_status = 'running', analysis_error = NULL WHERE id = ?"
      )
      .run(revisionId)
    fixture.activeDb
      .prepare<[string, string, string]>(
        `INSERT INTO extraction_runs (id, chapter_id, revision_id, status, started_at)
         VALUES (?, 'p1', ?, 'running', ?)`
      )
      .run(newId(), revisionId, now)

    // The first runtime-constructing call recovers the orphaned rows.
    const result = await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })
    expect(result).toMatchObject({
      ok: true,
      data: { chapterId: 'p1', revisionId, status: 'error' }
    })
    expect(
      fixture.activeDb
        .prepare<[], { status: string; error: string | null }>(
          'SELECT status, error FROM extraction_runs'
        )
        .get()
    ).toEqual({ status: 'error', error: '应用重启，分析已中断' })
    expect(
      fixture.activeDb
        .prepare<[string], { analysis_error: string | null }>(
          'SELECT analysis_error FROM chapter_revisions WHERE id = ?'
        )
        .get(revisionId)
    ).toEqual({ analysis_error: '应用重启，分析已中断' })
  })

  it('starts an analysis job and reports the resulting analysis view', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(
      {
        facts: [],
        events: [],
        knowledge: [],
        foreshadows: [],
        chapterTime: { label: null, startTick: null, endTick: null }
      },
      { inputTokens: 25, outputTokens: 5 }
    )
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const created = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    const revisionId = created.revision!.id

    const started = await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1' })
    if (!started.ok) {
      throw new Error(`expected analysis to start: ${JSON.stringify(started.error)}`)
    }
    const job = started.data as JobRecord
    expect(job).toMatchObject({ type: 'extraction', status: 'queued' })
    // The job input carries only chapter/revision ids: no AI provider or key
    // material can cross the IPC boundary.
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({ chapterId: 'p1', revisionId })
    expect(JSON.stringify(started)).not.toContain('sk-')
    expect(rawJobTarget(fixture.activeDb, job.id)).toEqual({
      target_type: 'chapter',
      target_id: 'p1'
    })

    const done = await waitForJob(fixture.jobRepo, job.id, 'done')
    expect(JSON.parse(done.outputJson ?? 'null')).toEqual({ chapterId: 'p1', revisionId })

    const analysis = await fixture.handlers[IpcChannels.chaptersAnalysis]({ chapterId: 'p1' })
    expect(analysis).toMatchObject({
      ok: true,
      data: {
        chapterId: 'p1',
        revisionId,
        status: 'ready',
        candidates: { total: 0, pending: 0, accepted: 0, rejected: 0 }
      }
    })
    expect(fixture.usage.list(fixture.project.id)).toContainEqual(
      expect.objectContaining({
        projectId: fixture.project.id,
        feature: 'extraction',
        providerId: 'stub-provider',
        model: 'stub-model',
        inputTokens: 25
      })
    )
  })

  it('validates analysis job inputs and rejects a non-current revision', async () => {
    fixture.seedChapter('p1')

    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: '' })).toEqual(
      INVALID_INPUT
    )
    expect(
      await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1', revisionId: '' })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1', extra: true })
    ).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '版本不存在' }
    })
    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'missing' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '章节不存在' }
    })

    const chapterRepo = new ChapterRepository(fixture.activeDb)
    chapterRepo.createDraft('p1', { content: '初稿正文。', summary: '初稿摘要。' }, DRAFT_META)
    expect(
      await fixture.handlers[IpcChannels.chaptersAnalyze]({
        chapterId: 'p1',
        revisionId: 'other-revision'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能分析当前草稿版本' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('rejects analyzing a canon chapter through IPC', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const draft = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    markAnalysisReady(fixture.activeDb, 'p1', draft.revision!.id)
    chapterRepo.commit('p1', draft.revision!.id)

    expect(await fixture.handlers[IpcChannels.chaptersAnalyze]({ chapterId: 'p1' })).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '已定稿章节不能分析' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('returns a context preview with the trimmed instruction', async () => {
    fixture.seedChapter('p1')

    const result = await fixture.handlers[IpcChannels.chaptersPreviewContext]({
      chapterId: 'p1',
      instruction: '  节奏快一点  '
    })
    if (!result.ok) {
      throw new Error(`expected preview to succeed: ${JSON.stringify(result.error)}`)
    }
    const preview = result.data as ChapterContextPreview
    expect(preview.budgetTokens).toBe(12000)
    expect(preview.sections).toContainEqual(
      expect.objectContaining({ id: 'instruction', content: '节奏快一点', included: true })
    )

    // Whitespace-only instructions are trimmed away and therefore omitted.
    const blank = await fixture.handlers[IpcChannels.chaptersPreviewContext]({
      chapterId: 'p1',
      instruction: '   '
    })
    if (!blank.ok) {
      throw new Error(`expected preview to succeed: ${JSON.stringify(blank.error)}`)
    }
    expect((blank.data as ChapterContextPreview).sections.map((section) => section.id)).not.toContain(
      'instruction'
    )
  })

  it('starts a generation job with the trimmed instruction and persists the draft', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue(
      { content: '第一章正文。', summary: '第一章摘要。' },
      { inputTokens: 40, outputTokens: 20 }
    )
    provider.enqueue(
      {
        facts: [],
        events: [],
        knowledge: [],
        foreshadows: [],
        chapterTime: { label: null, startTick: null, endTick: null }
      },
      { inputTokens: 25, outputTokens: 5 }
    )
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    fixture.seedChapter('p1')

    const started = await fixture.handlers[IpcChannels.chaptersGenerate]({
      chapterId: 'p1',
      instruction: '  节奏快一点  '
    })
    if (!started.ok) {
      throw new Error(`expected generation to start: ${JSON.stringify(started.error)}`)
    }
    const job = started.data as JobRecord
    expect(job).toMatchObject({ type: 'generation', status: 'queued' })
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
      chapterId: 'p1',
      instruction: '节奏快一点'
    })
    expect(rawJobTarget(fixture.activeDb, job.id)).toEqual({
      target_type: 'chapter',
      target_id: 'p1'
    })

    const done = await waitForJob(fixture.jobRepo, job.id, 'done')
    const output = JSON.parse(done.outputJson ?? 'null') as {
      chapterId: string
      revisionId: string
    }
    expect(output.chapterId).toBe('p1')

    const view = await fixture.handlers[IpcChannels.chaptersGet]({ chapterId: 'p1' })
    expect(view).toMatchObject({
      ok: true,
      data: {
        revision: { id: output.revisionId, status: 'draft', source: 'ai' }
      }
    })
    expect(fixture.usage.list()).toContainEqual(
      expect.objectContaining({
        projectId: fixture.project.id,
        feature: 'generation',
        providerId: 'stub-provider',
        model: 'stub-model',
        inputTokens: 40
      })
    )
    expect(fixture.usage.list()).toContainEqual(
      expect.objectContaining({
        projectId: fixture.project.id,
        feature: 'extraction',
        providerId: 'stub-provider',
        model: 'stub-model',
        inputTokens: 25
      })
    )
    // The runtime wires the active project id into the chapter job service.
    expect(fixture.usage.list(fixture.project.id)).toHaveLength(2)
    expect(fixture.usage.list(fixture.secondProject.id)).toEqual([])
  })

  it('rejects generating a canon chapter through IPC', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const draft = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    markAnalysisReady(fixture.activeDb, 'p1', draft.revision!.id)
    chapterRepo.commit('p1', draft.revision!.id)

    const result = await fixture.handlers[IpcChannels.chaptersGenerate]({ chapterId: 'p1' })
    expect(result).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '已定稿章节不能重新生成' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('updates and commits a draft through IPC', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const created = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    const revisionId = created.revision!.id

    const updated = await fixture.handlers[IpcChannels.chaptersUpdateDraft]({
      chapterId: 'p1',
      revisionId,
      content: '修订后的正文。'
    })
    expect(updated).toMatchObject({
      ok: true,
      data: {
        revision: { id: revisionId, content: '修订后的正文。', status: 'draft' }
      }
    })
    // The autosave made analysis stale; commit requires a ready analysis.
    markAnalysisReady(fixture.activeDb, 'p1', revisionId)

    const committed = await fixture.handlers[IpcChannels.chaptersCommit]({
      chapterId: 'p1',
      revisionId
    })
    expect(committed).toMatchObject({
      ok: true,
      data: { chapter: { status: 'canon' }, revision: { id: revisionId, status: 'canon' } }
    })
  })

  it('rejects committing an empty or whitespace-only draft through IPC', async () => {
    fixture.seedChapter('p1')
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    const created = chapterRepo.createDraft(
      'p1',
      { content: '初稿正文。', summary: '初稿摘要。' },
      DRAFT_META
    )
    const revisionId = created.revision!.id

    // Editing to an empty body is allowed (it is just autosave state)...
    const emptied = await fixture.handlers[IpcChannels.chaptersUpdateDraft]({
      chapterId: 'p1',
      revisionId,
      content: '  \n '
    })
    expect(emptied).toMatchObject({
      ok: true,
      data: { revision: { id: revisionId, content: '  \n ', status: 'draft' } }
    })

    // ...but canonizing it is rejected atomically.
    expect(
      await fixture.handlers[IpcChannels.chaptersCommit]({ chapterId: 'p1', revisionId })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '正文不能为空，无法定稿' }
    })
    const view = await fixture.handlers[IpcChannels.chaptersGet]({ chapterId: 'p1' })
    expect(view).toMatchObject({ ok: true, data: { chapter: { status: 'drafting' } } })
    const ledger = fixture.activeDb
      .prepare<[], { ledger_version: number }>('SELECT ledger_version FROM project')
      .get()
    expect(ledger?.ledger_version).toBe(0)
  })

  it('enforces chapter instruction and content length limits', async () => {
    expect(
      await fixture.handlers[IpcChannels.chaptersGenerate]({
        chapterId: 'p1',
        instruction: 'x'.repeat(2001)
      })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.chaptersUpdateDraft]({
        chapterId: 'p1',
        revisionId: 'r1',
        content: 'x'.repeat(200_001)
      })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.chaptersUpdateDraft]({
        chapterId: 'p1',
        revisionId: 'r1'
      })
    ).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersCommit]({ chapterId: 'p1' })).toEqual(
      INVALID_INPUT
    )
  })

  it('validates review, dismissal, and candidate inputs', async () => {
    expect(await fixture.handlers[IpcChannels.chaptersReview]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: '' })).toEqual(
      INVALID_INPUT
    )
    expect(
      await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1', extra: true })
    ).toEqual(INVALID_INPUT)

    expect(await fixture.handlers[IpcChannels.chaptersRunReview]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: '' })).toEqual(
      INVALID_INPUT
    )
    expect(
      await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1', revisionId: '' })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1', extra: true })
    ).toEqual(INVALID_INPUT)

    expect(await fixture.handlers[IpcChannels.reviewsDismiss]({})).toEqual(INVALID_INPUT)
    expect(await fixture.handlers[IpcChannels.reviewsDismiss]({ issueId: '', reason: '误报' })).toEqual(
      INVALID_INPUT
    )
    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({
        issueId: 'i1',
        reason: 'x'.repeat(1001)
      })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({
        issueId: 'i1',
        reason: '误报',
        extra: true
      })
    ).toEqual(INVALID_INPUT)

    expect(await fixture.handlers[IpcChannels.candidatesAccept]({})).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.candidatesAccept]({ candidateId: '' })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.candidatesAccept]({ candidateId: 'c1', extra: true })
    ).toEqual(INVALID_INPUT)

    expect(await fixture.handlers[IpcChannels.candidatesReject]({})).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.candidatesReject]({ candidateId: '' })
    ).toEqual(INVALID_INPUT)
    expect(
      await fixture.handlers[IpcChannels.candidatesReject]({ candidateId: 'c1', extra: true })
    ).toEqual(INVALID_INPUT)
  })

  it('returns an empty review view with usage for a chapter without revisions', async () => {
    fixture.seedChapter('p1')

    const result = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    expect(result).toEqual({
      ok: true,
      data: {
        chapterId: 'p1',
        revisionId: null,
        runs: [],
        issues: [],
        candidates: [],
        context: null,
        usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, byFeature: [] }
      }
    })

    expect(await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'missing' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '章节不存在' }
    })
  })

  it('returns stored context, runs, issues, candidates, and project usage in the review view', async () => {
    const revisionId = seedReviewDraft(fixture, JSON.stringify(CONTEXT_PREVIEW))
    const { runId, issueId } = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L1',
      severity: 'medium',
      title: '节奏偏慢'
    })
    const candidateId = insertPendingCandidate(fixture.activeDb, 'p1', revisionId)
    fixture.usage.record({
      projectId: fixture.project.id,
      feature: 'review_l1',
      inputTokens: 30,
      outputTokens: 10
    })
    // Usage is scoped to the active project only.
    fixture.usage.record({
      projectId: fixture.secondProject.id,
      feature: 'review_l1',
      inputTokens: 999,
      outputTokens: 999
    })

    const result = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    if (!result.ok) {
      throw new Error(`expected review view: ${JSON.stringify(result.error)}`)
    }
    const view = result.data as ChapterReviewView
    expect(view).toMatchObject({
      chapterId: 'p1',
      revisionId,
      context: CONTEXT_PREVIEW,
      usage: {
        inputTokens: 30,
        outputTokens: 10,
        cachedTokens: 0,
        byFeature: [{ feature: 'review_l1', inputTokens: 30, outputTokens: 10 }]
      }
    })
    expect(view.runs.map((run) => run.id)).toContain(runId)
    expect(view.issues).toContainEqual(
      expect.objectContaining({ id: issueId, status: 'open', layer: 'L1' })
    )
    expect(view.candidates).toContainEqual(
      expect.objectContaining({ id: candidateId, status: 'pending', kind: 'fact' })
    )
  })

  it('starts a review job, completes it, and ledgers review_l1 usage', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ issues: [makeL1Issue()] }, { inputTokens: 60, outputTokens: 20 })
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    const revisionId = seedReviewDraft(fixture)

    const started = await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1' })
    if (!started.ok) {
      throw new Error(`expected review job to start: ${JSON.stringify(started.error)}`)
    }
    const job = started.data as JobRecord
    expect(job).toMatchObject({ type: 'review', status: 'queued' })
    expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
      chapterId: 'p1',
      revisionId
    })
    expect(rawJobTarget(fixture.activeDb, job.id)).toEqual({
      target_type: 'chapter',
      target_id: 'p1'
    })

    const done = await waitForJob(fixture.jobRepo, job.id, 'done')
    const output = JSON.parse(done.outputJson ?? 'null') as {
      chapterId: string
      revisionId: string
      runId: string
    }
    expect(output).toEqual({
      chapterId: 'p1',
      revisionId,
      runId: expect.any(String)
    })
    expect(fixture.usage.list(fixture.project.id)).toContainEqual(
      expect.objectContaining({
        projectId: fixture.project.id,
        feature: 'review_l1',
        providerId: 'stub-provider',
        model: 'stub-model',
        inputTokens: 60,
        outputTokens: 20
      })
    )

    const review = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    expect(review).toMatchObject({
      ok: true,
      data: {
        revisionId,
        runs: [{ id: output.runId, layer: 'L1', status: 'done' }],
        issues: [{ title: '节奏偏慢', status: 'open' }]
      }
    })
  })

  it('allows reviewing a canon chapter and rejects non-current or missing revisions', async () => {
    const provider = new FakeAiProvider()
    provider.enqueue({ issues: [makeL1Issue({ anchorQuote: null })] })
    replaceFixture({ aiSettings: new StubAiSettings(provider) })
    const revisionId = seedReviewDraft(fixture)
    const chapterRepo = new ChapterRepository(fixture.activeDb)
    markAnalysisReady(fixture.activeDb, 'p1', revisionId)
    chapterRepo.commit('p1', revisionId)

    // Canon is advisory-reviewable: L1 never mutates the ledger.
    const started = await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1' })
    if (!started.ok) {
      throw new Error(`expected canon review to start: ${JSON.stringify(started.error)}`)
    }
    const done = await waitForJob(fixture.jobRepo, (started.data as JobRecord).id, 'done')
    expect(JSON.parse(done.outputJson ?? 'null')).toMatchObject({ revisionId })
    const review = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    expect(review).toMatchObject({
      ok: true,
      data: {
        revisionId,
        issues: [{ title: '节奏偏慢', status: 'open' }]
      }
    })

    expect(
      await fixture.handlers[IpcChannels.chaptersRunReview]({
        chapterId: 'p1',
        revisionId: 'other-revision'
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '只能审阅当前版本' }
    })
    expect(countJobs(fixture.activeDb)).toBe(1)
  })

  it('rejects starting a review for a chapter without a revision', async () => {
    fixture.seedChapter('p1')

    expect(await fixture.handlers[IpcChannels.chaptersRunReview]({ chapterId: 'p1' })).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '版本不存在' }
    })
    expect(countJobs(fixture.activeDb)).toBe(0)
  })

  it('dismisses an open L1 issue with a trimmed reason and returns the updated view', async () => {
    const revisionId = seedReviewDraft(fixture)
    const { issueId } = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L1',
      severity: 'high',
      title: '对白生硬'
    })

    const result = await fixture.handlers[IpcChannels.reviewsDismiss]({
      issueId,
      reason: '  已确认误报，保留原对白  '
    })
    if (!result.ok) {
      throw new Error(`expected dismissal to succeed: ${JSON.stringify(result.error)}`)
    }
    const view = result.data as ChapterReviewView
    expect(view.chapterId).toBe('p1')
    expect(view.revisionId).toBe(revisionId)
    expect(view.issues).toContainEqual(
      expect.objectContaining({
        id: issueId,
        status: 'dismissed',
        resolutionReason: '已确认误报，保留原对白'
      })
    )
  })

  it('enforces dismissal rules for empty reasons, unknown issues, and L0 blockers', async () => {
    const revisionId = seedReviewDraft(fixture)
    const { issueId: blockerId } = insertReviewIssue(fixture.activeDb, {
      chapterId: 'p1',
      revisionId,
      layer: 'L0',
      severity: 'blocker',
      title: '能力冲突'
    })

    // R16: the schema admits the whitespace reason so the service error surfaces.
    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({
        issueId: 'missing-issue',
        reason: '   '
      })
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_INPUT', message: '驳回理由不能为空' }
    })

    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({
        issueId: 'missing-issue',
        reason: '误报'
      })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '问题不存在' }
    })

    expect(
      await fixture.handlers[IpcChannels.reviewsDismiss]({
        issueId: blockerId,
        reason: '例外放行'
      })
    ).toEqual({
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: 'L0 硬冲突不能驳回，请修复或走 M5 例外流程'
      }
    })

    const review = await fixture.handlers[IpcChannels.chaptersReview]({ chapterId: 'p1' })
    expect(review).toMatchObject({
      ok: true,
      data: { issues: [{ id: blockerId, status: 'open' }] }
    })
  })

  it('accepts and rejects pending candidates and returns the combined view', async () => {
    const revisionId = seedReviewDraft(fixture)
    // R17: both candidates must belong to the latest completed extraction run.
    const runId = insertCompletedExtractionRun(fixture.activeDb, 'p1', revisionId)
    const acceptId = insertPendingCandidate(fixture.activeDb, 'p1', revisionId, runId)
    const rejectId = insertPendingCandidate(fixture.activeDb, 'p1', revisionId, runId)

    const accepted = await fixture.handlers[IpcChannels.candidatesAccept]({
      candidateId: acceptId
    })
    if (!accepted.ok) {
      throw new Error(`expected accept to succeed: ${JSON.stringify(accepted.error)}`)
    }
    const acceptedView = accepted.data as ChapterReviewView
    expect(acceptedView.chapterId).toBe('p1')
    expect(acceptedView.revisionId).toBe(revisionId)
    expect(acceptedView.candidates).toContainEqual(
      expect.objectContaining({ id: acceptId, status: 'accepted' })
    )
    expect(acceptedView.candidates).toContainEqual(
      expect.objectContaining({ id: rejectId, status: 'pending' })
    )

    const rejected = await fixture.handlers[IpcChannels.candidatesReject]({
      candidateId: rejectId
    })
    if (!rejected.ok) {
      throw new Error(`expected reject to succeed: ${JSON.stringify(rejected.error)}`)
    }
    const rejectedView = rejected.data as ChapterReviewView
    expect(rejectedView.candidates).toContainEqual(
      expect.objectContaining({ id: acceptId, status: 'accepted' })
    )
    expect(rejectedView.candidates).toContainEqual(
      expect.objectContaining({ id: rejectId, status: 'rejected' })
    )
    expect(
      fixture.activeDb
        .prepare<[string], { status: string }>('SELECT status FROM fact_candidates WHERE id = ?')
        .get(rejectId)
    ).toEqual({ status: 'rejected' })
  })

  it('maps candidate resolution errors for unknown candidates and canon chapters', async () => {
    expect(
      await fixture.handlers[IpcChannels.candidatesAccept]({ candidateId: 'missing-candidate' })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '候选不存在' }
    })
    expect(
      await fixture.handlers[IpcChannels.candidatesReject]({ candidateId: 'missing-candidate' })
    ).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: '候选不存在' }
    })

    const revisionId = seedReviewDraft(fixture)
    const candidateId = insertPendingCandidate(fixture.activeDb, 'p1', revisionId)
    markAnalysisReady(fixture.activeDb, 'p1', revisionId)
    new ChapterRepository(fixture.activeDb).commit('p1', revisionId)

    // R15: the scope lookup succeeds, then the repository's M5 gate fires.
    for (const channel of [
      IpcChannels.candidatesAccept,
      IpcChannels.candidatesReject
    ] as const) {
      expect(await fixture.handlers[channel]({ candidateId })).toEqual({
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          message: '已定稿章节的候选请在 M5 修正中处理'
        }
      })
    }
    expect(
      fixture.activeDb
        .prepare<[string], { status: string }>('SELECT status FROM fact_candidates WHERE id = ?')
        .get(candidateId)
    ).toEqual({ status: 'pending' })
  })
})
