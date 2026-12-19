import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type BlueprintDraft,
  type FactPredicate,
  type NarrativeMode,
  type StyleProfileInput,
  type TruthStatus
} from '@novel-studio/core'
import { afterEach, describe, expect, it } from 'vitest'
import { buildChapterPrompt } from '../ai/prompts'
import { estimateTokens } from '../ai/tokens'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { StyleProfileRepository } from '../repositories/styleProfileRepository'
import { ChapterContextService } from './chapterContext'

const draftMeta = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

const longSummary = '第一章的详细摘要，记录雨夜相遇与影子开口的经过。'.repeat(12)
const longEntity = '少年在雨夜守城，能听见影子低语。'.repeat(12)
const longBible = '影子在雨夜可以短暂实体化，钟声停止时力量最强。'.repeat(12)

interface ContextFixtureOptions {
  budgetTokens?: number
  canonSummary?: string
  previousEnding?: string
  draftSummary?: string
  longSummaries?: boolean
  longEntities?: boolean
  longBible?: boolean
  emptySupplemental?: boolean
  blueprintStatus?: 'approved' | 'proposed' | 'missing'
  /** Extra chapter plan items appended after the default three. */
  extraChapters?: number
  /** Saved into the fixture's project style profile before context is built. */
  styleProfile?: StyleProfileInput
}

interface ContextFixture {
  dir: string
  sqlite: SqliteDatabase
  blueprint: BlueprintRepository
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  styleProfiles: StyleProfileRepository
  context: ChapterContextService
  /** Materialized chapter ids in narrative order. */
  chapterIds: string[]
}

const activeFixtures: ContextFixture[] = []

afterEach(() => {
  for (const fixture of activeFixtures.splice(0)) {
    fixture.sqlite.close()
    rmSync(fixture.dir, { recursive: true, force: true })
  }
})

