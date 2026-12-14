import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BlueprintDraft, JobRecord } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { FakeAiProvider } from '../ai/providers/fake'
import { UsageRepository, type UsageRow } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { ProjectRegistry } from '../projects/registry'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ChapterAnalysisService } from '../services/chapterAnalysisService'
import { ChapterContextService } from '../services/chapterContext'
import { ChapterJobService } from '../services/chapterJobService'
import { ChapterService } from '../services/chapterService'
import { ExtractionService } from '../services/extractionService'

const FAKE_MODEL = 'fake-model'
const FAKE_PROVIDER_ID = 'fake-provider'

const DRAFT_SUMMARY = '第一章摘要。'
const DRAFT_MARKER = '第一章正文独有标记'
const DRAFT_ENDING = '第一章终。'
const DRAFT_CONTENT = `${'雨落在无光之城的城墙上，少年听见影子低语。'.repeat(12)}${DRAFT_MARKER}。故事在雨声里收束。${DRAFT_ENDING}`

const APPROVED_BLUEPRINT: BlueprintDraft = {
  premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
  storyContract: {
    genre: '奇幻',
    tone: '温暖而神秘',
    themes: ['成长', '身份认同'],
    audience: '青少年与成年奇幻读者',
    endingDirection: '少年接受光影共存，选择守护两个世界'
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
  bibleEntries: [
    {
      entityKey: 'hero',
      kind: 'trait',
      title: '影语者',
      content: '能听见影子低语的人。'
    }
  ],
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
      summary: '少年进入无光之城。',
      beats: [],
      children: [
        {
          key: 'v1c1',
          level: 'chapter',
          title: '第一章 雨夜低语',
          summary: '少年第一次听见影子说话。',
          beats: ['雨夜相遇', '影子开口'],
          children: []
        },
        {
          key: 'v1c2',
          level: 'chapter',
          title: '第二章 无光之城',
          summary: '少年跟随影子进入被抹去的城市。',
          beats: ['踏入城门', '影子开路'],
          children: []
        }
      ]
    }
  ]
}

/**
 * Real file-backed M2 stack: temp workspace, library DB, project DB with
 * v2 migrations, the approved blueprint, chapter repositories/services, a
 * persisted job runner, and a fake AI provider behind the real `resolveAi`
 * injection point. The fake provider is the only substitute for production.
 */
interface M2Flow {
  projectId: string
  chapterService: ChapterService
  chapterJobs: ChapterJobService
  provider: FakeAiProvider
  /** All usage ledger rows (the fixture runs one generation and one extraction call). */
  usageRows(): UsageRow[]
  /** Materialized `chapters` rows, read directly from the project DB. */
  materializedChapterCount(): number
  /** Chapter summary statuses in insertion order. */
  summaryStatuses(chapterId: string): string[]
  /** `project.ledger_version`, bumped by an atomic canon commit. */
  ledgerVersion(): number
  /** `audit_log.action` rows recorded for one chapter. */
  chapterAuditActions(chapterId: string): string[]
  /** Bounded poll until the persisted job reaches a terminal state. */
  waitForJob(jobId: string): Promise<JobRecord>
  dispose(): void
}

/**
 * Polls the persisted job row until it reaches a terminal state. A bounded wait
 * keeps a wedged handler from hanging the suite; there is no fixed settle sleep.
 */
