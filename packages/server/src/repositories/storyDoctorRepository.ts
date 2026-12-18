import {
  AppError,
  FactOverridePayloadSchema,
  newId,
  nowIso,
  type EntityType,
  type FactCorrectionRequest,
  type FactOverrideAction,
  type FactOverridePayload,
  type FactPredicate,
  type NarrativeMode,
  type StoryDoctorRunDetailView,
  type StoryDoctorRunSummaryView,
  type TruthStatus
} from '@novel-studio/core'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { alias } from 'drizzle-orm/sqlite-core'
import {
  chapters,
  entities,
  factCorrections,
  facts,
  storyDoctorRuns,
  summaries
} from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import {
  applyCorrectionInTx,
  undoCorrectionInTx,
  type FactOverrideTx
} from './factOverrideRepository'

/** One entity option supplied to the Story Doctor context builder. */
export interface StoryDoctorEntityInfo {
  id: string
  type: EntityType
  name: string
  aliases: string[]
}

/** One canon chapter supplied to the Story Doctor context builder. */
export interface StoryDoctorChapterInfo {
  id: string
  order: number
  title: string
  summary: string | null
}

/** One active ledger fact supplied to the Story Doctor context builder. */
export interface StoryDoctorFactRow {
  id: string
  subjectId: string | null
  subjectName: string | null
  predicate: FactPredicate
  objectId: string | null
  objectName: string | null
  value: string | null
  truthStatus: TruthStatus
  narrativeMode: NarrativeMode
  validFromTick: number | null
  validToTick: number | null
  revealedInOrder: number | null
  assertedInChapterId: string | null
  assertedChapterOrder: number | null
  assertedChapterTitle: string | null
  sourceQuote: string | null
}

/** One validated correction proposal input persisted with a run. */
export interface StoryDoctorProposalInput {
  chapterId: string
  action: FactOverrideAction
  factId: string | null
  patch: FactOverridePayload | null
  assertion: FactOverridePayload | null
  reason: string
  explanation: string
  confidence: number
}

/** Input for persisting one Story Doctor run and its proposals. */
export interface StoryDoctorCreateRunInput {
  message: string
  interpretation: string
  model: string | null
  promptVersionId: string | null
  inputTokens: number
  outputTokens: number
  proposals: StoryDoctorProposalInput[]
}

type FactCorrectionRow = typeof factCorrections.$inferSelect

const PREDICATE_LABELS: Record<FactPredicate, string> = {
  has_ability: '拥有能力',
  owns: '持有',
  located_at: '位于',
  alive: '存活状态',
  status: '身份/状态',
  relation: '关系',
  knows: '知晓',
  member_of: '隶属于',
  goal: '目标',
  condition: '状况',
  uses_ability: '使用能力',
  uses_item: '使用物品'
}

const CORRUPT_APPLY_MESSAGE = '提案数据损坏，无法应用'
const CORRUPT_UNDO_MESSAGE = '提案数据损坏，无法撤销'
const CONFLICTING_PROPOSALS_MESSAGE = '修正提案存在冲突，无法应用'
const DETAIL_LOAD_FAILED_MESSAGE = '提案读取失败'

/** Decodes `value_json` with the same semantics as the state slice loader. */
function decodeFactValue(valueJson: string | null): string | null {
  if (valueJson === null) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(valueJson)
    return typeof parsed === 'string' ? parsed : valueJson
  } catch {
    return valueJson
  }
}

/** Corrupt or non-array alias JSON degrades to an empty list. */
function parseAliasesJson(raw: string | null): string[] {
  if (raw === null) {
    return []
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) {
    return []
  }
  return parsed.filter((value): value is string => typeof value === 'string')
}

interface ParsedProposalPayloadSuccess {
  ok: true
  patch: FactOverridePayload | null
  assertion: FactOverridePayload | null
}

type ParsedProposalPayload = ParsedProposalPayloadSuccess | { ok: false }

