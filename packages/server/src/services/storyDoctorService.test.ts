import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  type FactPredicate,
  type ImpactPreviewItem,
  type NarrativeMode,
  type StoryDoctorAiCorrection,
  type StoryDoctorAiResult,
  type StoryDoctorRunDetailView,
  type TruthStatus
} from '@novel-studio/core'
import { afterEach, describe, expect, it } from 'vitest'
import {
  STORY_DOCTOR_PROMPT_VERSION_ID,
  STORY_DOCTOR_SYSTEM
} from '../ai/prompts'
import { FakeAiProvider } from '../ai/providers/fake'
import type { AiGenerationUsage } from '../ai/types'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { ChapterRepository } from '../repositories/chapterRepository'
import { FactOverrideRepository } from '../repositories/factOverrideRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import { StoryDoctorRepository } from '../repositories/storyDoctorRepository'
import { StoryDoctorService } from './storyDoctorService'

const PROJECT_ID = 'project-1'
const HERO_ID = 'entity-hero'
const CITY_ID = 'entity-city'
const KEY_ID = 'entity-key'
const CHAPTER_1 = 'chapter-1'
const CHAPTER_2 = 'chapter-2'
const CHAPTER_3 = 'chapter-3'
const REV_1 = 'rev-chapter-1'
const REV_2 = 'rev-chapter-2'
const BASE_TIME = '2026-01-01T00:00:00.000Z'