function makeDraft(options: ContextFixtureOptions): BlueprintDraft {
  const supplemental = options.emptySupplemental !== true
  const planChapters: BlueprintDraft['plan'][number]['children'] = [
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
      beats: ['踏入城门', '影子开口'],
      children: []
    },
    {
      key: 'v1c3',
      level: 'chapter',
      title: '第三章 守光会',
      summary: '少年直面守光会的秘密。',
      beats: ['会面', '真相'],
      children: []
    }
  ]
  for (let index = 0; index < (options.extraChapters ?? 0); index += 1) {
    const chapterNumber = 4 + index
    planChapters.push({
      key: `v1c${chapterNumber}`,
      level: 'chapter',
      title: `第${chapterNumber}章 补章`,
      summary: `补充章节 ${chapterNumber}。`,
      beats: [],
      children: []
    })
  }

  return {
    premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
    storyContract: {
      genre: '奇幻',
      tone: '温暖而神秘',
      themes: ['成长', '身份认同'],
      audience: '青少年奇幻读者',
      endingDirection: '少年接受光影共存。'
    },
    entities: supplemental
      ? [
          {
            key: 'boy',
            type: 'character',
            name: '少年',
            aliases: ['守夜人'],
            summary: options.longEntities === true ? longEntity : '在雨夜守城的失忆少年。'
          },
          {
            key: 'shadow',
            type: 'character',
            name: '影子',
            aliases: [],
            summary: '记得被抹去王国的影子。'
          }
        ]
      : [],
    bibleEntries: supplemental
      ? [
          {
            entityKey: 'boy',
            kind: 'trait',
            title: '影子同盟',
            content: options.longBible === true ? longBible : '少年能与自己的影子对话。'
          },
          {
            entityKey: null,
            kind: 'rule',
            title: '雨夜规则',
            content: options.longBible === true ? longBible : '雨夜中影子可以短暂实体化。'
          }
        ]
      : [],
    anchors: [
      {
        title: '雨夜初遇',
        description: '少年第一次听见影子说话',
        type: 'event',
        hardness: 'must'
      },
      {
        title: '钟声停止',
        description: '城里的钟声在雨里停下',
        type: 'event',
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
        children: planChapters
      }
    ]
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

/** Blueprint entity id by its unique display name. */
function entityIdByName(sqlite: SqliteDatabase, name: string): string {
  const row = sqlite
    .prepare<[string], { id: string }>('SELECT id FROM entities WHERE name = ?')
    .get(name)
  if (row === undefined) {
    throw new Error(`测试蓝图缺少实体：${name}`)
  }
  return row.id
}

interface SeedFactOptions {
  chapterId: string
  order: number
  subjectId: string
  predicate: FactPredicate
  objectId?: string | null
  value?: string | null
  validFromTick?: number | null
  validToTick?: number | null
  timePrecision?: 'exact' | 'approx' | 'unknown'
  narrativeMode?: NarrativeMode
  truthStatus?: TruthStatus
  quote?: string | null
  /** Defaults to `active`; `superseded` rows never reach a slice. */
  status?: 'active' | 'superseded'
}

/**
 * Inserts one committed fact plus its matching reveal, mirroring the rows Canon
 * commit writes. The context service only ever reads committed ledger rows.
 */
function seedFact(sqlite: SqliteDatabase, options: SeedFactOptions): string {
  const now = nowIso()
  const id = newId()
  const narrativeMode = options.narrativeMode ?? 'reality'
  const truthStatus = options.truthStatus ?? 'true'
  sqlite
    .prepare(
      `INSERT INTO facts (
         id, subject_id, predicate, object_id, value_json, valid_from_tick,
         valid_to_tick, time_precision, revealed_in_chapter_id, revealed_in_order,
         asserted_in_chapter_id, source_revision_id, source_quote, narrative_mode,
         truth_status, confidence, status, superseded_by_id, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0.9, ?, NULL, ?, ?)`
    )
    .run(
      id,
      options.subjectId,
      options.predicate,
      options.objectId ?? null,
      options.value === null || options.value === undefined
        ? null
        : JSON.stringify(options.value),
      options.validFromTick ?? null,
      options.validToTick ?? null,
      options.timePrecision ?? 'unknown',
      options.chapterId,
      options.order,
      options.chapterId,
      options.quote ?? null,
      narrativeMode,
      truthStatus,
      options.status ?? 'active',
      now,
      now
    )
  sqlite
    .prepare<[string, string, string, number, TruthStatus, NarrativeMode, string]>(
      `INSERT INTO fact_reveals (
         id, fact_id, chapter_id, "order", truth_status, narrative_mode, note,
         source_revision_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?)`
    )
    .run(newId(), id, options.chapterId, options.order, truthStatus, narrativeMode, now)
  return id
}

interface SeedKnowledgeOptions {
  characterId: string
  targetId?: string | null
  propositionText?: string | null
  learnedInChapterId: string
  learnedInOrder: number
  learnedAtTick?: number | null
  status?: 'knows' | 'suspects' | 'false_belief' | 'forgets'
  quote?: string | null
}

/** Inserts one committed character-knowledge row. */
function seedKnowledge(sqlite: SqliteDatabase, options: SeedKnowledgeOptions): string {
  const now = nowIso()
  const id = newId()
  sqlite
    .prepare(
      `INSERT INTO knowledge (
         id, character_id, target_type, target_id, proposition_text, learned_at_tick,
         learned_in_chapter_id, learned_in_order, status, confidence, source_revision_id,
         source_quote, created_at, updated_at
       ) VALUES (?, ?, 'entity', ?, ?, ?, ?, ?, ?, 0.9, NULL, ?, ?, ?)`
    )
    .run(
      id,
      options.characterId,
      options.targetId ?? null,
      options.propositionText ?? null,
      options.learnedAtTick ?? null,
      options.learnedInChapterId,
      options.learnedInOrder,
      options.status ?? 'knows',
      options.quote ?? null,
      now,
      now
    )
  return id
}

interface SeedForeshadowOptions {
  title: string
  description?: string | null
  plantedChapterId: string
  dueByChapterId?: string | null
  status?: 'open' | 'resolved' | 'abandoned'
  importance?: 'low' | 'medium' | 'high'
  relatedEntityIds?: string[]
  quote?: string | null
}

/** Inserts one committed foreshadow row with its plant/due chapter links. */
function seedForeshadow(
  sqlite: SqliteDatabase,
  options: SeedForeshadowOptions
): string {
  const now = nowIso()
  const id = newId()
  sqlite
    .prepare(
      `INSERT INTO foreshadows (
         id, title, description, planted_chapter_id, planted_scene_id,
         planned_payoff_chapter_id, due_by_chapter_id, resolved_chapter_id, status,
         importance, related_entity_ids_json, setup_quote, payoff_quote, created_at,
         updated_at
       ) VALUES (?, ?, ?, ?, NULL, NULL, ?, NULL, ?, ?, ?, ?, NULL, ?, ?)`
    )
    .run(
      id,
      options.title,
      options.description ?? null,
      options.plantedChapterId,
      options.dueByChapterId ?? null,
      options.status ?? 'open',
      options.importance ?? 'medium',
      JSON.stringify(options.relatedEntityIds ?? []),
      options.quote ?? null,
      now,
      now
    )
  return id
}

/** Inserts a pending extraction candidate tied to the canon chapter's run. */
function seedPendingFactCandidate(
  sqlite: SqliteDatabase,
  chapterId: string,
  quote: string,
  value: string
): void {
  const revision = sqlite
    .prepare<[string], { id: string }>(
      "SELECT id FROM chapter_revisions WHERE chapter_id = ? AND status = 'canon'"
    )
    .get(chapterId)
  const run = sqlite
    .prepare<[string], { id: string }>(
      'SELECT id FROM extraction_runs WHERE chapter_id = ? ORDER BY rowid DESC LIMIT 1'
    )
    .get(chapterId)
  if (revision === undefined || run === undefined) {
    throw new Error('测试夹具缺少定稿版本或抽取运行')
  }
  const subject = sqlite
    .prepare<[], { id: string }>('SELECT id FROM entities ORDER BY rowid LIMIT 1')
    .get()
  if (subject === undefined) {
    throw new Error('测试夹具缺少实体')
  }
  const payload = {
    subjectId: subject.id,
    predicate: 'has_ability',
    objectId: null,
    value,
    validFromTick: null,
    validToTick: null,
    timePrecision: 'unknown',
    narrativeMode: 'reality',
    truthStatus: 'true',
    quote,
    confidence: 0.4
  }
  sqlite
    .prepare<[string, string, string, string, string, string, string]>(
      `INSERT INTO fact_candidates (
         id, extraction_run_id, chapter_id, revision_id, kind, payload_json,
         confidence, source_quote, status, created_at, resolved_at
       ) VALUES (?, ?, ?, ?, 'fact', ?, 0.4, ?, 'pending', ?, NULL)`
    )
    .run(
      newId(),
      run.id,
      chapterId,
      revision.id,
      JSON.stringify(payload),
      quote,
      nowIso()
    )
}

interface SeedExceptionOptions {
  chapterId: string
  scope: 'chapter' | 'volume' | 'arc' | 'book'
  reason: string
  revoked?: boolean
}

/**
 * Inserts one L0 blocker issue plus its consistency exception for a chapter's
 * review run, mirroring what `ChapterReviewService.addException` writes.
 */
function seedException(
  sqlite: SqliteDatabase,
  options: SeedExceptionOptions
): { exceptionId: string; issueId: string } {
  const now = nowIso()
  const runId = newId()
  sqlite
    .prepare<[string, string, string, string, string]>(
      `INSERT INTO review_runs (
         id, scope, target_id, revision_id, layer, status, started_at, finished_at, created_at
       ) VALUES (?, 'chapter', ?, NULL, 'L0', 'done', ?, ?, ?)`
    )
    .run(runId, options.chapterId, now, now, now)
  const issueId = newId()
  sqlite
    .prepare<[string, string, string, string]>(
      `INSERT INTO review_issues (
         id, run_id, severity, category, title, status, created_at, updated_at
       ) VALUES (?, ?, 'blocker', 'consistency', 'L0 硬冲突', 'exception', ?, ?)`
    )
    .run(issueId, runId, now, now)
  const exceptionId = newId()
  sqlite
    .prepare<[string, string, string, string, string, string | null]>(
      `INSERT INTO consistency_exceptions (
         id, target_type, target_id, reason, scope, created_by, created_at, revoked_at
       ) VALUES (?, 'issue', ?, ?, ?, 'user', ?, ?)`
    )
    .run(
      exceptionId,
      issueId,
      options.reason,
      options.scope,
      now,
      options.revoked === true ? now : null
    )
  return { exceptionId, issueId }
}

/**
 * Real file-backed project database driven through the real blueprint/chapter
 * repositories. The approved blueprint always carries one must anchor (needed
 * for approval) plus one should anchor, and a three-chapter plan so tests can
 * stage multiple canon summaries.
 */
function createContextFixture(options: ContextFixtureOptions = {}): ContextFixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-context-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  try {
    applyProjectMigrations(sqlite)
    const now = nowIso()
    sqlite
      .prepare<[string, string, string, string]>(
        'INSERT INTO project (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)'
      )
      .run(newId(), '测试项目', now, now)

    const blueprint = new BlueprintRepository(sqlite)
    const chapters = new ChapterRepository(sqlite)
    const consistency = new ConsistencyRepository(sqlite)
    const styleProfiles = new StyleProfileRepository(sqlite)
    let chapterIds: string[] = []

    if (options.blueprintStatus !== 'missing') {
      const view = blueprint.saveDraft(makeDraft(options))
      if (options.blueprintStatus !== 'proposed') {
        for (const anchor of view.anchors) {
          if (anchor.hardness === 'must') {
            blueprint.approveAnchor(anchor.id)
          }
        }
        blueprint.approve()
        chapters.materializeFromPlan()
        chapterIds = chapters.list().map((chapter) => chapter.id)
      }
    }

    // A committed first chapter gives later previews an active summary and a
    // canon ending, exactly like the sequential M2 flow.
    if (chapterIds.length > 0 && options.emptySupplemental !== true) {
      const summary =
        options.canonSummary ?? (options.longSummaries === true ? longSummary : '第一章摘要。')
      const content = `雨落在城墙上。${options.previousEnding ?? '守夜人继续巡逻。'}`
      const draft = chapters.createDraft(chapterIds[0]!, { content, summary }, draftMeta)
      markAnalysisReady(sqlite, chapterIds[0]!, draft.revision!.id)
      chapters.commit(chapterIds[0]!, draft.revision!.id)
    }

    if (chapterIds.length > 1 && options.draftSummary !== undefined) {
      chapters.createDraft(
        chapterIds[1]!,
        { content: '不要注入的草稿正文。', summary: options.draftSummary },
        draftMeta
      )
    }

    if (options.styleProfile !== undefined) {
      styleProfiles.save(options.styleProfile)
    }

    const fixture: ContextFixture = {
      dir,
      sqlite,
      blueprint,
      chapters,
      consistency,
      styleProfiles,
      context: new ChapterContextService({
        blueprint,
        chapters,
        consistency,
        styleProfiles,
        budgetTokens: options.budgetTokens
      }),
      chapterIds
    }
    activeFixtures.push(fixture)
    return fixture
  } catch (error) {
    sqlite.close()
    rmSync(dir, { recursive: true, force: true })
    throw error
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

function countChapters(sqlite: SqliteDatabase): number {
  return (
    sqlite.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM chapters').get()?.count ?? 0
  )
}

describe('estimateTokens', () => {
  it('counts one token per two characters, rounding up', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('雨')).toBe(1)
    expect(estimateTokens('雨夜')).toBe(1)
    expect(estimateTokens('雨夜城')).toBe(2)
  })
})

