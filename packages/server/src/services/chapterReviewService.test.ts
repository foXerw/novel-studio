import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type BlueprintDraft,
  type ChapterContextPreview,
  type ConsistencyExceptionScope,
  type ExtractedFact,
  type L1IssuePayload
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import {
  L1_REVIEW_CONTEXT_BUDGET_TOKENS,
  L1_REVIEW_PROMPT_VERSION_ID,
  L1_REVIEW_RUBRIC
} from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiGenerationUsage,
  AiProvider
} from '../ai/types'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { StyleProfileRepository } from '../repositories/styleProfileRepository'
import { ChapterReviewService } from './chapterReviewService'

const CHAPTER_CONTENT = '雨夜，林昼在钟楼下听见影说话。他握紧青铜钥匙。'
const VALID_QUOTE = '林昼在钟楼下听见影说话'
const OTHER_QUOTE = '他握紧青铜钥匙'
const REPLACED_REASON = '已被新一轮章级审阅替换'

const draftMeta = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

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
      },
      {
        title: '未批准锚点',
        description: '这条 is 尚未批准，不能进入提示词。',
        type: 'state',
        hardness: 'should'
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
            beats: ['雨夜初遇'],
            children: []
          },
          {
            key: 'v1c2',
            level: 'chapter',
            title: '第二章 无光之城',
            summary: '少年跟随影子进入被抹去的城市。',
            beats: ['进入无光之城', '钥匙发光'],
            children: []
          },
          {
            key: 'v1c3',
            level: 'chapter',
            title: '第三章 钟楼',
            summary: '少年在钟楼发现钥匙的秘密。',
            beats: ['抵达钟楼'],
            children: []
          }
        ]
      }
    ]
  }
}

function makeIssue(overrides: Partial<L1IssuePayload> = {}): L1IssuePayload {
  return {
    severity: 'high',
    category: 'pacing',
    title: '开头节奏拖沓',
    description: '前两段信息密度偏低。',
    suggestion: '压缩环境描写，尽快进入冲突。',
    anchorQuote: VALID_QUOTE,
    confidence: 0.8,
    ...overrides
  }
}

function makeProvider(
  issues: L1IssuePayload[],
  usage: Partial<AiGenerationUsage> = {}
): FakeAiProvider {
  const provider = new FakeAiProvider()
  provider.enqueue({ issues }, usage)
  return provider
}

function l1Key(chapterId: string, category: string, basis: string): string {
  return `l1:${chapterId}:${category}:${basis.trim().replace(/\s+/g, ' ').toLowerCase()}`
}

