import {
  AppError,
  FactOverridePayloadSchema,
  newId,
  nowIso,
  type ChapterFactView,
  type ChapterFactsView,
  type FactCorrectionRequest,
  type FactOverrideAction,
  type FactOverridePayload,
  type FactOverrideView,
  type FactPredicate,
  type ImpactPreviewItem
} from '@novel-studio/core'
import { and, asc, desc, eq, or, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  auditLog,
  chapters,
  changeSets,
  entities,
  factOverrides,
  factReveals,
  facts,
  impactItems,
  project
} from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'
import { overrideQuote, type ActiveFactOverride } from '../services/factOverrides'
import {
  analyzeChapterImpact,
  factSemanticKey,
  type FactSnapshot,
  type ImpactEvidenceDraft,
  type ImpactItemDraft
} from '../services/impactAnalysis'
import {
  insertChangeSetInTx,
  loadImpactSnapshot,
  rebuildRuleDependenciesInTx,
  type ImpactDbExecutor
} from './impactRepository'

/** Transaction handle usable by fact-correction helpers. */
export type FactOverrideTx = Parameters<
  Parameters<BetterSQLite3Database['transaction']>[0]
>[0]

/** Pure preview of an immediate fact correction; mirror of the change set apply writes. */
export interface FactCorrectionPreview {
  summary: string
  items: ImpactPreviewItem[]
}

/** Optional ID factories; previews pass deterministic preview-scoped generators. */
export interface CorrectionIdFactories {
  /** IDs for records other than facts (overrides, change sets, items, evidence, reveals, dependencies, audits). */
  idFactory?: () => string
  /** IDs for facts created by replace/assert mutations. */
  factIdFactory?: () => string
}

/**
 * Deterministic, preview-scoped ID generators shared across one preview
 * sequence so generated facts/evidence are stable across calls and never
 * resemble persisted UUIDs.
 */
function createPreviewIdFactories(): Required<CorrectionIdFactories> {
  let recordSequence = 0
  let factSequence = 0
  return {
    idFactory: () => `preview-${++recordSequence}`,
    factIdFactory: () => `preview-fact:${++factSequence}`
  }
}

/** Identifiers created by one applied fact correction. */
export interface CorrectionApplyResult {
  overrideId: string
  changeSetId: string
}

/** Input needed to reverse one applied fact correction atomically. */
export interface FactCorrectionUndoInput {
  overrideId: string
  changeSetId: string
  chapterId: string
  action: FactOverrideAction
  targetFactId: string | null
}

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

const SEVERITY_RANK: Record<ImpactItemDraft['severity'], number> = {
  blocker: 0,
  high: 1,
  medium: 2,
  low: 3
}

const OWN_MISMATCH_SUGGESTED_FIX =
  '修订本章正文使其与事实修正一致后重新定稿，或进行新的修正。'

const ALLOWED_REPLACE_KEYS: ReadonlySet<string> = new Set([
  'objectId',
  'value',
  'truthStatus',
  'narrativeMode'
])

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

function factLabel(
  fact: Pick<FactSnapshot, 'subjectId' | 'predicate' | 'objectId' | 'value'>,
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

interface ParsedPayloadResult {
  ok: boolean
  payload: FactOverridePayload | null
}

function parsePayloadText(payloadText: string | null): ParsedPayloadResult {
  if (payloadText === null) {
    return { ok: true, payload: null }
  }
  let raw: unknown
  try {
    raw = JSON.parse(payloadText)
  } catch {
    return { ok: false, payload: null }
  }
  const parsed = FactOverridePayloadSchema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, payload: null }
  }
  return { ok: true, payload: parsed.data }
}

function overrideSelection() {
  return {
    id: factOverrides.id,
    chapterId: factOverrides.chapterId,
    revisionId: factOverrides.revisionId,
    targetFactId: factOverrides.targetFactId,
    matchKey: factOverrides.matchKey,
    action: factOverrides.action,
    // Read raw JSON text so a corrupt stored payload never throws at load time.
    payloadText: sql<string | null>`fact_overrides.payload_json`,
    scope: factOverrides.scope,
    reason: factOverrides.reason,
    status: factOverrides.status,
    createdAt: factOverrides.createdAt,
    updatedAt: factOverrides.updatedAt
  }
}

