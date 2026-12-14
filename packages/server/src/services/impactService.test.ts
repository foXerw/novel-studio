import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  newId,
  nowIso,
  type BlueprintDraft,
  type ChapterTime,
  type ExtractedFact,
  type ExtractionCandidate,
  type FactPredicate
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { applyProjectMigrations } from '../db/projectMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ConsistencyRepository } from '../repositories/consistencyRepository'
import { ImpactRepository } from '../repositories/impactRepository'
import { analyzeChapterImpact } from './impactAnalysis'
import { ImpactService } from './impactService'

const draftMeta = {
  model: 'test-model',
  promptVersionId: 'chapter.generate.v1',
  source: 'ai'
} as const

const TEST_CONTENT = '雨落在城墙上，钟声的结尾。'
const DEFAULT_CHAPTER_TIME: ChapterTime = { label: '雨夜', startTick: 10, endTick: 12 }

interface Fixture {
  dir: string
  sqlite: SqliteDatabase
  blueprint: BlueprintRepository
  chapters: ChapterRepository
  consistency: ConsistencyRepository
  impact: ImpactRepository
  service: ImpactService
  chapterIds: string[]
  heroId: string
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

function createFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'novel-studio-impact-service-'))
  const sqlite = openSqlite(join(dir, 'project.db'))
  applyProjectMigrations(sqlite)
  const now = nowIso()
  sqlite
    .prepare<[string, string, string, string]>(
      `INSERT INTO project (id, title, story_contract_json, created_at, updated_at)
       VALUES (?, ?, '{}', ?, ?)`
    )
    .run(newId(), '测试项目', now, now)

  const blueprint = new BlueprintRepository(sqlite)
  const chapters = new ChapterRepository(sqlite)
  const consistency = new ConsistencyRepository(sqlite)
  const impact = new ImpactRepository(sqlite)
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

  return {
    dir,
    sqlite,
    blueprint,
    chapters,
    consistency,
    impact,
    service: new ImpactService({ chapters, impact }),
    chapterIds,
    heroId: hero.id
  }
}

