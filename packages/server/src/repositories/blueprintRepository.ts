import {
  AppError,
  BlueprintIntakeSchema,
  BlueprintDirectionSchema,
  type BlueprintResume,
  newId,
  nowIso,
  type AnchorHardness,
  type AnchorWindow,
  type AnchorRow,
  type BibleEntryRow,
  type BlueprintDraft,
  type BlueprintView,
  type EntityRow,
  type PlanItemRow,
  type PlanItemStatus,
  type PlanLevel,
  type StoryContract
} from '@novel-studio/core'
import { asc, eq, isNull, sql } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  anchors,
  auditLog,
  bibleEntries,
  chapters,
  entities,
  entityAliases,
  jobs,
  planItems,
  planRevisions,
  project as projectTable,
  volumes
} from '../db/projectSchema'
import type { SqliteDatabase } from '../db/sqlite'

/** Editable anchor fields for the blueprint review UI. */
export interface BlueprintAnchorPatch extends AnchorWindow {
  title?: string
  description?: string
  hardness?: AnchorHardness
}

export interface BlueprintEntityPatch {
  name?: string
  summary?: string
}

export interface BlueprintBibleEntryPatch {
  title?: string
  content?: string
}

export interface BlueprintPlanItemPatch {
  title?: string
  summary?: string
  beats?: string[]
  status?: PlanItemStatus
}

/** Input for adding a user-authored node to the plan tree. */
export interface BlueprintPlanItemAddInput {
  parentId: string | null
  level: PlanLevel
  title: string
  summary?: string
  beats?: string[]
}

export type BlueprintPlanItemMoveDirection = 'up' | 'down'

/** Top level is always a volume; a chapter is a leaf. */
function isValidPlanChild(parentLevel: PlanLevel | null, level: PlanLevel): boolean {
  if (parentLevel === null) {
    return level === 'volume'
  }
  if (parentLevel === 'volume') {
    return level === 'arc' || level === 'chapter'
  }
  if (parentLevel === 'arc') {
    return level === 'chapter'
  }
  return false
}

interface FlatDraftPlanItem {
  id: string
  parentId: string | null
  level: PlanLevel
  title: string
  summary: string
  beats: string[]
  order: number
}

const EMPTY_STORY_CONTRACT: StoryContract = {
  genre: '',
  tone: '',
  themes: [],
  audience: '',
  endingDirection: ''
}

function emptyStoryContract(): StoryContract {
  return { ...EMPTY_STORY_CONTRACT, themes: [] }
}

/**
 * Hydrates a complete story contract from persisted JSON. Real projects start
 * with `'{}'`, and older/partial rows may miss fields, so every value falls
 * back to the empty contract rather than leaking `undefined` into the view.
 */
function parseStoryContract(raw: string | null): StoryContract {
  const contract = emptyStoryContract()
  if (raw === null) {
    return contract
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return contract
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return contract
  }

  const record = parsed as Record<string, unknown>
  if (typeof record.genre === 'string') contract.genre = record.genre
  if (typeof record.tone === 'string') contract.tone = record.tone
  if (Array.isArray(record.themes)) {
    contract.themes = record.themes.filter((theme): theme is string => typeof theme === 'string')
  }
  if (typeof record.audience === 'string') contract.audience = record.audience
  if (typeof record.endingDirection === 'string') {
    contract.endingDirection = record.endingDirection
  }
  return contract
}

function isEmptyStoryContract(contract: StoryContract): boolean {
  return (
    contract.genre === '' &&
    contract.tone === '' &&
    contract.themes.length === 0 &&
    contract.audience === '' &&
    contract.endingDirection === ''
  )
}

/**
 * Reads and writes the M1 blueprint rows in a single project database:
 * `entities` (+ aliases), `bible_entries`, `anchors`, and the flattened
 * `plan_items` tree. `saveDraft` replaces the whole blueprint atomically.
 */
export class BlueprintRepository {
  private readonly db: BetterSQLite3Database

