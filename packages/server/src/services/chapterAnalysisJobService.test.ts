import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type AiRoutingFeature,
  type BlueprintDraft,
  type ChapterExtraction,
  type JobRecord
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { FakeAiProvider } from '../ai/providers/fake'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ChapterAnalysisJobService } from './chapterAnalysisJobService'
import { ChapterAnalysisService } from './chapterAnalysisService'
import { ChapterContextService } from './chapterContext'
import { ChapterService } from './chapterService'
import { ExtractionService } from './extractionService'

const CHAPTER_CONTENT = '雨夜，林昼在钟楼下听见影说话。他握紧青铜钥匙。'

const draftMeta = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

const storyContract = {
  genre: '奇幻',
  tone: '温暖而神秘',
  themes: ['成长', '身份认同'],
  audience: '青少年奇幻读者',
  endingDirection: '少年接受光影共存。'
} as const

function makeDraft(): BlueprintDraft {
  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: { ...storyContract, themes: [...storyContract.themes] },
    entities: [
      {
        key: 'hero',
        type: 'character',
        name: '林昼',
        aliases: ['影子少年'],
        summary: '能听见影子说话的失忆少年'
      },
      {
        key: 'shadow',
        type: 'character',
        name: '影',
        aliases: [],
        summary: '林昼的影子，拥有王国记忆'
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
        description: '林昼第一次听见影说话',
        type: 'event',
        hardness: 'must',
        targetChapterStart: 1,
        targetChapterEnd: 2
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
            beats: [],
            children: []
          },
          {
            key: 'v1c2',
            level: 'chapter',
            title: '第二章 无光之城',
            summary: '少年跟随影子进入被抹去的城市。',
            beats: [],
            children: []
          }
        ]
      }
    ]
  }
}

function makeExtraction(ids: { hero: string; shadow: string; city: string; key: string }): ChapterExtraction {
  return {
    facts: [
      {
        subjectId: ids.hero,
        predicate: 'has_ability',
        objectId: null,
        value: '听见影子说话',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '林昼在钟楼下听见影说话',
        confidence: 0.92
      }
    ],
    events: [
      {
        title: '雨夜低语',
        description: '林昼在钟楼下听见影说话。',
        participantIds: [ids.hero, ids.shadow],
        locationId: ids.city,
        storyTick: 10,
        narrativeMode: 'reality',
        truthStatus: 'true',
        quote: '雨夜，林昼在钟楼下听见影说话',
        confidence: 0.9
      }
    ],
    knowledge: [
      {
        characterId: ids.hero,
        targetType: 'entity',
        targetId: ids.city,
        propositionText: null,
        learnedAtTick: 10,
        status: 'knows',
        quote: '他握紧青铜钥匙',
        confidence: 0.85
      }
    ],
    foreshadows: [
      {
        action: 'plant',
        title: '青铜钥匙的秘密',
        description: '钥匙将在后续开启无光之城。',
        relatedEntityIds: [ids.hero, ids.key],
        dueByChapterOrder: 5,
        quote: '他握紧青铜钥匙',
        confidence: 0.8
      }
    ],
    chapterTime: { label: '雨夜', startTick: 10, endTick: 10 }
  }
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

interface AnalysisJobFixture {
  dir: string
  projectSqlite: SqliteDatabase
  librarySqlite: SqliteDatabase
  projectId: string
  /** First chapter, left without a draft revision. */
  emptyChapterId: string
  /** Second chapter with one AI draft. */
  chapterId: string
  revisionId: string
  ids: { hero: string; shadow: string; city: string; key: string }
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  runner: JobRunner
  usage: UsageRepository
  service: ChapterAnalysisJobService
  provider: FakeAiProvider
  resolvedFeatures: AiRoutingFeature[]
}

function createFixture(): AnalysisJobFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-analysis-jobs-'))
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

  const blueprints = new BlueprintRepository(projectSqlite)
  const saved = blueprints.saveDraft(makeDraft())
  for (const anchor of saved.anchors) {
    if (anchor.hardness === 'must') {
      blueprints.approveAnchor(anchor.id)
    }
  }
  const approved = blueprints.approve()
  const entityId = (name: string): string => {
    const entity = approved.entities.find((candidate) => candidate.name === name)
    if (entity === undefined) {
      throw new Error(`测试蓝图缺少实体：${name}`)
    }
    return entity.id
  }
  const ids = {
    hero: entityId('林昼'),
    shadow: entityId('影'),
    city: entityId('无光之城'),
    key: entityId('青铜钥匙')
  }

  const chapters = new ChapterRepository(projectSqlite)
  chapters.materializeFromPlan()
  const chapterIds = chapters.list().map((chapter) => chapter.id)
  const chapterId = chapterIds[1]!
  const created = chapters.createDraft(
    chapterId,
    { content: CHAPTER_CONTENT, summary: '林昼在雨夜听见影说话。' },
    draftMeta
  )

  const consistency = new ConsistencyRepository(projectSqlite)
  const analysis = new ChapterAnalysisService({
    chapters,
    consistency,
    extraction: new ExtractionService({ blueprints }),
    blueprints,
    factOverrides: new FactOverrideRepository(projectSqlite)
  })
  const chapterService = new ChapterService({
    chapters,
    consistency,
    context: new ChapterContextService({ blueprint: blueprints, chapters, consistency })
  })
  const runner = new JobRunner(projectSqlite)
  const usage = new UsageRepository(librarySqlite)
  const provider = new FakeAiProvider()
  const resolvedFeatures: AiRoutingFeature[] = []
  const service = new ChapterAnalysisJobService({
    projectId,
    analysis,
    chapters: chapterService,
    jobs: runner,
    usage,
    resolveAi: async (feature: AiRoutingFeature) => {
      resolvedFeatures.push(feature)
      return { provider, model: 'test-model', providerId: 'provider-1' }
    }
  })

  return {
    dir,
    projectSqlite,
    librarySqlite,
    projectId,
    emptyChapterId: chapterIds[0]!,
    chapterId,
    revisionId: created.revision!.id,
    ids,
    chapters,
    consistency,
    runner,
    usage,
    service,
    provider,
    resolvedFeatures
  }
}