function toFactSnapshot(
  factId: string,
  fields: {
    subjectId: string | null
    predicate: FactPredicate
    objectId: string | null
    value: string | null
    validFromTick: number | null
    validToTick: number | null
    timePrecision: 'exact' | 'approx' | 'unknown'
    truthStatus: FactSnapshot['truthStatus']
    narrativeMode: FactSnapshot['narrativeMode']
    assertedInChapterId: string | null
    sourceQuote: string | null
    sourceRevisionId: string | null
  }
): FactSnapshot {
  return {
    id: factId,
    subjectId: fields.subjectId,
    predicate: fields.predicate,
    objectId: fields.objectId,
    value: fields.value,
    validFromTick: fields.validFromTick,
    validToTick: fields.validToTick,
    timePrecision: fields.timePrecision,
    truthStatus: fields.truthStatus,
    narrativeMode: fields.narrativeMode,
    assertedInChapterId: fields.assertedInChapterId,
    sourceQuote: fields.sourceQuote,
    sourceRevisionId: fields.sourceRevisionId
  }
}

function buildOwnMismatchItem(
  chapter: { id: string; order: number; title: string },
  oldFact: FactSnapshot,
  entityNames: ReadonlyMap<string, string>
): ImpactItemDraft {
  return {
    targetType: 'chapter',
    targetId: chapter.id,
    targetChapterId: chapter.id,
    targetChapterOrder: chapter.order,
    targetChapterTitle: chapter.title,
    severity: 'high',
    reason: `正文与作者修正不一致：正文仍支持「${factLabel(oldFact, entityNames)}」，账本已按修正更新。`,
    suggestedFix: OWN_MISMATCH_SUGGESTED_FIX,
    autoFixable: true,
    evidence: [
      { evidenceType: 'fact', evidenceId: oldFact.id, quote: oldFact.sourceQuote },
      { evidenceType: 'chapter', evidenceId: chapter.id, quote: null }
    ]
  }
}

function dedupeEvidence(evidence: readonly ImpactEvidenceDraft[]): ImpactEvidenceDraft[] {
  const seen = new Set<string>()
  const result: ImpactEvidenceDraft[] = []
  for (const entry of evidence) {
    const key = JSON.stringify([entry.evidenceType, entry.evidenceId, entry.quote])
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(entry)
  }
  return result
}

/**
 * Prepends the own-chapter mismatch item and merges it with an engine item for
 * the same target chapter using the engine's severity/reason/evidence grouping
 * rules. The engine only emits downstream chapters, so this is defensive.
 */
function prependOwnMismatchItem(
  own: ImpactItemDraft,
  engineItems: readonly ImpactItemDraft[]
): ImpactItemDraft[] {
  const matching = engineItems.find(
    (item) => item.targetChapterId === own.targetChapterId
  )
  if (matching === undefined) {
    return [own, ...engineItems]
  }
  const primary =
    SEVERITY_RANK[matching.severity] < SEVERITY_RANK[own.severity]
      ? matching
      : own
  const merged: ImpactItemDraft = {
    targetType: own.targetType,
    targetId: own.targetId,
    targetChapterId: own.targetChapterId,
    targetChapterOrder: own.targetChapterOrder,
    targetChapterTitle: own.targetChapterTitle,
    severity: primary.severity,
    reason: `${own.reason}；${matching.reason}`,
    suggestedFix: primary.suggestedFix,
    autoFixable: primary.autoFixable,
    evidence: dedupeEvidence([...own.evidence, ...matching.evidence])
  }
  return [
    merged,
    ...engineItems.filter((item) => item.targetChapterId !== own.targetChapterId)
  ]
}

function requireEntity(
  entityNames: ReadonlyMap<string, string>,
  entityId: string
): void {
  if (!entityNames.has(entityId)) {
    throw new AppError('NOT_FOUND', '实体不存在')
  }
}

const UNDO_LEDGER_CHANGED_MESSAGE = '修正后的账本已发生变化，无法撤销'
const UNDO_IMPACTS_RESOLVED_MESSAGE = '修正后的影响已处理，无法撤销'
const UNDO_RESOLUTION_REASON = '故事医生修正已撤销'

type FactInsert = typeof facts.$inferInsert
type FactRevealInsert = typeof factReveals.$inferInsert

type PlannedFactMutation =
  | { kind: 'suppress'; factId: string }
  | {
      kind: 'replace'
      oldFactId: string
      newFactId: string
      newFact: FactInsert
      reveal: FactRevealInsert
    }
  | {
      kind: 'assert'
      newFactId: string
      newFact: FactInsert
      reveal: FactRevealInsert
    }

interface PlannedCorrection {
  reason: string
  matchKey: string
  overridePayload: FactOverridePayload | null
  overrideTargetFactId: string | null
  summary: string
  changeSetTargetId: string
  items: ImpactItemDraft[]
  auditEntityId: string
  mutation: PlannedFactMutation
}

/**
 * Shared read-only planning/validation for preview and apply. Performs every
 * validation in the same order as apply, computes the ledger mutation, change
 * set summary/items, and audit identity without writing any row. Callers
 * decide whether to persist the returned plan.
 */
