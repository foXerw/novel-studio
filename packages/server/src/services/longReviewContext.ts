import type {
  ChapterContextSection,
  ChapterStatus,
  FactPredicate,
  NarrativeMode,
  TruthStatus
} from '@novel-studio/core'
import { estimateTokens } from '../ai/tokens'

/** Default included-token ceiling for a volume (L2) review context. */
export const L2_CONTEXT_BUDGET_TOKENS = 12000

/** Default included-token ceiling for a book (L3) review context. */
export const L3_CONTEXT_BUDGET_TOKENS = 16000

/**
 * Budgeted, prose-free context for a volume-level (L2) or book-level (L3)
 * review. The shape matches `ChapterContextPreview` so prompt builders and
 * inspectors treat all review contexts uniformly.
 */
export interface LongReviewContext {
  sections: ChapterContextSection[]
  totalEstimatedTokens: number
  budgetTokens: number
  droppedFor: string[]
}

/** One chapter as seen by long-review context builders (pure, no DB). */
export interface LongReviewChapterInfo {
  id: string
  order: number
  title: string
  status: ChapterStatus
  summary: string | null
  stale: boolean
  planTitle: string | null
  planSummary: string | null
  planBeats: string[]
}

/** One volume with its chapters, used by both L2 and L3 contexts. */
export interface LongReviewVolumeInfo {
  id: string
  title: string
  order: number
  summary: string | null
  chapters: LongReviewChapterInfo[]
}

/** One ledger fact as seen by long-review context builders. */
export interface LongReviewFactInfo {
  subjectId: string | null
  predicate: FactPredicate
  objectId: string | null
  value: string | null
  truthStatus: TruthStatus
  narrativeMode: NarrativeMode
  validFromTick: number | null
  validToTick: number | null
  quote: string | null
  revealedInOrder: number | null
}

/** One foreshadow row as seen by long-review context builders. */
export interface LongReviewForeshadowInfo {
  title: string
  description: string | null
  status: string
  plantedInOrder: number | null
  dueByOrder: number | null
  importance: string
}

/** One entity used for character cards and fact entity-name resolution. */
export interface LongReviewEntityInfo {
  id: string
  name: string
  type: string
  summary: string
}

export interface VolumeReviewContextInput {
  projectTitle: string
  volume: LongReviewVolumeInfo
  facts: LongReviewFactInfo[]
  foreshadows: LongReviewForeshadowInfo[]
  entities: LongReviewEntityInfo[]
  budgetTokens?: number
}

export interface BookReviewContextInput {
  projectTitle: string
  premise: string
  storyContract: {
    genre: string
    tone: string
    themes: string[]
    audience: string
    endingDirection: string
  } | null
  volumes: LongReviewVolumeInfo[]
  facts: LongReviewFactInfo[]
  foreshadows: LongReviewForeshadowInfo[]
  entities: LongReviewEntityInfo[]
  budgetTokens?: number
}

/** Appended to `droppedFor` when the mandatory sections alone exceed budget. */
const OVER_BUDGET_LABEL = '预算仍超出'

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

const TRUTH_LABELS: Record<TruthStatus, string> = {
  true: '真实',
  claim: '声称',
  belief: '信念',
  unknown: '未知',
  contradicted: '矛盾'
}

const NARRATIVE_MODE_LABELS: Record<NarrativeMode, string> = {
  reality: '现实',
  flashback: '回忆',
  dream: '梦境',
  vision: '幻象',
  hypothetical: '假设',
  in_world_fiction: '书中虚构',
  unreliable: '不可靠叙述'
}

const FORESHADOW_IMPORTANCE_LABELS: Record<string, string> = {
  high: '重要',
  medium: '一般',
  low: '次要'
}

const FORESHADOW_STATUS_LABELS: Record<string, string> = {
  open: '未回收',
  resolved: '已回收',
  abandoned: '已放弃'
}

function makeSection(id: string, label: string, content: string): ChapterContextSection {
  return {
    id,
    label,
    content,
    estimatedTokens: estimateTokens(content),
    included: true
  }
}

function nonEmpty(value: string | null | undefined): string {
  return value?.trim() ?? ''
}

function orderedChapters(chapters: readonly LongReviewChapterInfo[]): LongReviewChapterInfo[] {
  return [...chapters].sort((left, right) => left.order - right.order)
}

function orderedVolumes(volumes: readonly LongReviewVolumeInfo[]): LongReviewVolumeInfo[] {
  return [...volumes].sort((left, right) => left.order - right.order)
}