describe('ChapterContextService.preview', () => {
  it('includes the approved plan, Bible, entities, anchors, canon summaries, and previous ending', () => {
    const fixture = createContextFixture({
      canonSummary: '第一章摘要。',
      previousEnding: '钟声在雨里停了。'
    })
    const chapterOne = fixture.chapterIds[0]!
    const preview = fixture.context.preview(fixture.chapterIds[1]!)

    expect(preview.sections.map((section) => section.id)).toEqual(
      expect.arrayContaining([
        'story',
        'chapter-plan',
        'bible',
        'entities',
        'anchors',
        `summary:${chapterOne}`,
        'previous-ending'
      ])
    )
    expect(preview.sections.find((section) => section.id === 'chapter-plan')?.content).toContain(
      '影子开口'
    )
    expect(preview.sections.find((section) => section.id === `summary:${chapterOne}`)?.content).toContain(
      '第一章摘要。'
    )
    expect(preview.sections.find((section) => section.id === 'previous-ending')?.content).toContain(
      '钟声在雨里停了。'
    )
  })

  it('never leaks draft summaries or draft revisions into context', () => {
    const fixture = createContextFixture({ draftSummary: '不要注入的草稿摘要。' })
    const preview = fixture.context.preview(fixture.chapterIds[1]!)
    const serialized = JSON.stringify(preview)

    expect(serialized).not.toContain('不要注入的草稿摘要。')
    expect(serialized).not.toContain('不要注入的草稿正文。')
    expect(preview.sections.some((section) => section.id === `summary:${fixture.chapterIds[1]}`)).toBe(
      false
    )
  })

  it('drops oldest summaries first, then entities/Bible, and never drops anchors or plan', () => {
    const fixture = createContextFixture({
      budgetTokens: 40,
      longSummaries: true,
      longEntities: true,
      longBible: true
    })
    const preview = fixture.context.preview(fixture.chapterIds[1]!)
    const included = new Set(
      preview.sections.filter((section) => section.included).map((section) => section.id)
    )

    expect(included).toContain('chapter-plan')
    expect(included).toContain('anchors')
    expect(preview.droppedFor[0]).toMatch(/^近章摘要/)
    expect(preview.droppedFor).toContain('实体')
    expect(preview.droppedFor).toContain('Bible 设定')
    expect(preview.droppedFor).toContain('上一章结尾')
    expect(preview.droppedFor.indexOf('实体')).toBeLessThan(
      preview.droppedFor.indexOf('Bible 设定')
    )
    expect(preview.droppedFor.indexOf('Bible 设定')).toBeLessThan(
      preview.droppedFor.indexOf('上一章结尾')
    )
    expect(preview.droppedFor).toContain('预算仍超出')
    // Core sections are never marked as dropped for budget reasons.
    const neverDrop = new Set(['story', 'chapter-plan', 'anchors'])
    expect(preview.sections.every((section) => section.included || !neverDrop.has(section.id))).toBe(
      true
    )
  })

  it('works with no Bible, entities, or summaries', () => {
    const fixture = createContextFixture({ emptySupplemental: true })
    const preview = fixture.context.preview(fixture.chapterIds[0]!)

    expect(
      preview.sections.some((section) => section.id === 'chapter-plan' && section.included)
    ).toBe(true)
    expect(preview.totalEstimatedTokens).toBeGreaterThan(0)
  })

  it('keeps the documented section order, labels, and default budget', () => {
    const fixture = createContextFixture({
      canonSummary: '第一章摘要。',
      previousEnding: '钟声在雨里停了。'
    })
    const preview = fixture.context.preview(fixture.chapterIds[1]!, '节奏快一点')

    expect(preview.sections.map((section) => section.id)).toEqual([
      'story',
      'chapter-plan',
      'bible',
      'entities',
      'anchors',
      `summary:${fixture.chapterIds[0]}`,
      'previous-ending',
      'instruction'
    ])
    expect(preview.sections.map((section) => section.label)).toEqual([
      '故事核心',
      '本章计划',
      'Bible 设定',
      '实体',
      '锚点',
      '近章摘要：第一章 雨夜',
      '上一章结尾',
      '作者指令'
    ])
    expect(preview.budgetTokens).toBe(12000)
    expect(preview.droppedFor).toEqual([])
    for (const section of preview.sections) {
      expect(section.estimatedTokens).toBe(estimateTokens(section.content))
      expect(section.included).toBe(true)
    }
    expect(preview.totalEstimatedTokens).toBe(
      preview.sections.reduce((sum, section) => sum + section.estimatedTokens, 0)
    )
  })

  it('keeps future anchors out of early prompts, then expires them after the inclusive window', () => {
    const { context, blueprint, chapterIds } = createContextFixture()
    const id = blueprint.get()!.anchors[0]!.id
    blueprint.updateAnchor(id, { title: '守卫是内鬼', description: '银匙藏在井底', targetChapterStart: 2, targetChapterEnd: 2 })
    blueprint.saveSeed('必留：主角绝不说谎。\n银匙藏在井底')
    const before = context.preview(chapterIds[0]!, '提前写守卫是内鬼')
    const early = buildChapterPrompt(before)
    expect(early).not.toContain('守卫是内鬼')
    expect(early).not.toContain('银匙藏在井底')
    expect(early).toContain('主角绝不说谎')
    expect(early).toContain('铺垫')
    expect(before.warnings?.join('')).toContain('作者指令')
    expect(buildChapterPrompt(context.preview(chapterIds[1]!))).toContain('守卫是内鬼')
    expect(buildChapterPrompt(context.preview(chapterIds[2]!))).not.toContain('守卫是内鬼')
    expect(() => blueprint.updateAnchor(id, { targetChapterStart: 3 })).toThrow()
    expect(blueprint.get()!.anchors[0]?.targetChapterStart).toBe(2)
  })

  it('hides the disclosed clause when the entity bio omits the character and reporting verb', () => {
    const { context, blueprint, chapterIds } = createContextFixture({ previousEnding: '桥下有一扇门。' })
    blueprint.updateAnchor(blueprint.get()!.anchors[0]!.id, {
      title: '旧桥的秘密', description: '苏唯得知桥下有一扇门。', targetChapterStart: 2
    })
    blueprint.updateEntity(blueprint.get()!.entities[0]!.id, { summary: '桥下有一扇门。' })
    const early = context.preview(chapterIds[0]!, '写出桥下有一扇门的线索')
    expect(JSON.stringify(early)).not.toContain('桥下有一扇门')
    expect(early.warnings?.join('')).toContain('实体')
    expect(buildChapterPrompt(context.preview(chapterIds[1]!))).toContain('桥下有一扇门')
    expect(() => context.previewForRepair(chapterIds[0]!)).toThrow('已停止自动修复')
  })

  it('keeps marked author constraints under pressure without forwarding an unbounded seed', () => {
    const { context, blueprint, chapterIds } = createContextFixture({ budgetTokens: 25 })
    blueprint.saveSeed('雨'.repeat(60000) + '\n必留：铜铃不能响。')
    const preview = context.preview(chapterIds[1]!, '只写对话')
    expect(buildChapterPrompt(preview)).toContain('铜铃不能响')
    expect(buildChapterPrompt(preview)).not.toContain('雨'.repeat(4000))
    expect(preview.warnings?.length).toBeGreaterThan(0)
    expect(preview.droppedFor).toContain('预算仍超出')
  })

  it('orders must anchors before should anchors', () => {
    const fixture = createContextFixture()
    const preview = fixture.context.preview(fixture.chapterIds[1]!)
    const content = preview.sections.find((section) => section.id === 'anchors')?.content ?? ''

    expect(content).toContain('雨夜初遇')
    expect(content).toContain('钟声停止')
    expect(content.indexOf('雨夜初遇')).toBeLessThan(content.indexOf('钟声停止'))
  })

  it('appends a non-empty instruction last and never drops it', () => {
    const fixture = createContextFixture({ budgetTokens: 1 })
    const preview = fixture.context.preview(fixture.chapterIds[1]!, '节奏快一点')
    const instruction = preview.sections[preview.sections.length - 1]

    expect(instruction).toMatchObject({
      id: 'instruction',
      label: '作者指令',
      content: '节奏快一点',
      included: true
    })
    expect(preview.droppedFor).toContain('预算仍超出')

    const withoutInstruction = fixture.context.preview(fixture.chapterIds[1]!, '   ')
    expect(withoutInstruction.sections.some((section) => section.id === 'instruction')).toBe(false)
  })

  it('stops dropping as soon as the included total fits the budget', () => {
    const fixture = createContextFixture({
      longSummaries: true,
      longEntities: true,
      longBible: true,
      previousEnding: '钟声在雨里停了。'
    })
    const chapterId = fixture.chapterIds[1]!
    const full = fixture.context.preview(chapterId)
    const summary = full.sections.find(
      (section) => section.id === `summary:${fixture.chapterIds[0]}`
    )!
    const budgetTokens = full.totalEstimatedTokens - summary.estimatedTokens

    const tightened = new ChapterContextService({
      blueprint: fixture.blueprint,
      chapters: fixture.chapters,
      consistency: fixture.consistency,
      budgetTokens
    })
    const preview = tightened.preview(chapterId)

    expect(preview.droppedFor).toEqual([summary.label])
    expect(preview.sections.find((section) => section.id === summary.id)?.included).toBe(false)
    expect(preview.totalEstimatedTokens).toBe(budgetTokens)
  })

  it('drops the oldest summary before newer summaries', () => {
    const fixture = createContextFixture({ budgetTokens: 40, longSummaries: true })
    const secondChapterId = fixture.chapterIds[1]!
    const secondDraft = fixture.chapters.createDraft(
      secondChapterId,
      { content: '第二章正文。', summary: '第二章的详细摘要。'.repeat(10) },
      draftMeta
    )
    markAnalysisReady(fixture.sqlite, secondChapterId, secondDraft.revision!.id)
    fixture.chapters.commit(secondChapterId, secondDraft.revision!.id)

    const preview = fixture.context.preview(fixture.chapterIds[2]!)

    expect(preview.droppedFor[0]).toMatch(/^近章摘要：第一章/)
    expect(preview.droppedFor[1]).toMatch(/^近章摘要：第二章/)
  })

  it('never includes the target chapter or later canon summaries', () => {
    const fixture = createContextFixture()
    const secondChapterId = fixture.chapterIds[1]!
    const secondDraft = fixture.chapters.createDraft(
      secondChapterId,
      { content: '第二章正文。', summary: '第二章摘要。' },
      draftMeta
    )
    markAnalysisReady(fixture.sqlite, secondChapterId, secondDraft.revision!.id)
    fixture.chapters.commit(secondChapterId, secondDraft.revision!.id)

    const preview = fixture.context.preview(fixture.chapterIds[0]!)

    expect(preview.sections.some((section) => section.id.startsWith('summary:'))).toBe(false)
  })

  it('bounds the summary window before filtering so later canon cannot starve earlier chapters', () => {
    const fixture = createContextFixture({ extraChapters: 2 })
    const [first, second, third, fourth, fifth] = fixture.chapterIds

    // Commit three chapters after the target: a global "latest 3" window would
    // return only these and drop the earlier first chapter.
    for (const chapterId of [third!, fourth!, fifth!]) {
      const draft = fixture.chapters.createDraft(
        chapterId,
        { content: `${chapterId} 正文。`, summary: `${chapterId} 摘要。` },
        draftMeta
      )
      markAnalysisReady(fixture.sqlite, chapterId, draft.revision!.id)
      fixture.chapters.commit(chapterId, draft.revision!.id)
    }

    const preview = fixture.context.preview(second!)
    const summarySections = preview.sections.filter((section) =>
      section.id.startsWith('summary:')
    )
    expect(summarySections.map((section) => section.id)).toEqual([`summary:${first}`])
  })

  it('is read-only and never materializes chapters', () => {
    const fixture = createContextFixture()
    const thirdChapterId = fixture.chapterIds[2]!
    fixture.sqlite.prepare('DELETE FROM chapters WHERE id = ?').run(thirdChapterId)
    const before = countChapters(fixture.sqlite)

    fixture.context.preview(fixture.chapterIds[1]!)

    expect(countChapters(fixture.sqlite)).toBe(before)
    expect(fixture.chapters.list().map((chapter) => chapter.id)).not.toContain(thirdChapterId)
  })

  it('rejects an unknown chapter with NOT_FOUND', () => {
    const fixture = createContextFixture()

    expect(captureAppError(() => fixture.context.preview('missing-chapter')).code).toBe('NOT_FOUND')
  })

  it('rejects a missing or unapproved blueprint with BLUEPRINT_NOT_READY', () => {
    const missing = createContextFixture({ blueprintStatus: 'missing' })
    expect(captureAppError(() => missing.context.preview('chapter-1')).code).toBe(
      'BLUEPRINT_NOT_READY'
    )

    const proposed = createContextFixture({ blueprintStatus: 'proposed' })
    expect(captureAppError(() => proposed.context.preview('chapter-1')).code).toBe(
      'BLUEPRINT_NOT_READY'
    )
  })

  it('rejects a chapter whose plan item is no longer approved', () => {
    const fixture = createContextFixture()
    fixture.sqlite
      .prepare("UPDATE plan_items SET status = 'proposed' WHERE id = ?")
      .run(fixture.chapterIds[1]!)

    expect(
      captureAppError(() => fixture.context.preview(fixture.chapterIds[1]!)).code
    ).toBe('BLUEPRINT_NOT_READY')
  })
})