async function waitForJob(
  runner: JobRunner,
  jobId: string,
  timeoutMs = 5000
): Promise<JobRecord> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const job = runner.get(jobId)
    if (job === null) {
      throw new Error(`任务 ${jobId} 不存在`)
    }
    if (job.status !== 'queued' && job.status !== 'running') {
      return job
    }
    if (Date.now() > deadline) {
      throw new Error(`任务 ${jobId} 在 ${timeoutMs}ms 内未结束（当前 ${job.status}）`)
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function createM2Flow(): M2Flow {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m2-flow-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const registry = new ProjectRegistry({ library, workspaceDir })

  try {
    const project = registry.create({
      title: 'M2 首章流程',
      permissionMode: 'director',
      reviewPreset: 'standard'
    })
    registry.open(project.id)
    const active = registry.getActive()
    if (active === null) {
      throw new Error('M2 流程夹具：项目未打开')
    }
    const db = active.db

    // The approved 2-chapter blueprint is the M2 plan; `ChapterService.list`
    // materializes it. The fixture never materializes chapters itself.
    const blueprint = new BlueprintRepository(db)
    const saved = blueprint.saveDraft(APPROVED_BLUEPRINT)
    for (const anchor of saved.anchors) {
      if (anchor.hardness === 'must') {
        blueprint.approveAnchor(anchor.id)
      }
    }
    if (!blueprint.approve().approved) {
      throw new Error('M2 流程夹具：蓝图未批准')
    }

    const chapters = new ChapterRepository(db)
    const consistency = new ConsistencyRepository(db)
    const context = new ChapterContextService({ blueprint, chapters, consistency })
    const chapterService = new ChapterService({ chapters, consistency, context })
    const analysis = new ChapterAnalysisService({
      chapters,
      consistency,
      extraction: new ExtractionService({ blueprints: blueprint }),
      blueprints: blueprint,
      factOverrides: new FactOverrideRepository(db)
    })
    const runner = new JobRunner(db)
    const usage = new UsageRepository(library)

    // The sole fake: a schema-valid draft, then an empty extraction result.
    const provider = new FakeAiProvider()
    provider.enqueue(
      { content: DRAFT_CONTENT, summary: DRAFT_SUMMARY },
      { inputTokens: 120, outputTokens: 80 }
    )
    provider.enqueue(
      {
        facts: [],
        events: [],
        knowledge: [],
        foreshadows: [],
        chapterTime: { label: null, startTick: null, endTick: null }
      },
      { inputTokens: 60, outputTokens: 20 }
    )

    const chapterJobs = new ChapterJobService({
      projectId: active.summary.id,
      chapters: chapterService,
      analysis,
      jobs: runner,
      usage,
      resolveAi: async () => ({
        provider,
        model: FAKE_MODEL,
        providerId: FAKE_PROVIDER_ID
      })
    })

    return {
      projectId: active.summary.id,
      chapterService,
      chapterJobs,
      provider,
      usageRows: () => usage.list(),
      materializedChapterCount: () =>
        db.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM chapters').get()
          ?.count ?? 0,
      summaryStatuses: (chapterId) =>
        db
          .prepare<[string], { status: string }>(
            `SELECT status FROM summaries
             WHERE scope = 'chapter' AND level = 1 AND target_id = ?
             ORDER BY created_at, rowid`
          )
          .all(chapterId)
          .map((row) => row.status),
      ledgerVersion: () =>
        db
          .prepare<[], { ledger_version: number }>(
            'SELECT ledger_version FROM project LIMIT 1'
          )
          .get()?.ledger_version ?? -1,
      chapterAuditActions: (chapterId) =>
        db
          .prepare<[string], { action: string }>(
            `SELECT action FROM audit_log
             WHERE entity_type = 'chapter' AND entity_id = ?
             ORDER BY created_at, rowid`
          )
          .all(chapterId)
          .map((row) => row.action),
      waitForJob: (jobId) => waitForJob(runner, jobId),
      dispose: () => {
        try {
          registry.close()
        } finally {
          try {
            library.close()
          } finally {
            rmSync(root, { recursive: true, force: true })
          }
        }
      }
    }
  } catch (error) {
    try {
      registry.close()
    } finally {
      try {
        library.close()
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    }
    throw error
  }
}

describe('M2 end-to-end flow with a fake provider', () => {
  it('generates and commits chapter 1, then feeds only its canon summary into chapter 2 context', async () => {
    const flow = createM2Flow()
    try {
      // --- Materialize the approved 2-chapter plan -------------------------
      expect(flow.materializedChapterCount()).toBe(0)
      const chapters = flow.chapterService.list()
      expect(chapters).toHaveLength(2)
      expect(chapters.map((chapter) => chapter.title)).toEqual([
        '第一章 雨夜低语',
        '第二章 无光之城'
      ])
      expect(flow.materializedChapterCount()).toBe(2)
      // Re-listing is idempotent: it never duplicates the materialized chapters.
      expect(flow.chapterService.list().map((chapter) => chapter.id)).toEqual(
        chapters.map((chapter) => chapter.id)
      )

      // --- Chapter 2 before chapter 1 is canon: no summary/ending ----------
      const before = flow.chapterService.previewContext(chapters[1]!.id)
      expect(
        before.sections.some((section) => section.id.startsWith('summary:'))
      ).toBe(false)
      expect(before.sections.some((section) => section.id === 'previous-ending')).toBe(false)
      expect(before.sections.some((section) => section.id === 'chapter-plan')).toBe(true)

      // --- Generate chapter 1 ----------------------------------------------
      const job = flow.chapterJobs.startGenerate({ chapterId: chapters[0]!.id })
      expect(job).toMatchObject({ type: 'generation', status: 'queued' })
      const done = await flow.waitForJob(job.id)
      expect(done.status).toBe('done')
      expect(done.error).toBeUndefined()

      const draftView = flow.chapterService.get(chapters[0]!.id)
      expect(draftView.chapter.status).toBe('drafting')
      expect(draftView.revision).toMatchObject({
        status: 'draft',
        source: 'ai',
        model: FAKE_MODEL
      })
      expect(draftView.summary).toBe(DRAFT_SUMMARY)
      // The summary exists, but only as staged `draft` content.
      expect(flow.summaryStatuses(chapters[0]!.id)).toEqual(['draft'])

      // The draft prompt was assembled from the approved plan context; the
      // generation job then analyzed the saved draft with a second call.
      expect(flow.provider.calls).toHaveLength(2)
      expect(draftView.revision?.analysisStatus).toBe('ready')
      const prompt = flow.provider.calls[0]!.prompt
      expect(prompt).toContain('## 本章计划')
      expect(prompt).toContain('## 锚点')
      expect(prompt).not.toContain('## 近章摘要')

      // --- The staged draft must not leak into chapter 2 -------------------
      const staged = flow.chapterService.previewContext(chapters[1]!.id)
      expect(
        staged.sections.some((section) => section.id.startsWith('summary:'))
      ).toBe(false)
      expect(staged.sections.some((section) => section.id === 'previous-ending')).toBe(false)
      const stagedText = JSON.stringify(staged)
      expect(stagedText).not.toContain(DRAFT_SUMMARY)
      expect(stagedText).not.toContain(DRAFT_MARKER)

      // --- Commit chapter 1 atomically -------------------------------------
      expect(flow.ledgerVersion()).toBe(0)
      const committed = flow.chapterService.commit({
        chapterId: chapters[0]!.id,
        revisionId: draftView.revision!.id
      })
      expect(committed.chapter.status).toBe('canon')
      expect(committed.chapter.canonRevisionId).toBe(draftView.revision!.id)
      expect(committed.revision).toMatchObject({
        id: draftView.revision!.id,
        status: 'canon'
      })
      expect(committed.summary).toBe(DRAFT_SUMMARY)
      // The staged summary was promoted, and the ledger/audit moved in the
      // same commit transaction.
      expect(flow.summaryStatuses(chapters[0]!.id)).toEqual(['active'])
      expect(flow.ledgerVersion()).toBe(1)
      expect(flow.chapterAuditActions(chapters[0]!.id)).toEqual(['approve'])

      // --- Chapter 2 now sees only the active summary and canon ending -----
      const after = flow.chapterService.previewContext(chapters[1]!.id)
      const summarySection = after.sections.find(
        (section) => section.id === `summary:${chapters[0]!.id}`
      )
      expect(summarySection).toBeDefined()
      expect(summarySection!.content).toContain(DRAFT_SUMMARY)
      const endingSection = after.sections.find(
        (section) => section.id === 'previous-ending'
      )
      expect(endingSection).toBeDefined()
      expect(endingSection!.content).toContain(DRAFT_MARKER)
      expect(endingSection!.content).toContain(DRAFT_ENDING)

      // --- Usage ledger: project-attributed generation and extraction rows --
      const usageRows = flow.usageRows()
      expect(usageRows).toHaveLength(2)
      expect(usageRows.every((row) => row.projectId === flow.projectId)).toBe(true)
      expect(usageRows).toContainEqual(
        expect.objectContaining({
          projectId: flow.projectId,
          feature: 'generation',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 120,
          outputTokens: 80
        })
      )
      expect(usageRows).toContainEqual(
        expect.objectContaining({
          projectId: flow.projectId,
          feature: 'extraction',
          providerId: FAKE_PROVIDER_ID,
          model: FAKE_MODEL,
          inputTokens: 60,
          outputTokens: 20
        })
      )
    } finally {
      flow.dispose()
    }
  })
})