/**
 * Marks a draft revision analysis-ready without calling AI so the Canon commit
 * gate is satisfied. Mirrors the M3 analysis fixtures.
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

interface ReviewFixture {
  dir: string
  projectSqlite: SqliteDatabase
  librarySqlite: SqliteDatabase
  projectId: string
  chapterOneId: string
  chapterId: string
  revisionId: string
  emptyChapterId: string
  ids: { hero: string; shadow: string; city: string; key: string }
  chapters: ChapterRepository
  blueprints: BlueprintRepository
  consistency: ConsistencyRepository
  usage: UsageRepository
  service: ChapterReviewService
}

function createFixture(): ReviewFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-chapter-review-'))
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
  const [chapterOne, chapterTwo, chapterThree] = chapters.list()
  if (chapterOne === undefined || chapterTwo === undefined || chapterThree === undefined) {
    throw new Error('测试蓝图缺少章节')
  }

  // Chapter 1 is canon so the review prompt has an active recent summary.
  const chapterOneDraft = chapters.createDraft(
    chapterOne.id,
    { content: '第一章正文。', summary: '第一章摘要：林昼在雨夜听见影说话。' },
    draftMeta
  )
  markAnalysisReady(projectSqlite, chapterOne.id, chapterOneDraft.revision!.id)
  chapters.commit(chapterOne.id, chapterOneDraft.revision!.id)

  const created = chapters.createDraft(
    chapterTwo.id,
    { content: CHAPTER_CONTENT, summary: '林昼在雨夜听见影说话。' },
    { ...draftMeta, contextJson: JSON.stringify(CONTEXT_PREVIEW) }
  )

  const consistency = new ConsistencyRepository(projectSqlite)
  const usage = new UsageRepository(librarySqlite)
  const service = new ChapterReviewService({
    projectId,
    chapters,
    blueprints,
    consistency,
    usage
  })

  return {
    dir,
    projectSqlite,
    librarySqlite,
    projectId,
    chapterOneId: chapterOne.id,
    chapterId: chapterTwo.id,
    revisionId: created.revision!.id,
    emptyChapterId: chapterThree.id,
    ids,
    chapters,
    blueprints,
    consistency,
    usage,
    service
  }
}

function dispose(fixture: ReviewFixture): void {
  fixture.projectSqlite.close()
  fixture.librarySqlite.close()
  rmSync(fixture.dir, { recursive: true, force: true })
}

function l1RunCount(fixture: ReviewFixture): number {
  const row = fixture.projectSqlite
    .prepare<[], { count: number }>(
      "SELECT COUNT(*) AS count FROM review_runs WHERE layer = 'L1'"
    )
    .get()
  return row?.count ?? 0
}

interface IssueRow {
  id: string
  title: string
  category: string
  status: string
  resolution_reason: string | null
  dedup_key: string | null
  anchor_quote: string | null
}

function issueRows(fixture: ReviewFixture): IssueRow[] {
  return fixture.projectSqlite
    .prepare<[], IssueRow>(
      `SELECT id, title, category, status, resolution_reason, dedup_key, anchor_quote
       FROM review_issues ORDER BY rowid`
    )
    .all()
}

/** Raw M3-style L0 run plus issues, for ordering and dismissal tests. */
function insertL0RunWithIssues(
  fixture: ReviewFixture,
  issues: {
    severity: string
    title: string
    status?: string
    resolutionReason?: string | null
  }[]
): string {
  const runId = newId()
  const now = nowIso()
  fixture.projectSqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO review_runs (id, scope, target_id, revision_id, layer, status, created_at, finished_at)
       VALUES (?, 'chapter', ?, ?, 'L0', 'done', ?, ?)`
    )
    .run(runId, fixture.chapterId, fixture.revisionId, now, now)
  for (const issue of issues) {
    fixture.projectSqlite
      .prepare<[string, string, string, string, string, string | null, string, string]>(
        `INSERT INTO review_issues (
           id, run_id, severity, category, title, status, resolution_reason, created_at, updated_at
         ) VALUES (?, ?, ?, 'consistency', ?, ?, ?, ?, ?)`
      )
      .run(
        newId(),
        runId,
        issue.severity,
        issue.title,
        issue.status ?? 'open',
        issue.resolutionReason ?? null,
        now,
        now
      )
  }
  return runId
}

/** Raw pre-existing L1 run plus one open issue (used by the CAS test). */
function insertL1RunWithIssue(fixture: ReviewFixture, title: string): string {
  const runId = newId()
  const now = nowIso()
  fixture.projectSqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO review_runs (id, scope, target_id, revision_id, layer, status, created_at, finished_at)
       VALUES (?, 'chapter', ?, ?, 'L1', 'done', ?, ?)`
    )
    .run(runId, fixture.chapterId, fixture.revisionId, now, now)
  const issueId = newId()
  fixture.projectSqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO review_issues (
         id, run_id, severity, category, title, status, created_at, updated_at
       ) VALUES (?, ?, 'medium', 'style', ?, 'open', ?, ?)`
    )
    .run(issueId, runId, title, now, now)
  return issueId
}

function insertCandidate(fixture: ReviewFixture): string {
  const now = nowIso()
  const extractionRunId = newId()
  const fact: ExtractedFact = {
    subjectId: fixture.ids.hero,
    predicate: 'has_ability',
    objectId: null,
    value: '听见影子说话',
    validFromTick: null,
    validToTick: null,
    timePrecision: 'unknown',
    narrativeMode: 'reality',
    truthStatus: 'true',
    quote: VALID_QUOTE,
    confidence: 0.9
  }
  fixture.projectSqlite
    .prepare<[string, string, string, string, string, string]>(
      `INSERT INTO extraction_runs (
         id, chapter_id, revision_id, status, stats_json, started_at, finished_at
       ) VALUES (?, ?, ?, 'done', ?, ?, ?)`
    )
    .run(
      extractionRunId,
      fixture.chapterId,
      fixture.revisionId,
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
  const candidateId = newId()
  fixture.projectSqlite
    .prepare<[string, string, string, string, string, number, string, string]>(
      `INSERT INTO fact_candidates (
         id, extraction_run_id, chapter_id, revision_id, kind, payload_json,
         confidence, source_quote, status, created_at
       ) VALUES (?, ?, ?, ?, 'fact', ?, ?, ?, 'pending', ?)`
    )
    .run(
      candidateId,
      extractionRunId,
      fixture.chapterId,
      fixture.revisionId,
      JSON.stringify(fact),
      fact.confidence,
      fact.quote,
      now
    )
  return candidateId
}

/** Inserts one committed fact and its reveal for the L1 prior-state slice tests. */
function insertCommittedFact(
  fixture: ReviewFixture,
  input: { chapterId: string; order: number; value: string }
): void {
  const now = nowIso()
  const factId = newId()
  fixture.projectSqlite
    .prepare<[string, string, string, string, number, string, string, string]>(
      `INSERT INTO facts (
         id, subject_id, predicate, value_json, revealed_in_chapter_id, revealed_in_order,
         asserted_in_chapter_id, narrative_mode, truth_status, confidence, status, created_at,
         updated_at
       ) VALUES (?, ?, 'has_ability', ?, ?, ?, ?, 'reality', 'true', 0.9, 'active', ?, ?)`
    )
    .run(
      factId,
      fixture.ids.hero,
      JSON.stringify(input.value),
      input.chapterId,
      input.order,
      input.chapterId,
      now,
      now
    )
  fixture.projectSqlite
    .prepare<[string, string, string, number, string]>(
      `INSERT INTO fact_reveals (
         id, fact_id, chapter_id, "order", truth_status, narrative_mode, created_at
       ) VALUES (?, ?, ?, ?, 'true', 'reality', ?)`
    )
    .run(newId(), factId, input.chapterId, input.order, now)
}

interface ExceptionRow {
  id: string
  target_type: string
  target_id: string
  reason: string
  scope: string
  created_by: string
  created_at: string
  revoked_at: string | null
}

function exceptionRows(fixture: ReviewFixture): ExceptionRow[] {
  return fixture.projectSqlite
    .prepare<[], ExceptionRow>(
      `SELECT id, target_type, target_id, reason, scope, created_by, created_at, revoked_at
       FROM consistency_exceptions ORDER BY rowid`
    )
    .all()
}

function recordFixtureUsage(
  fixture: ReviewFixture,
  feature: 'generation' | 'review_l1',
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0
): void {
  fixture.usage.record({
    projectId: fixture.projectId,
    feature,
    inputTokens,
    outputTokens,
    cachedTokens
  })
}

function expectAppError(error: unknown, code: string, message: string): void {
  expect(error).toBeInstanceOf(AppError)
  expect((error as AppError).code).toBe(code)
  expect((error as AppError).message).toBe(message)
}

class EditingProvider implements AiProvider {
  constructor(
    private readonly payload: L1IssuePayload[],
    private readonly onGenerate: () => void
  ) {}

  async generateObject<T>(req: AiGenerationRequest<T>): Promise<AiGenerationResult<T>> {
    void req
    this.onGenerate()
    return {
      object: { issues: this.payload } as T,
      usage: { inputTokens: 10, outputTokens: 5 }
    }
  }

  async testConnection(): Promise<void> {
    // Unused in these tests.
  }
}

describe('ChapterReviewService.run', () => {
  it('persists valid L1 issues open with dedup keys and run metadata', async () => {
    const fixture = createFixture()
    try {
      const provider = makeProvider([makeIssue()], {
        inputTokens: 120,
        outputTokens: 30,
        cachedTokens: 9
      })

      const view = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'review-model'
      })

      expect(view.chapterId).toBe(fixture.chapterId)
      expect(view.revisionId).toBe(fixture.revisionId)
      expect(view.runs).toHaveLength(1)
      const run = view.runs[0]!
      expect(run).toMatchObject({
        layer: 'L1',
        status: 'done',
        model: 'review-model',
        promptVersionId: L1_REVIEW_PROMPT_VERSION_ID,
        inputTokens: 120,
        outputTokens: 30
      })
      expect(run.finishedAt).not.toBeNull()

      const rawRun = fixture.projectSqlite
        .prepare<
          [string],
          {
            scope: string
            layer: string
            status: string
            model: string
            prompt_version_id: string
            input_tokens: number
            output_tokens: number
            started_at: string
            finished_at: string | null
            error: string | null
          }
        >(
          `SELECT scope, layer, status, model, prompt_version_id, input_tokens,
                  output_tokens, started_at, finished_at, error
           FROM review_runs WHERE id = ?`
        )
        .get(run.id)
      expect(rawRun).toMatchObject({
        scope: 'chapter',
        layer: 'L1',
        status: 'done',
        model: 'review-model',
        prompt_version_id: L1_REVIEW_PROMPT_VERSION_ID,
        input_tokens: 120,
        output_tokens: 30,
        finished_at: expect.any(String),
        error: null
      })
      expect(Number.isFinite(Date.parse(rawRun!.started_at))).toBe(true)

      expect(view.issues).toHaveLength(1)
      const issue = view.issues[0]!
      expect(issue).toMatchObject({
        runId: run.id,
        layer: 'L1',
        severity: 'high',
        category: 'pacing',
        title: '开头节奏拖沓',
        description: '前两段信息密度偏低。',
        suggestion: '压缩环境描写，尽快进入冲突。',
        anchorQuote: VALID_QUOTE,
        status: 'open',
        dedupKey: l1Key(fixture.chapterId, 'pacing', VALID_QUOTE),
        resolutionReason: null
      })
      expect(Number.isFinite(Date.parse(issue.createdAt))).toBe(true)

      const request = provider.calls[0]!
      expect(request.model).toBe('review-model')
      expect(request.maxTokens).toBe(4000)
      expect(request.system).toContain('章级')
      expect(request.prompt).toContain(CHAPTER_CONTENT)
      expect(request.prompt).toContain('雨夜初遇')
      // Unapproved anchors must never reach the prompt (R8/service contract).
      expect(request.prompt).not.toContain('未批准锚点')
      expect(request.prompt).toContain(L1_REVIEW_RUBRIC)
      expect(request.prompt).toContain('第一章摘要：林昼在雨夜听见影说话。')
      expect(request.prompt).toContain('进入无光之城')
    } finally {
      dispose(fixture)
    }
  })

  it('passes the saved style profile into the L1 review prompt', async () => {
    const fixture = createFixture()
    try {
      const styleProfiles = new StyleProfileRepository(fixture.projectSqlite)
      const saved = styleProfiles.save({
        name: '冷峻克制',
        pov: '第一人称',
        tense: '过去时',
        narrativeDistance: '贴身限制视角',
        tone: '克制',
        sentenceRhythm: '长短句交替',
        vocabulary: '多用动词',
        dialogueStyle: '简短有力',
        bannedPhrases: ['仿佛', '似乎'],
        sampleText: '雨落在铁皮屋顶上，像谁在数着心跳。'
      })
      const service = new ChapterReviewService({
        projectId: fixture.projectId,
        chapters: fixture.chapters,
        blueprints: fixture.blueprints,
        consistency: fixture.consistency,
        usage: fixture.usage,
        styleProfiles
      })
      const provider = makeProvider([])

      await service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'review-model'
      })

      const prompt = provider.calls[0]!.prompt
      expect(prompt).toContain('## 文风档案与禁用表达')
      expect(prompt).toContain(`视角：${saved.pov}`)
      expect(prompt).toContain('禁用表达：仿佛、似乎')
      expect(prompt).toContain(`风格样章：${saved.sampleText}`)
      expect(prompt.indexOf('## 文风档案与禁用表达')).toBeLessThan(
        prompt.indexOf('## 审阅标准')
      )
    } finally {
      dispose(fixture)
    }
  })

  it('omits the style profile section when no repository is provided or no profile is saved', async () => {
    const fixture = createFixture()
    try {
      const provider = makeProvider([])
      await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'review-model'
      })
      expect(provider.calls[0]!.prompt).not.toContain('## 文风档案与禁用表达')

      const styleProfiles = new StyleProfileRepository(fixture.projectSqlite)
      const service = new ChapterReviewService({
        projectId: fixture.projectId,
        chapters: fixture.chapters,
        blueprints: fixture.blueprints,
        consistency: fixture.consistency,
        usage: fixture.usage,
        styleProfiles
      })
      const providerWithoutProfile = makeProvider([])
      await service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: providerWithoutProfile,
        model: 'review-model'
      })
      expect(providerWithoutProfile.calls[0]!.prompt).not.toContain('## 文风档案与禁用表达')
    } finally {
      dispose(fixture)
    }
  })

  it('drops only non-null anchor quotes missing from the content and keeps null quotes', async () => {
    const fixture = createFixture()
    try {
      const provider = makeProvider([
        makeIssue({ title: '无效引文', category: 'style', anchorQuote: '正文中不存在的句子' }),
        makeIssue({ title: '有效引文', category: 'pacing', anchorQuote: OTHER_QUOTE }),
        makeIssue({ title: '整体问题', category: 'knowledge', anchorQuote: null })
      ])

      const view = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'review-model'
      })

      expect(view.issues.map((issue) => issue.title)).toEqual(['有效引文', '整体问题'])
      expect(view.issues[0]?.anchorQuote).toBe(OTHER_QUOTE)
      expect(view.issues[1]?.anchorQuote).toBeNull()
      expect(view.issues[1]?.dedupKey).toBe(l1Key(fixture.chapterId, 'knowledge', '整体问题'))
      expect(issueRows(fixture).map((row) => row.title)).toEqual(['有效引文', '整体问题'])
    } finally {
      dispose(fixture)
    }
  })

  it('normalizes empty or whitespace anchor quotes to null before dedup and persistence', async () => {
    const fixture = createFixture()
    try {
      const provider = makeProvider([
        makeIssue({ title: '问题甲', category: 'style', anchorQuote: '' }),
        makeIssue({ title: '问题乙', category: 'style', anchorQuote: '   ' })
      ])

      const view = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'review-model'
      })

      // Both survive because a null quote dedups on the distinct titles, and
      // the stored quote is null rather than an empty string.
      expect(view.issues.map((issue) => [issue.title, issue.anchorQuote])).toEqual([
        ['问题甲', null],
        ['问题乙', null]
      ])
      expect(view.issues.map((issue) => issue.dedupKey)).toEqual([
        l1Key(fixture.chapterId, 'style', '问题甲'),
        l1Key(fixture.chapterId, 'style', '问题乙')
      ])
      expect(
        issueRows(fixture).map((row) => [row.title, row.anchor_quote])
      ).toEqual([
        ['问题甲', null],
        ['问题乙', null]
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('sums usage across a repair retry and forwards every callback', async () => {
    const fixture = createFixture()
    try {
      const provider = new FakeAiProvider()
      provider.enqueue(
        { issues: [{ ...makeIssue(), severity: 'blocker' }] },
        { inputTokens: 100, outputTokens: 10 }
      )
      provider.enqueue({ issues: [makeIssue()] }, { inputTokens: 50, outputTokens: 20 })

      const usages: AiGenerationUsage[] = []
      const view = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'review-model',
        onUsage: (usage) => usages.push(usage)
      })

      expect(provider.calls).toHaveLength(2)
      expect(provider.calls[1]?.prompt).toContain('上一次输出未通过结构校验')
      expect(usages).toEqual([
        { inputTokens: 100, outputTokens: 10 },
        { inputTokens: 50, outputTokens: 20 }
      ])
      expect(view.runs[0]).toMatchObject({ inputTokens: 150, outputTokens: 30 })
      expect(view.issues).toHaveLength(1)
    } finally {
      dispose(fixture)
    }
  })

  it('records a high L1 issue without blocking a clean Canon commit', async () => {
    const fixture = createFixture()
    try {
      await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([makeIssue({ severity: 'high' })]),
        model: 'review-model'
      })

      markAnalysisReady(fixture.projectSqlite, fixture.chapterId, fixture.revisionId)
      const committed = fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      expect(committed.chapter.status).toBe('canon')
      expect(committed.revision?.id).toBe(fixture.revisionId)
      const view = fixture.service.getView(fixture.chapterId)
      expect(view.issues.some((issue) => issue.layer === 'L1' && issue.status === 'open')).toBe(
        true
      )
    } finally {
      dispose(fixture)
    }
  })

  it('keeps blocking Canon while an L0 blocker is open', async () => {
    const fixture = createFixture()
    try {
      await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([makeIssue({ severity: 'high' })]),
        model: 'review-model'
      })
      insertL0RunWithIssues(fixture, [{ severity: 'blocker', title: 'L0 硬冲突' }])
      markAnalysisReady(fixture.projectSqlite, fixture.chapterId, fixture.revisionId)

      let error: unknown
      try {
        fixture.chapters.commit(fixture.chapterId, fixture.revisionId)
      } catch (caught) {
        error = caught
      }
      expectAppError(error, 'INVALID_INPUT', '本章存在未解决的硬冲突')
      const after = fixture.chapters.get(fixture.chapterId)
      expect(after.chapter.status).not.toBe('canon')
      expect(after.revision?.status).toBe('draft')
    } finally {
      dispose(fixture)
    }
  })

  it('closes prior open L1 issues on re-run and skips previously dismissed keys', async () => {
    const fixture = createFixture()
    try {
      const first = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([
          makeIssue({ title: '重复问题 A', category: 'pacing', anchorQuote: null }),
          makeIssue({ title: '重复问题 B', category: 'style', anchorQuote: null })
        ]),
        model: 'review-model'
      })
      const dismissedIssue = first.issues.find((issue) => issue.title === '重复问题 B')!
      const afterDismiss = fixture.service.dismissIssue(dismissedIssue.id, '接受现状')
      expect(afterDismiss.issues.find((issue) => issue.id === dismissedIssue.id)).toMatchObject({
        status: 'dismissed',
        resolutionReason: '接受现状'
      })

      const second = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([
          makeIssue({ title: '重复问题 A', category: 'pacing', anchorQuote: null }),
          makeIssue({ title: '重复问题 B', category: 'style', anchorQuote: null }),
          makeIssue({ title: '新问题 C', category: 'consistency', anchorQuote: null })
        ]),
        model: 'review-model'
      })

      const rows = issueRows(fixture)
      expect(rows.map((row) => row.title)).toEqual([
        '重复问题 A',
        '重复问题 B',
        '重复问题 A',
        '新问题 C'
      ])
      expect(rows.map((row) => row.status)).toEqual([
        'dismissed',
        'dismissed',
        'open',
        'open'
      ])
      expect(rows[0]?.resolution_reason).toBe(REPLACED_REASON)
      expect(rows[1]?.resolution_reason).toBe('接受现状')
      expect(rows[2]?.dedup_key).toBe(rows[0]?.dedup_key)
      // Nothing about "重复问题 B" was re-created in the second run.
      expect(second.issues.filter((issue) => issue.title === '重复问题 B')).toHaveLength(1)
      expect(second.issues.filter((issue) => issue.title === '重复问题 B')[0]?.status).toBe(
        'dismissed'
      )
      expect(second.runs.filter((run) => run.layer === 'L1')).toHaveLength(2)
    } finally {
      dispose(fixture)
    }
  })

  it('re-reports an issue replaced by a prior run while keeping author dismissals suppressed', async () => {
    const fixture = createFixture()
    try {
      const issues = [
        makeIssue({ title: '问题 A', category: 'pacing', anchorQuote: null }),
        makeIssue({ title: '问题 B', category: 'style', anchorQuote: null })
      ]

      const first = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider(issues),
        model: 'review-model'
      })
      const issueB = first.issues.find((issue) => issue.title === '问题 B')!
      fixture.service.dismissIssue(issueB.id, '接受现状')

      const second = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider(issues),
        model: 'review-model'
      })
      expect(
        second.issues.filter((issue) => issue.title === '问题 A' && issue.status === 'open')
      ).toHaveLength(1)
      // The author dismissal still suppresses B on the second run.
      expect(second.issues.filter((issue) => issue.title === '问题 B')).toHaveLength(1)

      const third = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider(issues),
        model: 'review-model'
      })
      // Run 2's replacement dismissal must not suppress A on the third run.
      expect(
        third.issues.filter((issue) => issue.title === '问题 A' && issue.status === 'open')
      ).toHaveLength(1)
      expect(third.issues.filter((issue) => issue.title === '问题 B')).toHaveLength(1)
      expect(third.issues.filter((issue) => issue.title === '问题 B')[0]?.status).toBe(
        'dismissed'
      )

      const rows = issueRows(fixture)
      expect(rows.map((row) => row.title)).toEqual(['问题 A', '问题 B', '问题 A', '问题 A'])
      expect(rows.map((row) => row.status)).toEqual([
        'dismissed',
        'dismissed',
        'dismissed',
        'open'
      ])
      expect(rows[0]?.resolution_reason).toBe(REPLACED_REASON)
      expect(rows[1]?.resolution_reason).toBe('接受现状')
      expect(rows[2]?.resolution_reason).toBe(REPLACED_REASON)
      expect(rows[3]?.dedup_key).toBe(rows[0]?.dedup_key)
    } finally {
      dispose(fixture)
    }
  })

  it('collapses duplicate dedup keys within one response, keeping the first', async () => {
    const fixture = createFixture()
    try {
      const view = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([
          makeIssue({
            title: '第一个',
            category: 'pacing',
            description: '第一份描述',
            anchorQuote: VALID_QUOTE
          }),
          makeIssue({
            title: '第二个',
            category: 'pacing',
            description: '第二份描述',
            anchorQuote: VALID_QUOTE
          }),
          makeIssue({
            title: '第一个',
            category: 'style',
            description: '第三份描述',
            anchorQuote: null
          })
        ]),
        model: 'review-model'
      })

      expect(view.issues).toHaveLength(2)
      expect(view.issues.map((issue) => issue.category)).toEqual(['pacing', 'style'])
      expect(view.issues[0]?.title).toBe('第一个')
      expect(view.issues[0]?.description).toBe('第一份描述')
      expect(view.issues[1]?.description).toBe('第三份描述')
    } finally {
      dispose(fixture)
    }
  })

  it('fails the run and inserts nothing when the content changes mid-review', async () => {
    const fixture = createFixture()
    try {
      const priorIssueId = insertL1RunWithIssue(fixture, '此前未处理的问题')
      const provider = new EditingProvider([makeIssue()], () => {
        fixture.chapters.updateDraft(
          fixture.chapterId,
          fixture.revisionId,
          '审阅期间修改的正文。'
        )
      })

      const error = await fixture.service
        .run({
          chapterId: fixture.chapterId,
          revisionId: fixture.revisionId,
          provider,
          model: 'review-model'
        })
        .catch((caught: unknown) => caught)

      expectAppError(error, 'INVALID_INPUT', '正文已修改，请重新运行章级审阅')

      const rows = fixture.projectSqlite
        .prepare<[], { status: string; error: string | null; input_tokens: number; output_tokens: number }>(
          "SELECT status, error, input_tokens, output_tokens FROM review_runs WHERE layer = 'L1' ORDER BY rowid DESC LIMIT 1"
        )
        .all()
      expect(rows).toEqual([
        {
          status: 'error',
          error: '正文已修改，请重新运行章级审阅',
          input_tokens: 10,
          output_tokens: 5
        }
      ])

      const issueRowsAfter = issueRows(fixture)
      expect(issueRowsAfter).toHaveLength(1)
      expect(issueRowsAfter[0]).toMatchObject({
        id: priorIssueId,
        status: 'open',
        resolution_reason: null
      })
    } finally {
      dispose(fixture)
    }
  })

  it('marks the run cancelled with its accumulated tokens when the call is cancelled', async () => {
    const fixture = createFixture()
    try {
      const controller = new AbortController()
      controller.abort()

      const error = await fixture.service
        .run({
          chapterId: fixture.chapterId,
          revisionId: fixture.revisionId,
          provider: makeProvider([makeIssue()]),
          model: 'review-model',
          signal: controller.signal
        })
        .catch((caught: unknown) => caught)

      expectAppError(error, 'AI_CANCELLED', 'AI 请求已取消')
      const row = fixture.projectSqlite
        .prepare<[], { status: string; input_tokens: number; output_tokens: number }>(
          "SELECT status, input_tokens, output_tokens FROM review_runs WHERE layer = 'L1'"
        )
        .get()
      expect(row).toEqual({ status: 'cancelled', input_tokens: 0, output_tokens: 0 })
    } finally {
      dispose(fixture)
    }
  })

  it('requires an approved blueprint before starting a run', async () => {
    const fixture = createFixture()
    try {
      fixture.projectSqlite.prepare('DELETE FROM project').run()
      const error = await fixture.service
        .run({
          chapterId: fixture.chapterId,
          revisionId: fixture.revisionId,
          provider: makeProvider([makeIssue()]),
          model: 'review-model'
        })
        .catch((caught: unknown) => caught)

      expectAppError(error, 'BLUEPRINT_NOT_READY', '尚未生成故事蓝图')
      expect(l1RunCount(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterReviewService.getView', () => {
  it('combines runs, ordered issues, candidates, stored context, and usage', async () => {
    const fixture = createFixture()
    try {
      insertL0RunWithIssues(fixture, [
        { severity: 'info', title: 'L0 info' },
        { severity: 'blocker', title: 'L0 blocker' },
        { severity: 'high', title: 'L0 high' },
        {
          severity: 'low',
          title: 'L0 dismissed',
          status: 'dismissed',
          resolutionReason: '已处理'
        }
      ])
      await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([makeIssue({ title: 'L1 high' })]),
        model: 'review-model'
      })
      const candidateId = insertCandidate(fixture)
      recordFixtureUsage(fixture, 'generation', 10, 20, 3)
      recordFixtureUsage(fixture, 'review_l1', 5, 6)
      fixture.usage.record({
        projectId: null,
        feature: 'review_l1',
        inputTokens: 100,
        outputTokens: 100
      })

      const view = fixture.service.getView(fixture.chapterId)
      const explicit = fixture.service.getView(fixture.chapterId, fixture.revisionId)
      expect(explicit).toEqual(view)

      expect(view.chapterId).toBe(fixture.chapterId)
      expect(view.revisionId).toBe(fixture.revisionId)

      expect(view.runs.map((run) => run.layer)).toEqual(['L1', 'L0'])
      expect(view.runs[0]?.promptVersionId).toBe(L1_REVIEW_PROMPT_VERSION_ID)
      expect(view.runs[1]?.promptVersionId).toBeNull()

      expect(view.issues.map((issue) => issue.title)).toEqual([
        'L0 blocker',
        'L0 high',
        'L1 high',
        'L0 info',
        'L0 dismissed'
      ])
      expect(view.issues.find((issue) => issue.title === 'L0 blocker')?.layer).toBe('L0')
      expect(view.issues.find((issue) => issue.title === 'L1 high')?.layer).toBe('L1')
      expect(view.issues.find((issue) => issue.title === 'L0 dismissed')).toMatchObject({
        status: 'dismissed',
        resolutionReason: '已处理'
      })

      expect(view.candidates).toHaveLength(1)
      expect(view.candidates[0]).toMatchObject({
        id: candidateId,
        kind: 'fact',
        status: 'pending',
        confidence: 0.9,
        sourceQuote: VALID_QUOTE
      })

      expect(view.context).toEqual(CONTEXT_PREVIEW)
      expect(view.usage).toEqual({
        inputTokens: 15,
        outputTokens: 26,
        cachedTokens: 3,
        costEstimate: 0,
        byFeature: [
          { feature: 'generation', inputTokens: 10, outputTokens: 20, costEstimate: 0, unpricedCalls: 1 },
          { feature: 'review_l1', inputTokens: 5, outputTokens: 6, costEstimate: 0, unpricedCalls: 1 }
        ]
      })
    } finally {
      dispose(fixture)
    }
  })

  it('returns the empty view when the chapter has no revision', () => {
    const fixture = createFixture()
    try {
      expect(fixture.service.getView(fixture.emptyChapterId)).toEqual({
        chapterId: fixture.emptyChapterId,
        revisionId: null,
        runs: [],
        issues: [],
        candidates: [],
        context: null,
        usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costEstimate: 0, byFeature: [] }
      })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects an explicit non-current revision', () => {
    const fixture = createFixture()
    try {
      const second = fixture.chapters.createDraft(
        fixture.chapterId,
        { content: '第二版正文。', summary: '第二版摘要。' },
        draftMeta
      )
      expect(second.revision?.id).not.toBe(fixture.revisionId)

      let error: unknown
      try {
        fixture.service.getView(fixture.chapterId, fixture.revisionId)
      } catch (caught) {
        error = caught
      }
      expectAppError(error, 'INVALID_INPUT', '只能查看当前版本')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterReviewService revision scoping', () => {
  it('rejects a chapter without any revision before starting a run', async () => {
    const fixture = createFixture()
    try {
      const error = await fixture.service
        .run({
          chapterId: fixture.emptyChapterId,
          revisionId: 'missing-revision',
          provider: makeProvider([makeIssue()]),
          model: 'review-model'
        })
        .catch((caught: unknown) => caught)

      expectAppError(error, 'NOT_FOUND', '版本不存在')
      expect(l1RunCount(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('rejects an explicit non-current revision before starting a run', async () => {
    const fixture = createFixture()
    try {
      fixture.chapters.createDraft(
        fixture.chapterId,
        { content: '第二版正文。', summary: '第二版摘要。' },
        draftMeta
      )

      const error = await fixture.service
        .run({
          chapterId: fixture.chapterId,
          revisionId: fixture.revisionId,
          provider: makeProvider([makeIssue()]),
          model: 'review-model'
        })
        .catch((caught: unknown) => caught)

      expectAppError(error, 'INVALID_INPUT', '只能审阅当前版本')
      expect(l1RunCount(fixture)).toBe(0)
    } finally {
      dispose(fixture)
    }
  })

  it('allows reviewing a committed canon revision', async () => {
    const fixture = createFixture()
    try {
      markAnalysisReady(fixture.projectSqlite, fixture.chapterId, fixture.revisionId)
      fixture.chapters.commit(fixture.chapterId, fixture.revisionId)

      const view = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([makeIssue()]),
        model: 'review-model'
      })

      expect(view.revisionId).toBe(fixture.revisionId)
      expect(view.runs).toHaveLength(1)
      expect(view.runs[0]?.layer).toBe('L1')
      expect(view.issues).toHaveLength(1)
    } finally {
      dispose(fixture)
    }
  })

  it('excludes own-chapter committed facts from the L1 prior-state slice (R15)', async () => {
    const fixture = createFixture()
    try {
      const chapterOrder = fixture.chapters.get(fixture.chapterId).chapter.order
      expect(chapterOrder).toBe(2)
      insertCommittedFact(fixture, {
        chapterId: fixture.chapterOneId,
        order: 1,
        value: '前章已确认事实'
      })
      insertCommittedFact(fixture, {
        chapterId: fixture.chapterId,
        order: chapterOrder,
        value: '本章旧定稿事实'
      })

      const provider = makeProvider([makeIssue()])
      await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'review-model'
      })

      const prompt = provider.calls[0]!.prompt
      // The chapter heading keeps the real chapter order, not order - 1.
      expect(prompt).toContain('第 2 章：第二章 无光之城')
      expect(prompt).toContain('状态切片（第 2 章之前）')
      expect(prompt).toContain('前章已确认事实')
      expect(prompt).not.toContain('本章旧定稿事实')
    } finally {
      dispose(fixture)
    }
  })

  it('labels the chapter-1 prior-state slice with 第 1 章 before an empty slice', async () => {
    const fixture = createFixture()
    try {
      const revisionId = fixture.chapters.get(fixture.chapterOneId).revision!.id
      insertCommittedFact(fixture, {
        chapterId: fixture.chapterOneId,
        order: 1,
        value: '第一章定稿事实'
      })

      const provider = makeProvider([makeIssue({ anchorQuote: null })])
      await fixture.service.run({
        chapterId: fixture.chapterOneId,
        revisionId,
        provider,
        model: 'review-model'
      })

      const prompt = provider.calls[0]!.prompt
      expect(prompt).toContain('第 1 章：第一章 雨夜')
      expect(prompt).toContain('状态切片（第 1 章之前）')
      expect(prompt).not.toContain('第 0 章')
      expect(prompt).not.toContain('第一章定稿事实')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterReviewService.dismissIssue', () => {
  it('dismisses an open L1 issue with a trimmed reason and enforces the rules', async () => {
    const fixture = createFixture()
    try {
      const view = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([makeIssue()]),
        model: 'review-model'
      })
      const issue = view.issues[0]!

      const dismissed = fixture.service.dismissIssue(issue.id, '  接受现状  ')
      expect(dismissed.issues.find((candidate) => candidate.id === issue.id)).toMatchObject({
        status: 'dismissed',
        resolutionReason: '接受现状'
      })

      let nonOpen: unknown
      try {
        fixture.service.dismissIssue(issue.id, '再次驳回')
      } catch (caught) {
        nonOpen = caught
      }
      expectAppError(nonOpen, 'INVALID_INPUT', '只能驳回未处理的问题')

      let emptyReason: unknown
      try {
        fixture.service.dismissIssue('missing-issue', '   ')
      } catch (caught) {
        emptyReason = caught
      }
      expectAppError(emptyReason, 'INVALID_INPUT', '驳回理由不能为空')

      let unknown: unknown
      try {
        fixture.service.dismissIssue('missing-issue', '理由')
      } catch (caught) {
        unknown = caught
      }
      expectAppError(unknown, 'NOT_FOUND', '问题不存在')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects dismissing an L0 blocker with the exception guidance', () => {
    const fixture = createFixture()
    try {
      insertL0RunWithIssues(fixture, [{ severity: 'blocker', title: 'L0 硬冲突' }])
      const issue = fixture.service.getView(fixture.chapterId).issues[0]!

      let error: unknown
      try {
        fixture.service.dismissIssue(issue.id, '想跳过')
      } catch (caught) {
        error = caught
      }
      expectAppError(
        error,
        'INVALID_INPUT',
        'L0 硬冲突不能驳回，请修复或标为例外'
      )
      expect(fixture.service.getView(fixture.chapterId).issues[0]?.status).toBe('open')
    } finally {
      dispose(fixture)
    }
  })

  it('allows dismissing an L0 warning', () => {
    const fixture = createFixture()
    try {
      insertL0RunWithIssues(fixture, [{ severity: 'high', title: 'L0 警告' }])
      const issue = fixture.service.getView(fixture.chapterId).issues[0]!

      const view = fixture.service.dismissIssue(issue.id, '已确认可接受')
      expect(view.issues.find((candidate) => candidate.id === issue.id)).toMatchObject({
        layer: 'L0',
        status: 'dismissed',
        resolutionReason: '已确认可接受'
      })
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterReviewService.addException and revokeException', () => {
  it('marks an open L0 blocker as a scoped exception with a trimmed reason', () => {
    const fixture = createFixture()
    try {
      insertL0RunWithIssues(fixture, [{ severity: 'blocker', title: 'L0 硬冲突' }])
      const issue = fixture.service.getView(fixture.chapterId).issues[0]!

      const view = fixture.service.addException(issue.id, '  尊重旧设定  ', 'chapter')
      const updated = view.issues.find((candidate) => candidate.id === issue.id)!
      expect(updated).toMatchObject({
        layer: 'L0',
        severity: 'blocker',
        status: 'exception',
        resolutionReason: '尊重旧设定',
        exceptionScope: 'chapter'
      })
      expect(updated.exceptionId).toEqual(expect.any(String))

      const rows = exceptionRows(fixture)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        id: updated.exceptionId,
        target_type: 'issue',
        target_id: issue.id,
        reason: '尊重旧设定',
        scope: 'chapter',
        created_by: 'user',
        revoked_at: null
      })
      expect(Number.isFinite(Date.parse(rows[0]!.created_at))).toBe(true)
      expect(fixture.consistency.listActiveExceptionsForChapter(fixture.chapterId)).toEqual([
        { id: updated.exceptionId, reason: '尊重旧设定', scope: 'chapter' }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('validates the reason, scope, issue existence, and open status', () => {
    const fixture = createFixture()
    try {
      const empty = (() => {
        try {
          fixture.service.addException('missing-issue', '   ', 'chapter')
        } catch (error) {
          return error
        }
      })()
      expectAppError(empty, 'INVALID_INPUT', '例外理由不能为空')

      const badScope = (() => {
        try {
          fixture.service.addException(
            'missing-issue',
            '理由',
            'galaxy' as ConsistencyExceptionScope
          )
        } catch (error) {
          return error
        }
      })()
      expectAppError(badScope, 'INVALID_INPUT', '无效的例外范围')

      const unknown = (() => {
        try {
          fixture.service.addException('missing-issue', '理由', 'book')
        } catch (error) {
          return error
        }
      })()
      expectAppError(unknown, 'NOT_FOUND', '问题不存在')

      insertL0RunWithIssues(fixture, [{ severity: 'blocker', title: 'L0 硬冲突' }])
      const issue = fixture.service.getView(fixture.chapterId).issues[0]!
      fixture.service.addException(issue.id, '作者确认', 'book')

      const nonOpen = (() => {
        try {
          fixture.service.addException(issue.id, '再次声明', 'chapter')
        } catch (error) {
          return error
        }
      })()
      expectAppError(nonOpen, 'INVALID_INPUT', '只能处理未处理的问题')
    } finally {
      dispose(fixture)
    }
  })

  it('rejects marking non-blocker L0 issues and L1 issues as exceptions', async () => {
    const fixture = createFixture()
    try {
      insertL0RunWithIssues(fixture, [{ severity: 'high', title: 'L0 警告' }])
      const warning = fixture.service
        .getView(fixture.chapterId)
        .issues.find((issue) => issue.title === 'L0 警告')!
      const l0Error = (() => {
        try {
          fixture.service.addException(warning.id, '理由', 'chapter')
        } catch (error) {
          return error
        }
      })()
      expectAppError(l0Error, 'INVALID_INPUT', '只有阻断定稿的 L0 硬冲突可以标为例外')

      // Clear the open L0 warning so it cannot confuse the L1 lookup.
      fixture.service.dismissIssue(warning.id, '已确认')
      const view = await fixture.service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([makeIssue({ severity: 'high' })]),
        model: 'review-model'
      })
      const l1Issue = view.issues.find((issue) => issue.layer === 'L1')!
      const l1Error = (() => {
        try {
          fixture.service.addException(l1Issue.id, '理由', 'chapter')
        } catch (error) {
          return error
        }
      })()
      expectAppError(l1Error, 'INVALID_INPUT', '只有阻断定稿的 L0 硬冲突可以标为例外')
      expect(exceptionRows(fixture)).toEqual([])
    } finally {
      dispose(fixture)
    }
  })

  it('revokes an exception, reopens the issue, and rejects repeat or unknown revokes', () => {
    const fixture = createFixture()
    try {
      insertL0RunWithIssues(fixture, [{ severity: 'blocker', title: 'L0 硬冲突' }])
      const issue = fixture.service.getView(fixture.chapterId).issues[0]!
      const added = fixture.service.addException(issue.id, '临时例外', 'chapter')
      const exceptionId = added.issues.find((candidate) => candidate.id === issue.id)!
        .exceptionId!

      const revoked = fixture.service.revokeException(exceptionId)
      expect(revoked.issues.find((candidate) => candidate.id === issue.id)).toMatchObject({
        status: 'open',
        resolutionReason: null,
        exceptionId: null,
        exceptionScope: null
      })
      const row = exceptionRows(fixture)[0]!
      expect(row.revoked_at).toEqual(expect.any(String))
      expect(fixture.consistency.listActiveExceptionsForChapter(fixture.chapterId)).toEqual([])

      const repeat = (() => {
        try {
          fixture.service.revokeException(exceptionId)
        } catch (error) {
          return error
        }
      })()
      expectAppError(repeat, 'INVALID_INPUT', '例外已撤销')

      const unknown = (() => {
        try {
          fixture.service.revokeException('missing-exception')
        } catch (error) {
          return error
        }
      })()
      expectAppError(unknown, 'NOT_FOUND', '例外不存在')
    } finally {
      dispose(fixture)
    }
  })
})

describe('ChapterReviewService L1 context budget', () => {
  it('trims optional context to the configured token budget while keeping the chapter body and plan', async () => {
    const fixture = createFixture()
    try {
      const service = new ChapterReviewService({
        projectId: fixture.projectId,
        chapters: fixture.chapters,
        blueprints: fixture.blueprints,
        consistency: fixture.consistency,
        usage: fixture.usage,
        l1ContextBudgetTokens: 1
      })
      const provider = makeProvider([])

      const view = await service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'review-model'
      })

      expect(view.runs[0]).toMatchObject({ status: 'done' })
      const prompt = provider.calls[0]!.prompt
      expect(prompt).toContain(CHAPTER_CONTENT)
      expect(prompt).toContain('第二章 无光之城')
      expect(prompt).toContain('进入无光之城')
      expect(prompt).toContain(L1_REVIEW_RUBRIC)
      expect(prompt).toContain('已省略')
      expect(prompt).not.toContain('第一章摘要：林昼在雨夜听见影说话。')
      expect(prompt).not.toContain('雨夜初遇')
      expect(prompt).not.toContain('未批准锚点')

      const trim = view.runs[0]?.contextTrim
      expect(trim).not.toBeNull()
      expect(trim).toMatchObject({ budgetTokens: 1, trimmed: true })
      expect(trim!.estimatedTokens).toBeGreaterThan(1)
      expect(trim!.droppedItems).toEqual({
        recentSummaries: ['第 1 章《第一章 雨夜》'],
        foreshadows: [],
        claims: [],
        knowledge: [],
        worldFacts: [],
        anchors: ['雨夜初遇']
      })
      const droppedTotal =
        trim!.dropped.recentSummaries +
        trim!.dropped.foreshadows +
        trim!.dropped.claims +
        trim!.dropped.knowledge +
        trim!.dropped.worldFacts +
        trim!.dropped.anchors
      expect(droppedTotal + (trim!.dropped.styleProfile ? 1 : 0)).toBeGreaterThan(0)
      const row = fixture.projectSqlite
        .prepare<[], { context_trim_json: string | null }>(
          "SELECT context_trim_json FROM review_runs WHERE layer = 'L1' ORDER BY rowid DESC LIMIT 1"
        )
        .get()
      expect(JSON.parse(row?.context_trim_json ?? 'null')).toEqual(trim)
    } finally {
      dispose(fixture)
    }
  })

  it('persists an untrimmed context trim summary on the default-budget L1 run', async () => {
    const fixture = createFixture()
    try {
      const service = new ChapterReviewService({
        projectId: fixture.projectId,
        chapters: fixture.chapters,
        blueprints: fixture.blueprints,
        consistency: fixture.consistency,
        usage: fixture.usage
      })
      const provider = makeProvider([])

      const view = await service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider,
        model: 'review-model'
      })

      const trim = view.runs[0]?.contextTrim
      expect(trim).toEqual({
        budgetTokens: L1_REVIEW_CONTEXT_BUDGET_TOKENS,
        estimatedTokens: expect.any(Number),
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
      })
      expect(trim!.estimatedTokens).toBeGreaterThan(0)
      expect(trim!.estimatedTokens).toBeLessThanOrEqual(L1_REVIEW_CONTEXT_BUDGET_TOKENS)
      const row = fixture.projectSqlite
        .prepare<[], { context_trim_json: string | null }>(
          "SELECT context_trim_json FROM review_runs WHERE layer = 'L1' ORDER BY rowid DESC LIMIT 1"
        )
        .get()
      expect(JSON.parse(row?.context_trim_json ?? 'null')).toEqual(trim)

      // Legacy, corrupted, or invalid stored trim summaries read back as null.
      for (const stored of [
        '{broken',
        'null',
        JSON.stringify({ budgetTokens: -1 }),
        JSON.stringify({ ...trim, extra: true }),
        JSON.stringify({
          ...trim,
          droppedItems: { ...trim!.droppedItems, anchors: '雨夜初遇' }
        })
      ]) {
        fixture.projectSqlite
          .prepare<[string]>("UPDATE review_runs SET context_trim_json = ? WHERE layer = 'L1'")
          .run(stored)
        expect(service.getView(fixture.chapterId, fixture.revisionId).runs[0]?.contextTrim).toBeNull()
      }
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
      fixture.projectSqlite
        .prepare("UPDATE review_runs SET context_trim_json = NULL WHERE layer = 'L1'")
        .run()
      expect(service.getView(fixture.chapterId, fixture.revisionId).runs[0]?.contextTrim).toBeNull()
    } finally {
      dispose(fixture)
    }
  })

  it('reads the context budget dynamically from the settings getter on every run', async () => {
    const fixture = createFixture()
    try {
      let budget = L1_REVIEW_CONTEXT_BUDGET_TOKENS
      const service = new ChapterReviewService({
        projectId: fixture.projectId,
        chapters: fixture.chapters,
        blueprints: fixture.blueprints,
        consistency: fixture.consistency,
        usage: fixture.usage,
        getL1ContextBudgetTokens: () => budget
      })

      const first = await service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([]),
        model: 'review-model'
      })
      expect(first.runs[0]?.contextTrim).toMatchObject({
        budgetTokens: L1_REVIEW_CONTEXT_BUDGET_TOKENS,
        trimmed: false
      })

      budget = 1
      const second = await service.run({
        chapterId: fixture.chapterId,
        revisionId: fixture.revisionId,
        provider: makeProvider([]),
        model: 'review-model'
      })
      expect(second.runs[0]?.contextTrim).toMatchObject({ budgetTokens: 1, trimmed: true })
      expect(second.runs[0]?.contextTrim?.estimatedTokens).toBeGreaterThan(1)
    } finally {
      dispose(fixture)
    }
  })
})