describe('ChapterContextService state slice', () => {
  it('adds committed chapter-1 world facts to chapter-2 world-state', () => {
    const fixture = createContextFixture()
    const [chapterOne, chapterTwo] = fixture.chapterIds
    const hero = entityIdByName(fixture.sqlite, '少年')
    const shadow = entityIdByName(fixture.sqlite, '影子')
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'has_ability',
      value: '听见影子说话',
      quote: '少年第一次听见影子说话。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'relation',
      objectId: shadow,
      quote: '影子与他结盟。'
    })

    const preview = fixture.context.preview(chapterTwo!)
    const worldState = preview.sections.find((section) => section.id === 'world-state')

    expect(worldState?.label).toBe('世界状态')
    expect(worldState?.content).toContain('少年')
    expect(worldState?.content).toContain('拥有能力')
    expect(worldState?.content).toContain('听见影子说话')
    expect(worldState?.content).toContain('关系')
    expect(worldState?.content).toContain('影子')
    expect(worldState?.content).toContain('少年第一次听见影子说话。')
    expect(worldState?.content).toContain('第1章')
    expect(worldState?.content).toContain('真实')
    expect(worldState?.content).toContain('现实')
  })

  it('orders state sections after anchors and before summaries with Chinese labels', () => {
    const fixture = createContextFixture()
    const [chapterOne, chapterTwo] = fixture.chapterIds
    const hero = entityIdByName(fixture.sqlite, '少年')
    const shadow = entityIdByName(fixture.sqlite, '影子')
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'has_ability',
      value: '听见影子说话',
      quote: '少年第一次听见影子说话。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'knows',
      objectId: shadow,
      truthStatus: 'claim',
      quote: '影子声称王国被抹去。'
    })
    seedKnowledge(fixture.sqlite, {
      characterId: hero,
      targetId: shadow,
      learnedInChapterId: chapterOne!,
      learnedInOrder: 1,
      quote: '他记住了影子的名字。'
    })
    seedForeshadow(fixture.sqlite, {
      title: '青铜钥匙',
      plantedChapterId: chapterOne!,
      dueByChapterId: chapterTwo!,
      quote: '断剑插在雨中。'
    })

    const preview = fixture.context.preview(chapterTwo!, '节奏快一点')

    expect(preview.sections.map((section) => section.id)).toEqual([
      'story',
      'chapter-plan',
      'bible',
      'entities',
      'anchors',
      'world-state',
      'claims',
      'knowledge',
      'foreshadows',
      `summary:${chapterOne}`,
      'previous-ending',
      'instruction'
    ])
    expect(preview.sections.map((section) => section.label)).toEqual([
      '故事核心',
      '本章计划',
      'Bible 设定',
      '实体',
      '锚点',
      '世界状态',
      '声称与信念',
      '角色认知',
      '未回收伏笔',
      '近章摘要：第一章 雨夜',
      '上一章结尾',
      '作者指令'
    ])
    expect(preview.droppedFor).toEqual([])
  })

  it('isolates claims and beliefs from the world-state bucket', () => {
    const fixture = createContextFixture()
    const [chapterOne, chapterTwo] = fixture.chapterIds
    const hero = entityIdByName(fixture.sqlite, '少年')
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'has_ability',
      value: '听见影子说话',
      quote: '世界事实引文。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'located_at',
      value: '无光之城',
      truthStatus: 'claim',
      quote: '声称引文。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'status',
      value: '守夜人',
      truthStatus: 'belief',
      narrativeMode: 'dream',
      quote: '信念引文。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'condition',
      value: '疲惫',
      narrativeMode: 'dream',
      quote: '梦境引文。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'goal',
      value: '寻找王国',
      truthStatus: 'unknown',
      quote: '未知引文。'
    })

    const preview = fixture.context.preview(chapterTwo!)
    const worldState = preview.sections.find((section) => section.id === 'world-state')
    const claims = preview.sections.find((section) => section.id === 'claims')

    expect(worldState?.content).toContain('世界事实引文。')
    expect(worldState?.content).not.toContain('声称引文。')
    expect(worldState?.content).not.toContain('信念引文。')
    // `true` + `dream` belongs to neither bucket.
    expect(worldState?.content).not.toContain('梦境引文。')

    expect(claims?.label).toBe('声称与信念')
    expect(claims?.content).toContain('声称引文。')
    expect(claims?.content).toContain('声称')
    expect(claims?.content).toContain('信念引文。')
    expect(claims?.content).toContain('信念')
    expect(claims?.content).toContain('未知引文。')
    expect(claims?.content).toContain('未知')
    expect(claims?.content).not.toContain('世界事实引文。')
    expect(claims?.content).not.toContain('梦境引文。')
  })

  it('adds character knowledge and open foreshadows, excluding later or resolved rows', () => {
    const fixture = createContextFixture()
    const [chapterOne, chapterTwo, chapterThree] = fixture.chapterIds
    const hero = entityIdByName(fixture.sqlite, '少年')
    const shadow = entityIdByName(fixture.sqlite, '影子')
    seedKnowledge(fixture.sqlite, {
      characterId: hero,
      targetId: shadow,
      learnedInChapterId: chapterOne!,
      learnedInOrder: 1,
      quote: '他记住了影子的名字。'
    })
    seedKnowledge(fixture.sqlite, {
      characterId: hero,
      propositionText: '影子背叛了他。',
      learnedInChapterId: chapterThree!,
      learnedInOrder: 3,
      quote: '后来才知道的秘密。'
    })
    seedForeshadow(fixture.sqlite, {
      title: '青铜钥匙',
      description: '钥匙会开启无光之城。',
      plantedChapterId: chapterOne!,
      dueByChapterId: chapterTwo!,
      importance: 'high',
      relatedEntityIds: [hero, shadow],
      quote: '断剑插在雨中。'
    })
    seedForeshadow(fixture.sqlite, {
      title: '已经回收的伏笔',
      plantedChapterId: chapterOne!,
      status: 'resolved'
    })

    const preview = fixture.context.preview(chapterTwo!)
    const knowledge = preview.sections.find((section) => section.id === 'knowledge')
    const foreshadows = preview.sections.find((section) => section.id === 'foreshadows')

    expect(knowledge?.label).toBe('角色认知')
    expect(knowledge?.content).toContain('少年')
    expect(knowledge?.content).toContain('知道')
    expect(knowledge?.content).toContain('影子')
    expect(knowledge?.content).toContain('他记住了影子的名字。')
    expect(knowledge?.content).toContain('第1章')
    expect(knowledge?.content).not.toContain('后来才知道的秘密。')

    expect(foreshadows?.label).toBe('未回收伏笔')
    expect(foreshadows?.content).toContain('青铜钥匙')
    expect(foreshadows?.content).toContain('钥匙会开启无光之城。')
    expect(foreshadows?.content).toContain('重要')
    expect(foreshadows?.content).toContain('第2章')
    expect(foreshadows?.content).toContain('断剑插在雨中。')
    expect(foreshadows?.content).not.toContain('已经回收的伏笔')
  })

  it('never includes pending candidates or draft text in state sections', () => {
    const fixture = createContextFixture({ draftSummary: '不要注入的草稿摘要。' })
    const [chapterOne, chapterTwo] = fixture.chapterIds
    seedPendingFactCandidate(fixture.sqlite, chapterOne!, '待定候选引文。', '候选能力')

    const preview = fixture.context.preview(chapterTwo!)
    const serialized = JSON.stringify(preview)

    expect(serialized).not.toContain('待定候选引文。')
    expect(serialized).not.toContain('候选能力')
    expect(serialized).not.toContain('不要注入的草稿摘要。')
    expect(preview.sections.some((section) => section.id === 'world-state')).toBe(false)
  })

  it('previews state strictly before the target chapter, excluding its own and later facts', () => {
    const fixture = createContextFixture()
    const [chapterOne, chapterTwo, chapterThree] = fixture.chapterIds
    const hero = entityIdByName(fixture.sqlite, '少年')
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'status',
      value: '踏入城门',
      quote: '前一章揭示的事实。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterTwo!,
      order: 2,
      subjectId: hero,
      predicate: 'status',
      value: '踏入城门',
      quote: '本章旧事实。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterThree!,
      order: 3,
      subjectId: hero,
      predicate: 'status',
      value: '真相大白',
      quote: '更晚章节揭示的事实。'
    })

    const preview = fixture.context.preview(chapterTwo!)
    const worldState = preview.sections.find((section) => section.id === 'world-state')

    expect(worldState?.content).toContain('前一章揭示的事实。')
    expect(worldState?.content).not.toContain('本章旧事实。')
    expect(worldState?.content).not.toContain('更晚章节揭示的事实。')
  })

  it('evaluates world facts at the target chapter story tick', () => {
    const fixture = createContextFixture()
    const [chapterOne, chapterTwo] = fixture.chapterIds
    const hero = entityIdByName(fixture.sqlite, '少年')
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'condition',
      value: '旧伤',
      validFromTick: 5,
      validToTick: 10,
      quote: '开局前有效。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'condition',
      value: '戒备',
      validFromTick: 10,
      validToTick: 20,
      quote: '开局时有效。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'condition',
      value: '伤愈',
      validFromTick: 20,
      validToTick: 30,
      quote: '之后才有效。'
    })
    seedKnowledge(fixture.sqlite, {
      characterId: hero,
      propositionText: '城门的口令。',
      learnedInChapterId: chapterOne!,
      learnedInOrder: 1,
      learnedAtTick: 5,
      quote: '开局前已知。'
    })
    seedKnowledge(fixture.sqlite, {
      characterId: hero,
      propositionText: '守光会的秘密。',
      learnedInChapterId: chapterOne!,
      learnedInOrder: 1,
      learnedAtTick: 20,
      quote: '之后才知道。'
    })

    // No stored story time means no tick bound.
    const unbounded = fixture.context.preview(chapterTwo!)
    const unboundedWorld = unbounded.sections.find((section) => section.id === 'world-state')
    const unboundedKnowledge = unbounded.sections.find((section) => section.id === 'knowledge')
    expect(unboundedWorld?.content).toContain('开局前有效。')
    expect(unboundedWorld?.content).toContain('开局时有效。')
    expect(unboundedWorld?.content).toContain('之后才有效。')
    expect(unboundedKnowledge?.content).toContain('开局前已知。')
    expect(unboundedKnowledge?.content).toContain('之后才知道。')

    fixture.sqlite
      .prepare('UPDATE chapters SET story_time_start_tick = 10, story_time_end_tick = 20 WHERE id = ?')
      .run(chapterTwo!)

    const bounded = fixture.context.preview(chapterTwo!)
    const boundedWorld = bounded.sections.find((section) => section.id === 'world-state')
    const boundedKnowledge = bounded.sections.find((section) => section.id === 'knowledge')
    expect(boundedWorld?.content).toContain('开局时有效。')
    expect(boundedWorld?.content).not.toContain('开局前有效。')
    expect(boundedWorld?.content).not.toContain('之后才有效。')
    expect(boundedKnowledge?.content).toContain('开局前已知。')
    expect(boundedKnowledge?.content).not.toContain('之后才知道。')
  })

  it('drops claims before world-state and never drops knowledge or foreshadows', () => {
    const fixture = createContextFixture()
    const [chapterOne, chapterTwo] = fixture.chapterIds
    const hero = entityIdByName(fixture.sqlite, '少年')
    const shadow = entityIdByName(fixture.sqlite, '影子')
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'has_ability',
      value: '听见影子说话',
      quote: '世界事实。'.repeat(40)
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'knows',
      objectId: shadow,
      truthStatus: 'claim',
      quote: '声称内容。'.repeat(40)
    })
    seedKnowledge(fixture.sqlite, {
      characterId: hero,
      targetId: shadow,
      learnedInChapterId: chapterOne!,
      learnedInOrder: 1,
      quote: '认知引文。'
    })
    seedForeshadow(fixture.sqlite, {
      title: '青铜钥匙',
      plantedChapterId: chapterOne!,
      dueByChapterId: chapterTwo!,
      quote: '伏笔引文。'
    })

    const full = fixture.context.preview(chapterTwo!)
    const summary = full.sections.find((section) => section.id.startsWith('summary:'))!
    const entities = full.sections.find((section) => section.id === 'entities')!
    const bible = full.sections.find((section) => section.id === 'bible')!
    const previousEnding = full.sections.find((section) => section.id === 'previous-ending')!
    const claims = full.sections.find((section) => section.id === 'claims')!
    const budget =
      full.totalEstimatedTokens -
      summary.estimatedTokens -
      entities.estimatedTokens -
      bible.estimatedTokens -
      previousEnding.estimatedTokens -
      claims.estimatedTokens

    const tightened = new ChapterContextService({
      blueprint: fixture.blueprint,
      chapters: fixture.chapters,
      consistency: fixture.consistency,
      budgetTokens: budget
    })
    const preview = tightened.preview(chapterTwo!)

    expect(preview.droppedFor).toEqual([
      summary.label,
      '实体',
      'Bible 设定',
      '上一章结尾',
      '声称与信念'
    ])
    expect(preview.sections.find((section) => section.id === 'claims')?.included).toBe(false)
    expect(preview.sections.find((section) => section.id === 'world-state')?.included).toBe(true)
    expect(preview.sections.find((section) => section.id === 'knowledge')?.included).toBe(true)
    expect(preview.sections.find((section) => section.id === 'foreshadows')?.included).toBe(true)
    expect(preview.totalEstimatedTokens).toBe(budget)

    const strict = new ChapterContextService({
      blueprint: fixture.blueprint,
      chapters: fixture.chapters,
      consistency: fixture.consistency,
      budgetTokens: 1
    })
    const strictPreview = strict.preview(chapterTwo!)

    expect(strictPreview.droppedFor).toEqual([
      summary.label,
      '实体',
      'Bible 设定',
      '上一章结尾',
      '声称与信念',
      '世界状态',
      '预算仍超出'
    ])
    expect(strictPreview.sections.find((section) => section.id === 'world-state')?.included).toBe(
      false
    )
    expect(strictPreview.sections.find((section) => section.id === 'claims')?.included).toBe(false)
    expect(strictPreview.sections.find((section) => section.id === 'knowledge')?.included).toBe(
      true
    )
    expect(strictPreview.sections.find((section) => section.id === 'foreshadows')?.included).toBe(
      true
    )
  })

  it('omits state sections when the ledger is empty', () => {
    const fixture = createContextFixture()
    const preview = fixture.context.preview(fixture.chapterIds[1]!)
    const ids = preview.sections.map((section) => section.id)

    for (const id of ['world-state', 'claims', 'knowledge', 'foreshadows']) {
      expect(ids).not.toContain(id)
    }
  })

  it('previews a revision against state strictly before its chapter', () => {
    const fixture = createContextFixture()
    const [chapterOne, chapterTwo] = fixture.chapterIds
    const hero = entityIdByName(fixture.sqlite, '少年')
    const shadow = entityIdByName(fixture.sqlite, '影子')
    const secondDraft = fixture.chapters.createDraft(
      chapterTwo!,
      { content: '第二章正文。', summary: '第二章摘要。' },
      draftMeta
    )
    markAnalysisReady(fixture.sqlite, chapterTwo!, secondDraft.revision!.id)
    fixture.chapters.commit(chapterTwo!, secondDraft.revision!.id)
    const started = fixture.chapters.startRevision(chapterTwo!)
    expect(started.revision).toMatchObject({ status: 'draft' })

    seedFact(fixture.sqlite, {
      chapterId: chapterOne!,
      order: 1,
      subjectId: hero,
      predicate: 'has_ability',
      value: '听见影子说话',
      quote: '前一章事实。'
    })
    seedFact(fixture.sqlite, {
      chapterId: chapterTwo!,
      order: 2,
      subjectId: hero,
      predicate: 'uses_ability',
      value: '听见影子说话',
      quote: '本章旧事实。'
    })
    seedKnowledge(fixture.sqlite, {
      characterId: hero,
      targetId: shadow,
      learnedInChapterId: chapterOne!,
      learnedInOrder: 1,
      quote: '前一章认知。'
    })
    seedKnowledge(fixture.sqlite, {
      characterId: hero,
      targetId: shadow,
      learnedInChapterId: chapterTwo!,
      learnedInOrder: 2,
      quote: '本章旧认知。'
    })
    seedForeshadow(fixture.sqlite, {
      title: '前一章伏笔',
      plantedChapterId: chapterOne!,
      quote: '前一章伏笔引文。'
    })
    seedForeshadow(fixture.sqlite, {
      title: '本章旧伏笔',
      plantedChapterId: chapterTwo!,
      quote: '本章旧伏笔引文。'
    })

    const preview = fixture.context.preview(chapterTwo!)
    const worldState = preview.sections.find((section) => section.id === 'world-state')
    const knowledge = preview.sections.find((section) => section.id === 'knowledge')
    const foreshadows = preview.sections.find((section) => section.id === 'foreshadows')

    expect(worldState?.content).toContain('前一章事实。')
    expect(worldState?.content).not.toContain('本章旧事实。')
    expect(knowledge?.content).toContain('前一章认知。')
    expect(knowledge?.content).not.toContain('本章旧认知。')
    expect(foreshadows?.content).toContain('前一章伏笔')
    expect(foreshadows?.content).not.toContain('本章旧伏笔')
  })
})