interface Fixture {
  dir: string
  sqlite: SqliteDatabase
  doctor: StoryDoctorRepository
  facts: FactOverrideRepository
  service: StoryDoctorService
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
  created_at: string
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

const activeFixtures: Fixture[] = []

afterEach(() => {
  for (const fixture of activeFixtures.splice(0)) {
    fixture.sqlite.close()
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

function insertProject(sqlite: SqliteDatabase): void {
  run(
    sqlite,
    `INSERT INTO project (id, title, ledger_version, created_at, updated_at)
     VALUES (?, '测试项目', 4, ?, ?)`,
    PROJECT_ID,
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

function createFixture(options: FixtureOptions = {}): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-story-doctor-service-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  insertProject(sqlite)
  insertEntity(sqlite, {
    id: HERO_ID,
    type: 'character',
    name: '林昼',
    aliases: ['昼哥', '猎人']
  })
  insertEntity(sqlite, { id: CITY_ID, type: 'location', name: '无光之城' })
  insertEntity(sqlite, { id: KEY_ID, type: 'item', name: '青铜钥匙' })

  const canonChapters = options.canonChapters !== false
  insertChapter(sqlite, {
    id: CHAPTER_1,
    order: 1,
    title: '雨夜',
    status: canonChapters ? 'canon' : 'drafting',
    withCanonRevision: canonChapters
  })
  insertChapter(sqlite, {
    id: CHAPTER_2,
    order: 2,
    title: '无光之城',
    status: canonChapters ? 'canon' : 'drafting',
    withCanonRevision: canonChapters
  })
  insertChapter(sqlite, {
    id: CHAPTER_3,
    order: 3,
    title: '草稿章',
    status: 'drafting',
    withCanonRevision: false
  })

  if (canonChapters) {
    insertSummary(sqlite, {
      id: 'summary-ch1',
      targetId: CHAPTER_1,
      content: '林昼在雨夜觉醒灵视。'
    })
    insertSummary(sqlite, {
      id: 'summary-ch2',
      targetId: CHAPTER_2,
      content: '林昼来到无光之城。'
    })
    insertSummary(sqlite, {
      id: 'summary-ch3',
      targetId: CHAPTER_3,
      content: '草稿章摘要。'
    })
    insertFact(sqlite, {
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
    insertFact(sqlite, {
      id: 'fact-status',
      subjectId: HERO_ID,
      predicate: 'status',
      value: '警觉',
      revealedInChapterId: CHAPTER_1,
      revealedInOrder: 1,
      assertedInChapterId: CHAPTER_1,
      sourceRevisionId: REV_1,
      sourceQuote: '林昼保持警觉。'
    })
    insertFact(sqlite, {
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
    const derived = new ImpactRepository(sqlite).rebuildRuleDependencies()
    if (derived !== 1) {
      throw new Error(`测试夹具应生成 1 条依赖边，实际 ${derived}`)
    }
  }

  const doctor = new StoryDoctorRepository(sqlite)
  const facts = new FactOverrideRepository(sqlite)
  const chapters = new ChapterRepository(sqlite)
  const service = new StoryDoctorService({ projectId: PROJECT_ID, chapters, doctor, facts })
  const fixture: Fixture = { dir, sqlite, doctor, facts, service }
  activeFixtures.push(fixture)
  return fixture
}

function makeSuppress(
  overrides: Partial<StoryDoctorAiCorrection> = {}
): StoryDoctorAiCorrection {
  return {
    action: 'suppress',
    chapterId: CHAPTER_1,
    factId: 'fact-ability',
    reason: '林昼并未觉醒灵视',
    explanation: '作者明确第 1 章不应出现灵视设定',
    confidence: 0.95,
    ...overrides
  }
}

function makeReplace(
  overrides: Partial<StoryDoctorAiCorrection> = {}
): StoryDoctorAiCorrection {
  return {
    action: 'replace',
    chapterId: CHAPTER_1,
    factId: 'fact-status',
    patch: { value: '疲惫' },
    reason: '林昼此时应已疲惫',
    explanation: '按作者设定调整第 1 章的状态事实',
    confidence: 0.85,
    ...overrides
  }
}

function makeAssert(
  overrides: Partial<StoryDoctorAiCorrection> = {}
): StoryDoctorAiCorrection {
  return {
    action: 'assert',
    chapterId: CHAPTER_1,
    assertion: {
      subjectId: HERO_ID,
      predicate: 'located_at',
      objectId: CITY_ID,
      value: null,
      validFromTick: null,
      validToTick: null,
      timePrecision: 'unknown',
      truthStatus: 'true',
      narrativeMode: 'reality'
    },
    reason: '补充林昼的位置',
    explanation: '按作者设定补充林昼位于无光之城的事实',
    confidence: 0.8,
    ...overrides
  }
}

function readRuns(sqlite: SqliteDatabase): RunRow[] {
  return queryRows<RunRow>(sqlite, 'SELECT * FROM story_doctor_runs ORDER BY rowid')
}

function readProposals(sqlite: SqliteDatabase, runId: string): ProposalRow[] {
  return queryRows<ProposalRow>(
    sqlite,
    'SELECT * FROM fact_corrections WHERE run_id = ? ORDER BY rowid',
    runId
  )
}

function readAllProposals(sqlite: SqliteDatabase): ProposalRow[] {
  return queryRows<ProposalRow>(sqlite, 'SELECT * FROM fact_corrections ORDER BY rowid')
}

function snapshotChapterContent(sqlite: SqliteDatabase): {
  chapters: Record<string, unknown>[]
  revisions: Record<string, unknown>[]
  summaries: Record<string, unknown>[]
} {
  return {
    chapters: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT id, status, canon_revision_id, summary_id FROM chapters ORDER BY rowid'
    ),
    revisions: queryRows<Record<string, unknown>>(
      sqlite,
      `SELECT id, chapter_id, revision_no, content_text, status, word_count, approved_at
       FROM chapter_revisions ORDER BY rowid`
    ),
    summaries: queryRows<Record<string, unknown>>(
      sqlite,
      `SELECT id, scope, target_id, level, content, version, status
       FROM summaries ORDER BY rowid`
    )
  }
}

function snapshotLedger(sqlite: SqliteDatabase): {
  facts: Record<string, unknown>[]
  overrides: Record<string, unknown>[]
  changeSets: Record<string, unknown>[]
  impactItems: Record<string, unknown>[]
  audits: Record<string, unknown>[]
  dependencies: Record<string, unknown>[]
  ledgerVersion: number | null
} {
  return {
    facts: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT id, status, superseded_by_id, updated_at FROM facts ORDER BY rowid'
    ),
    overrides: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM fact_overrides ORDER BY rowid'
    ),
    changeSets: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM change_sets ORDER BY rowid'
    ),
    impactItems: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM impact_items ORDER BY rowid'
    ),
    audits: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM audit_log ORDER BY rowid'
    ),
    dependencies: queryRows<Record<string, unknown>>(
      sqlite,
      'SELECT * FROM fact_dependencies ORDER BY rowid'
    ),
    ledgerVersion:
      queryRow<{ ledger_version: number }>(sqlite, 'SELECT ledger_version FROM project')
        ?.ledger_version ?? null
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

async function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('Expected a rejected promise')
}

function expectAppError(error: unknown, code: string, message: string): AppError {
  expect(error).toBeInstanceOf(AppError)
  const appError = error as AppError
  expect(appError.code).toBe(code)
  expect(appError.message).toBe(message)
  return appError
}

function factStatus(sqlite: SqliteDatabase, factId: string): string | undefined {
  return queryRow<{ status: string }>(sqlite, 'SELECT status FROM facts WHERE id = ?', factId)
    ?.status
}

function persistedImpactPreviewItems(sqlite: SqliteDatabase): ImpactPreviewItem[] {
  const chapterRows = queryRows<{ id: string; order: number; title: string }>(
    sqlite,
    'SELECT id, "order" AS "order", title FROM chapters'
  )
  const chapterById = new Map(chapterRows.map((row) => [row.id, row]))
  const itemRows = queryRows<{
    id: string
    target_id: string
    severity: string
    reason: string
    suggested_fix: string | null
  }>(
    sqlite,
    'SELECT id, target_id, severity, reason, suggested_fix FROM impact_items ORDER BY rowid'
  )
  return itemRows.map((item) => {
    const chapter = chapterById.get(item.target_id)
    if (chapter === undefined) {
      throw new Error(`Missing chapter for impact item ${item.id}`)
    }
    const evidenceRows = queryRows<{
      evidence_type: string
      evidence_id: string | null
      quote: string | null
    }>(
      sqlite,
      `SELECT evidence_type, evidence_id, quote
         FROM impact_evidence WHERE impact_item_id = ? ORDER BY rowid`,
      item.id
    )
    return {
      targetChapterId: chapter.id,
      targetChapterTitle: chapter.title,
      targetChapterOrder: chapter.order,
      severity: item.severity as ImpactPreviewItem['severity'],
      reason: item.reason,
      suggestedFix: item.suggested_fix ?? '',
      evidence: evidenceRows.map((row) => ({
        evidenceType:
          row.evidence_type as ImpactPreviewItem['evidence'][number]['evidenceType'],
        evidenceId: row.evidence_id,
        quote: row.quote
      }))
    }
  })
}

describe('StoryDoctorService.propose', () => {
  it('persists the run and proposals, sends the trimmed context, and leaves canon/ledger untouched', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    const response: StoryDoctorAiResult = {
      interpretation: '  作者希望移除灵视并补充位置  ',
      corrections: [makeSuppress(), makeReplace(), makeAssert()]
    }
    provider.enqueue(response, { inputTokens: 123, outputTokens: 45, cachedTokens: 9 })
    const usages: AiGenerationUsage[] = []
    const chaptersBefore = snapshotChapterContent(fixture.sqlite)
    const ledgerBefore = snapshotLedger(fixture.sqlite)

    const detail = await fixture.service.propose({
      message: '  林昼在第 1 章还不会灵视  ',
      provider,
      model: 'test-model',
      onUsage: (usage) => usages.push(usage)
    })

    expect(usages).toEqual([{ inputTokens: 123, outputTokens: 45, cachedTokens: 9 }])
    expect(provider.calls).toHaveLength(1)
    const request = provider.calls[0]!
    expect(request.model).toBe('test-model')
    expect(request.maxTokens).toBe(3000)
    expect(request.system).toBe(STORY_DOCTOR_SYSTEM)
    expect(request.schema.safeParse(response).success).toBe(true)
    const prompt = request.prompt
    expect(prompt).toContain('## 作者的话\n林昼在第 1 章还不会灵视')
    expect(prompt).not.toContain('  林昼在第 1 章还不会灵视  ')
    expect(prompt).toContain(`## 实体列表\n- ${HERO_ID}｜林昼`)
    expect(prompt).toContain(CITY_ID)
    expect(prompt).toContain(KEY_ID)
    expect(prompt).toContain(`（id：${CHAPTER_1}）：林昼在雨夜觉醒灵视。`)
    expect(prompt).toContain(`（id：${CHAPTER_2}）：林昼来到无光之城。`)
    expect(prompt).toContain('[fact-ability]')
    expect(prompt).toContain('[fact-status]')
    expect(prompt).toContain('[fact-use]')
    expect(prompt).not.toContain(CHAPTER_3)
    expect(prompt).not.toContain('草稿章')
    expect(prompt).not.toContain('第1章《雨夜》正文。')
    expect(prompt).not.toContain('第2章《无光之城》正文。')

    const runs = readRuns(fixture.sqlite)
    expect(runs).toHaveLength(1)
    const stored = runs[0]!
    expect(stored).toMatchObject({
      id: detail.id,
      message: '林昼在第 1 章还不会灵视',
      interpretation: '作者希望移除灵视并补充位置',
      status: 'proposed',
      model: 'test-model',
      prompt_version_id: STORY_DOCTOR_PROMPT_VERSION_ID,
      input_tokens: 123,
      output_tokens: 45,
      resolved_at: null
    })
    expect(new Date(stored.created_at).toISOString()).toBe(stored.created_at)

    const proposals = readProposals(fixture.sqlite, detail.id)
    expect(proposals).toHaveLength(3)
    expect(proposals[0]).toMatchObject({
      chapter_id: CHAPTER_1,
      action: 'suppress',
      fact_id: 'fact-ability',
      reason: '林昼并未觉醒灵视',
      explanation: '作者明确第 1 章不应出现灵视设定',
      confidence: 0.95,
      status: 'proposed',
      override_id: null,
      change_set_id: null,
      resolved_at: null
    })
    expect(JSON.parse(proposals[0]!.payload_json)).toEqual({})
    expect(proposals[1]).toMatchObject({
      chapter_id: CHAPTER_1,
      action: 'replace',
      fact_id: 'fact-status',
      reason: '林昼此时应已疲惫',
      explanation: '按作者设定调整第 1 章的状态事实',
      confidence: 0.85,
      status: 'proposed'
    })
    expect(JSON.parse(proposals[1]!.payload_json)).toEqual({ patch: { value: '疲惫' } })
    expect(proposals[2]).toMatchObject({
      chapter_id: CHAPTER_1,
      action: 'assert',
      fact_id: null,
      reason: '补充林昼的位置',
      explanation: '按作者设定补充林昼位于无光之城的事实',
      confidence: 0.8,
      status: 'proposed'
    })
    expect(JSON.parse(proposals[2]!.payload_json)).toEqual({
      assertion: makeAssert().assertion
    })

    expect(detail).toMatchObject({
      id: stored.id,
      message: '林昼在第 1 章还不会灵视',
      interpretation: '作者希望移除灵视并补充位置',
      status: 'proposed',
      model: 'test-model',
      promptVersionId: STORY_DOCTOR_PROMPT_VERSION_ID,
      inputTokens: 123,
      outputTokens: 45,
      proposalCount: 3,
      resolvedAt: null
    })
    expect(detail.proposals).toHaveLength(3)
    expect(detail.proposals[0]).toMatchObject({
      id: proposals[0]!.id,
      runId: stored.id,
      chapterId: CHAPTER_1,
      chapterTitle: '雨夜',
      chapterOrder: 1,
      action: 'suppress',
      targetFactId: 'fact-ability',
      targetFactLabel: '林昼 拥有能力：灵视',
      patch: null,
      assertion: null,
      status: 'proposed'
    })
    expect(detail.proposals[1]).toMatchObject({
      action: 'replace',
      targetFactId: 'fact-status',
      targetFactLabel: '林昼 身份/状态：警觉',
      patch: { value: '疲惫' },
      assertion: null
    })
    expect(detail.proposals[2]).toMatchObject({
      action: 'assert',
      targetFactId: null,
      targetFactLabel: null,
      patch: null,
      assertion: makeAssert().assertion
    })
    expect(detail.impacts.map((item) => item.targetChapterId)).toEqual([
      CHAPTER_1,
      CHAPTER_2,
      CHAPTER_1
    ])

    expect(snapshotChapterContent(fixture.sqlite)).toEqual(chaptersBefore)
    expect(snapshotLedger(fixture.sqlite)).toEqual(ledgerBefore)
  })

  it('accumulates tokens and forwards each usage across a validation retry', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      { interpretation: '坏输出', corrections: 'not-an-array' },
      { inputTokens: 100, outputTokens: 50, cachedTokens: 10 }
    )
    provider.enqueue(
      { interpretation: '修复后的解读', corrections: [makeAssert()] },
      { inputTokens: 120, outputTokens: 60, cachedTokens: 5 }
    )
    const usages: AiGenerationUsage[] = []

    const detail = await fixture.service.propose({
      message: '补充林昼位置',
      provider,
      model: 'test-model',
      onUsage: (usage) => usages.push(usage)
    })

    expect(provider.calls).toHaveLength(2)
    expect(provider.calls[0]!.prompt).toContain('补充林昼位置')
    expect(provider.calls[1]!.prompt).toContain('上一次输出未通过结构校验')
    expect(usages).toEqual([
      { inputTokens: 100, outputTokens: 50, cachedTokens: 10 },
      { inputTokens: 120, outputTokens: 60, cachedTokens: 5 }
    ])

    const runs = readRuns(fixture.sqlite)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({
      id: detail.id,
      interpretation: '修复后的解读',
      status: 'proposed',
      input_tokens: 220,
      output_tokens: 110
    })
    expect(detail).toMatchObject({ inputTokens: 220, outputTokens: 110, proposalCount: 1 })
    expect(readProposals(fixture.sqlite, detail.id)).toHaveLength(1)
  })

  it('rejects blank and overly long messages before calling AI', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()

    const blankError = await captureRejection(
      fixture.service.propose({ message: '   ', provider, model: 'test-model' })
    )
    expectAppError(blankError, 'INVALID_INPUT', '请描述要修正的内容')

    const longError = await captureRejection(
      fixture.service.propose({
        message: 'a'.repeat(2001),
        provider,
        model: 'test-model'
      })
    )
    expectAppError(longError, 'INVALID_INPUT', '描述不能超过 2000 字')

    expect(provider.calls).toHaveLength(0)
    expect(readRuns(fixture.sqlite)).toHaveLength(0)
  })

  it('rejects proposals when there are no canon chapters', async () => {
    const fixture = createFixture({ canonChapters: false })
    const provider = new FakeAiProvider()

    const assertError = captureError(() => fixture.service.assertProposable())
    expectAppError(assertError, 'INVALID_INPUT', '尚无已定稿章节，无法使用故事医生')

    const proposeError = await captureRejection(
      fixture.service.propose({ message: '修正设定', provider, model: 'test-model' })
    )
    expectAppError(proposeError, 'INVALID_INPUT', '尚无已定稿章节，无法使用故事医生')
    expect(provider.calls).toHaveLength(0)
    expect(readRuns(fixture.sqlite)).toHaveLength(0)
  })

  it('rejects empty corrections with the custom error and persists no run', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      { interpretation: '当前账本无需修正', corrections: [] },
      { inputTokens: 10, outputTokens: 5 }
    )
    const chaptersBefore = snapshotChapterContent(fixture.sqlite)
    const ledgerBefore = snapshotLedger(fixture.sqlite)

    const error = await captureRejection(
      fixture.service.propose({ message: '检查设定', provider, model: 'test-model' })
    )

    expectAppError(
      error,
      'AI_INVALID_OUTPUT',
      '未能从当前账本中定位到需要修正的事实，请补充实体或章节信息后重试'
    )
    expect(provider.calls).toHaveLength(1)
    expect(readRuns(fixture.sqlite)).toHaveLength(0)
    expect(readAllProposals(fixture.sqlite)).toHaveLength(0)
    expect(snapshotChapterContent(fixture.sqlite)).toEqual(chaptersBefore)
    expect(snapshotLedger(fixture.sqlite)).toEqual(ledgerBefore)
  })

  it('wraps invalid chapter, fact, and entity references as generic invalid proposals', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    const chaptersBefore = snapshotChapterContent(fixture.sqlite)
    const ledgerBefore = snapshotLedger(fixture.sqlite)
    const cases: StoryDoctorAiCorrection[] = [
      makeAssert({ chapterId: 'missing-chapter' }),
      makeSuppress({ factId: 'missing-fact' }),
      makeAssert({
        assertion: {
          subjectId: 'missing-entity',
          predicate: 'has_ability',
          truthStatus: 'true',
          narrativeMode: 'reality'
        }
      })
    ]

    for (const correction of cases) {
      provider.enqueue(
        { interpretation: '尝试修正', corrections: [correction] },
        { inputTokens: 12, outputTokens: 6 }
      )
      const error = await captureRejection(
        fixture.service.propose({ message: '修正设定', provider, model: 'test-model' })
      )
      expectAppError(error, 'AI_INVALID_OUTPUT', '故事医生返回的修正提案无效，请重试')
    }

    expect(provider.calls).toHaveLength(3)
    expect(readRuns(fixture.sqlite)).toHaveLength(0)
    expect(readAllProposals(fixture.sqlite)).toHaveLength(0)
    expect(snapshotChapterContent(fixture.sqlite)).toEqual(chaptersBefore)
    expect(snapshotLedger(fixture.sqlite)).toEqual(ledgerBefore)
  })

  it('rejects suppress followed by replace on the same fact and persists nothing', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      {
        interpretation: '移除并替换灵视',
        corrections: [
          makeSuppress(),
          makeReplace({ factId: 'fact-ability', patch: { value: '新灵视' } })
        ]
      },
      { inputTokens: 12, outputTokens: 6 }
    )
    const chaptersBefore = snapshotChapterContent(fixture.sqlite)
    const ledgerBefore = snapshotLedger(fixture.sqlite)

    const error = await captureRejection(
      fixture.service.propose({ message: '修正灵视', provider, model: 'test-model' })
    )

    expectAppError(error, 'AI_INVALID_OUTPUT', '故事医生返回的修正提案无效，请重试')
    expect(provider.calls).toHaveLength(1)
    expect(readRuns(fixture.sqlite)).toHaveLength(0)
    expect(readAllProposals(fixture.sqlite)).toHaveLength(0)
    expect(snapshotChapterContent(fixture.sqlite)).toEqual(chaptersBefore)
    expect(snapshotLedger(fixture.sqlite)).toEqual(ledgerBefore)
  })

  it('rejects duplicate suppress proposals on the same fact and persists nothing', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      {
        interpretation: '重复移除灵视',
        corrections: [makeSuppress(), makeSuppress({ reason: '再次移除灵视' })]
      },
      { inputTokens: 12, outputTokens: 6 }
    )
    const chaptersBefore = snapshotChapterContent(fixture.sqlite)
    const ledgerBefore = snapshotLedger(fixture.sqlite)

    const error = await captureRejection(
      fixture.service.propose({ message: '移除灵视', provider, model: 'test-model' })
    )

    expectAppError(error, 'AI_INVALID_OUTPUT', '故事医生返回的修正提案无效，请重试')
    expect(provider.calls).toHaveLength(1)
    expect(readRuns(fixture.sqlite)).toHaveLength(0)
    expect(readAllProposals(fixture.sqlite)).toHaveLength(0)
    expect(snapshotChapterContent(fixture.sqlite)).toEqual(chaptersBefore)
    expect(snapshotLedger(fixture.sqlite)).toEqual(ledgerBefore)
  })

  it('throws AI_CANCELLED without persisting when aborted after generation', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue(
      { interpretation: '移除灵视', corrections: [makeSuppress()] },
      { inputTokens: 30, outputTokens: 10 }
    )
    const controller = new AbortController()
    const usages: AiGenerationUsage[] = []
    const ledgerBefore = snapshotLedger(fixture.sqlite)

    const error = await captureRejection(
      fixture.service.propose({
        message: '移除灵视',
        provider,
        model: 'test-model',
        signal: controller.signal,
        onUsage: (usage) => {
          usages.push(usage)
          controller.abort()
        }
      })
    )

    expectAppError(error, 'AI_CANCELLED', 'AI 请求已取消')
    expect(provider.calls).toHaveLength(1)
    expect(usages).toEqual([{ inputTokens: 30, outputTokens: 10 }])
    expect(readRuns(fixture.sqlite)).toHaveLength(0)
    expect(readAllProposals(fixture.sqlite)).toHaveLength(0)
    expect(snapshotLedger(fixture.sqlite)).toEqual(ledgerBefore)
  })

  it('throws AI_CANCELLED when the signal is already aborted', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    const controller = new AbortController()
    controller.abort()

    const error = await captureRejection(
      fixture.service.propose({
        message: '移除灵视',
        provider,
        model: 'test-model',
        signal: controller.signal
      })
    )

    expectAppError(error, 'AI_CANCELLED', 'AI 请求已取消')
    expect(provider.calls).toHaveLength(0)
    expect(readRuns(fixture.sqlite)).toHaveLength(0)
  })
})