function dispose(fixture: AnalysisJobFixture): void {
  fixture.projectSqlite.close()
  fixture.librarySqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function countRows(sqlite: SqliteDatabase, table: string): number {
  const row = sqlite.prepare<[], { count: number }>(`SELECT COUNT(*) AS count FROM ${table}`).get()
  return row?.count ?? 0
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
  fixture: AnalysisJobFixture,
  id: string,
  status: JobRecord['status']
): Promise<JobRecord> {
  return waitFor(() => {
    const job = fixture.runner.get(id)
    return job?.status === status ? job : null
  }, `任务状态 ${status}`)
}

function rawTarget(fixture: AnalysisJobFixture, jobId: string) {
  return fixture.projectSqlite
    .prepare<[string], { target_type: string | null; target_id: string | null }>(
      'SELECT target_type, target_id FROM jobs WHERE id = ?'
    )
    .get(jobId)
}

function jobCount(fixture: AnalysisJobFixture): number {
  return countRows(fixture.projectSqlite, 'jobs')
}

describe('ChapterAnalysisJobService.startAnalyze', () => {
  it('runs an independent extraction job and returns the revision it analyzed', async () => {
    const fixture = createFixture()
    try {
      fixture.provider.enqueue(makeExtraction(fixture.ids), {
        inputTokens: 80,
        outputTokens: 30
      })
      const job = fixture.service.startAnalyze({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId
      })

      expect(job).toMatchObject({ type: 'extraction', status: 'queued', progress: 0 })
      expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId
      })
      expect(rawTarget(fixture, job.id)).toEqual({
        target_type: 'chapter',
        target_id: fixture.chapterId
      })

      const done = await waitForJob(fixture, job.id, 'done')
      expect(done.progress).toBe(1)
      expect(JSON.parse(done.outputJson ?? 'null')).toEqual({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId
      })

      const analysis = fixture.consistency.getAnalysis(fixture.chapterId)
      expect(analysis).toMatchObject({
        revisionId: fixture.revisionId,
        status: 'ready',
        candidates: { total: 4, pending: 4, accepted: 0, rejected: 0 }
      })

      const usageRows = fixture.usage.list(fixture.projectId)
      expect(usageRows).toHaveLength(1)
      expect(usageRows[0]).toMatchObject({
        projectId: fixture.projectId,
        feature: 'extraction',
        providerId: 'provider-1',
        model: 'test-model',
        inputTokens: 80,
        outputTokens: 30
      })
      expect(fixture.provider.calls[0]?.prompt).toContain(CHAPTER_CONTENT)
      for (const table of ['facts', 'events', 'knowledge', 'foreshadows']) {
        expect(countRows(fixture.projectSqlite, table)).toBe(0)
      }
    } finally {
      dispose(fixture)
    }
  })

  it('defaults to the current draft revision when none is supplied', async () => {
    const fixture = createFixture()
    try {
      fixture.provider.enqueue(makeExtraction(fixture.ids))
      const job = fixture.service.startAnalyze({ chapterId: fixture.chapterId })
      expect(JSON.parse(job.inputJson ?? 'null')).toEqual({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId
      })

      const done = await waitForJob(fixture, job.id, 'done')
      expect(JSON.parse(done.outputJson ?? 'null')).toEqual({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId
      })
      expect(fixture.consistency.getAnalysis(fixture.chapterId)?.status).toBe('ready')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a canon chapter before starting a job', () => {
    const fixture = createFixture()
    try {
      const draft = fixture.chapters.createDraft(
        fixture.emptyChapterId,
        { content: '第一章正文。', summary: '第一章摘要。' },
        draftMeta
      )
      markAnalysisReady(fixture.projectSqlite, fixture.emptyChapterId, draft.revision!.id)
      fixture.chapters.commit(fixture.emptyChapterId, draft.revision!.id)

      const error = (() => {
        try {
          fixture.service.startAnalyze({ chapterId: fixture.emptyChapterId })
        } catch (caught) {
          return caught
        }
        return null
      })()
      expect(error).toBeInstanceOf(AppError)
      expect((error as AppError).code).toBe('INVALID_INPUT')
      expect((error as AppError).message).toBe('已定稿章节不能分析')
      expect(jobCount(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a chapter without a draft revision', () => {
    const fixture = createFixture()
    try {
      expect(() =>
        fixture.service.startAnalyze({ chapterId: fixture.emptyChapterId })
      ).toThrow('版本不存在')
      expect(jobCount(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a revision that is not the current draft', () => {
    const fixture = createFixture()
    try {
      expect(() =>
        fixture.service.startAnalyze({
          chapterId: fixture.chapterId,
          revisionId: 'missing-revision'
        })
      ).toThrow('只能分析当前草稿版本')
      expect(jobCount(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects a missing chapter before starting a job', () => {
    const fixture = createFixture()
    try {
      expect(() => fixture.service.startAnalyze({ chapterId: 'missing' })).toThrow('章节不存在')
      expect(jobCount(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('marks the job and revision as error when extraction fails', async () => {
    const fixture = createFixture()
    try {
      const job = fixture.service.startAnalyze({ chapterId: fixture.chapterId })
      const errored = await waitForJob(fixture, job.id, 'error')
      expect(errored.error).toContain('FakeAiProvider')

      const analysis = fixture.consistency.getAnalysis(fixture.chapterId)
      expect(analysis?.status).toBe('error')
      expect(fixture.usage.list(fixture.projectId)).toEqual([])
      expect(countRows(fixture.projectSqlite, 'fact_candidates')).toBe(0)
    } finally {
      dispose(fixture)
    }
  })
  it('resolves the extraction feature for analysis jobs', async () => {
    const fixture = createFixture()
    try {
      fixture.provider.enqueue(makeExtraction(fixture.ids), { inputTokens: 10, outputTokens: 5 })
      const job = fixture.service.startAnalyze({ chapterId: fixture.chapterId })
      await waitForJob(fixture, job.id, 'done')
      expect(fixture.resolvedFeatures).toEqual(['extraction'])
    } finally {
      dispose(fixture)
    }
  })

})