  constructor(sqlite: SqliteDatabase) {
    this.db = drizzle(sqlite)
  }

  /**
   * Replaces the persisted blueprint with `draft` in one transaction. Entity
   * keys are mapped to fresh UUIDs, Bible entries resolve their optional entity
   * reference, anchors keep their target chapters, and the nested plan tree is
   * flattened into parent/order rows. Any invalid key or constraint failure
   * rolls back every delete and insert.
   */
  saveDraft(draft: BlueprintDraft): BlueprintView {
    const projectRow = this.db.select({ id: projectTable.id }).from(projectTable).get()
    if (projectRow === undefined) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
    if (this.hasMaterializedPlan()) {
      throw new AppError('INVALID_INPUT', '已有章节草稿或定稿，不能重新生成蓝图')
    }

    const now = nowIso()
    const entityIds = new Map<string, string>()
    for (const entity of draft.entities) {
      if (entityIds.has(entity.key)) {
        throw new AppError('INVALID_INPUT', `实体 key 重复：${entity.key}`)
      }
      entityIds.set(entity.key, newId())
    }

    const bibleEntityIds = draft.bibleEntries.map((entry) => {
      if (entry.entityKey === null) {
        return null
      }
      const entityId = entityIds.get(entry.entityKey)
      if (entityId === undefined) {
        throw new AppError('INVALID_INPUT', `设定引用了未知实体：${entry.entityKey}`)
      }
      return entityId
    })

    const flatPlan: FlatDraftPlanItem[] = []
    const planKeys = new Set<string>()
    const visit = (item: BlueprintDraft['plan'][number], parentId: string | null, order: number) => {
      if (planKeys.has(item.key)) {
        throw new AppError('INVALID_INPUT', `规划 key 重复：${item.key}`)
      }
      planKeys.add(item.key)

      const id = newId()
      flatPlan.push({
        id,
        parentId,
        level: item.level,
        title: item.title,
        summary: item.summary,
        beats: [...item.beats],
        order
      })
      item.children.forEach((child, index) => visit(child, id, index))
    }
    draft.plan.forEach((item, index) => visit(item, null, index))

    this.db.transaction((tx) => {
      // Delete in FK-safe order; plan revisions cascade from plan items, but the
      // explicit delete keeps this replace correct if revisions gain rows.
      tx.delete(planRevisions).run()
      tx.delete(planItems).run()
      tx.delete(anchors).run()
      tx.delete(bibleEntries).run()
      tx.delete(entityAliases).run()
      tx.delete(entities).run()

      for (const entity of draft.entities) {
        const id = entityIds.get(entity.key)
        if (id === undefined) {
          throw new AppError('INTERNAL', `实体映射缺失：${entity.key}`)
        }
        tx.insert(entities)
          .values({
            id,
            type: entity.type,
            name: entity.name,
            aliasesJson: [...entity.aliases],
            summary: entity.summary,
            status: 'active',
            mergedIntoId: null,
            createdAt: now,
            updatedAt: now
          })
          .run()
        for (const alias of entity.aliases) {
          tx.insert(entityAliases)
            .values({ id: newId(), entityId: id, alias, kind: 'name', createdAt: now })
            .run()
        }
      }

      draft.bibleEntries.forEach((entry, index) => {
        tx.insert(bibleEntries)
          .values({
            id: newId(),
            entityId: bibleEntityIds[index] ?? null,
            kind: entry.kind,
            title: entry.title,
            content: entry.content,
            version: 1,
            source: 'ai',
            status: 'active',
            createdAt: now,
            updatedAt: now
          })
          .run()
      })

      for (const anchor of draft.anchors) {
        tx.insert(anchors)
          .values({
            id: newId(),
            title: anchor.title,
            description: anchor.description,
            type: anchor.type,
            hardness: anchor.hardness,
            status: 'planned',
            source: 'ai',
            approvedAt: null,
            targetChapterStart: anchor.targetChapterStart ?? null,
            targetChapterEnd: anchor.targetChapterEnd ?? null,
            createdAt: now,
            updatedAt: now
          })
          .run()
      }

      // `flatPlan` is DFS pre-order, so every parent is inserted before its
      // children and the self-referential FK holds at each statement.
      for (const item of flatPlan) {
        tx.insert(planItems)
          .values({
            id: item.id,
            parentId: item.parentId,
            level: item.level,
            order: item.order,
            title: item.title,
            summary: item.summary,
            beatsJson: item.beats,
            status: 'proposed',
            version: 1,
            source: 'ai',
            approvedAt: null,
            createdAt: now,
            updatedAt: now
          })
          .run()
      }

      const updated = tx
        .update(projectTable)
        .set({
          premise: draft.premise,
          storyContractJson: JSON.stringify(draft.storyContract),
          updatedAt: now
        })
        .where(eq(projectTable.id, projectRow.id))
        .run()
      if (updated.changes === 0) {
        throw new AppError('NOT_FOUND', '项目不存在')
      }
    })

    return this.requireView()
  }