describe('StoryDoctorService reads', () => {
  it('computes proposed impacts in proposal order and clears them for non-proposed runs', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue({
      interpretation: '移除灵视并调整状态',
      corrections: [makeSuppress(), makeReplace()]
    })

    const detail = await fixture.service.propose({
      message: '移除灵视',
      provider,
      model: 'test-model'
    })

    expect(detail.impacts.map((item) => item.targetChapterId)).toEqual([
      CHAPTER_1,
      CHAPTER_2,
      CHAPTER_1
    ])
    expect(detail.impacts[0]).toMatchObject({
      targetChapterId: CHAPTER_1,
      targetChapterTitle: '雨夜',
      targetChapterOrder: 1,
      severity: 'high',
      reason: '正文与作者修正不一致：正文仍支持「林昼 拥有能力：灵视」，账本已按修正更新。'
    })
    expect(detail.impacts[1]).toMatchObject({
      targetChapterId: CHAPTER_2,
      targetChapterTitle: '无光之城',
      targetChapterOrder: 2,
      severity: 'blocker',
      suggestedFix:
        '修订第2章《无光之城》以消除对该事实的依赖，或驳回该影响项、标为例外。'
    })
    expect(detail.impacts[2]).toMatchObject({
      targetChapterId: CHAPTER_1,
      severity: 'high',
      reason: '正文与作者修正不一致：正文仍支持「林昼 身份/状态：警觉」，账本已按修正更新。'
    })

    const rejected = fixture.service.rejectRun(detail.id)
    expect(rejected.status).toBe('rejected')
    expect(rejected.impacts).toEqual([])
    expect(fixture.service.getRun(detail.id)).toMatchObject({
      status: 'rejected',
      impacts: []
    })

    const missingDetail = captureError(() => fixture.service.getRun('missing-run'))
    expectAppError(missingDetail, 'NOT_FOUND', '提案不存在')
  })

  it('returns no impacts when the sequential preview fails after a later proposal drifts', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    provider.enqueue({
      interpretation: '移除灵视并调整状态',
      corrections: [makeSuppress(), makeReplace()]
    })
    const detail = await fixture.service.propose({
      message: '移除灵视',
      provider,
      model: 'test-model'
    })
    expect(detail.impacts).toHaveLength(3)

    // Drift: the second proposal's target is no longer active, so the
    // sequential preview fails after the first step succeeded in-transaction.
    run(fixture.sqlite, "UPDATE facts SET status = 'retconned' WHERE id = ?", 'fact-status')
    const ledgerBefore = snapshotLedger(fixture.sqlite)

    const view = fixture.service.getRun(detail.id)
    expect(view.status).toBe('proposed')
    expect(view.impacts).toEqual([])
    expect(snapshotLedger(fixture.sqlite)).toEqual(ledgerBefore)
  })

  it('matches sequential apply impacts for order-sensitive batches and persists the same items', async () => {
    const cases: Array<{
      corrections: StoryDoctorAiCorrection[]
      expectedLength: number
      expectBlocker: boolean
    }> = [
      {
        corrections: [
          makeSuppress({
            chapterId: CHAPTER_2,
            factId: 'fact-use',
            reason: '移除使用灵视'
          }),
          makeReplace({
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            patch: { value: '新灵视' },
            reason: '替换灵视'
          })
        ],
        expectedLength: 2,
        expectBlocker: false
      },
      {
        corrections: [
          makeReplace({
            chapterId: CHAPTER_1,
            factId: 'fact-ability',
            patch: { value: '新灵视' },
            reason: '替换灵视'
          }),
          makeSuppress({
            chapterId: CHAPTER_2,
            factId: 'fact-use',
            reason: '移除使用灵视'
          })
        ],
        expectedLength: 3,
        expectBlocker: true
      }
    ]

    for (const [index, testCase] of cases.entries()) {
      const fixture = createFixture()
      const provider = new FakeAiProvider()
      provider.enqueue({
        interpretation: `批次 ${index + 1}`,
        corrections: testCase.corrections
      })
      const detail = await fixture.service.propose({
        message: '修正灵视设定',
        provider,
        model: 'test-model'
      })

      expect(detail.impacts).toHaveLength(testCase.expectedLength)
      if (testCase.expectBlocker) {
        const blockers = detail.impacts.filter((item) => item.severity === 'blocker')
        expect(blockers).toHaveLength(1)
        expect(blockers[0]).toMatchObject({
          targetChapterId: CHAPTER_2,
          severity: 'blocker'
        })
      } else {
        expect(detail.impacts.some((item) => item.severity === 'blocker')).toBe(false)
        expect(detail.impacts.some((item) => item.reason.includes('仍依赖它'))).toBe(false)
        expect(
          detail.impacts.every((item) =>
            item.reason.includes('正文与作者修正不一致')
          )
        ).toBe(true)
      }

      fixture.service.applyRun(detail.id)
      expect(persistedImpactPreviewItems(fixture.sqlite)).toEqual(detail.impacts)
    }
  })

  it('returns deterministic previews with preview-scoped ids for a fact created earlier in the batch', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    const assertUses: StoryDoctorAiCorrection = {
      action: 'assert',
      chapterId: CHAPTER_2,
      assertion: {
        subjectId: HERO_ID,
        predicate: 'uses_ability',
        objectId: null,
        value: '灵视',
        validFromTick: null,
        validToTick: null,
        timePrecision: 'unknown',
        truthStatus: 'true',
        narrativeMode: 'reality'
      },
      reason: '补充使用灵视',
      explanation: '作者要求补充使用灵视事实',
      confidence: 0.9
    }
    provider.enqueue({
      interpretation: '补充使用灵视并移除能力',
      corrections: [
        assertUses,
        makeSuppress({
          chapterId: CHAPTER_1,
          factId: 'fact-ability',
          reason: '移除能力'
        })
      ]
    })

    const detail = await fixture.service.propose({
      message: '补充使用灵视并移除能力',
      provider,
      model: 'test-model'
    })
    const repeated = fixture.service.getRun(detail.id)

    expect(repeated).toEqual(detail)
    expect(JSON.stringify(detail.impacts)).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
    )
    const blocker = detail.impacts.find(
      (item) => item.targetChapterId === CHAPTER_2 && item.severity === 'blocker'
    )
    expect(blocker).toBeDefined()
    const previewGenerated = blocker!.evidence.find(
      (evidence) =>
        evidence.evidenceType === 'fact' &&
        evidence.evidenceId !== null &&
        evidence.evidenceId.startsWith('preview-')
    )
    expect(previewGenerated).toMatchObject({
      evidenceId: 'preview-fact:1',
      quote: '作者修正：补充使用灵视'
    })

    fixture.service.applyRun(detail.id)
    const persisted = persistedImpactPreviewItems(fixture.sqlite)
    const newFact = queryRow<{ id: string }>(
      fixture.sqlite,
      'SELECT id FROM facts WHERE source_quote = ?',
      '作者修正：补充使用灵视'
    )
    expect(newFact).toBeDefined()
    const newFactId = newFact!.id
    expect(newFactId).not.toMatch(/^preview-/)
    const normalized = persisted.map((item) => ({
      ...item,
      evidence: item.evidence.map((evidence) => ({
        ...evidence,
        evidenceId:
          evidence.evidenceId === newFactId ? 'preview-fact:1' : evidence.evidenceId
      }))
    }))
    expect(normalized).toEqual(detail.impacts)
  })

  it('returns no preview and rejects apply for a legacy conflicting stored run', () => {
    const fixture = createFixture()
    const runId = fixture.doctor.createRun({
      message: '冲突旧数据',
      interpretation: '移除并替换灵视',
      model: 'test-model',
      promptVersionId: STORY_DOCTOR_PROMPT_VERSION_ID,
      inputTokens: 10,
      outputTokens: 5,
      proposals: [
        {
          chapterId: CHAPTER_1,
          action: 'suppress',
          factId: 'fact-ability',
          patch: null,
          assertion: null,
          reason: '移除灵视',
          explanation: '旧数据',
          confidence: 0.9
        },
        {
          chapterId: CHAPTER_1,
          action: 'replace',
          factId: 'fact-ability',
          patch: { value: '新灵视' },
          assertion: null,
          reason: '替换灵视',
          explanation: '旧数据',
          confidence: 0.9
        }
      ]
    })
    const before = snapshotLedger(fixture.sqlite)

    const view = fixture.service.getRun(runId)
    expect(view.status).toBe('proposed')
    expect(view.impacts).toEqual([])
    expect(snapshotLedger(fixture.sqlite)).toEqual(before)

    const error = captureError(() => fixture.service.applyRun(runId))
    expectAppError(error, 'INVALID_INPUT', '修正提案存在冲突，无法应用')
    expect(snapshotLedger(fixture.sqlite)).toEqual(before)
    expect(readRuns(fixture.sqlite)[0]?.status).toBe('proposed')
  })

  it('lists run summaries newest first', async () => {
    const fixture = createFixture()
    expect(fixture.service.listRuns()).toEqual([])
    const provider = new FakeAiProvider()
    provider.enqueue({
      interpretation: '第一次解读',
      corrections: [makeSuppress()]
    })
    provider.enqueue({
      interpretation: '第二次解读',
      corrections: [makeAssert()]
    })

    const first = await fixture.service.propose({
      message: ' 第一次 ',
      provider,
      model: 'test-model'
    })
    const second = await fixture.service.propose({
      message: '第二次',
      provider,
      model: 'test-model'
    })

    const runs = fixture.service.listRuns()
    expect(runs).toHaveLength(2)
    expect(runs[0]).toMatchObject({
      id: second.id,
      message: '第二次',
      interpretation: '第二次解读',
      status: 'proposed',
      model: 'test-model',
      promptVersionId: STORY_DOCTOR_PROMPT_VERSION_ID,
      proposalCount: 1,
      resolvedAt: null
    })
    expect(runs[1]).toMatchObject({
      id: first.id,
      message: '第一次',
      interpretation: '第一次解读',
      status: 'proposed',
      proposalCount: 1,
      resolvedAt: null
    })
    expect(runs[0]!.createdAt).toEqual(expect.any(String))
  })
})

