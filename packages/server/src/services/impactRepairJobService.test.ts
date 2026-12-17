import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type AiRoutingFeature,
  type BlueprintDraft,
  type ChapterContextPreview,
  type ChapterExtraction,
  type ChapterTime,
  type ExtractedFact,
  type ExtractionCandidate,
  type FactPredicate,
  type ImpactItemView,
  type ImpactSeverity,
  type ImpactTargetType,
  type JobRecord
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { EXTRACTION_SYSTEM, REPAIR_PROMPT_VERSION_ID, REPAIR_SYSTEM } from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import type { AiGenerationRequest, AiGenerationResult, AiProvider } from '../ai/types'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import { ChapterAnalysisService } from './chapterAnalysisService'
import { ChapterContextService } from './chapterContext'
import { ExtractionService } from './extractionService'
import { ImpactRepairJobService } from './impactRepairJobService'

const draftMeta = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

const TEST_CONTENT = '雨落在城墙上，钟声的结尾。'
const CANON_BODY = '雾锁城门，林昼握紧青铜钥匙，等待钟楼的信号。'
const repairContent = '雨停了，林昼不再使用灵视，只凭双眼走进无光之城。'
const repairSummary = '林昼不再使用灵视，冒雨进入无光之城。'
const repairDraftResponse = { content: repairContent, summary: repairSummary }
const DEFAULT_CHAPTER_TIME: ChapterTime = { label: '雨夜', startTick: 10, endTick: 12 }

function makeDraft(): BlueprintDraft {
  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: {
      genre: '奇幻',
      tone: '温暖而神秘',
      themes: ['成长', '身份认同'],
      audience: '青少年奇幻读者',
      endingDirection: '少年接受光影共存。'
    },
    entities: [
      {
        key: 'hero',
        type: 'character',
        name: '林昼',
        aliases: ['影子少年'],
        summary: '能听见影子说话的失忆少年'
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
          },
          {
            key: 'v1c3',
            level: 'chapter',
            title: '第三章 守光会',
            summary: '少年直面守光会的秘密。',
            beats: ['会面'],
            children: []
          }
        ]
      }
    ]
  }
}

function makeExtraction(heroId: string): ChapterExtraction {
  return {
    facts: [
      {
        subjectId: heroId,
        predicate: 'status',
        objectId: null,
        value: '警觉',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '雨停了',
        confidence: 0.9
      }
    ],
    events: [],
    knowledge: [],
    foreshadows: [],
    chapterTime: { label: '雨后', startTick: 20, endTick: 30 }
  }
}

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

function markAnalysisReady(
  sqlite: SqliteDatabase,
  chapterId: string,
  revisionId: string,
  candidates: readonly ExtractionCandidate[] = [],
  chapterTime: ChapterTime = DEFAULT_CHAPTER_TIME
): void {
  const consistency = new ConsistencyRepository(sqlite)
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
    candidates: [...candidates],
    issues: [],
    stats: {
      chapterTime,
      total: candidates.length,
      pending: candidates.length,
      accepted: 0,
      rejected: 0
    }
  })
}

function commitChapter(
  sqlite: SqliteDatabase,
  chapters: ChapterRepository,
  chapterId: string,
  candidates: readonly ExtractionCandidate[] = [],
  chapterTime: ChapterTime = DEFAULT_CHAPTER_TIME,
  content: string = TEST_CONTENT
): { revisionId: string } {
  const draft = chapters.createDraft(
    chapterId,
    { content, summary: `摘要-${chapterId}` },
    draftMeta
  )
  const revisionId = draft.revision!.id
  markAnalysisReady(sqlite, chapterId, revisionId, candidates, chapterTime)
  chapters.commit(chapterId, revisionId)
  return { revisionId }
}

interface RepairFixtureOptions {
  provider?: AiProvider
  resolveAi?: (feature: AiRoutingFeature) => Promise<{ provider: AiProvider; model: string; providerId: string }>
}

interface RepairFixture {
  dir: string
  projectSqlite: SqliteDatabase
  librarySqlite: SqliteDatabase
  projectId: string
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  impact: ImpactRepository
  context: ChapterContextService
  analysis: ChapterAnalysisService
  runner: JobRunner
  usage: UsageRepository
  service: ImpactRepairJobService
  provider: AiProvider
  chapterIds: string[]
  chapterOneId: string
  chapterTwoId: string
  chapterThreeId: string
  heroId: string
  chapterOneCanonRevisionId: string
  chapterTwoCanonRevisionId: string
  impactItemId: string
  impactItem: ImpactItemView
}