function planCorrection(
  executor: ImpactDbExecutor,
  input: FactCorrectionRequest,
  now: string,
  factories: CorrectionIdFactories = {}
): PlannedCorrection {
  const nextId = factories.idFactory ?? newId
  const chapter = executor
    .select({
      id: chapters.id,
      status: chapters.status,
      order: chapters.order,
      title: chapters.title,
      canonRevisionId: chapters.canonRevisionId
    })
    .from(chapters)
    .where(eq(chapters.id, input.chapterId))
    .get()
  if (chapter === undefined) {
    throw new AppError('NOT_FOUND', '章节不存在')
  }
  if (chapter.status !== 'canon' || chapter.canonRevisionId === null) {
    throw new AppError('INVALID_INPUT', '只有已定稿章节可以纠正事实')
  }
  const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
  if (reason.length === 0) {
    throw new AppError('INVALID_INPUT', '修正理由不能为空')
  }
  const canonRevisionId = chapter.canonRevisionId

  // Pre-change snapshot: active facts, pre-rebuild dependencies, chapters,
  // and entity names used for labels and downstream impact analysis.
  const snapshot = loadImpactSnapshot(executor)
  const entityNames = snapshot.entityNames
  const existingFactIds = new Set(snapshot.facts.map((fact) => fact.id))
  const allocateFactId = (): string => {
    const generate = factories.factIdFactory
    if (generate === undefined) {
      return newId()
    }
    let candidate = generate()
    while (existingFactIds.has(candidate)) {
      candidate = generate()
    }
    return candidate
  }

  let matchKey = ''
  let overridePayload: FactOverridePayload | null = null
  let overrideTargetFactId: string | null = null
  let summary = ''
  let changeSetTargetId = ''
  let oldSnapshot: FactSnapshot | null = null
  let newSnapshot: FactSnapshot | null = null
  let mutation: PlannedFactMutation

  if (input.action === 'suppress' || input.action === 'replace') {
    const factId = input.factId
    if (typeof factId !== 'string' || factId.length === 0) {
      throw new AppError('NOT_FOUND', '事实不存在')
    }
    const factRow = executor
      .select()
      .from(facts)
      .where(
        and(
          eq(facts.id, factId),
          eq(facts.status, 'active'),
          eq(facts.assertedInChapterId, input.chapterId)
        )
      )
      .get()
    if (factRow === undefined) {
      throw new AppError('NOT_FOUND', '事实不存在')
    }
    const oldValue = decodeFactValue(factRow.valueJson)
    oldSnapshot = toFactSnapshot(factRow.id, {
      subjectId: factRow.subjectId,
      predicate: factRow.predicate,
      objectId: factRow.objectId,
      value: oldValue,
      validFromTick: factRow.validFromTick,
      validToTick: factRow.validToTick,
      timePrecision: factRow.timePrecision,
      truthStatus: factRow.truthStatus,
      narrativeMode: factRow.narrativeMode,
      assertedInChapterId: factRow.assertedInChapterId,
      sourceQuote: factRow.sourceQuote,
      sourceRevisionId: factRow.sourceRevisionId
    })
    matchKey = factSemanticKey(oldSnapshot)
    overrideTargetFactId = factRow.id
    changeSetTargetId = factRow.id
    const oldLabel = factLabel(oldSnapshot, entityNames)

    if (input.action === 'suppress') {
      mutation = { kind: 'suppress', factId: factRow.id }
      overridePayload = null
      summary = `事实修正：抑制事实「${oldLabel}」`
    } else {
      const patch = input.patch
      if (patch !== undefined && (typeof patch !== 'object' || patch === null)) {
        throw new AppError('INVALID_INPUT', '请提供要替换的内容')
      }
      const patchObject: FactOverridePayload = patch ?? {}
      const providedKeys = Object.keys(patchObject).filter(
        (key) => (patchObject as Record<string, unknown>)[key] !== undefined
      )
      if (providedKeys.some((key) => !ALLOWED_REPLACE_KEYS.has(key))) {
        throw new AppError(
          'INVALID_INPUT',
          '替换只能修改对象、值、真值或叙事模式'
        )
      }
      if (providedKeys.length === 0) {
        throw new AppError('INVALID_INPUT', '请提供要替换的内容')
      }
      if (patchObject.objectId !== undefined && patchObject.objectId !== null) {
        requireEntity(entityNames, patchObject.objectId)
      }

      const storedPatch: FactOverridePayload = {}
      if (patchObject.objectId !== undefined) {
        storedPatch.objectId = patchObject.objectId
      }
      if (patchObject.value !== undefined) {
        storedPatch.value = patchObject.value
      }
      if (patchObject.truthStatus !== undefined) {
        storedPatch.truthStatus = patchObject.truthStatus
      }
      if (patchObject.narrativeMode !== undefined) {
        storedPatch.narrativeMode = patchObject.narrativeMode
      }
      overridePayload = storedPatch

      const newObjectId =
        patchObject.objectId !== undefined
          ? patchObject.objectId
          : factRow.objectId
      const newValue =
        patchObject.value !== undefined ? patchObject.value : oldValue
      const newTruthStatus =
        patchObject.truthStatus !== undefined
          ? patchObject.truthStatus
          : factRow.truthStatus
      const newNarrativeMode =
        patchObject.narrativeMode !== undefined
          ? patchObject.narrativeMode
          : factRow.narrativeMode

      const newFactId = allocateFactId()
      // Insert the replacement before linking `superseded_by_id` so the
      // self-referencing foreign key is always satisfied.
      const newFact: FactInsert = {
        id: newFactId,
        subjectId: factRow.subjectId,
        predicate: factRow.predicate,
        objectId: newObjectId,
        valueJson: newValue === null ? null : JSON.stringify(newValue),
        validFromTick: factRow.validFromTick,
        validToTick: factRow.validToTick,
        timePrecision: factRow.timePrecision,
        revealedInChapterId: factRow.revealedInChapterId,
        revealedInOrder: factRow.revealedInOrder,
        assertedInChapterId: factRow.assertedInChapterId,
        sourceRevisionId: factRow.sourceRevisionId,
        sourceQuote: factRow.sourceQuote,
        narrativeMode: newNarrativeMode,
        truthStatus: newTruthStatus,
        confidence: factRow.confidence,
        status: 'active',
        supersededById: null,
        createdAt: now,
        updatedAt: now
      }
      const reveal: FactRevealInsert = {
        id: nextId(),
        factId: newFactId,
        chapterId: input.chapterId,
        order: chapter.order,
        truthStatus: newTruthStatus,
        narrativeMode: newNarrativeMode,
        note: '作者修正',
        sourceRevisionId: canonRevisionId,
        createdAt: now
      }
      mutation = {
        kind: 'replace',
        oldFactId: factRow.id,
        newFactId,
        newFact,
        reveal
      }

      newSnapshot = toFactSnapshot(newFactId, {
        subjectId: factRow.subjectId,
        predicate: factRow.predicate,
        objectId: newObjectId,
        value: newValue,
        validFromTick: factRow.validFromTick,
        validToTick: factRow.validToTick,
        timePrecision: factRow.timePrecision,
        truthStatus: newTruthStatus,
        narrativeMode: newNarrativeMode,
        assertedInChapterId: input.chapterId,
        sourceQuote: factRow.sourceQuote,
        sourceRevisionId: factRow.sourceRevisionId
      })
      summary = `事实修正：替换事实「${oldLabel}」`
    }
  } else if (input.action === 'assert') {
    const assertion = input.assertion
    if (
      assertion === undefined ||
      assertion.subjectId === undefined ||
      assertion.subjectId.length === 0 ||
      assertion.predicate === undefined
    ) {
      throw new AppError('INVALID_INPUT', '补充事实需要提供主体和谓词')
    }
    requireEntity(entityNames, assertion.subjectId)
    if (assertion.objectId !== undefined && assertion.objectId !== null) {
      requireEntity(entityNames, assertion.objectId)
    }

    const subjectId = assertion.subjectId
    const predicate = assertion.predicate
    const objectId = assertion.objectId ?? null
    const value = assertion.value ?? null
    const validFromTick = assertion.validFromTick ?? null
    const validToTick = assertion.validToTick ?? null
    const timePrecision = assertion.timePrecision ?? 'unknown'
    const truthStatus = assertion.truthStatus ?? 'true'
    const narrativeMode = assertion.narrativeMode ?? 'reality'
    const normalized: FactOverridePayload = {
      subjectId,
      predicate,
      objectId,
      value,
      validFromTick,
      validToTick,
      timePrecision,
      truthStatus,
      narrativeMode
    }
    matchKey = factSemanticKey({ subjectId, predicate, objectId, value })
    overridePayload = normalized
    overrideTargetFactId = null

    const newFactId = allocateFactId()
    const sourceQuote = overrideQuote(reason)
    const newFact: FactInsert = {
      id: newFactId,
      subjectId,
      predicate,
      objectId,
      valueJson: value === null ? null : JSON.stringify(value),
      validFromTick,
      validToTick,
      timePrecision,
      revealedInChapterId: input.chapterId,
      revealedInOrder: chapter.order,
      assertedInChapterId: input.chapterId,
      sourceRevisionId: canonRevisionId,
      sourceQuote,
      narrativeMode,
      truthStatus,
      confidence: 1,
      status: 'active',
      supersededById: null,
      createdAt: now,
      updatedAt: now
    }
    const reveal: FactRevealInsert = {
      id: nextId(),
      factId: newFactId,
      chapterId: input.chapterId,
      order: chapter.order,
      truthStatus,
      narrativeMode,
      note: '作者修正',
      sourceRevisionId: canonRevisionId,
      createdAt: now
    }
    mutation = { kind: 'assert', newFactId, newFact, reveal }

    newSnapshot = toFactSnapshot(newFactId, {
      subjectId,
      predicate,
      objectId,
      value,
      validFromTick,
      validToTick,
      timePrecision,
      truthStatus,
      narrativeMode,
      assertedInChapterId: input.chapterId,
      sourceQuote,
      sourceRevisionId: canonRevisionId
    })
    changeSetTargetId = newFactId
    summary = `事实修正：补充事实「${factLabel(newSnapshot, entityNames)}」`
  } else {
    throw new AppError('INVALID_INPUT', '不支持的修正动作')
  }

  const oldFacts = oldSnapshot === null ? [] : [oldSnapshot]
  const newFacts = newSnapshot === null ? [] : [newSnapshot]
  const factsById = new Map(snapshot.facts.map((fact) => [fact.id, fact]))
  for (const fact of newFacts) {
    factsById.set(fact.id, fact)
  }
  const impact = analyzeChapterImpact({
    chapterId: input.chapterId,
    chapterOrder: chapter.order,
    oldFacts,
    newFacts,
    dependencies: snapshot.dependencies,
    factsById,
    chaptersById: snapshot.chaptersById,
    entityNames: snapshot.entityNames,
    lostForeshadowPayoffs: []
  })
  const items =
    oldSnapshot === null
      ? impact.items
      : prependOwnMismatchItem(
          buildOwnMismatchItem(chapter, oldSnapshot, entityNames),
          impact.items
        )

  const auditEntityId = oldSnapshot?.id ?? newSnapshot?.id ?? changeSetTargetId
  return {
    reason,
    matchKey,
    overridePayload,
    overrideTargetFactId,
    summary,
    changeSetTargetId,
    items,
    auditEntityId,
    mutation
  }
}