/**
 * Parses the stored proposal payload contract (`{}` / `{"patch":...}` /
 * `{"assertion":...}`). Malformed JSON or invalid payload shapes yield
 * `{ ok: false }` so reads can degrade without throwing.
 */
function parseProposalPayload(payloadText: string): ParsedProposalPayload {
  let raw: unknown
  try {
    raw = JSON.parse(payloadText)
  } catch {
    return { ok: false }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false }
  }
  const record = raw as Record<string, unknown>
  let patch: FactOverridePayload | null = null
  let assertion: FactOverridePayload | null = null
  if (record.patch !== undefined) {
    const parsed = FactOverridePayloadSchema.safeParse(record.patch)
    if (!parsed.success) {
      return { ok: false }
    }
    patch = parsed.data
  }
  if (record.assertion !== undefined) {
    const parsed = FactOverridePayloadSchema.safeParse(record.assertion)
    if (!parsed.success) {
      return { ok: false }
    }
    assertion = parsed.data
  }
  return { ok: true, patch, assertion }
}

/** Mirrors the fact-label format used by fact corrections and impact copy. */
function factLabel(
  fact: {
    subjectId: string | null
    predicate: FactPredicate
    objectId: string | null
    value: string | null
  },
  entityNames: ReadonlyMap<string, string>
): string {
  const subject =
    fact.subjectId === null
      ? '世界'
      : (entityNames.get(fact.subjectId) ?? fact.subjectId)
  const target =
    fact.objectId !== null
      ? (entityNames.get(fact.objectId) ?? fact.objectId)
      : (fact.value ?? '')
  const base = `${subject} ${PREDICATE_LABELS[fact.predicate]}`
  return target === '' ? base : `${base}：${target}`
}

/** Serializes a proposal input using the stored payload contract. */
function payloadJsonForProposal(proposal: StoryDoctorProposalInput): string {
  switch (proposal.action) {
    case 'suppress':
      return '{}'
    case 'replace':
      return JSON.stringify({ patch: proposal.patch ?? {} })
    case 'assert':
      return JSON.stringify({ assertion: proposal.assertion ?? {} })
  }
}

/** Reconstructs one validated correction request from a persisted proposal. */
function buildCorrectionRequest(row: FactCorrectionRow): FactCorrectionRequest {
  const parsed = parseProposalPayload(row.payloadJson)
  if (!parsed.ok) {
    throw new AppError('INTERNAL', CORRUPT_APPLY_MESSAGE)
  }
  const request: FactCorrectionRequest = {
    chapterId: row.chapterId,
    action: row.action,
    reason: row.reason
  }
  if (row.factId !== null) {
    request.factId = row.factId
  }
  if (row.action === 'replace') {
    if (parsed.patch === null) {
      throw new AppError('INTERNAL', CORRUPT_APPLY_MESSAGE)
    }
    request.patch = parsed.patch
  } else if (row.action === 'assert') {
    if (parsed.assertion === null) {
      throw new AppError('INTERNAL', CORRUPT_APPLY_MESSAGE)
    }
    request.assertion = parsed.assertion
  }
  return request
}

/**
 * Story Doctor persistence: snapshot loading for the context builder, run and
 * proposal lifecycle, and atomic apply/reject/undo orchestration over the
 * shared fact-correction transaction helpers.
 */