function dispose(fixture: Fixture): void {
  fixture.sqlite.close()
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

function snapshotDatabase(sqlite: SqliteDatabase): Record<string, unknown[]> {
  const tables = sqlite
    .prepare<[], { name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all()
  const result: Record<string, unknown[]> = {}
  for (const table of tables) {
    result[table.name] = sqlite
      .prepare<[], Record<string, unknown>>(`SELECT * FROM "${table.name}"`)
      .all()
  }
  return result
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

function makeForeshadowPlantCandidate(title: string): ExtractionCandidate {
  return {
    kind: 'foreshadow',
    data: {
      action: 'plant',
      title,
      description: '钥匙会开启无光之城。',
      relatedEntityIds: [],
      dueByChapterOrder: null,
      quote: '雨落在城墙上',
      confidence: 0.9
    }
  }
}

function makeForeshadowPayoffCandidate(title: string): ExtractionCandidate {
  return {
    kind: 'foreshadow',
    data: {
      action: 'payoff',
      title,
      description: '钥匙打开城门。',
      relatedEntityIds: [],
      dueByChapterOrder: null,
      quote: '钟声的结尾',
      confidence: 0.9
    }
  }
}

function commitChapter(
  fixture: Fixture,
  chapterId: string,
  candidates: readonly ExtractionCandidate[] = []
): { revisionId: string } {
  const draft = fixture.chapters.createDraft(
    chapterId,
    { content: TEST_CONTENT, summary: `摘要-${chapterId}` },
    draftMeta
  )
  const revisionId = draft.revision!.id
  markAnalysisReady(fixture.sqlite, chapterId, revisionId, candidates)
  fixture.chapters.commit(chapterId, revisionId)
  return { revisionId }
}

function activeFactId(
  sqlite: SqliteDatabase,
  chapterId: string,
  predicate: FactPredicate
): string {
  const row = sqlite
    .prepare<[string, string], { id: string }>(
      `SELECT id FROM facts
       WHERE asserted_in_chapter_id = ? AND predicate = ? AND status = 'active'
       ORDER BY rowid LIMIT 1`
    )
    .get(chapterId, predicate)
  if (row === undefined) {
    throw new Error(`缺少事实：${chapterId}/${predicate}`)
  }
  return row.id
}

interface DependencyFixture extends Fixture {
  chapterOneId: string
  chapterTwoId: string
  chapterThreeId: string
  chapterOneCanonRevisionId: string
  chapterTwoCanonRevisionId: string
  hasAbilityFactId: string
  usesAbilityFactId: string
}

function createDependencyFixture(): DependencyFixture {
  const fixture = createFixture()
  const [first, second, third] = fixture.chapterIds
  const firstCommit = commitChapter(fixture, first!, [
    makeFactCandidate(fixture.heroId, 'has_ability', {
      value: '灵视',
      quote: '雨落在城墙上'
    })
  ])
  const secondCommit = commitChapter(fixture, second!, [
    makeFactCandidate(fixture.heroId, 'uses_ability', {
      value: '灵视',
      quote: '钟声的结尾'
    })
  ])
  return {
    ...fixture,
    chapterOneId: first!,
    chapterTwoId: second!,
    chapterThreeId: third!,
    chapterOneCanonRevisionId: firstCommit.revisionId,
    chapterTwoCanonRevisionId: secondCommit.revisionId,
    hasAbilityFactId: activeFactId(fixture.sqlite, first!, 'has_ability'),
    usesAbilityFactId: activeFactId(fixture.sqlite, second!, 'uses_ability')
  }
}

function createPendingImpactFixture(): DependencyFixture & {
  revisionId: string
  impactItemId: string
} {
  const fixture = createDependencyFixture()
  const started = fixture.chapters.startRevision(fixture.chapterOneId)
  const revisionId = started.revision!.id
  markAnalysisReady(fixture.sqlite, fixture.chapterOneId, revisionId)
  fixture.chapters.commit(fixture.chapterOneId, revisionId)
  const item = fixture.impact
    .getOverview()
    .impactItems.find(
      (candidate) =>
        candidate.targetChapterId === fixture.chapterTwoId && candidate.status === 'pending'
    )
  if (item === undefined) {
    throw new Error('测试夹具缺少待处理影响项')
  }
  return { ...fixture, revisionId, impactItemId: item.id }
}

describe('ImpactService.previewImpact', () => {
  it('projects blocked ability removal items exactly like the engine without writing', () => {
    const fixture = createDependencyFixture()
    try {
      const started = fixture.chapters.startRevision(fixture.chapterOneId)
      const revisionId = started.revision!.id
      markAnalysisReady(fixture.sqlite, fixture.chapterOneId, revisionId)

      const before = snapshotDatabase(fixture.sqlite)
      const snapshot = fixture.impact.getImpactSnapshot()
      const expected = analyzeChapterImpact({
        chapterId: fixture.chapterOneId,
        chapterOrder: 1,
        oldFacts: snapshot.facts.filter(
          (fact) => fact.assertedInChapterId === fixture.chapterOneId
        ),
        newFacts: [],
        dependencies: snapshot.dependencies,
        factsById: new Map(snapshot.facts.map((fact) => [fact.id, fact])),
        chaptersById: snapshot.chaptersById,
        entityNames: snapshot.entityNames,
        lostForeshadowPayoffs: []
      })

      const preview = fixture.service.previewImpact(fixture.chapterOneId, revisionId)
      const after = snapshotDatabase(fixture.sqlite)
      expect(after).toEqual(before)

      expect(preview).toEqual({
        chapterId: fixture.chapterOneId,
        revisionId,
        summary: expected.summary,
        items: expected.items.map((item) => ({
          targetChapterId: item.targetChapterId,
          targetChapterTitle: item.targetChapterTitle,
          targetChapterOrder: item.targetChapterOrder,
          severity: item.severity,
          reason: item.reason,
          suggestedFix: item.suggestedFix,
          evidence: item.evidence.map((evidence) => ({
            evidenceType: evidence.evidenceType,
            evidenceId: evidence.evidenceId,
            quote: evidence.quote
          }))
        }))
      })

      expect(preview.summary).toBe(
        '第1章修订：移除 1 条、变更 0 条、新增 0 条事实，影响 1 个下游章节'
      )
      expect(preview.items).toEqual([
        {
          targetChapterId: fixture.chapterTwoId,
          targetChapterTitle: '第二章 无光之城',
          targetChapterOrder: 2,
          severity: 'blocker',
          reason:
            '第1章《第一章 雨夜》的修订使事实「林昼 拥有能力：灵视」不再成立；第2章《第二章 无光之城》仍依赖它（林昼 使用能力：灵视）。',
          suggestedFix: '修订第2章《第二章 无光之城》以消除对该事实的依赖，或驳回该影响项、标为例外。',
          evidence: [
            {
              evidenceType: 'fact',
              evidenceId: fixture.hasAbilityFactId,
              quote: '雨落在城墙上'
            },
            {
              evidenceType: 'fact',
              evidenceId: fixture.usesAbilityFactId,
              quote: '钟声的结尾'
            },
            {
              evidenceType: 'chapter',
              evidenceId: fixture.chapterTwoId,
              quote: null
            }
          ]
        }
      ])
    } finally {
      dispose(fixture)
    }
  })

  it('returns no impact when applied fact candidates keep the old fact unchanged', () => {
    const fixture = createDependencyFixture()
    try {
      const started = fixture.chapters.startRevision(fixture.chapterOneId)
      const revisionId = started.revision!.id
      markAnalysisReady(fixture.sqlite, fixture.chapterOneId, revisionId, [
        makeFactCandidate(fixture.heroId, 'has_ability', {
          value: '灵视',
          quote: '雨落在城墙上'
        })
      ])

      const preview = fixture.service.previewImpact(fixture.chapterOneId, revisionId)
      expect(preview).toEqual({
        chapterId: fixture.chapterOneId,
        revisionId,
        summary: '第1章修订：移除 0 条、变更 0 条、新增 0 条事实，未影响下游章节',
        items: []
      })
    } finally {
      dispose(fixture)
    }
  })

  it('returns the first-commit preview without requiring analysis', () => {
    const fixture = createFixture()
    try {
      const chapterId = fixture.chapterIds[0]!
      const draft = fixture.chapters.createDraft(
        chapterId,
        { content: TEST_CONTENT, summary: '第一章摘要。' },
        draftMeta
      )
      const revisionId = draft.revision!.id
      expect(draft.revision?.analysisStatus).toBe('none')

      const preview = fixture.service.previewImpact(chapterId, revisionId)
      expect(preview).toEqual({
        chapterId,
        revisionId,
        summary: '首次定稿不会影响下游章节',
        items: []
      })
    } finally {
      dispose(fixture)
    }
  })

  it('rejects missing chapters and non-current or non-draft revisions', () => {
    const fixture = createDependencyFixture()
    try {
      const missing = captureError(() => fixture.service.previewImpact('missing', 'rev'))
      expect(missing.code).toBe('NOT_FOUND')
      expect(missing.message).toBe('章节不存在')

      const planned = captureError(() =>
        fixture.service.previewImpact(fixture.chapterThreeId, 'missing-revision')
      )
      expect(planned.code).toBe('INVALID_INPUT')
      expect(planned.message).toBe('只能预览当前版本的修订影响')

      const canonRevision = captureError(() =>
        fixture.service.previewImpact(fixture.chapterTwoId, fixture.chapterTwoCanonRevisionId)
      )
      expect(canonRevision.code).toBe('INVALID_INPUT')
      expect(canonRevision.message).toBe('只能预览当前版本的修订影响')

      const started = fixture.chapters.startRevision(fixture.chapterOneId)
      const mismatch = captureError(() =>
        fixture.service.previewImpact(fixture.chapterOneId, fixture.chapterOneCanonRevisionId)
      )
      expect(mismatch.code).toBe('INVALID_INPUT')
      expect(mismatch.message).toBe('只能预览当前版本的修订影响')

      const current = captureError(() =>
        fixture.service.previewImpact(fixture.chapterOneId, started.revision!.id)
      )
      // The current draft passes the revision gate and only fails the analysis gate.
      expect(current.code).toBe('INVALID_INPUT')
      expect(current.message).toBe('请先完成本章分析')
    } finally {
      dispose(fixture)
    }
  })

  it('requires ready analysis for a revision of an existing canon chapter', () => {
    const fixture = createDependencyFixture()
    try {
      const started = fixture.chapters.startRevision(fixture.chapterOneId)
      const revisionId = started.revision!.id

      const notReady = captureError(() =>
        fixture.service.previewImpact(fixture.chapterOneId, revisionId)
      )
      expect(notReady.code).toBe('INVALID_INPUT')
      expect(notReady.message).toBe('请先完成本章分析')

      markAnalysisReady(fixture.sqlite, fixture.chapterOneId, revisionId)
      fixture.chapters.updateDraft(
        fixture.chapterOneId,
        revisionId,
        '修改后的正文，雨仍在下。'
      )
      const stale = captureError(() =>
        fixture.service.previewImpact(fixture.chapterOneId, revisionId)
      )
      expect(stale.code).toBe('INVALID_INPUT')
      expect(stale.message).toBe('请先完成本章分析')
    } finally {
      dispose(fixture)
    }
  })

  it('propagates corrupt candidate payloads without writing', () => {
    const fixture = createDependencyFixture()
    try {
      const started = fixture.chapters.startRevision(fixture.chapterOneId)
      const revisionId = started.revision!.id
      markAnalysisReady(fixture.sqlite, fixture.chapterOneId, revisionId)
      fixture.sqlite
        .prepare<[string, string, string, string, string, string]>(
          `INSERT INTO fact_candidates (
             id, extraction_run_id, chapter_id, revision_id, kind, payload_json,
             confidence, status, created_at
           )
           SELECT ?, id, ?, ?, 'fact', ?, 0.99, 'pending', ?
           FROM extraction_runs WHERE revision_id = ?`
        )
        .run(newId(), fixture.chapterOneId, revisionId, '{"kind":"fact","data":', nowIso(), revisionId)

      const before = snapshotDatabase(fixture.sqlite)
      const error = captureError(() =>
        fixture.service.previewImpact(fixture.chapterOneId, revisionId)
      )
      expect(error.code).toBe('INVALID_INPUT')
      expect(error.message).toBe('抽取候选数据损坏，请重新分析')
      expect(snapshotDatabase(fixture.sqlite)).toEqual(before)
    } finally {
      dispose(fixture)
    }
  })

  it('reports lost foreshadow payoffs unless the revision replants the title', () => {
    const lostFixture = createFixture()
    try {
      const [first, second] = lostFixture.chapterIds
      commitChapter(lostFixture, first!, [makeForeshadowPlantCandidate('青铜钥匙的秘密')])
      commitChapter(lostFixture, second!, [makeForeshadowPayoffCandidate('青铜钥匙的秘密')])

      const started = lostFixture.chapters.startRevision(first!)
      const revisionId = started.revision!.id
      markAnalysisReady(lostFixture.sqlite, first!, revisionId)
      const lostPreview = lostFixture.service.previewImpact(first!, revisionId)
      expect(lostPreview.items).toHaveLength(1)
      expect(lostPreview.items[0]).toMatchObject({
        targetChapterId: second!,
        targetChapterTitle: '第二章 无光之城',
        targetChapterOrder: 2,
        severity: 'high'
      })
      expect(lostPreview.items[0]!.reason).toContain('伏笔「青铜钥匙的秘密」')
    } finally {
      dispose(lostFixture)
    }

    const replantedFixture = createFixture()
    try {
      const [first, second] = replantedFixture.chapterIds
      commitChapter(replantedFixture, first!, [makeForeshadowPlantCandidate('青铜钥匙的秘密')])
      commitChapter(replantedFixture, second!, [makeForeshadowPayoffCandidate('青铜钥匙的秘密')])

      const started = replantedFixture.chapters.startRevision(first!)
      const revisionId = started.revision!.id
      markAnalysisReady(replantedFixture.sqlite, first!, revisionId, [
        makeForeshadowPlantCandidate('  青铜钥匙的秘密  ')
      ])
      const replantedPreview = replantedFixture.service.previewImpact(first!, revisionId)
      expect(replantedPreview.items).toEqual([])
      expect(replantedPreview.summary).toContain('未影响下游章节')
    } finally {
      dispose(replantedFixture)
    }
  })
})

describe('ImpactService.getOverview', () => {
  it('delegates to the impact repository overview', () => {
    const fixture = createPendingImpactFixture()
    try {
      expect(fixture.service.getOverview()).toEqual(fixture.impact.getOverview())
      const overview = fixture.service.getOverview()
      expect(overview.impactItems.some((item) => item.id === fixture.impactItemId)).toBe(true)
      expect(overview.staleChapters.some((chapter) => chapter.chapterId === fixture.chapterTwoId)).toBe(
        true
      )
      expect(overview.changeSets).toHaveLength(1)
    } finally {
      dispose(fixture)
    }
  })
})

describe('ImpactService.resolveImpact', () => {
  it('validates reason first, then item existence and pending status', () => {
    const fixture = createPendingImpactFixture()
    try {
      const blankReason = captureError(() =>
        fixture.service.resolveImpact(fixture.impactItemId, 'dismiss', '   ')
      )
      expect(blankReason.code).toBe('INVALID_INPUT')
      expect(blankReason.message).toBe('处理理由不能为空')

      const missingItem = captureError(() =>
        fixture.service.resolveImpact('missing-item', 'dismiss', '不影响主线')
      )
      expect(missingItem.code).toBe('NOT_FOUND')
      expect(missingItem.message).toBe('影响项不存在')

      expect(fixture.impact.getImpactItem(fixture.impactItemId)?.status).toBe('pending')
    } finally {
      dispose(fixture)
    }
  })

  it('dismisses a pending item with a trimmed reason and refreshes the overview', () => {
    const fixture = createPendingImpactFixture()
    try {
      const overview = fixture.service.resolveImpact(
        fixture.impactItemId,
        'dismiss',
        '  不影响主线  '
      )
      const item = overview.impactItems.find((candidate) => candidate.id === fixture.impactItemId)
      expect(item).toMatchObject({
        status: 'dismissed',
        resolutionReason: '不影响主线'
      })
      const resolved = fixture.sqlite
        .prepare<[string], { resolved_at: string | null; status: string }>(
          'SELECT resolved_at, status FROM impact_items WHERE id = ?'
        )
        .get(fixture.impactItemId)
      expect(resolved?.status).toBe('dismissed')
      expect(resolved?.resolved_at).not.toBeNull()
      expect(overview.changeSets[0]).toMatchObject({
        status: 'dismissed',
        counts: { total: 1, pending: 0, dismissed: 1 }
      })
      expect(overview).toEqual(fixture.impact.getOverview())

      const again = captureError(() =>
        fixture.service.resolveImpact(fixture.impactItemId, 'exception', '再次处理')
      )
      expect(again.code).toBe('INVALID_INPUT')
      expect(again.message).toBe('只能处理待处理的影响项')
    } finally {
      dispose(fixture)
    }
  })

  it('records an exception resolution', () => {
    const fixture = createPendingImpactFixture()
    try {
      const overview = fixture.service.resolveImpact(
        fixture.impactItemId,
        'exception',
        '作者确认保留旧设定'
      )
      const item = overview.impactItems.find((candidate) => candidate.id === fixture.impactItemId)
      expect(item).toMatchObject({
        status: 'exception',
        resolutionReason: '作者确认保留旧设定'
      })
      const resolved = fixture.sqlite
        .prepare<[string], { resolved_at: string | null; status: string }>(
          'SELECT resolved_at, status FROM impact_items WHERE id = ?'
        )
        .get(fixture.impactItemId)
      expect(resolved?.status).toBe('exception')
      expect(resolved?.resolved_at).not.toBeNull()
      expect(overview.changeSets[0]?.counts).toMatchObject({
        total: 1,
        pending: 0,
        exception: 1
      })
      expect(overview).toEqual(fixture.impact.getOverview())
    } finally {
      dispose(fixture)
    }
  })
})