describe('ChapterContextService exceptions', () => {
  it('includes chapter-scoped exceptions only for the target chapter', () => {
    const fixture = createContextFixture()
    const [first, second, third] = fixture.chapterIds
    seedException(fixture.sqlite, {
      chapterId: second!,
      scope: 'chapter',
      reason: '第二章允许旧设定'
    })

    expect(
      fixture.context.preview(first!).sections.some((section) => section.id === 'exceptions')
    ).toBe(false)
    expect(
      fixture.context.preview(second!).sections.find((section) => section.id === 'exceptions')
    ).toMatchObject({
      id: 'exceptions',
      label: '作者声明例外',
      content: '- 第二章允许旧设定（范围：本章）'
    })
    expect(
      fixture.context.preview(third!).sections.some((section) => section.id === 'exceptions')
    ).toBe(false)
  })

  it('applies book-scoped exceptions to every chapter', () => {
    const fixture = createContextFixture()
    const [first, second, third] = fixture.chapterIds
    seedException(fixture.sqlite, {
      chapterId: second!,
      scope: 'book',
      reason: '全书通用例外'
    })

    for (const chapterId of [first!, second!, third!]) {
      expect(
        fixture.context.preview(chapterId).sections.find((section) => section.id === 'exceptions')
      ).toMatchObject({
        label: '作者声明例外',
        content: '- 全书通用例外（范围：全书）',
        included: true
      })
    }
  })

  it('excludes revoked exceptions and scopes without chapter mapping', () => {
    const fixture = createContextFixture()
    const second = fixture.chapterIds[1]!
    seedException(fixture.sqlite, {
      chapterId: second,
      scope: 'chapter',
      reason: '已撤销例外',
      revoked: true
    })
    seedException(fixture.sqlite, {
      chapterId: second,
      scope: 'volume',
      reason: '卷范围例外'
    })
    seedException(fixture.sqlite, {
      chapterId: second,
      scope: 'arc',
      reason: '弧范围例外'
    })

    const preview = fixture.context.preview(second)
    expect(preview.sections.some((section) => section.id === 'exceptions')).toBe(false)
    expect(JSON.stringify(preview)).not.toContain('已撤销例外')
  })

  it('places exceptions after anchors and before state sections with scope labels', () => {
    const fixture = createContextFixture()
    const [first, second, third] = fixture.chapterIds
    const hero = entityIdByName(fixture.sqlite, '少年')
    seedFact(fixture.sqlite, {
      chapterId: first!,
      order: 1,
      subjectId: hero,
      predicate: 'has_ability',
      value: '听见影子说话'
    })
    seedException(fixture.sqlite, {
      chapterId: second!,
      scope: 'chapter',
      reason: '本章例外'
    })
    seedException(fixture.sqlite, {
      chapterId: third!,
      scope: 'book',
      reason: '全书例外'
    })

    const preview = fixture.context.preview(second!)
    const ids = preview.sections.map((section) => section.id)
    const exceptions = preview.sections.find((section) => section.id === 'exceptions')!

    expect(exceptions).toMatchObject({
      label: '作者声明例外',
      content: '- 本章例外（范围：本章）\n- 全书例外（范围：全书）'
    })
    expect(ids.indexOf('exceptions')).toBe(ids.indexOf('anchors') + 1)
    expect(ids.indexOf('exceptions')).toBeLessThan(ids.indexOf('world-state'))
    expect(exceptions.estimatedTokens).toBe(estimateTokens(exceptions.content))
  })

  it('never drops the exceptions section for budget reasons', () => {
    const fixture = createContextFixture({ budgetTokens: 1 })
    const second = fixture.chapterIds[1]!
    seedException(fixture.sqlite, {
      chapterId: second,
      scope: 'chapter',
      reason: '即使预算不足也不能丢弃的作者例外'
    })

    const preview = fixture.context.preview(second)
    const exceptions = preview.sections.find((section) => section.id === 'exceptions')!
    expect(exceptions.included).toBe(true)
    expect(preview.droppedFor).not.toContain('作者声明例外')
    expect(preview.droppedFor).toContain('预算仍超出')
  })
})