describe('StoryDoctorService lifecycle', () => {
  it('applies, undoes, and rejects runs while enforcing state errors', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    const chaptersBefore = snapshotChapterContent(fixture.sqlite)

    provider.enqueue({
      interpretation: '移除灵视设定',
      corrections: [makeSuppress()]
    })
    const proposed = await fixture.service.propose({
      message: '移除灵视',
      provider,
      model: 'test-model'
    })
    expect(proposed.impacts).toHaveLength(2)

    const applied = fixture.service.applyRun(proposed.id)
    expect(applied).toMatchObject({
      id: proposed.id,
      status: 'applied',
      impacts: [],
      resolvedAt: expect.any(String)
    })
    expect(applied.proposals).toHaveLength(1)
    expect(applied.proposals[0]).toMatchObject({
      status: 'applied',
      overrideId: expect.any(String),
      changeSetId: expect.any(String),
      resolvedAt: expect.any(String)
    })
    expect(factStatus(fixture.sqlite, 'fact-ability')).toBe('retconned')
    expect(factStatus(fixture.sqlite, 'fact-use')).toBe('active')
    const appliedOverrides = queryRows<{ status: string }>(
      fixture.sqlite,
      'SELECT status FROM fact_overrides ORDER BY rowid'
    )
    expect(appliedOverrides).toEqual([{ status: 'active' }])
    const appliedItems = queryRows<{ status: string }>(
      fixture.sqlite,
      'SELECT status FROM impact_items ORDER BY rowid'
    )
    expect(appliedItems).toEqual([{ status: 'pending' }, { status: 'pending' }])

    const reapplyError = captureError(() => fixture.service.applyRun(proposed.id))
    expectAppError(reapplyError, 'INVALID_INPUT', '只能应用待处理的提案')
    const rejectAppliedError = captureError(() =>
      fixture.service.rejectRun(proposed.id)
    )
    expectAppError(rejectAppliedError, 'INVALID_INPUT', '只能拒绝待处理的提案')

    const undone = fixture.service.undoRun(proposed.id)
    expect(undone).toMatchObject({
      id: proposed.id,
      status: 'undone',
      impacts: [],
      resolvedAt: expect.any(String)
    })
    expect(undone.proposals[0]).toMatchObject({
      status: 'undone',
      overrideId: applied.proposals[0]!.overrideId,
      changeSetId: applied.proposals[0]!.changeSetId
    })
    expect(factStatus(fixture.sqlite, 'fact-ability')).toBe('active')
    expect(factStatus(fixture.sqlite, 'fact-use')).toBe('active')
    expect(
      queryRows<{ status: string }>(
        fixture.sqlite,
        'SELECT status FROM fact_overrides ORDER BY rowid'
      )
    ).toEqual([{ status: 'revoked' }])
    expect(
      queryRows<{ status: string; resolution_reason: string | null }>(
        fixture.sqlite,
        'SELECT status, resolution_reason FROM impact_items ORDER BY rowid'
      )
    ).toEqual([
      { status: 'dismissed', resolution_reason: '故事医生修正已撤销' },
      { status: 'dismissed', resolution_reason: '故事医生修正已撤销' }
    ])
    expect(snapshotChapterContent(fixture.sqlite)).toEqual(chaptersBefore)

    const undoAgainError = captureError(() => fixture.service.undoRun(proposed.id))
    expectAppError(undoAgainError, 'INVALID_INPUT', '只能撤销已应用的提案')
    const applyUndoneError = captureError(() => fixture.service.applyRun(proposed.id))
    expectAppError(applyUndoneError, 'INVALID_INPUT', '只能应用待处理的提案')
    const rejectUndoneError = captureError(() => fixture.service.rejectRun(proposed.id))
    expectAppError(rejectUndoneError, 'INVALID_INPUT', '只能拒绝待处理的提案')

    const ledgerBeforeReject = snapshotLedger(fixture.sqlite)
    provider.enqueue({
      interpretation: '再次移除灵视设定',
      corrections: [makeSuppress()]
    })
    const second = await fixture.service.propose({
      message: '再次移除灵视',
      provider,
      model: 'test-model'
    })
    const rejected = fixture.service.rejectRun(second.id)
    expect(rejected).toMatchObject({
      id: second.id,
      status: 'rejected',
      impacts: [],
      resolvedAt: expect.any(String)
    })
    expect(rejected.proposals[0]).toMatchObject({
      status: 'rejected',
      overrideId: null,
      changeSetId: null,
      resolvedAt: expect.any(String)
    })
    expect(factStatus(fixture.sqlite, 'fact-ability')).toBe('active')
    expect(snapshotLedger(fixture.sqlite)).toEqual(ledgerBeforeReject)
    expect(snapshotChapterContent(fixture.sqlite)).toEqual(chaptersBefore)

    const applyRejectedError = captureError(() => fixture.service.applyRun(second.id))
    expectAppError(applyRejectedError, 'INVALID_INPUT', '只能应用待处理的提案')
    const rejectAgainError = captureError(() => fixture.service.rejectRun(second.id))
    expectAppError(rejectAgainError, 'INVALID_INPUT', '只能拒绝待处理的提案')
    const undoRejectedError = captureError(() => fixture.service.undoRun(second.id))
    expectAppError(undoRejectedError, 'INVALID_INPUT', '只能撤销已应用的提案')

    for (const action of [
      () => fixture.service.applyRun('missing-run'),
      () => fixture.service.rejectRun('missing-run'),
      () => fixture.service.undoRun('missing-run')
    ]) {
      const error = captureError(action)
      expectAppError(error, 'NOT_FOUND', '提案不存在')
    }
  })
})