/** All chapters across volumes in ascending narrative order. */
function orderedBookChapters(volumes: readonly LongReviewVolumeInfo[]): LongReviewChapterInfo[] {
  return orderedVolumes(volumes)
    .flatMap((volume) => orderedChapters(volume.chapters).map((chapter) => ({ chapter, volume })))
    .sort(
      (left, right) =>
        left.chapter.order - right.chapter.order || left.volume.order - right.volume.order
    )
    .map((entry) => entry.chapter)
}

/** Stale chapters only matter once they are canon; drafts are expected to change. */
function canonStaleCount(chapters: readonly LongReviewChapterInfo[]): number {
  return chapters.filter((chapter) => chapter.status === 'canon' && chapter.stale).length
}

function characterLines(entities: readonly LongReviewEntityInfo[]): string {
  return entities
    .filter((entity) => entity.type === 'character')
    .map((entity) => ({
      name: entity.name.trim(),
      summary: entity.summary.trim()
    }))
    .filter((entry) => entry.name !== '' && entry.summary !== '')
    .map((entry) => `${entry.name}：${entry.summary}`)
    .join('\n')
}

function importanceLabel(importance: string): string {
  const trimmed = importance.trim()
  return FORESHADOW_IMPORTANCE_LABELS[trimmed] ?? (trimmed === '' ? '未标注' : trimmed)
}

function foreshadowStatusLabel(status: string): string {
  const trimmed = status.trim()
  return FORESHADOW_STATUS_LABELS[trimmed] ?? (trimmed === '' ? '未标注' : trimmed)
}

function plantedLabel(order: number | null): string {
  return order === null ? '未知' : `第${order}章`
}

function dueLabel(order: number | null): string {
  return order === null ? '未指定' : `第${order}章`
}

/** Open foreshadows for a volume review, in the caller's deterministic order. */
function volumeForeshadowLines(foreshadows: readonly LongReviewForeshadowInfo[]): string {
  return foreshadows
    .filter((item) => item.status === 'open')
    .map((item) => {
      const description = nonEmpty(item.description)
      return `- ${item.title.trim()}（埋设：${plantedLabel(item.plantedInOrder)}；应于：${dueLabel(item.dueByOrder)}；重要度：${importanceLabel(item.importance)}；${description === '' ? '无' : description}）`
    })
    .join('\n')
}

/** Every provided foreshadow for the book overview, including resolved ones. */
function bookForeshadowLines(foreshadows: readonly LongReviewForeshadowInfo[]): string {
  return foreshadows
    .map((item) => {
      const attributes = [
        `状态：${foreshadowStatusLabel(item.status)}`,
        `埋设：${plantedLabel(item.plantedInOrder)}`,
        `应于：${dueLabel(item.dueByOrder)}`,
        `重要度：${importanceLabel(item.importance)}`
      ]
      const description = nonEmpty(item.description)
      if (description !== '') {
        attributes.push(description)
      }
      return `- ${item.title.trim()}（${attributes.join('；')}）`
    })
    .join('\n')
}

/** Facts are valid on `[validFromTick, validToTick)`; null bounds are open. */
function formatValidity(fact: LongReviewFactInfo): string {
  const from = fact.validFromTick
  const to = fact.validToTick
  if (from === null && to === null) {
    return '有效期不限'
  }
  if (from !== null && to !== null) {
    return `故事时间 ${from}–${to}（含起点，不含终点）`
  }
  if (from !== null) {
    return `故事时间 ${from} 起`
  }
  return `故事时间 ${to} 前（不含）`
}

/**
 * Renders one fact line with entity ids resolved to names (falling back to the
 * raw id), null subject as 世界, and Chinese truth/mode labels.
 */
function formatFactLine(
  fact: LongReviewFactInfo,
  entityNames: ReadonlyMap<string, string>
): string {
  const subject =
    fact.subjectId === null ? '世界' : (entityNames.get(fact.subjectId) ?? fact.subjectId)
  const target =
    fact.objectId !== null
      ? (entityNames.get(fact.objectId) ?? fact.objectId)
      : (fact.value ?? '').trim()
  const truthMode = `${TRUTH_LABELS[fact.truthStatus]}·${NARRATIVE_MODE_LABELS[fact.narrativeMode]}`
  return `- ${subject} ${PREDICATE_LABELS[fact.predicate]}${target === '' ? '' : `：${target}`}（${truthMode}；${formatValidity(fact)}）`
}

function factLines(
  facts: readonly LongReviewFactInfo[],
  entityNames: ReadonlyMap<string, string>
): string {
  return facts.map((fact) => formatFactLine(fact, entityNames)).join('\n')
}