describe('ChapterContextService.previewForRepair', () => {
  it('includes the current canon body after anchors and never drops it, while preview omits it', () => {
    const fixture = createContextFixture({
      budgetTokens: 1,
      longEntities: true,
      longBible: true
    })
    const chapterId = fixture.chapterIds[0]!
    seedException(fixture.sqlite, {
      chapterId,
      scope: 'book',
      reason: '作者例外'
    })
    const canonBody = '雨落在城墙上。守夜人继续巡逻。'

    const normal = fixture.context.preview(chapterId)
    expect(normal.sections.some((section) => section.id === 'current-body')).toBe(false)

    const repair = fixture.context.previewForRepair(chapterId, '修复目标：统一设定')
    const ids = repair.sections.map((section) => section.id)
    const body = repair.sections.find((section) => section.id === 'current-body')
    expect(body).toMatchObject({
      id: 'current-body',
      label: '本章现有正文',
      content: canonBody,
      included: true
    })
    expect(body?.estimatedTokens).toBe(estimateTokens(canonBody))
    expect(ids.indexOf('anchors')).toBeLessThan(ids.indexOf('current-body'))
    expect(ids.indexOf('current-body')).toBeLessThan(ids.indexOf('exceptions'))
    expect(ids.indexOf('current-body')).toBeLessThan(ids.indexOf('instruction'))

    expect(repair.droppedFor).toContain('预算仍超出')
    expect(repair.droppedFor).not.toContain('本章现有正文')
    expect(repair.sections.find((section) => section.id === 'entities')?.included).toBe(false)
    expect(repair.sections.find((section) => section.id === 'bible')?.included).toBe(false)
  })
})