export class StoryDoctorRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  /**
   * Loads entities (rowid order), canon chapters with their active level-1
   * chapter summary in narrative order, and active facts asserted in canon
   * chapters (inner join on `chapters.status = 'canon'`, so facts from drafting
   * chapters and unassociated facts are excluded) ordered by reveal order
   * (nulls last) with entity names, decoded values, and asserted-chapter
   * metadata.
   */
  loadSnapshot(): {
    entities: StoryDoctorEntityInfo[]
    chapters: StoryDoctorChapterInfo[]
    facts: StoryDoctorFactRow[]
  } {
    const entityRows = this.db
      .select({
        id: entities.id,
        type: entities.type,
        name: entities.name,
        aliasesText: sql<string | null>`entities.aliases_json`
      })
      .from(entities)
      .orderBy(sql`entities.rowid asc`)
      .all()
    const entityList: StoryDoctorEntityInfo[] = entityRows.map((row) => ({
      id: row.id,
      type: row.type,
      name: row.name,
      aliases: parseAliasesJson(row.aliasesText)
    }))

    const chapterRows = this.db
      .select({
        id: chapters.id,
        order: chapters.order,
        title: chapters.title,
        summary: summaries.content
      })
      .from(chapters)
      .leftJoin(
        summaries,
        and(
          eq(summaries.targetId, chapters.id),
          eq(summaries.scope, 'chapter'),
          eq(summaries.level, 1),
          eq(summaries.status, 'active')
        )
      )
      .where(eq(chapters.status, 'canon'))
      .orderBy(asc(chapters.order), sql`chapters.rowid asc`)
      .all()
    const chapterList: StoryDoctorChapterInfo[] = chapterRows.map((row) => ({
      id: row.id,
      order: row.order,
      title: row.title,
      summary: row.summary ?? null
    }))

    const subjectEntity = alias(entities, 'subject_entity')
    const objectEntity = alias(entities, 'object_entity')
    const factRows = this.db
      .select({
        id: facts.id,
        subjectId: facts.subjectId,
        subjectName: subjectEntity.name,
        predicate: facts.predicate,
        objectId: facts.objectId,
        objectName: objectEntity.name,
        valueJson: facts.valueJson,
        truthStatus: facts.truthStatus,
        narrativeMode: facts.narrativeMode,
        validFromTick: facts.validFromTick,
        validToTick: facts.validToTick,
        revealedInOrder: facts.revealedInOrder,
        assertedInChapterId: facts.assertedInChapterId,
        assertedChapterOrder: chapters.order,
        assertedChapterTitle: chapters.title,
        sourceQuote: facts.sourceQuote
      })
      .from(facts)
      .leftJoin(subjectEntity, eq(subjectEntity.id, facts.subjectId))
      .leftJoin(objectEntity, eq(objectEntity.id, facts.objectId))
      .innerJoin(chapters, eq(chapters.id, facts.assertedInChapterId))
      .where(and(eq(facts.status, 'active'), eq(chapters.status, 'canon')))
      .orderBy(
        sql`facts.revealed_in_order is null`,
        asc(facts.revealedInOrder),
        sql`facts.rowid asc`
      )
      .all()
    const factList: StoryDoctorFactRow[] = factRows.map((row) => ({
      id: row.id,
      subjectId: row.subjectId,
      subjectName: row.subjectId === null ? null : (row.subjectName ?? null),
      predicate: row.predicate,
      objectId: row.objectId,
      objectName: row.objectId === null ? null : (row.objectName ?? null),
      value: decodeFactValue(row.valueJson),
      truthStatus: row.truthStatus,
      narrativeMode: row.narrativeMode,
      validFromTick: row.validFromTick,
      validToTick: row.validToTick,
      revealedInOrder: row.revealedInOrder,
      assertedInChapterId: row.assertedInChapterId,
      assertedChapterOrder: row.assertedChapterOrder ?? null,
      assertedChapterTitle: row.assertedChapterTitle ?? null,
      sourceQuote: row.sourceQuote
    }))

    return { entities: entityList, chapters: chapterList, facts: factList }
  }

  /**
   * Persists one proposed run and its proposals in input order inside a single
   * transaction and returns the new run id.
   */
  createRun(input: StoryDoctorCreateRunInput): string {
    const runId = newId()
    const now = nowIso()
    this.db.transaction((tx) => {
      tx.insert(storyDoctorRuns)
        .values({
          id: runId,
          message: input.message,
          interpretation: input.interpretation,
          status: 'proposed',
          model: input.model,
          promptVersionId: input.promptVersionId,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          createdAt: now,
          resolvedAt: null
        })
        .run()
      for (const proposal of input.proposals) {
        tx.insert(factCorrections)
          .values({
            id: newId(),
            runId,
            chapterId: proposal.chapterId,
            action: proposal.action,
            factId: proposal.factId,
            payloadJson: payloadJsonForProposal(proposal),
            reason: proposal.reason,
            explanation: proposal.explanation,
            confidence: proposal.confidence,
            status: 'proposed',
            overrideId: null,
            changeSetId: null,
            createdAt: now,
            resolvedAt: null
          })
          .run()
      }
    })
    return runId
  }

  /** Lists run summaries newest first with each run's persisted proposal count. */
  listRuns(): StoryDoctorRunSummaryView[] {
    const rows = this.db
      .select({
        id: storyDoctorRuns.id,
        message: storyDoctorRuns.message,
        interpretation: storyDoctorRuns.interpretation,
        status: storyDoctorRuns.status,
        model: storyDoctorRuns.model,
        promptVersionId: storyDoctorRuns.promptVersionId,
        inputTokens: storyDoctorRuns.inputTokens,
        outputTokens: storyDoctorRuns.outputTokens,
        proposalCount: sql<number>`(
          select count(*) from fact_corrections
          where fact_corrections.run_id = story_doctor_runs.id
        )`.mapWith(Number),
        createdAt: storyDoctorRuns.createdAt,
        resolvedAt: storyDoctorRuns.resolvedAt
      })
      .from(storyDoctorRuns)
      .orderBy(desc(storyDoctorRuns.createdAt), sql`story_doctor_runs.rowid desc`)
      .all()
    return rows.map((row) => ({
      id: row.id,
      message: row.message,
      interpretation: row.interpretation,
      status: row.status,
      model: row.model,
      promptVersionId: row.promptVersionId,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      proposalCount: row.proposalCount,
      createdAt: row.createdAt,
      resolvedAt: row.resolvedAt
    }))
  }

  /**
   * Loads one run with its proposals in creation order and resolved chapter /
   * target-fact context. Corrupt stored payloads degrade to null patch and
   * assertion; missing references resolve to null. `impacts` is always empty
   * here (the service computes previews for proposed runs).
   */
  getRun(runId: string): StoryDoctorRunDetailView | null {
    const run = this.db
      .select()
      .from(storyDoctorRuns)
      .where(eq(storyDoctorRuns.id, runId))
      .get()
    if (run === undefined) {
      return null
    }

    const proposalRows = this.db
      .select()
      .from(factCorrections)
      .where(eq(factCorrections.runId, runId))
      .orderBy(sql`fact_corrections.rowid asc`)
      .all()

    const chapterIds = [...new Set(proposalRows.map((row) => row.chapterId))]
    const chapterRows =
      chapterIds.length === 0
        ? []
        : this.db
            .select({
              id: chapters.id,
              order: chapters.order,
              title: chapters.title
            })
            .from(chapters)
            .where(inArray(chapters.id, chapterIds))
            .all()
    const chapterById = new Map(chapterRows.map((row) => [row.id, row]))

    const factIds = [
      ...new Set(
        proposalRows
          .map((row) => row.factId)
          .filter((id): id is string => id !== null)
      )
    ]
    const factRows =
      factIds.length === 0
        ? []
        : this.db
            .select({
              id: facts.id,
              subjectId: facts.subjectId,
              predicate: facts.predicate,
              objectId: facts.objectId,
              valueJson: facts.valueJson
            })
            .from(facts)
            .where(inArray(facts.id, factIds))
            .all()
    const factById = new Map(factRows.map((row) => [row.id, row]))

    const referencedEntityIds = new Set<string>()
    for (const fact of factRows) {
      if (fact.subjectId !== null) {
        referencedEntityIds.add(fact.subjectId)
      }
      if (fact.objectId !== null) {
        referencedEntityIds.add(fact.objectId)
      }
    }
    const entityRows =
      referencedEntityIds.size === 0
        ? []
        : this.db
            .select({ id: entities.id, name: entities.name })
            .from(entities)
            .where(inArray(entities.id, [...referencedEntityIds]))
            .all()
    const entityNames = new Map(entityRows.map((row) => [row.id, row.name]))

    const proposals = proposalRows.map((row) => {
      const chapter = chapterById.get(row.chapterId)
      const targetFact = row.factId === null ? undefined : factById.get(row.factId)
      const targetFactLabel =
        targetFact === undefined
          ? null
          : factLabel(
              {
                subjectId: targetFact.subjectId,
                predicate: targetFact.predicate,
                objectId: targetFact.objectId,
                value: decodeFactValue(targetFact.valueJson)
              },
              entityNames
            )
      const payload = parseProposalPayload(row.payloadJson)
      return {
        id: row.id,
        runId: row.runId,
        chapterId: row.chapterId,
        chapterTitle: chapter?.title ?? null,
        chapterOrder: chapter?.order ?? null,
        action: row.action,
        targetFactId: row.factId,
        targetFactLabel,
        patch: payload.ok && row.action === 'replace' ? payload.patch : null,
        assertion: payload.ok && row.action === 'assert' ? payload.assertion : null,
        reason: row.reason,
        explanation: row.explanation,
        confidence: row.confidence,
        status: row.status,
        overrideId: row.overrideId,
        changeSetId: row.changeSetId,
        createdAt: row.createdAt,
        resolvedAt: row.resolvedAt
      }
    })

    return {
      id: run.id,
      message: run.message,
      interpretation: run.interpretation,
      status: run.status,
      model: run.model,
      promptVersionId: run.promptVersionId,
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      proposalCount: proposals.length,
      createdAt: run.createdAt,
      resolvedAt: run.resolvedAt,
      proposals,
      impacts: []
    }
  }

  /**
   * Applies every proposal of a proposed run in order inside one transaction
   * using the shared correction helper, then links each proposal to its
   * override and change set and marks the run applied. Any failure rolls back
   * every correction and status change.
   */
  applyRun(runId: string): StoryDoctorRunDetailView {
    const now = nowIso()
    this.db.transaction((tx) => {
      this.applyRunInTx(tx, runId, now)
    })
    return this.requireRunDetail(runId)
  }

  /**
   * Applies several proposed runs sequentially inside one transaction. Any
   * failure (missing/non-proposed run or a correction rule violation) rolls
   * back every earlier run so a batch is all-or-nothing.
   */
  applyRuns(runIds: readonly string[]): void {
    const now = nowIso()
    this.db.transaction((tx) => {
      for (const runId of runIds) {
        this.applyRunInTx(tx, runId, now)
      }
    })
  }

  private applyRunInTx(tx: FactOverrideTx, runId: string, now: string): void {
    const run = tx
        .select({ id: storyDoctorRuns.id, status: storyDoctorRuns.status })
        .from(storyDoctorRuns)
        .where(eq(storyDoctorRuns.id, runId))
        .get()
      if (run === undefined) {
        throw new AppError('NOT_FOUND', '提案不存在')
      }
      if (run.status !== 'proposed') {
        throw new AppError('INVALID_INPUT', '只能应用待处理的提案')
      }

      const proposalRows = tx
        .select()
        .from(factCorrections)
        .where(eq(factCorrections.runId, runId))
        .orderBy(sql`fact_corrections.rowid asc`)
        .all()

      // Validate every stored proposal and reject conflicting same-fact
      // suppress/replace targets before applying anything, so legacy or
      // corrupted rows cannot partially apply.
      const requests: FactCorrectionRequest[] = proposalRows.map((row) =>
        buildCorrectionRequest(row)
      )
      const targetedFactIds = new Set<string>()
      for (const request of requests) {
        if (request.action === 'assert' || request.factId === undefined) {
          continue
        }
        if (targetedFactIds.has(request.factId)) {
          throw new AppError('INVALID_INPUT', CONFLICTING_PROPOSALS_MESSAGE)
        }
        targetedFactIds.add(request.factId)
      }

      for (let index = 0; index < proposalRows.length; index += 1) {
        const row = proposalRows[index]!
        const request = requests[index]!
        const { overrideId, changeSetId } = applyCorrectionInTx(tx, request, now)
        tx.update(factCorrections)
          .set({
            status: 'applied',
            overrideId,
            changeSetId,
            resolvedAt: now
          })
          .where(eq(factCorrections.id, row.id))
          .run()
      }

      tx.update(storyDoctorRuns)
        .set({ status: 'applied', resolvedAt: now })
        .where(eq(storyDoctorRuns.id, runId))
        .run()
  }

  /**
   * Rejects a proposed run and all of its proposals in one transaction without
   * touching the ledger, change sets, chapter prose, or audit log.
   */
  rejectRun(runId: string): StoryDoctorRunDetailView {
    const now = nowIso()
    this.db.transaction((tx) => {
      this.rejectRunInTx(tx, runId, now)
    })
    return this.requireRunDetail(runId)
  }

  /**
   * Rejects several proposed runs inside one transaction. Any missing or
   * non-proposed run rolls back earlier status changes.
   */
  rejectRuns(runIds: readonly string[]): void {
    const now = nowIso()
    this.db.transaction((tx) => {
      for (const runId of runIds) {
        this.rejectRunInTx(tx, runId, now)
      }
    })
  }

  private rejectRunInTx(tx: FactOverrideTx, runId: string, now: string): void {
    const run = tx
        .select({ id: storyDoctorRuns.id, status: storyDoctorRuns.status })
        .from(storyDoctorRuns)
        .where(eq(storyDoctorRuns.id, runId))
        .get()
      if (run === undefined) {
        throw new AppError('NOT_FOUND', '提案不存在')
      }
      if (run.status !== 'proposed') {
        throw new AppError('INVALID_INPUT', '只能拒绝待处理的提案')
      }

      tx.update(factCorrections)
        .set({ status: 'rejected', resolvedAt: now })
        .where(eq(factCorrections.runId, runId))
        .run()
      tx.update(storyDoctorRuns)
        .set({ status: 'rejected', resolvedAt: now })
        .where(eq(storyDoctorRuns.id, runId))
        .run()
  }

  /**
   * Reverses every applied proposal of an applied run in order inside one
   * transaction using the shared undo helper, then marks proposals and run
   * undone. Any failure rolls back every earlier reversal and status change.
   */
  undoRun(runId: string): StoryDoctorRunDetailView {
    const now = nowIso()
    this.db.transaction((tx) => {
      const run = tx
        .select({ id: storyDoctorRuns.id, status: storyDoctorRuns.status })
        .from(storyDoctorRuns)
        .where(eq(storyDoctorRuns.id, runId))
        .get()
      if (run === undefined) {
        throw new AppError('NOT_FOUND', '提案不存在')
      }
      if (run.status !== 'applied') {
        throw new AppError('INVALID_INPUT', '只能撤销已应用的提案')
      }

      const proposalRows = tx
        .select()
        .from(factCorrections)
        .where(
          and(
            eq(factCorrections.runId, runId),
            eq(factCorrections.status, 'applied')
          )
        )
        .orderBy(sql`fact_corrections.rowid asc`)
        .all()

      for (const row of proposalRows) {
        const overrideId = row.overrideId
        const changeSetId = row.changeSetId
        if (overrideId === null || changeSetId === null) {
          throw new AppError('INTERNAL', CORRUPT_UNDO_MESSAGE)
        }
        undoCorrectionInTx(
          tx,
          {
            overrideId,
            changeSetId,
            chapterId: row.chapterId,
            action: row.action,
            targetFactId: row.factId
          },
          now
        )
      }

      tx.update(factCorrections)
        .set({ status: 'undone', resolvedAt: now })
        .where(eq(factCorrections.runId, runId))
        .run()
      tx.update(storyDoctorRuns)
        .set({ status: 'undone', resolvedAt: now })
        .where(eq(storyDoctorRuns.id, runId))
        .run()
    })
    return this.requireRunDetail(runId)
  }

  private requireRunDetail(runId: string): StoryDoctorRunDetailView {
    const detail = this.getRun(runId)
    if (detail === null) {
      throw new AppError('INTERNAL', DETAIL_LOAD_FAILED_MESSAGE)
    }
    return detail
  }
}