describe('StoryDoctorService batch', () => {
  async function proposeSuppressAndAssert(
    fixture: Fixture,
    provider: FakeAiProvider
  ): Promise<{
    suppressRun: StoryDoctorRunDetailView
    assertRun: StoryDoctorRunDetailView
  }> {
    provider.enqueue({ interpretation: '移除灵视设定', corrections: [makeSuppress()] })
    const suppressRun = await fixture.service.propose({
      message: '移除灵视',
      provider,
      model: 'test-model'
    })
    provider.enqueue({ interpretation: '补充林昼位置', corrections: [makeAssert()] })
    const assertRun = await fixture.service.propose({
      message: '补充位置',
      provider,
      model: 'test-model'
    })
    return { suppressRun, assertRun }
  }

  it('applies several proposed runs, dedupes run ids, and returns refreshed summaries', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    const { suppressRun, assertRun } = await proposeSuppressAndAssert(fixture, provider)

    const runs = fixture.service.batch({
      runIds: [assertRun.id, suppressRun.id, assertRun.id],
      action: 'apply'
    })
    expect(runs.map((run) => run.id).sort()).toEqual([suppressRun.id, assertRun.id].sort())
    expect(runs.find((run) => run.id === suppressRun.id)).toMatchObject({
      status: 'applied',
      resolvedAt: expect.any(String)
    })
    expect(runs.find((run) => run.id === assertRun.id)).toMatchObject({
      status: 'applied',
      resolvedAt: expect.any(String)
    })
    expect(fixture.service.getRun(suppressRun.id)).toMatchObject({
      status: 'applied',
      impacts: []
    })
    expect(fixture.service.getRun(assertRun.id).status).toBe('applied')

    // Each applied run keeps its normal undo lifecycle.
    expect(fixture.service.undoRun(suppressRun.id).status).toBe('undone')
    expect(fixture.service.getRun(assertRun.id).status).toBe('applied')
  })

  it('validates the selection before writing and rejects empty, missing, and non-proposed runs', async () => {
    const fixture = createFixture()
    const provider = new FakeAiProvider()
    const { suppressRun, assertRun } = await proposeSuppressAndAssert(fixture, provider)

    expectAppError(
      captureError(() => fixture.service.batch({ runIds: [], action: 'reject' })),
      'INVALID_INPUT',
      '请选择要处理的提案'
    )
    expectAppError(
      captureError(() =>
        fixture.service.batch({ runIds: [assertRun.id, 'missing-run'], action: 'reject' })
      ),
      'NOT_FOUND',
      '提案不存在'
    )
    expect(fixture.service.getRun(assertRun.id).status).toBe('proposed')

    expect(fixture.service.applyRun(suppressRun.id).status).toBe('applied')
    expectAppError(
      captureError(() =>
        fixture.service.batch({ runIds: [assertRun.id, suppressRun.id], action: 'reject' })
      ),
      'INVALID_INPUT',
      '只能处理待处理的提案'
    )
    expect(fixture.service.getRun(assertRun.id).status).toBe('proposed')

    const rejected = fixture.service.batch({
      runIds: [assertRun.id, assertRun.id],
      action: 'reject'
    })
    expect(rejected.find((run) => run.id === assertRun.id)).toMatchObject({ status: 'rejected' })
    expect(fixture.service.getRun(assertRun.id).impacts).toEqual([])

    expectAppError(
      captureError(() => fixture.service.batch({ runIds: [suppressRun.id], action: 'apply' })),
      'INVALID_INPUT',
      '只能处理待处理的提案'
    )
  })
})