describe('ChapterContextService style profile', () => {
  const styleProfileInput: StyleProfileInput = {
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
  }

  it('adds the style section after anchors and before exceptions with all field lines', () => {
    const fixture = createContextFixture({ styleProfile: styleProfileInput })
    const [first, second] = fixture.chapterIds
    seedException(fixture.sqlite, {
      chapterId: second!,
      scope: 'chapter',
      reason: '本章例外'
    })

    const preview = fixture.context.preview(second!)
    const section = preview.sections.find((candidate) => candidate.id === 'style')
    expect(section).toMatchObject({
      id: 'style',
      label: '文风档案',
      included: true,
      content: [
        '视角：第一人称',
        '时态：过去时',
        '叙述距离：贴身限制视角',
        '语气：克制',
        '句长节奏：长短句交替',
        '用词偏好：多用动词',
        '对话风格：简短有力',
        '禁用表达：仿佛、似乎',
        '风格样章：雨落在铁皮屋顶上，像谁在数着心跳。'
      ].join('\n')
    })
    expect(section?.estimatedTokens).toBe(estimateTokens(section!.content))

    const ids = preview.sections.map((candidate) => candidate.id)
    expect(ids.indexOf('anchors')).toBeLessThan(ids.indexOf('style'))
    expect(ids.indexOf('style')).toBeLessThan(ids.indexOf('exceptions'))
    expect(ids.indexOf('style')).toBeLessThan(ids.indexOf(`summary:${first}`))
  })

  it('omits empty style fields and skips the section when no profile renders content', () => {
    const partial = createContextFixture({
      styleProfile: {
        ...styleProfileInput,
        name: '仅部分字段',
        pov: '第一人称',
        tense: '',
        narrativeDistance: '',
        tone: '',
        sentenceRhythm: '',
        vocabulary: '',
        dialogueStyle: '',
        bannedPhrases: ['仿佛', '  ', '似乎'],
        sampleText: ''
      }
    })
    const partialSection = partial.context
      .preview(partial.chapterIds[1]!)
      .sections.find((candidate) => candidate.id === 'style')
    expect(partialSection?.content).toBe('视角：第一人称\n禁用表达：仿佛、似乎')
    expect(partialSection?.content).not.toContain('时态：')
    expect(partialSection?.content).not.toContain('风格样章：')

    const noProfile = createContextFixture()
    const noProfilePreview = noProfile.context.preview(noProfile.chapterIds[1]!)
    expect(noProfilePreview.sections.some((candidate) => candidate.id === 'style')).toBe(false)
    expect(JSON.stringify(noProfilePreview)).not.toContain('文风档案')

    const emptyProfile = createContextFixture({
      styleProfile: {
        ...styleProfileInput,
        name: '空档案',
        pov: '',
        tense: '',
        narrativeDistance: '',
        tone: '',
        sentenceRhythm: '',
        vocabulary: '',
        dialogueStyle: '',
        bannedPhrases: [],
        sampleText: ''
      }
    })
    const emptyPreview = emptyProfile.context.preview(emptyProfile.chapterIds[1]!)
    expect(emptyPreview.sections.some((candidate) => candidate.id === 'style')).toBe(false)
  })

  it('drops style after entities and before Bible under budget pressure', () => {
    const fixture = createContextFixture({
      styleProfile: {
        ...styleProfileInput,
        sampleText: '风格样章内容，用来提高文风段落长度。'.repeat(30)
      },
      longSummaries: true,
      longEntities: true,
      longBible: true
    })
    const chapterId = fixture.chapterIds[1]!
    const full = fixture.context.preview(chapterId)
    const summary = full.sections.find((section) => section.id.startsWith('summary:'))!
    const entities = full.sections.find((section) => section.id === 'entities')!
    const style = full.sections.find((section) => section.id === 'style')!
    const budget =
      full.totalEstimatedTokens -
      summary.estimatedTokens -
      entities.estimatedTokens -
      style.estimatedTokens

    const tightened = new ChapterContextService({
      blueprint: fixture.blueprint,
      chapters: fixture.chapters,
      consistency: fixture.consistency,
      styleProfiles: fixture.styleProfiles,
      budgetTokens: budget
    })
    const preview = tightened.preview(chapterId)

    expect(preview.droppedFor).toEqual([summary.label, '实体', '文风档案'])
    expect(preview.sections.find((section) => section.id === 'style')?.included).toBe(false)
    expect(preview.sections.find((section) => section.id === 'bible')?.included).toBe(true)
    expect(preview.totalEstimatedTokens).toBe(budget)

    const strict = new ChapterContextService({
      blueprint: fixture.blueprint,
      chapters: fixture.chapters,
      consistency: fixture.consistency,
      styleProfiles: fixture.styleProfiles,
      budgetTokens: 1
    })
    const strictPreview = strict.preview(chapterId)
    const dropped = strictPreview.droppedFor
    expect(dropped.indexOf('实体')).toBeLessThan(dropped.indexOf('文风档案'))
    expect(dropped.indexOf('文风档案')).toBeLessThan(dropped.indexOf('Bible 设定'))
    expect(strictPreview.sections.find((section) => section.id === 'style')?.included).toBe(false)
    expect(strictPreview.sections.find((section) => section.id === 'bible')?.included).toBe(false)
  })
})