function mapPreviewItems(items: readonly ImpactItemDraft[]): ImpactPreviewItem[] {
  return items.map((item) => ({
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
}

/**
 * Applies one validated fact correction using the caller's transaction. All
 * writes (ledger mutation, override, change set/impacts/evidence, dependency
 * rebuild, ledger version bump, audit record) go through `tx`; callers own the
 * transaction boundary so multiple corrections can commit atomically.
 */
export function applyCorrectionInTx(
  tx: FactOverrideTx,
  input: FactCorrectionRequest,
  now: string,
  onPreview?: (preview: FactCorrectionPreview) => void,
  factories: CorrectionIdFactories = {}
): CorrectionApplyResult {
  const nextId = factories.idFactory ?? newId
  const planned = planCorrection(tx, input, now, factories)

  if (planned.mutation.kind === 'suppress') {
    tx.update(facts)
      .set({ status: 'retconned', supersededById: null, updatedAt: now })
      .where(eq(facts.id, planned.mutation.factId))
      .run()
  } else if (planned.mutation.kind === 'replace') {
    const { newFact, reveal, oldFactId, newFactId } = planned.mutation
    tx.insert(facts).values(newFact).run()
    tx.insert(factReveals).values(reveal).run()
    tx.update(facts)
      .set({ status: 'superseded', supersededById: newFactId, updatedAt: now })
      .where(eq(facts.id, oldFactId))
      .run()
  } else {
    const { newFact, reveal } = planned.mutation
    tx.insert(facts).values(newFact).run()
    tx.insert(factReveals).values(reveal).run()
  }

  const overrideId = nextId()
  tx.insert(factOverrides)
    .values({
      id: overrideId,
      chapterId: input.chapterId,
      revisionId: null,
      targetFactId: planned.overrideTargetFactId,
      matchKey: planned.matchKey,
      action: input.action,
      payloadJson: planned.overridePayload,
      scope: 'chapter',
      reason: planned.reason,
      status: 'active',
      createdBy: 'user',
      createdAt: now,
      updatedAt: now
    })
    .run()

  const { changeSetId } = insertChangeSetInTx(
    tx,
    {
      scope: 'fact',
      targetId: planned.changeSetTargetId,
      baseRevisionId: null,
      newRevisionId: null,
      summary: planned.summary,
      items: planned.items
    },
    now,
    nextId
  )

  rebuildRuleDependenciesInTx(tx, now, nextId)

  const projectRow = tx
    .select({ ledgerVersion: project.ledgerVersion })
    .from(project)
    .limit(1)
    .get()
  if (projectRow === undefined) {
    throw new AppError('INTERNAL', '项目不存在')
  }
  const ledgerVersion = projectRow.ledgerVersion + 1
  tx.update(project).set({ ledgerVersion }).run()

  tx.insert(auditLog)
    .values({
      id: nextId(),
      entityType: 'fact',
      entityId: planned.auditEntityId,
      action: 'update',
      beforeJson: null,
      afterJson: JSON.stringify({
        overrideId,
        action: input.action,
        matchKey: planned.matchKey
      }),
      actor: 'user',
      model: null,
      promptVersionId: null,
      reason: planned.reason,
      createdAt: now
    })
    .run()

  onPreview?.({ summary: planned.summary, items: mapPreviewItems(planned.items) })
  return { overrideId, changeSetId }
}

/**
 * Reverses one applied fact correction atomically using the caller's
 * transaction: restores the ledger facts, revokes the override, dismisses the
 * change set and its still-pending impacts, rebuilds rule dependencies, bumps
 * `project.ledger_version`, and records a `rollback` audit row. Rejects when
 * the ledger drifted or any impact item of the change set was already handled.
 */
export function undoCorrectionInTx(
  tx: FactOverrideTx,
  input: FactCorrectionUndoInput,
  now: string
): void {
  const overrideRow = tx
    .select({
      id: factOverrides.id,
      chapterId: factOverrides.chapterId,
      action: factOverrides.action,
      status: factOverrides.status
    })
    .from(factOverrides)
    .where(eq(factOverrides.id, input.overrideId))
    .get()
  if (
    overrideRow === undefined ||
    overrideRow.status !== 'active' ||
    overrideRow.chapterId !== input.chapterId ||
    overrideRow.action !== input.action
  ) {
    throw new AppError('INVALID_INPUT', UNDO_LEDGER_CHANGED_MESSAGE)
  }

  const changeSet = tx
    .select({
      id: changeSets.id,
      targetId: changeSets.targetId
    })
    .from(changeSets)
    .where(eq(changeSets.id, input.changeSetId))
    .get()
  if (changeSet === undefined) {
    throw new AppError('INVALID_INPUT', UNDO_LEDGER_CHANGED_MESSAGE)
  }

  const itemRows = tx
    .select({ id: impactItems.id, status: impactItems.status })
    .from(impactItems)
    .where(eq(impactItems.changeSetId, input.changeSetId))
    .all()
  if (itemRows.some((item) => item.status !== 'pending')) {
    throw new AppError('INVALID_INPUT', UNDO_IMPACTS_RESOLVED_MESSAGE)
  }

  let auditEntityId: string
  if (input.action === 'suppress') {
    const factId = input.targetFactId
    if (factId === null) {
      throw new AppError('INVALID_INPUT', UNDO_LEDGER_CHANGED_MESSAGE)
    }
    const factRow = tx
      .select({ id: facts.id, status: facts.status })
      .from(facts)
      .where(eq(facts.id, factId))
      .get()
    if (factRow === undefined || factRow.status !== 'retconned') {
      throw new AppError('INVALID_INPUT', UNDO_LEDGER_CHANGED_MESSAGE)
    }
    tx.update(facts)
      .set({ status: 'active', updatedAt: now })
      .where(eq(facts.id, factId))
      .run()
    auditEntityId = factId
  } else if (input.action === 'assert') {
    const newFactId = changeSet.targetId
    const factRow = tx
      .select({
        id: facts.id,
        status: facts.status,
        assertedInChapterId: facts.assertedInChapterId
      })
      .from(facts)
      .where(eq(facts.id, newFactId))
      .get()
    if (
      factRow === undefined ||
      factRow.status !== 'active' ||
      factRow.assertedInChapterId !== input.chapterId
    ) {
      throw new AppError('INVALID_INPUT', UNDO_LEDGER_CHANGED_MESSAGE)
    }
    tx.update(facts)
      .set({ status: 'retconned', updatedAt: now })
      .where(eq(facts.id, newFactId))
      .run()
    auditEntityId = newFactId
  } else if (input.action === 'replace') {
    const oldFactId = input.targetFactId
    if (oldFactId === null) {
      throw new AppError('INVALID_INPUT', UNDO_LEDGER_CHANGED_MESSAGE)
    }
    const oldFactRow = tx
      .select({
        id: facts.id,
        status: facts.status,
        supersededById: facts.supersededById
      })
      .from(facts)
      .where(eq(facts.id, oldFactId))
      .get()
    if (
      oldFactRow === undefined ||
      oldFactRow.status !== 'superseded' ||
      oldFactRow.supersededById === null
    ) {
      throw new AppError('INVALID_INPUT', UNDO_LEDGER_CHANGED_MESSAGE)
    }
    const replacementId = oldFactRow.supersededById
    const replacementRow = tx
      .select({ id: facts.id, status: facts.status })
      .from(facts)
      .where(eq(facts.id, replacementId))
      .get()
    if (replacementRow === undefined || replacementRow.status !== 'active') {
      throw new AppError('INVALID_INPUT', UNDO_LEDGER_CHANGED_MESSAGE)
    }
    tx.update(facts)
      .set({ status: 'retconned', supersededById: null, updatedAt: now })
      .where(eq(facts.id, replacementId))
      .run()
    tx.update(facts)
      .set({ status: 'active', supersededById: null, updatedAt: now })
      .where(eq(facts.id, oldFactId))
      .run()
    auditEntityId = oldFactId
  } else {
    throw new AppError('INVALID_INPUT', UNDO_LEDGER_CHANGED_MESSAGE)
  }

  tx.update(factOverrides)
    .set({ status: 'revoked', updatedAt: now })
    .where(eq(factOverrides.id, input.overrideId))
    .run()

  tx.update(changeSets)
    .set({ status: 'dismissed' })
    .where(eq(changeSets.id, input.changeSetId))
    .run()

  tx.update(impactItems)
    .set({
      status: 'dismissed',
      resolutionReason: UNDO_RESOLUTION_REASON,
      resolvedAt: now,
      updatedAt: now
    })
    .where(
      and(
        eq(impactItems.changeSetId, input.changeSetId),
        eq(impactItems.status, 'pending')
      )
    )
    .run()

  rebuildRuleDependenciesInTx(tx, now)

  const projectRow = tx
    .select({ ledgerVersion: project.ledgerVersion })
    .from(project)
    .limit(1)
    .get()
  if (projectRow === undefined) {
    throw new AppError('INTERNAL', '项目不存在')
  }
  tx.update(project)
    .set({ ledgerVersion: projectRow.ledgerVersion + 1 })
    .run()

  tx.insert(auditLog)
    .values({
      id: newId(),
      entityType: 'fact',
      entityId: auditEntityId,
      action: 'rollback',
      beforeJson: null,
      afterJson: JSON.stringify({
        overrideId: input.overrideId,
        changeSetId: input.changeSetId,
        action: input.action
      }),
      actor: 'user',
      model: null,
      promptVersionId: null,
      reason: UNDO_RESOLUTION_REASON,
      createdAt: now
    })
    .run()
}

/**
 * Persistent fact overrides and immediate Canon fact corrections
 * (docs/02-data-model.md §4.7). Immediate corrections run in one transaction
 * that applies the ledger history mutation, override row, change set/impacts,
 * dependency rebuild, ledger version bump, and audit record together.
 */
export class FactOverrideRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  /**
   * Active overrides that apply to one chapter: chapter-scoped rows for the
   * chapter plus project-scoped rows, in creation (`rowid`) order. Revision
   * scope is deferred in M5 and ignored. Corrupt payloads are skipped rather
   * than crashing analysis.
   */
  listActiveForChapter(chapterId: string): ActiveFactOverride[] {
    const rows = this.db
      .select(overrideSelection())
      .from(factOverrides)
      .where(
        and(
          eq(factOverrides.status, 'active'),
          or(
            eq(factOverrides.scope, 'project'),
            and(
              eq(factOverrides.scope, 'chapter'),
              eq(factOverrides.chapterId, chapterId)
            )
          )
        )
      )
      .orderBy(sql`fact_overrides.rowid asc`)
      .all()

    const active: ActiveFactOverride[] = []
    for (const row of rows) {
      const parsed = parsePayloadText(row.payloadText)
      if (!parsed.ok) {
        continue
      }
      active.push({
        id: row.id,
        chapterId: row.chapterId,
        action: row.action,
        matchKey: row.matchKey,
        payload: parsed.payload,
        reason: row.reason,
        scope: row.scope
      })
    }
    return active
  }

  /**
   * Facts panel read model: active facts asserted in the chapter with entity
   * names and decoded values, active chapter overrides newest first, and all
   * entity options ordered by name.
   */
  getChapterFacts(chapterId: string): ChapterFactsView {
    const chapter = this.db
      .select({
        status: chapters.status,
        canonRevisionId: chapters.canonRevisionId
      })
      .from(chapters)
      .where(eq(chapters.id, chapterId))
      .get()
    if (chapter === undefined) {
      throw new AppError('NOT_FOUND', '章节不存在')
    }

    const entityRows = this.db
      .select({ id: entities.id, name: entities.name, type: entities.type })
      .from(entities)
      .orderBy(asc(entities.name), sql`entities.rowid asc`)
      .all()
    const entityNames = new Map(entityRows.map((row) => [row.id, row.name]))

    const factRows = this.db
      .select()
      .from(facts)
      .where(
        and(
          eq(facts.assertedInChapterId, chapterId),
          eq(facts.status, 'active')
        )
      )
      .orderBy(asc(facts.createdAt), sql`facts.rowid asc`)
      .all()
    const factViews: ChapterFactView[] = factRows.map((row) => {
      const subjectName =
        row.subjectId === null
          ? '世界'
          : (entityNames.get(row.subjectId) ?? row.subjectId)
      const objectName =
        row.objectId === null
          ? null
          : (entityNames.get(row.objectId) ?? row.objectId)
      return {
        id: row.id,
        subjectId: row.subjectId ?? '',
        subjectName,
        predicate: row.predicate,
        objectId: row.objectId,
        objectName,
        value: decodeFactValue(row.valueJson),
        truthStatus: row.truthStatus,
        narrativeMode: row.narrativeMode,
        validFromTick: row.validFromTick,
        validToTick: row.validToTick,
        timePrecision: row.timePrecision,
        quote: row.sourceQuote,
        createdAt: row.createdAt
      }
    })

    const overrideRows = this.db
      .select(overrideSelection())
      .from(factOverrides)
      .where(
        and(
          eq(factOverrides.chapterId, chapterId),
          eq(factOverrides.status, 'active')
        )
      )
      .orderBy(desc(factOverrides.createdAt), sql`fact_overrides.rowid desc`)
      .all()
    const overrideViews: FactOverrideView[] = overrideRows.map((row) => {
      const parsed = parsePayloadText(row.payloadText)
      return {
        id: row.id,
        chapterId: row.chapterId,
        revisionId: row.revisionId,
        targetFactId: row.targetFactId,
        matchKey: row.matchKey,
        action: row.action,
        payload: parsed.ok ? parsed.payload : null,
        scope: row.scope,
        reason: row.reason,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt
      }
    })

    return {
      chapterId,
      canonRevisionId: chapter.canonRevisionId,
      editable: chapter.status === 'canon' && chapter.canonRevisionId !== null,
      facts: factViews,
      overrides: overrideViews,
      entities: entityRows.map((row) => ({
        id: row.id,
        name: row.name,
        type: row.type
      }))
    }
  }


  /**
   * Pure preview of one immediate fact correction: validates with the same
   * rules/errors as apply and returns the change-set summary and mapped impact
   * items without writing any row, dependency, ledger version, or audit entry.
   */
  previewCorrection(input: FactCorrectionRequest): FactCorrectionPreview {
    const planned = planCorrection(this.db, input, nowIso(), createPreviewIdFactories())
    return {
      summary: planned.summary,
      items: mapPreviewItems(planned.items)
    }
  }

  /**
   * Sequential preview of a correction batch: applies each correction through
   * the same `applyCorrectionInTx` path inside one transaction, capturing the
   * per-step summary/items, then always rolls the transaction back. This
   * mirrors apply-side ledger mutation and dependency rebuilds between steps
   * without writing any row; any validation/DB error propagates and rolls back.
   */
  previewCorrections(inputs: FactCorrectionRequest[]): FactCorrectionPreview[] {
    if (inputs.length === 0) {
      return []
    }
    const now = nowIso()
    const previews: FactCorrectionPreview[] = []
    const rollbackSentinel = { previewCorrectionsRollback: true }
    const factories = createPreviewIdFactories()
    try {
      this.db.transaction((tx) => {
        for (const input of inputs) {
          applyCorrectionInTx(
            tx,
            input,
            now,
            (preview) => {
              previews.push(preview)
            },
            factories
          )
        }
        throw rollbackSentinel
      })
    } catch (error) {
      if (error !== rollbackSentinel) {
        throw error
      }
    }
    return previews
  }

  /**
   * Applies corrections in input order inside one transaction. Any failure
   * rolls back every earlier correction; one timestamp is shared by the batch.
   */
  applyCorrections(inputs: FactCorrectionRequest[]): CorrectionApplyResult[] {
    const now = nowIso()
    return this.db.transaction((tx) =>
      inputs.map((input) => applyCorrectionInTx(tx, input, now))
    )
  }

  /**
   * Applies one immediate fact correction on a canon chapter inside a single
   * transaction. Any validation or write failure rolls back the override row,
   * ledger mutation/reveal, change set/impacts/evidence, stale marks,
   * dependency rebuild, ledger version bump, and audit record together.
   */
  applyCorrection(input: FactCorrectionRequest): void {
    this.applyCorrections([input])
  }
}