function createRepairFixture(options: RepairFixtureOptions = {}): RepairFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-impact-repair-'))
  const projectSqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(projectSqlite)
  const librarySqlite = openSqlite(join(dir, 'library.db'))
  applyLibraryMigrations(librarySqlite)

  const projectId = newId()
  const now = nowIso()
  projectSqlite
    .prepare<[string, string, string, string]>(
      `INSERT INTO project (id, title, story_contract_json, created_at, updated_at)
       VALUES (?, ?, '{}', ?, ?)`
    )
    .run(projectId, '测试项目', now, now)
  librarySqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(projectId, '测试项目', join(dir, 'project-1'), now, now)

  const blueprint = new BlueprintRepository(projectSqlite)
  const chapters = new ChapterRepository(projectSqlite)
  const consistency = new ConsistencyRepository(projectSqlite)
  const impact = new ImpactRepository(projectSqlite)
  const view = blueprint.saveDraft(makeDraft())
  for (const anchor of view.anchors) {
    if (anchor.hardness === 'must') {
      blueprint.approveAnchor(anchor.id)
    }
  }
  const approved = blueprint.approve()
  chapters.materializeFromPlan()
  const chapterIds = chapters.list().map((chapter) => chapter.id)
  const hero = approved.entities.find((entity) => entity.name === '林昼')
  if (hero === undefined) {
    throw new Error('测试蓝图缺少主角实体')
  }
  const [chapterOneId, chapterTwoId, chapterThreeId] = chapterIds
  if (
    chapterOneId === undefined ||
    chapterTwoId === undefined ||
    chapterThreeId === undefined
  ) {
    throw new Error('测试蓝图缺少章节')
  }

  const firstCommit = commitChapter(projectSqlite, chapters, chapterOneId, [
    makeFactCandidate(hero.id, 'has_ability', {
      value: '灵视',
      quote: '雨落在城墙上'
    })
  ])
  const secondCommit = commitChapter(
    projectSqlite,
    chapters,
    chapterTwoId,
    [
      makeFactCandidate(hero.id, 'uses_ability', {
        value: '灵视',
        quote: '钟声的结尾'
      })
    ],
    DEFAULT_CHAPTER_TIME,
    CANON_BODY
  )

  // Revising chapter one to drop the ability creates a pending impact on chapter two.
  const started = chapters.startRevision(chapterOneId)
  const revisionId = started.revision!.id
  markAnalysisReady(projectSqlite, chapterOneId, revisionId)
  chapters.commit(chapterOneId, revisionId)
  const pendingItem = impact
    .getOverview()
    .impactItems.find(
      (candidate) => candidate.targetChapterId === chapterTwoId && candidate.status === 'pending'
    )
  if (pendingItem === undefined) {
    throw new Error('测试夹具缺少待处理影响项')
  }

  let provider = options.provider
  if (provider === undefined) {
    const fake = new FakeAiProvider()
    fake.enqueue(repairDraftResponse, {
      inputTokens: 120,
      outputTokens: 60,
      cachedTokens: 10
    })
    fake.enqueue(makeExtraction(hero.id), { inputTokens: 80, outputTokens: 30 })
    provider = fake
  }

  const runner = new JobRunner(projectSqlite)
  const usage = new UsageRepository(librarySqlite)
  const context = new ChapterContextService({ blueprint, chapters, consistency })
  const analysis = new ChapterAnalysisService({
    chapters,
    consistency,
    extraction: new ExtractionService({ blueprints: blueprint }),
    blueprints: blueprint,
    factOverrides: new FactOverrideRepository(projectSqlite)
  })
  const service = new ImpactRepairJobService({
    projectId,
    impact,
    chapters,
    context,
    analysis,
    jobs: runner,
    usage,
    resolveAi:
      options.resolveAi ??
      (async () => ({ provider, model: 'test-model', providerId: 'provider-1' }))
  })

  return {
    dir,
    projectSqlite,
    librarySqlite,
    projectId,
    chapters,
    consistency,
    impact,
    context,
    analysis,
    runner,
    usage,
    service,
    provider,
    chapterIds,
    chapterOneId,
    chapterTwoId,
    chapterThreeId,
    heroId: hero.id,
    chapterOneCanonRevisionId: firstCommit.revisionId,
    chapterTwoCanonRevisionId: secondCommit.revisionId,
    impactItemId: pendingItem.id,
    impactItem: pendingItem
  }
}