  /** Read only the newest attempt. Never resurrect an earlier seed's directions. */
  resume(): BlueprintResume {
    const seed = this.seed()
    const latest = this.db.select({
      id: jobs.id, target: jobs.targetType, status: jobs.status,
      input: jobs.inputJson, output: jobs.outputJson
    }).from(jobs).where(eq(jobs.type, 'blueprint')).orderBy(sql`rowid DESC`).limit(1).get()
    const fallback = { seed, attemptId: latest?.id ?? null, intake: null, directionId: null }
    if (!latest) return fallback

    // Legacy jobs may have missing or malformed payloads. The original seed
    // remains usable even if we cannot validate an AI response.
    try {
      const input = JSON.parse(latest.input ?? 'null')
      if (latest.target === 'intake' && latest.status === 'done' && input?.seed === seed) {
        const intake = BlueprintIntakeSchema.parse(JSON.parse(latest.output ?? 'null'))
        return { ...fallback, intake }
      }
      if (latest.target === 'generate') {
        const intake = BlueprintIntakeSchema.parse(input?.intake)
        const direction = BlueprintDirectionSchema.safeParse(input?.direction)
        const directionId = direction.success && intake.directions.some(d => d.id === direction.data.id)
          ? direction.data.id : null
        return { ...fallback, intake, directionId }
      }
    } catch {
      return fallback
    }
    return fallback
  }

  seed(): string {
    return this.db.select({ seed: projectTable.seedText }).from(projectTable).get()?.seed ?? ''
  }

  /**
   * Persists the user's original story seed verbatim on the single project row.
   * Intake runs from this content truth, so a failed or cancelled AI job never
   * loses the author's words.
   */
  saveSeed(seed: string): void {
    const projectRow = this.db.select({ id: projectTable.id }).from(projectTable).get()
    if (projectRow === undefined) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }

    const updated = this.db
      .update(projectTable)
      .set({ seedText: seed, updatedAt: nowIso() })
      .where(eq(projectTable.id, projectRow.id))
      .run()
    if (updated.changes === 0) {
      throw new AppError('NOT_FOUND', '项目不存在')
    }
  }

  /** Returns the hydrated blueprint, or null before any draft has been saved. */
  get(): BlueprintView | null {
    const projectRow = this.db.select().from(projectTable).get()
    if (projectRow === undefined) {
      return null
    }

    const entityRows = this.db
      .select()
      .from(entities)
      .orderBy(asc(entities.createdAt), sql`rowid asc`)
      .all()
    const bibleEntryRows = this.db
      .select()
      .from(bibleEntries)
      .orderBy(asc(bibleEntries.createdAt), sql`rowid asc`)
      .all()
    const anchorRows = this.db
      .select()
      .from(anchors)
      .orderBy(asc(anchors.createdAt), sql`rowid asc`)
      .all()
    const planItemRows = this.db
      .select()
      .from(planItems)
      .orderBy(asc(planItems.order), asc(planItems.createdAt), sql`rowid asc`)
      .all()

    const storyContract = parseStoryContract(projectRow.storyContractJson)
    const isEmpty =
      projectRow.premise === null &&
      isEmptyStoryContract(storyContract) &&
      entityRows.length === 0 &&
      bibleEntryRows.length === 0 &&
      anchorRows.length === 0 &&
      planItemRows.length === 0
    if (isEmpty) {
      return null
    }

    const mappedEntities: EntityRow[] = entityRows.map((row) => ({
      id: row.id,
      type: row.type,
      name: row.name,
      aliases: row.aliasesJson,
      summary: row.summary ?? '',
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt
    }))
    const mappedBibleEntries: BibleEntryRow[] = bibleEntryRows.map((row) => ({
      id: row.id,
      entityId: row.entityId,
      kind: row.kind,
      title: row.title ?? '',
      content: row.content,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt
    }))
    const mappedAnchors: AnchorRow[] = anchorRows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description ?? '',
      type: row.type,
      hardness: row.hardness,
      status: row.status,
      ...(row.targetChapterStart != null ? { targetChapterStart: row.targetChapterStart } : {}),
      ...(row.targetChapterEnd != null ? { targetChapterEnd: row.targetChapterEnd } : {}),
      approvedAt: row.approvedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt
    }))
    const mappedPlanItems: PlanItemRow[] = planItemRows.map((row) => ({
      id: row.id,
      parentId: row.parentId,
      level: row.level,
      title: row.title,
      summary: row.summary ?? '',
      beats: row.beatsJson ?? [],
      status: row.status,
      order: row.order,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt
    }))

    const mustAnchorCount = anchorRows.filter((row) => row.hardness === 'must').length
    const approvedMustAnchorCount = anchorRows.filter(
      (row) => row.hardness === 'must' && row.approvedAt !== null
    ).length
    const approved =
      mappedPlanItems.length > 0 &&
      mustAnchorCount > 0 &&
      approvedMustAnchorCount === mustAnchorCount &&
      mappedPlanItems.every((item) => item.status === 'approved')

    return {
      ...(projectRow.seedText ? { seed: projectRow.seedText } : {}),
      premise: projectRow.premise ?? '',
      storyContract,
      entities: mappedEntities,
      bibleEntries: mappedBibleEntries,
      anchors: mappedAnchors,
      planItems: mappedPlanItems,
      mustAnchorCount,
      approvedMustAnchorCount,
      approved
    }
  }

  /** Marks one anchor approved without touching any other approval state. */
  approveAnchor(anchorId: string): BlueprintView {
    const now = nowIso()
    const updated = this.db
      .update(anchors)
      .set({ approvedAt: now, updatedAt: now })
      .where(eq(anchors.id, anchorId))
      .run()
    if (updated.changes === 0) {
      throw new AppError('NOT_FOUND', '锚点不存在')
    }
    return this.requireView()
  }

  updateAnchor(id: string, patch: BlueprintAnchorPatch): BlueprintView {
    const values: Partial<typeof anchors.$inferInsert> = { updatedAt: nowIso() }
    if (patch.title !== undefined) values.title = patch.title
    if (patch.description !== undefined) values.description = patch.description
    if (patch.hardness !== undefined) values.hardness = patch.hardness

    if (patch.targetChapterStart !== undefined || patch.targetChapterEnd !== undefined) {
      const current = this.db.select().from(anchors).where(eq(anchors.id, id)).get()
      if (!current) throw new AppError('NOT_FOUND', '锚点不存在')
      const { targetChapterStart: start, targetChapterEnd: end } = { ...current, ...patch }
      if (start != null && end != null && start > end) {
        throw new AppError('INVALID_INPUT', '截止章不得早于生效章')
      }
      if (patch.targetChapterStart !== undefined) values.targetChapterStart = start
      if (patch.targetChapterEnd !== undefined) values.targetChapterEnd = end
    }

    const updated = this.db.update(anchors).set(values).where(eq(anchors.id, id)).run()
    if (updated.changes === 0) {
      throw new AppError('NOT_FOUND', '锚点不存在')
    }
    return this.requireView()
  }

  addEntity(input: { type: 'character' | 'item'; name: string; summary: string }): BlueprintView {
    const view = this.requireView()
    if (view.approved) throw new AppError('INVALID_INPUT', '蓝图已批准，不能直接新增角色或物件')
    this.assertPlanEditable()
    const name = input.name.trim()
    if (!name || view.entities.some((entity) =>
      [entity.name, ...entity.aliases].some((value) => value.trim() === name))) {
      throw new AppError('INVALID_INPUT', '名称不能为空，也不能与已有名称或别名重复')
    }
    const now = nowIso()
    this.db.insert(entities).values({
      id: newId(), type: input.type, name, summary: input.summary.trim(),
      aliasesJson: [], status: 'active', mergedIntoId: null, createdAt: now, updatedAt: now
    }).run()
    return this.requireView()
  }

  updateEntity(id: string, patch: BlueprintEntityPatch): BlueprintView {
    const values: Partial<typeof entities.$inferInsert> = { updatedAt: nowIso() }
    if (patch.name !== undefined) values.name = patch.name
    if (patch.summary !== undefined) values.summary = patch.summary

    const updated = this.db.update(entities).set(values).where(eq(entities.id, id)).run()
    if (updated.changes === 0) {
      throw new AppError('NOT_FOUND', '实体不存在')
    }
    return this.requireView()
  }

  updateBibleEntry(id: string, patch: BlueprintBibleEntryPatch): BlueprintView {
    const values: Partial<typeof bibleEntries.$inferInsert> = { updatedAt: nowIso() }
    if (patch.title !== undefined) values.title = patch.title
    if (patch.content !== undefined) values.content = patch.content

    const updated = this.db.update(bibleEntries).set(values).where(eq(bibleEntries.id, id)).run()
    if (updated.changes === 0) {
      throw new AppError('NOT_FOUND', '设定不存在')
    }
    return this.requireView()
  }

  updatePlanItem(id: string, patch: BlueprintPlanItemPatch): BlueprintView {
    this.assertPlanEditable()

    const now = nowIso()
    const values: Partial<typeof planItems.$inferInsert> = { updatedAt: now }
    if (patch.title !== undefined) values.title = patch.title
    if (patch.summary !== undefined) values.summary = patch.summary
    if (patch.beats !== undefined) values.beatsJson = [...patch.beats]
    if (patch.status !== undefined) {
      values.status = patch.status
      values.approvedAt = patch.status === 'approved' ? now : null
    }

    const updated = this.db.update(planItems).set(values).where(eq(planItems.id, id)).run()
    if (updated.changes === 0) {
      throw new AppError('NOT_FOUND', '规划项不存在')
    }
    return this.requireView()
  }

  /**
   * Appends a user-authored plan node under `parentId` (or at the root as a
   * volume). New nodes start as `proposed` so an approved blueprint requires
   * explicit re-approval after structural edits.
   */
  addPlanItem(input: BlueprintPlanItemAddInput): BlueprintView {
    this.assertPlanEditable()

    const title = input.title.trim()
    if (title.length === 0) {
      throw new AppError('INVALID_INPUT', '规划标题不能为空')
    }

    let parentLevel: PlanLevel | null = null
    if (input.parentId !== null) {
      const parent = this.db
        .select({ id: planItems.id, level: planItems.level })
        .from(planItems)
        .where(eq(planItems.id, input.parentId))
        .get()
      if (parent === undefined) {
        throw new AppError('NOT_FOUND', '父规划项不存在')
      }
      parentLevel = parent.level
    }
    if (!isValidPlanChild(parentLevel, input.level)) {
      throw new AppError('INVALID_INPUT', '规划层级无效')
    }

    const siblings = this.planSiblings(input.parentId)
    const nextOrder = siblings.reduce((max, sibling) => Math.max(max, sibling.order), -1) + 1
    const now = nowIso()
    this.db
      .insert(planItems)
      .values({
        id: newId(),
        parentId: input.parentId,
        level: input.level,
        order: nextOrder,
        title,
        summary: input.summary ?? '',
        beatsJson: [...(input.beats ?? [])],
        status: 'proposed',
        version: 1,
        source: 'user',
        approvedAt: null,
        createdAt: now,
        updatedAt: now
      })
      .run()
    return this.requireView()
  }

  /**
   * Deletes a plan node; foreign-key cascades remove its descendants and plan
   * revisions. Remaining siblings are renumbered densely from zero.
   */
  deletePlanItem(id: string): BlueprintView {
    this.assertPlanEditable()

    const target = this.db
      .select({ id: planItems.id, parentId: planItems.parentId })
      .from(planItems)
      .where(eq(planItems.id, id))
      .get()
    if (target === undefined) {
      throw new AppError('NOT_FOUND', '规划项不存在')
    }

    this.db.transaction((tx) => {
      tx.delete(planItems).where(eq(planItems.id, id)).run()
      const remaining = tx
        .select({ id: planItems.id, order: planItems.order })
        .from(planItems)
        .where(
          target.parentId === null
            ? isNull(planItems.parentId)
            : eq(planItems.parentId, target.parentId)
        )
        .orderBy(asc(planItems.order), asc(planItems.createdAt), sql`rowid asc`)
        .all()
      remaining.forEach((sibling, index) => {
        if (sibling.order !== index) {
          tx.update(planItems).set({ order: index }).where(eq(planItems.id, sibling.id)).run()
        }
      })
    })
    return this.requireView()
  }

  /**
   * Swaps a plan node with its previous/next sibling, then renumbers the
   * sibling group densely. Moving past either end leaves the tree unchanged.
   */
  movePlanItem(id: string, direction: BlueprintPlanItemMoveDirection): BlueprintView {
    this.assertPlanEditable()

    const row = this.db
      .select({ parentId: planItems.parentId })
      .from(planItems)
      .where(eq(planItems.id, id))
      .get()
    if (row === undefined) {
      throw new AppError('NOT_FOUND', '规划项不存在')
    }

    const siblings = this.planSiblings(row.parentId)
    const index = siblings.findIndex((sibling) => sibling.id === id)
    const targetIndex = direction === 'up' ? index - 1 : index + 1
    if (targetIndex < 0 || targetIndex >= siblings.length) {
      return this.requireView()
    }

    const reordered = [...siblings]
    ;[reordered[index], reordered[targetIndex]] = [reordered[targetIndex], reordered[index]]
    this.db.transaction((tx) => {
      reordered.forEach((sibling, position) => {
        if (sibling.order !== position) {
          tx.update(planItems).set({ order: position }).where(eq(planItems.id, sibling.id)).run()
        }
      })
    })
    return this.requireView()
  }

  /**
   * Moves a plan node (and its subtree) under another valid parent, appending
   * it after the target siblings and renumbering the remaining old siblings
   * densely. Moving to the current parent is a no-op.
   */
  reparentPlanItem(id: string, parentId: string | null): BlueprintView {
    this.assertPlanEditable()

    const node = this.db
      .select({ id: planItems.id, parentId: planItems.parentId, level: planItems.level })
      .from(planItems)
      .where(eq(planItems.id, id))
      .get()
    if (node === undefined) {
      throw new AppError('NOT_FOUND', '规划项不存在')
    }
    if (node.parentId === parentId) {
      return this.requireView()
    }

    let parentLevel: PlanLevel | null = null
    if (parentId !== null) {
      const parent = this.db
        .select({ id: planItems.id, level: planItems.level })
        .from(planItems)
        .where(eq(planItems.id, parentId))
        .get()
      if (parent === undefined) {
        throw new AppError('NOT_FOUND', '父规划项不存在')
      }
      parentLevel = parent.level
    }
    if (!isValidPlanChild(parentLevel, node.level)) {
      throw new AppError('INVALID_INPUT', '规划层级无效')
    }
    if (parentId !== null && this.isSelfOrDescendant(parentId, id)) {
      throw new AppError('INVALID_INPUT', '不能移动到自身或子节点下')
    }

    const oldSiblings = this.planSiblings(node.parentId).filter((sibling) => sibling.id !== id)
    const targetSiblings = this.planSiblings(parentId)
    const nextOrder = targetSiblings.reduce((max, sibling) => Math.max(max, sibling.order), -1) + 1
    const now = nowIso()
    this.db.transaction((tx) => {
      tx.update(planItems)
        .set({ parentId, order: nextOrder, updatedAt: now })
        .where(eq(planItems.id, id))
        .run()
      oldSiblings.forEach((sibling, index) => {
        if (sibling.order !== index) {
          tx.update(planItems).set({ order: index }).where(eq(planItems.id, sibling.id)).run()
        }
      })
    })
    return this.requireView()
  }

  /** True when `candidateId` equals `nodeId` or sits below it in the plan tree. */
  private isSelfOrDescendant(candidateId: string, nodeId: string): boolean {
    if (candidateId === nodeId) {
      return true
    }
    const parentById = new Map<string, string | null>()
    for (const row of this.db
      .select({ id: planItems.id, parentId: planItems.parentId })
      .from(planItems)
      .all()) {
      parentById.set(row.id, row.parentId)
    }
    const visited = new Set<string>()
    let current: string | null | undefined = parentById.get(candidateId)
    while (current !== null && current !== undefined && !visited.has(current)) {
      if (current === nodeId) {
        return true
      }
      visited.add(current)
      current = parentById.get(current)
    }
    return false
  }

  private assertPlanEditable(): void {
    if (this.hasMaterializedPlan()) {
      throw new AppError('INVALID_INPUT', '章节已开始生成，不能直接修改规划')
    }
  }

  private planSiblings(parentId: string | null): Array<{ id: string; order: number }> {
    return this.db
      .select({ id: planItems.id, order: planItems.order })
      .from(planItems)
      .where(parentId === null ? isNull(planItems.parentId) : eq(planItems.parentId, parentId))
      .orderBy(asc(planItems.order), asc(planItems.createdAt), sql`rowid asc`)
      .all()
  }

  /**
   * Approves every plan item once at least one `must` anchor exists and all of
   * them are approved. Records a `plan`/`approve` audit row.
   */
  approve(): BlueprintView {
    const view = this.get()
    if (
      view === null ||
      view.planItems.length === 0 ||
      view.mustAnchorCount === 0 ||
      view.approvedMustAnchorCount !== view.mustAnchorCount
    ) {
      throw new AppError('BLUEPRINT_NOT_READY', '请先批准全部必选锚点并生成规划')
    }

    const now = nowIso()
    this.db.transaction((tx) => {
      tx.update(planItems)
        .set({ status: 'approved', approvedAt: now, updatedAt: now })
        .run()
      tx.insert(auditLog)
        .values({
          id: newId(),
          entityType: 'plan',
          entityId: null,
          action: 'approve',
          actor: 'user',
          beforeJson: null,
          afterJson: JSON.stringify({ approved: true, planItemCount: view.planItems.length }),
          model: null,
          promptVersionId: null,
          reason: null,
          createdAt: now
        })
        .run()
    })

    return this.requireView()
  }

  private requireView(): BlueprintView {
    const view = this.get()
    if (view === null) {
      throw new AppError('INTERNAL', '蓝图数据不存在')
    }
    return view
  }

  /**
   * Once any volume or chapter row exists the plan tree is locked to prevent
   * drift. A volume-only approved plan materializes `volumes` without chapter
   * rows, so checking chapters alone would let a regeneration delete and
   * recreate the plan items those volumes mirror.
   */
  private hasMaterializedPlan(): boolean {
    const chapter = this.db.select({ id: chapters.id }).from(chapters).limit(1).get()
    if (chapter !== undefined) {
      return true
    }
    return this.db.select({ id: volumes.id }).from(volumes).limit(1).get() !== undefined
  }
}