/** Volume plan plus every chapter's approved plan title, summary, and beats. */
function formatVolumePlan(projectTitle: string, volume: LongReviewVolumeInfo): string {
  const lines = [
    `作品：${projectTitle.trim()}`,
    `第 ${volume.order} 卷《${volume.title}》`,
    `卷摘要：${nonEmpty(volume.summary) === '' ? '无' : nonEmpty(volume.summary)}`
  ]
  for (const chapter of orderedChapters(volume.chapters)) {
    lines.push(`第 ${chapter.order} 章《${chapter.title}》`)
    const planTitle = nonEmpty(chapter.planTitle)
    if (planTitle !== '') {
      lines.push(`计划标题：${planTitle}`)
    }
    const planSummary = nonEmpty(chapter.planSummary)
    if (planSummary !== '') {
      lines.push(`计划摘要：${planSummary}`)
    }
    const beats = chapter.planBeats
      .map((beat) => beat.trim())
      .filter((beat) => beat !== '')
    if (beats.length > 0) {
      lines.push(['节拍：', ...beats.map((beat) => `- ${beat}`)].join('\n'))
    }
  }
  return lines.join('\n')
}

/** Book metadata: project title, premise, and story contract fields. */
function formatBookMeta(input: BookReviewContextInput): string {
  const lines = [
    `作品：${input.projectTitle.trim()}`,
    `前提：${nonEmpty(input.premise) === '' ? '无' : nonEmpty(input.premise)}`
  ]
  const contract = input.storyContract
  if (contract !== null) {
    const genre = contract.genre.trim()
    if (genre !== '') lines.push(`题材：${genre}`)
    const tone = contract.tone.trim()
    if (tone !== '') lines.push(`基调：${tone}`)
    const themes = contract.themes.map((theme) => theme.trim()).filter((theme) => theme !== '')
    if (themes.length > 0) lines.push(`主题：${themes.join('、')}`)
    const audience = contract.audience.trim()
    if (audience !== '') lines.push(`目标读者：${audience}`)
    const endingDirection = contract.endingDirection.trim()
    if (endingDirection !== '') lines.push(`结局方向：${endingDirection}`)
  }
  return lines.join('\n')
}

/** Volume plans with each volume's chapter order, title, and plan summary. */
function formatBookVolumes(volumes: readonly LongReviewVolumeInfo[]): string {
  return orderedVolumes(volumes)
    .map((volume) => {
      const lines = [
        `第 ${volume.order} 卷《${volume.title}》`,
        `卷摘要：${nonEmpty(volume.summary) === '' ? '无' : nonEmpty(volume.summary)}`
      ]
      for (const chapter of orderedChapters(volume.chapters)) {
        const planSummary = nonEmpty(chapter.planSummary)
        lines.push(
          planSummary === ''
            ? `- 第 ${chapter.order} 章《${chapter.title}》`
            : `- 第 ${chapter.order} 章《${chapter.title}》：${planSummary}`
        )
      }
      return lines.join('\n')
    })
    .join('\n\n')
}

function summaryLabel(chapter: LongReviewChapterInfo): string {
  return `章节摘要：第 ${chapter.order} 章《${chapter.title}》`
}

interface BudgetResult {
  totalEstimatedTokens: number
  droppedFor: string[]
}

/**
 * Drops sections in the supplied order until the included total fits the
 * budget, recording each dropped section's label. When the remaining mandatory
 * sections still exceed the budget, `预算仍超出` is appended.
 */
function applyBudget(
  sections: ChapterContextSection[],
  budgetTokens: number,
  droppable: readonly ChapterContextSection[]
): BudgetResult {
  let totalEstimatedTokens = sections.reduce(
    (sum, section) => sum + section.estimatedTokens,
    0
  )
  const droppedFor: string[] = []
  for (const section of droppable) {
    if (totalEstimatedTokens <= budgetTokens) break
    section.included = false
    totalEstimatedTokens -= section.estimatedTokens
    droppedFor.push(section.label)
  }
  if (totalEstimatedTokens > budgetTokens) {
    droppedFor.push(OVER_BUDGET_LABEL)
  }
  return { totalEstimatedTokens, droppedFor }
}

function addCanonSummarySections(
  sections: ChapterContextSection[],
  chapters: readonly LongReviewChapterInfo[]
): void {
  for (const chapter of chapters) {
    if (chapter.status !== 'canon') continue
    const summary = nonEmpty(chapter.summary)
    if (summary === '') continue
    sections.push(makeSection(`summary:${chapter.id}`, summaryLabel(chapter), summary))
  }
}