function dispose(fixture: RepairFixture): void {
  fixture.projectSqlite.close()
  fixture.librarySqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function captureError(action: () => unknown): AppError {
  try {
    action()
  } catch (error) {
    if (error instanceof AppError) {
      return error
    }
    throw error
  }
  throw new Error('Expected an AppError')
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
  fixture: RepairFixture,
  id: string,
  status: JobRecord['status']
): Promise<JobRecord> {
  return waitFor(() => {
    const job = fixture.runner.get(id)
    return job?.status === status ? job : null
  }, `任务状态 ${status}`)
}

function rawTarget(fixture: RepairFixture, jobId: string) {
  return fixture.projectSqlite
    .prepare<[string], { target_type: string | null; target_id: string | null }>(
      'SELECT target_type, target_id FROM jobs WHERE id = ?'
    )
    .get(jobId)
}

function jobCount(fixture: RepairFixture): number {
  const row = fixture.projectSqlite
    .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM jobs')
    .get()
  return row?.count ?? 0
}

function queryRow<T>(
  sqlite: SqliteDatabase,
  sql: string,
  ...params: unknown[]
): T | undefined {
  return sqlite.prepare<unknown[], T>(sql).get(...params)
}

function queryRows<T>(sqlite: SqliteDatabase, sql: string, ...params: unknown[]): T[] {
  return sqlite.prepare<unknown[], T>(sql).all(...params)
}

function insertRawImpactItem(
  fixture: RepairFixture,
  input: {
    id?: string
    changeSetId: string
    targetType?: ImpactTargetType
    targetId: string
    severity?: ImpactSeverity
    reason?: string
    suggestedFix?: string | null
  }
): string {
  const id = input.id ?? newId()
  const now = nowIso()
  fixture.projectSqlite
    .prepare<unknown[]>(
      `INSERT INTO impact_items (
         id, change_set_id, target_type, target_id, severity, reason, suggested_fix,
         auto_fixable, status, created_at, updated_at, resolution_reason, resolved_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'pending', ?, ?, NULL, NULL)`
    )
    .run(
      id,
      input.changeSetId,
      input.targetType ?? 'chapter',
      input.targetId,
      input.severity ?? 'high',
      input.reason ?? `原因-${id}`,
      input.suggestedFix ?? null,
      now,
      now
    )
  return id
}

class ExtractionFailingProvider implements AiProvider {
  calls = 0

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    void req
    this.calls += 1
    if (this.calls === 1) {
      return {
        object: repairDraftResponse as T,
        usage: { inputTokens: 40, outputTokens: 20 }
      }
    }
    throw new AppError('AI_HTTP_TIMEOUT', '抽取服务暂不可用')
  }

  async testConnection(): Promise<void> {
    // Unused in these tests.
  }
}

class AbortResolvingProvider implements AiProvider {
  private startedResolve!: () => void
  private releaseResolve!: () => void
  private readonly release: Promise<void>
  readonly started: Promise<void>
  calls = 0

  constructor() {
    this.started = new Promise<void>((resolve) => {
      this.startedResolve = resolve
    })
    this.release = new Promise<void>((resolve) => {
      this.releaseResolve = resolve
    })
  }

  releaseCall(): void {
    this.releaseResolve()
  }

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    void req
    this.calls += 1
    this.startedResolve()
    await this.release
    return {
      object: repairDraftResponse as T,
      usage: { inputTokens: 30, outputTokens: 10 }
    }
  }

  async testConnection(): Promise<void> {
    // Unused in these tests.
  }
}

function createGate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