/**
 * Builds the budgeted L2 volume review context: volume plan, stale-chapter
 * note (only when a canon chapter is stale), canon chapter summaries, character
 * cards, open foreshadows, and the volume-end state slice. Never includes full
 * chapter prose. Drop order: oldest summaries first, then characters,
 * foreshadows, and state facts; `volume-plan` and `stale-note` are mandatory.
 */
export function buildVolumeReviewContext(input: VolumeReviewContextInput): LongReviewContext {
  const budgetTokens = input.budgetTokens ?? L2_CONTEXT_BUDGET_TOKENS
  const sections: ChapterContextSection[] = [
    makeSection(
      'volume-plan',
      '本卷规划',
      formatVolumePlan(input.projectTitle, input.volume)
    )
  ]

  const staleCount = canonStaleCount(input.volume.chapters)
  if (staleCount > 0) {
    sections.push(
      makeSection(
        'stale-note',
        '一致性提示',
        `本卷存在 ${staleCount} 个待修复章节，其中摘要与事实可能已过时，请将相关内容视为待核实。`
      )
    )
  }

  addCanonSummarySections(sections, orderedChapters(input.volume.chapters))

  const characters = characterLines(input.entities)
  if (characters !== '') {
    sections.push(makeSection('characters', '主要角色', characters))
  }

  const foreshadows = volumeForeshadowLines(input.foreshadows)
  if (foreshadows !== '') {
    sections.push(makeSection('foreshadows', '未回收伏笔', foreshadows))
  }

  const entityNames = new Map(input.entities.map((entity) => [entity.id, entity.name]))
  const facts = factLines(input.facts, entityNames)
  if (facts !== '') {
    sections.push(makeSection('state-facts', '卷末状态切片', facts))
  }

  const droppable = [
    ...sections.filter((section) => section.id.startsWith('summary:')),
    ...sections.filter((section) => section.id === 'characters'),
    ...sections.filter((section) => section.id === 'foreshadows'),
    ...sections.filter((section) => section.id === 'state-facts')
  ]
  const { totalEstimatedTokens, droppedFor } = applyBudget(sections, budgetTokens, droppable)
  return { sections, totalEstimatedTokens, budgetTokens, droppedFor }
}

/**
 * Builds the budgeted L3 book review context: book metadata, stale-chapter
 * note (only when a canon chapter is stale), volume plans, canon chapter
 * summaries in narrative order, all foreshadows, and the fact ledger overview.
 * Never includes full chapter prose. Drop order: oldest summaries first, then
 * foreshadows, facts, and volumes last; `book-meta` and `stale-note` are
 * mandatory. Facts resolve entity ids to names via `entities`, falling back to
 * raw ids for unknown entities and `世界` for a null subject.
 */
export function buildBookReviewContext(input: BookReviewContextInput): LongReviewContext {
  const budgetTokens = input.budgetTokens ?? L3_CONTEXT_BUDGET_TOKENS
  const sections: ChapterContextSection[] = [
    makeSection('book-meta', '全书概要', formatBookMeta(input))
  ]

  const allChapters = input.volumes.flatMap((volume) => volume.chapters)
  const staleCount = canonStaleCount(allChapters)
  if (staleCount > 0) {
    sections.push(
      makeSection(
        'stale-note',
        '一致性提示',
        `全书存在 ${staleCount} 个待修复章节，其中摘要与事实可能已过时，请将相关内容视为待核实。`
      )
    )
  }

  if (input.volumes.length > 0) {
    sections.push(makeSection('volumes', '分卷规划', formatBookVolumes(input.volumes)))
  }

  addCanonSummarySections(sections, orderedBookChapters(input.volumes))

  const foreshadows = bookForeshadowLines(input.foreshadows)
  if (foreshadows !== '') {
    sections.push(makeSection('foreshadows', '伏笔总览', foreshadows))
  }

  const entityNames = new Map(input.entities.map((entity) => [entity.id, entity.name]))
  const facts = factLines(input.facts, entityNames)
  if (facts !== '') {
    sections.push(makeSection('facts', '事实账本概览', facts))
  }

  const droppable = [
    ...sections.filter((section) => section.id.startsWith('summary:')),
    ...sections.filter((section) => section.id === 'foreshadows'),
    ...sections.filter((section) => section.id === 'facts'),
    ...sections.filter((section) => section.id === 'volumes')
  ]
  const { totalEstimatedTokens, droppedFor } = applyBudget(sections, budgetTokens, droppable)
  return { sections, totalEstimatedTokens, budgetTokens, droppedFor }
}