describe('ImpactRepairJobService.startRepair', () => {
  it('rejects invalid targets with exact errors and writes no job row', () => {
    const fixture = createRepairFixture()
    try {
      const missing = captureError(() => fixture.service.startRepair('missing-item'))
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('影响项不存在')

      const nonChapterId = insertRawImpactItem(fixture, {
        changeSetId: fixture.impactItem.changeSetId,
        targetType: 'fact',
        targetId: 'fact-missing'
      })
      const nonChapter = captureError(() => fixture.service.startRepair(nonChapterId))
      expect(nonChapter.code).toBe('INVALID_INPUT')
      expect(nonChapter.message).toBe('只有章节影响项可以生成修复草稿')

      const missingChapterId = insertRawImpactItem(fixture, {
        changeSetId: fixture.impactItem.changeSetId,
        targetId: 'missing-chapter'
      })
      const missingChapter = captureError(() => fixture.service.startRepair(missingChapterId))
      expect(missingChapter.code).toBe('NOT_FOUND')
      expect(missingChapter.message).toBe('目标章节不存在')

      const plannedId = insertRawImpactItem(fixture, {
        changeSetId: fixture.impactItem.changeSetId,
        targetId: fixture.chapterThreeId
      })
      const planned = captureError(() => fixture.service.startRepair(plannedId))
      expect(planned.code).toBe('INVALID_INPUT')
      expect(planned.message).toBe('目标章节不是已定稿状态')

      fixture.chapters.startRevision(fixture.chapterTwoId)
      const drafting = captureError(() => fixture.service.startRepair(fixture.impactItemId))
      expect(drafting.code).toBe('INVALID_INPUT')
      expect(drafting.message).toBe('目标章节已有草稿，请直接处理该草稿')

      fixture.impact.resolveImpactItem(fixture.impactItemId, 'dismiss', '手工处理')
      const nonPending = captureError(() => fixture.service.startRepair(fixture.impactItemId))
      expect(nonPending.code).toBe('INVALID_INPUT')
      expect(nonPending.message).toBe('只能为待处理的影响项生成修复草稿')

      expect(jobCount(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('creates a repair draft revision with context, analysis, and usage, without committing', async () => {
    const fixture = createRepairFixture()
    try {
      const job = fixture.service.startRepair(fixture.impactItemId)
      expect(job).toMatchObject({ type: 'impact', status: 'queued', progress: 0 })
      expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
        impactItemId: fixture.impactItemId
      })
      expect(rawTarget(fixture, job.id)).toEqual({
        target_type: 'chapter',
        target_id: fixture.chapterTwoId
      })

      const done = await waitForJob(fixture, job.id, 'done')
      const output = JSON.parse(done.outputJson ?? 'null') as {
        chapterId: string
        revisionId: string
        impactItemId: string
      }
      expect(output.chapterId).toBe(fixture.chapterTwoId)
      expect(output.impactItemId).toBe(fixture.impactItemId)
      expect(done.progress).toBe(1)

      const view = fixture.chapters.get(fixture.chapterTwoId)
      expect(view.chapter.status).toBe('drafting')
      expect(view.chapter.canonRevisionId).toBe(fixture.chapterTwoCanonRevisionId)
      expect(view.revision).toMatchObject({
        id: output.revisionId,
        parentRevisionId: fixture.chapterTwoCanonRevisionId,
        revisionNo: 2,
        status: 'draft',
        content: repairContent,
        source: 'ai',
        model: 'test-model',
        promptVersionId: REPAIR_PROMPT_VERSION_ID,
        analysisStatus: 'ready',
        analysisError: null
      })
      expect(view.summary).toBe(repairSummary)

      const revisions = queryRows<{ id: string; status: string }>(
        fixture.projectSqlite,
        'SELECT id, status FROM chapter_revisions WHERE chapter_id = ? ORDER BY revision_no',
        fixture.chapterTwoId
      )
      expect(revisions).toEqual([
        { id: fixture.chapterTwoCanonRevisionId, status: 'canon' },
        { id: output.revisionId, status: 'draft' }
      ])

      const summaries = queryRows<{
        status: string
        content: string
        source_revision_ids_json: string
      }>(
        fixture.projectSqlite,
        `SELECT status, content, source_revision_ids_json FROM summaries
         WHERE scope = 'chapter' AND target_id = ? AND level = 1
         ORDER BY rowid`,
        fixture.chapterTwoId
      )
      expect(
        summaries.find(
          (summary) => summary.status === 'active' && summary.content === `摘要-${fixture.chapterTwoId}`
        )
      ).toBeDefined()
      const staged = summaries.find((summary) => summary.status === 'draft')
      expect(staged).toMatchObject({ content: repairSummary })
      expect(JSON.parse(staged?.source_revision_ids_json ?? 'null')).toEqual([output.revisionId])

      const rawContext = queryRow<{ context_json: string | null }>(
        fixture.projectSqlite,
        'SELECT context_json FROM chapter_revisions WHERE id = ?',
        output.revisionId
      )?.context_json
      expect(rawContext).not.toBeNull()
      const storedContext = JSON.parse(rawContext!) as ChapterContextPreview
      expect(fixture.chapters.getContext(fixture.chapterTwoId)).toEqual(storedContext)
      const currentBody = storedContext.sections.find(
        (section) => section.id === 'current-body'
      )
      expect(currentBody).toMatchObject({
        id: 'current-body',
        label: '本章现有正文',
        content: CANON_BODY,
        included: true
      })
      const instruction = storedContext.sections.find((section) => section.id === 'instruction')
      expect(instruction?.included).toBe(true)
      expect(instruction?.content).toContain('修复目标：')
      expect(instruction?.content).toContain(fixture.impactItem.reason)
      expect(instruction?.content).toContain('建议：')
      expect(instruction?.content).toContain(fixture.impactItem.suggestedFix)
      expect(instruction?.content).toContain('证据：「雨落在城墙上」')
      expect(instruction?.content).toContain('证据：「钟声的结尾」')
      expect(storedContext.sections.map((section) => section.id).indexOf('current-body')).toBeLessThan(
        storedContext.sections.map((section) => section.id).indexOf('instruction')
      )

      const fake = fixture.provider as FakeAiProvider
      expect(fake.calls).toHaveLength(2)
      expect(fake.calls[0]).toMatchObject({
        system: REPAIR_SYSTEM,
        model: 'test-model',
        maxTokens: 8000
      })
      expect(fake.calls[0]!.prompt).toContain('## 作者指令')
      expect(fake.calls[0]!.prompt).toContain(fixture.impactItem.reason)
      expect(fake.calls[0]!.prompt).toContain(`## 本章现有正文\n${CANON_BODY}`)
      expect(fake.calls[1]!.system).toBe(EXTRACTION_SYSTEM)

      const usageRows = fixture.usage.list(fixture.projectId)
      expect(usageRows).toHaveLength(2)
      const usageByFeature = new Map(usageRows.map((row) => [row.feature, row]))
      expect(usageByFeature.get('impact')).toMatchObject({
        feature: 'impact',
        providerId: 'provider-1',
        model: 'test-model',
        inputTokens: 120,
        outputTokens: 60,
        cachedTokens: 10
      })
      expect(usageByFeature.get('extraction')).toMatchObject({
        feature: 'extraction',
        providerId: 'provider-1',
        model: 'test-model',
        inputTokens: 80,
        outputTokens: 30,
        cachedTokens: 0
      })

      const analysis = fixture.analysis.getAnalysis(fixture.chapterTwoId)
      expect(analysis).toMatchObject({
        chapterId: fixture.chapterTwoId,
        revisionId: output.revisionId,
        status: 'ready',
        candidates: { total: 1, pending: 1 }
      })
      expect(fixture.impact.getImpactItem(fixture.impactItemId)?.status).toBe('pending')
    } finally {
      dispose(fixture)
    }
  })

  it('keeps the saved draft when analysis fails and fails the job', async () => {
    const provider = new ExtractionFailingProvider()
    const fixture = createRepairFixture({ provider })
    try {
      const job = fixture.service.startRepair(fixture.impactItemId)
      const failed = await waitForJob(fixture, job.id, 'error')
      expect(failed.error).toBe('抽取服务暂不可用')
      expect(provider.calls).toBe(2)

      const view = fixture.chapters.get(fixture.chapterTwoId)
      expect(view.chapter.status).toBe('drafting')
      expect(view.revision).toMatchObject({
        status: 'draft',
        content: repairContent,
        analysisStatus: 'error',
        analysisError: '抽取服务暂不可用'
      })
      expect(view.summary).toBe(repairSummary)

      const usageRows = fixture.usage.list(fixture.projectId)
      expect(usageRows).toHaveLength(1)
      expect(usageRows[0]?.feature).toBe('impact')
      expect(fixture.impact.getImpactItem(fixture.impactItemId)?.status).toBe('pending')
    } finally {
      dispose(fixture)
    }
  })

  it('does not save a draft when the job is aborted after the provider resolves', async () => {
    const provider = new AbortResolvingProvider()
    const fixture = createRepairFixture({ provider })
    try {
      const job = fixture.service.startRepair(fixture.impactItemId)
      await provider.started
      const cancelled = fixture.runner.cancel(job.id)
      expect(cancelled.status).toBe('cancelled')
      provider.releaseCall()
      await waitFor(
        () => fixture.usage.list(fixture.projectId).length === 1,
        '修复调用用量入账'
      )
      // Let the handler run its post-provider abort check and settle.
      await new Promise((resolve) => setTimeout(resolve, 10))

      expect(fixture.runner.get(job.id)?.status).toBe('cancelled')
      expect(fixture.runner.get(job.id)?.outputJson).toBeUndefined()
      expect(provider.calls).toBe(1)

      const view = fixture.chapters.get(fixture.chapterTwoId)
      expect(view.chapter.status).toBe('canon')
      expect(view.chapter.canonRevisionId).toBe(fixture.chapterTwoCanonRevisionId)
      expect(view.revision?.id).toBe(fixture.chapterTwoCanonRevisionId)
      const revisions = queryRows<{ id: string; status: string }>(
        fixture.projectSqlite,
        'SELECT id, status FROM chapter_revisions WHERE chapter_id = ? ORDER BY revision_no',
        fixture.chapterTwoId
      )
      expect(revisions).toEqual([{ id: fixture.chapterTwoCanonRevisionId, status: 'canon' }])
      const draftSummaries = queryRows<{ id: string }>(
        fixture.projectSqlite,
        `SELECT id FROM summaries
         WHERE scope = 'chapter' AND target_id = ? AND level = 1 AND status = 'draft'`,
        fixture.chapterTwoId
      )
      expect(draftSummaries).toEqual([])
      expect(fixture.usage.list(fixture.projectId).map((row) => row.feature)).toEqual(['impact'])
      expect(fixture.impact.getImpactItem(fixture.impactItemId)?.status).toBe('pending')
    } finally {
      dispose(fixture)
    }
  })

  it('re-checks the impact item inside the handler before calling AI', async () => {
    const provider = new FakeAiProvider()
    const startedGate = createGate()
    const releaseGate = createGate()
    const fixture = createRepairFixture({
      provider,
      resolveAi: async () => {
        startedGate.open()
        await releaseGate.promise
        return { provider, model: 'test-model', providerId: 'provider-1' }
      }
    })
    try {
      const job = fixture.service.startRepair(fixture.impactItemId)
      await startedGate.promise
      fixture.impact.resolveImpactItem(fixture.impactItemId, 'dismiss', '手动处理')
      releaseGate.open()
      const failed = await waitForJob(fixture, job.id, 'error')
      expect(failed.error).toBe('只能为待处理的影响项生成修复草稿')
      expect(provider.calls).toHaveLength(0)
      expect(fixture.chapters.get(fixture.chapterTwoId).chapter.status).toBe('canon')
    } finally {
      dispose(fixture)
    }
  })

  it('re-checks the impact item after the provider resolves and saves no draft when it was resolved in flight', async () => {
    const provider = new AbortResolvingProvider()
    const fixture = createRepairFixture({ provider })
    try {
      const job = fixture.service.startRepair(fixture.impactItemId)
      await provider.started
      fixture.impact.resolveImpactItem(fixture.impactItemId, 'dismiss', '手动处理')
      provider.releaseCall()
      const failed = await waitForJob(fixture, job.id, 'error')
      expect(failed.error).toBe('只能为待处理的影响项生成修复草稿')
      expect(provider.calls).toBe(1)

      const view = fixture.chapters.get(fixture.chapterTwoId)
      expect(view.chapter).toMatchObject({
        status: 'canon',
        canonRevisionId: fixture.chapterTwoCanonRevisionId
      })
      expect(view.revision?.id).toBe(fixture.chapterTwoCanonRevisionId)
      const revisions = queryRows<{ id: string; status: string }>(
        fixture.projectSqlite,
        'SELECT id, status FROM chapter_revisions WHERE chapter_id = ? ORDER BY revision_no',
        fixture.chapterTwoId
      )
      expect(revisions).toEqual([
        { id: fixture.chapterTwoCanonRevisionId, status: 'canon' }
      ])
      const draftSummaries = queryRows<{ id: string }>(
        fixture.projectSqlite,
        `SELECT id FROM summaries
         WHERE scope = 'chapter' AND target_id = ? AND level = 1 AND status = 'draft'`,
        fixture.chapterTwoId
      )
      expect(draftSummaries).toEqual([])
      expect(fixture.impact.getImpactItem(fixture.impactItemId)).toMatchObject({
        status: 'dismissed',
        resolutionReason: '手动处理'
      })
      expect(fixture.usage.list(fixture.projectId).map((row) => row.feature)).toEqual(['impact'])
    } finally {
      dispose(fixture)
    }
  })

  it('re-checks the target chapter state inside the handler before calling AI', async () => {
    const provider = new FakeAiProvider()
    const startedGate = createGate()
    const releaseGate = createGate()
    const fixture = createRepairFixture({
      provider,
      resolveAi: async () => {
        startedGate.open()
        await releaseGate.promise
        return { provider, model: 'test-model', providerId: 'provider-1' }
      }
    })
    try {
      const job = fixture.service.startRepair(fixture.impactItemId)
      await startedGate.promise
      fixture.chapters.startRevision(fixture.chapterTwoId)
      releaseGate.open()
      const failed = await waitForJob(fixture, job.id, 'error')
      expect(failed.error).toBe('目标章节已有草稿，请直接处理该草稿')
      expect(provider.calls).toHaveLength(0)
    } finally {
      dispose(fixture)
    }
  })

  it('caps the repair instruction embedded in the context at 2000 characters', async () => {
    const fixture = createRepairFixture()
    try {
      const longReason = '修复'.repeat(1500)
      const longItemId = insertRawImpactItem(fixture, {
        changeSetId: fixture.impactItem.changeSetId,
        targetId: fixture.chapterTwoId,
        reason: longReason,
        suggestedFix: '建议修复。'
      })
      const job = fixture.service.startRepair(longItemId)
      const done = await waitForJob(fixture, job.id, 'done')
      const output = JSON.parse(done.outputJson ?? 'null') as { revisionId: string }
      const rawContext = queryRow<{ context_json: string | null }>(
        fixture.projectSqlite,
        'SELECT context_json FROM chapter_revisions WHERE id = ?',
        output.revisionId
      )?.context_json
      expect(rawContext).not.toBeNull()
      const storedContext = JSON.parse(rawContext!) as ChapterContextPreview
      const instruction = storedContext.sections.find((section) => section.id === 'instruction')
      expect(instruction?.content).toHaveLength(2000)
      expect(instruction?.content.startsWith('修复目标：')).toBe(true)
      expect(instruction?.content).not.toContain('建议：')
    } finally {
      dispose(fixture)
    }
  })
  it('resolves impact and extraction separately and records each model and usage row', async () => {
    const provider = new FakeAiProvider()
    const features: AiRoutingFeature[] = []
    const fixture = createRepairFixture({
      provider,
      resolveAi: async (feature) => {
        features.push(feature)
        return {
          provider,
          model: feature === 'impact' ? 'impact-model' : 'extract-model',
          providerId: 'provider-1'
        }
      }
    })
    try {
      provider.enqueue(repairDraftResponse, { inputTokens: 120, outputTokens: 60, cachedTokens: 10 })
      provider.enqueue(makeExtraction(fixture.heroId), { inputTokens: 80, outputTokens: 30 })
      const job = fixture.service.startRepair(fixture.impactItemId)
      const done = await waitForJob(fixture, job.id, 'done')
      expect(features).toEqual(['impact', 'extraction'])
      expect(provider.calls.map((call) => call.model)).toEqual(['impact-model', 'extract-model'])
      const output = JSON.parse(done.outputJson ?? 'null') as { chapterId: string; revisionId: string }
      expect(fixture.chapters.get(output.chapterId).revision).toMatchObject({
        id: output.revisionId,
        model: 'impact-model'
      })
      const rows = fixture.usage.list(fixture.projectId)
      expect(rows).toContainEqual(
        expect.objectContaining({ feature: 'impact', model: 'impact-model', providerId: 'provider-1' })
      )
      expect(rows).toContainEqual(
        expect.objectContaining({ feature: 'extraction', model: 'extract-model', providerId: 'provider-1' })
      )
    } finally {
      dispose(fixture)
    }
  })

})
