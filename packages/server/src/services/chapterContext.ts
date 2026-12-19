import {
  AppError,
  type AnchorHardness,
  type AnchorRow,
  type BibleEntryRow,
  type BlueprintView,
  type ChapterContextPreview,
  type ChapterContextSection,
  type ChapterPlan,
  type ChapterView,
  type ConsistencyExceptionScope,
  type EntityRow,
  type FactPredicate,
  type NarrativeMode,
  type TruthStatus
} from '@novel-studio/core'
import { authorLines, inWindow, protectDisclosure } from './disclosure'
import { estimateTokens } from '../ai/tokens'
import { formatStyleProfileLines } from '../ai/prompts'
import type { ForeshadowImportance } from '../db/projectSchema'
import type { BlueprintRepository } from '../repositories/blueprintRepository'
import type {
  ChapterRepository,
  ConsistencyRepository,
  RecentChapterSummary,
  StyleProfileRepository
} from '../repositories'
import type {
  ActiveKnowledgeStatus,
  FactView,
  ForeshadowView,
  KnowledgeView,
  StateSlice
} from './stateSlice'

/** Default included-token ceiling for a chapter's generation context. */
export const DEFAULT_CONTEXT_BUDGET_TOKENS = 12000

/** How many prior active chapter summaries enter context (design: 近 3 章). */
const RECENT_SUMMARY_LIMIT = 3

/** Tail of the nearest earlier canon chapter kept for continuity. */
const PREVIOUS_ENDING_MAX_CHARS = 2000

/** Labels shown by the prompt builder and the studio's context inspector. */
const LABELS = {
  story: '故事核心',
  chapterPlan: '本章计划',
  bible: 'Bible 设定',
  entities: '实体',
  anchors: '锚点',
  style: '文风档案',
  currentBody: '本章现有正文',
  exceptions: '作者声明例外',
  worldState: '世界状态',
  claims: '声称与信念',
  knowledge: '角色认知',
  foreshadows: '未回收伏笔',
  summary: '近章摘要',
  previousEnding: '上一章结尾',
  instruction: '作者指令'
} as const

/** Appended to `droppedFor` when the mandatory sections alone exceed budget. */
const OVER_BUDGET_LABEL = '预算仍超出'

const ANCHOR_HARDNESS_ORDER: Record<AnchorHardness, number> = {
  must: 0,
  should: 1
}

const ANCHOR_HARDNESS_LABELS: Record<AnchorHardness, string> = {
  must: '必须',
  should: '建议'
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

const TIME_PRECISION_LABELS: Record<FactView['timePrecision'], string> = {
  exact: '精确',
  approx: '约略',
  unknown: '未知'
}

const KNOWLEDGE_STATUS_LABELS: Record<ActiveKnowledgeStatus, string> = {
  knows: '知道',
  suspects: '怀疑',
  false_belief: '误信'
}

const FORESHADOW_IMPORTANCE_LABELS: Record<ForeshadowImportance, string> = {
  high: '重要',
  medium: '一般',
  low: '次要'
}

export interface ChapterContextDeps {
  blueprint: BlueprintRepository
  chapters: ChapterRepository
  /** Read-only committed ledger used to build the chapter-N state slice. */
  consistency: ConsistencyRepository
  /** Optional project style profile source; omitted in flows without one. */
  styleProfiles?: StyleProfileRepository
  /** Included-token ceiling; defaults to 12000. */
  budgetTokens?: number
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

/** Renders the premise and the approved story contract. */
function formatStory(blueprint: BlueprintView, hideEnding: boolean): string {
  const parts: string[] = []
  const premise = blueprint.premise.trim()
  if (premise !== '') {
    parts.push(premise)
  }

  const contract = blueprint.storyContract
  const details: string[] = []
  if (contract.genre.trim() !== '') details.push(`题材：${contract.genre.trim()}`)
  if (contract.tone.trim() !== '') details.push(`基调：${contract.tone.trim()}`)
  const themes = contract.themes.map((theme) => theme.trim()).filter((theme) => theme !== '')
  if (themes.length > 0) details.push(`主题：${themes.join('、')}`)
  if (contract.audience.trim() !== '') details.push(`目标读者：${contract.audience.trim()}`)
  if (!hideEnding && contract.endingDirection.trim() !== '') {
    details.push(`结局方向：${contract.endingDirection.trim()}`)
  }
  if (details.length > 0) {
    parts.push(details.join('\n'))
  }

  return parts.join('\n\n')
}

/** Renders the chapter's approved plan item: title, summary, and beats. */
function formatChapterPlan(plan: ChapterPlan): string {
  const parts = [plan.title]
  const summary = plan.summary.trim()
  if (summary !== '') {
    parts.push(summary)
  }
  const beats = plan.beats.map((beat) => beat.trim()).filter((beat) => beat !== '')
  if (beats.length > 0) {
    parts.push(`节拍：\n${beats.map((beat) => `- ${beat}`).join('\n')}`)
  }
  return parts.join('\n')
}

/** Renders active approved Bible entries as titled blocks. */
function formatBible(entries: BibleEntryRow[]): string {
  return entries
    .filter((entry) => entry.status === 'active')
    .map((entry) => {
      const title = entry.title.trim()
      const content = entry.content.trim()
      if (title === '') {
        return content
      }
      return content === '' ? `【${title}】` : `【${title}】\n${content}`
    })
    .filter((text) => text !== '')
    .join('\n\n')
}

/** Renders active approved entities with aliases and summaries. */
function formatEntities(entities: EntityRow[]): string {
  return entities
    .filter((entity) => entity.status === 'active')
    .map((entity) => {
      const lines = [`${entity.name}（${entity.type}）`]
      const aliases = entity.aliases.map((alias) => alias.trim()).filter((alias) => alias !== '')
      if (aliases.length > 0) {
        lines.push(`别名：${aliases.join('、')}`)
      }
      const summary = entity.summary.trim()
      if (summary !== '') {
        lines.push(summary)
      }
      return lines.join('\n')
    })
    .join('\n\n')
}

/** Renders anchors with `must` before `should`, preserving order within a tier. */
function formatAnchors(anchors: AnchorRow[]): string {
  return [...anchors]
    .sort(
      (left, right) =>
        ANCHOR_HARDNESS_ORDER[left.hardness] - ANCHOR_HARDNESS_ORDER[right.hardness]
    )
    .map((anchor) => {
      const { targetChapterStart: start, targetChapterEnd: end } = anchor
      const window = start || end ? `（第${start ?? 1}章起，${end ? '至第' + end + '章' : '无截止章'}）` : ''
      const header = `【${ANCHOR_HARDNESS_LABELS[anchor.hardness]}】${anchor.title}${window}`
      const description = anchor.description.trim()
      return description === '' ? header : `${header}\n${description}`
    })
    .join('\n\n')
}

function exceptionScopeLabel(scope: ConsistencyExceptionScope): string {
  return scope === 'book' ? '全书' : '本章'
}

/** Renders active author-declared exceptions as one line each with scope. */
function formatExceptions(
  exceptions: readonly { reason: string; scope: ConsistencyExceptionScope }[]
): string {
  return exceptions
    .map((exception) => `- ${exception.reason}（范围：${exceptionScopeLabel(exception.scope)}）`)
    .join('\n')
}

/** Lookup tables derived from the blueprint, used to render state-slice rows. */
interface StateFormatContext {
  entityNames: ReadonlyMap<string, string>
  chapterTitles: ReadonlyMap<string, string>
}

function buildStateFormatContext(blueprint: BlueprintView): StateFormatContext {
  return {
    entityNames: new Map(blueprint.entities.map((entity) => [entity.id, entity.name])),
    chapterTitles: new Map(
      blueprint.planItems
        .filter((item) => item.level === 'chapter')
        .map((item) => [item.id, item.title])
    )
  }
}

/** Entity name when known; the raw id is still more useful than omission. */
function entityDisplayName(context: StateFormatContext, entityId: string): string {
  return context.entityNames.get(entityId) ?? entityId
}

/** `第N章《title》` for the source chapter when either part is known. */
function chapterReference(
  chapterId: string | null,
  order: number | null,
  context: StateFormatContext
): string | null {
  const title = chapterId === null ? undefined : context.chapterTitles.get(chapterId)
  const parts: string[] = []
  if (order !== null) parts.push(`第${order}章`)
  if (title !== undefined) parts.push(`《${title}》`)
  return parts.length === 0 ? null : parts.join('')
}

/** Facts are valid on `[validFromTick, validToTick)`; null bounds are open. */
function formatValidity(fact: FactView): string {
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
 * Renders one fact line: subject name, predicate, object name/value, time
 * validity, effective truth/mode, and its source order/quote.
 */
function formatFact(fact: FactView, context: StateFormatContext): string {
  const subject =
    fact.subjectId === null ? '世界' : entityDisplayName(context, fact.subjectId)
  const target =
    fact.objectId !== null
      ? entityDisplayName(context, fact.objectId)
      : (fact.value ?? '')
  const truthMode = `${TRUTH_LABELS[fact.truthStatus]}·${NARRATIVE_MODE_LABELS[fact.narrativeMode]}`
  const precision =
    fact.timePrecision === 'unknown'
      ? ''
      : `；精度：${TIME_PRECISION_LABELS[fact.timePrecision]}`
  const lines = [
    `- ${subject} ${PREDICATE_LABELS[fact.predicate]}${target === '' ? '' : `：${target}`}（${truthMode}；${formatValidity(fact)}${precision}）`
  ]

  const chapter = chapterReference(fact.revealedInChapterId, fact.revealedInOrder, context)
  const quote = fact.sourceQuote?.trim() ?? ''
  const origin = [chapter, quote === '' ? null : `「${quote}」`].filter(
    (part): part is string => part !== null
  )
  if (origin.length > 0) {
    lines.push(`  来源：${origin.join('，')}`)
  }
  return lines.join('\n')
}

/**
 * Claims/beliefs/unknown facts share the fact rendering but live in their own
 * section with an explicit warning so they cannot be mistaken for world truth.
 */
function formatClaims(claims: FactView[], context: StateFormatContext): string {
  return [
    '以下内容来自叙事中的声称、信念或未知信息，不得当作已成立的世界事实。',
    ...claims.map((claim) => formatFact(claim, context))
  ].join('\n')
}

/** Renders who knows/believes/suspects what, and when they learned it. */
function formatKnowledge(items: KnowledgeView[], context: StateFormatContext): string {
  return items
    .map((item) => {
      const character = entityDisplayName(context, item.characterId)
      const proposition = item.propositionText?.trim() ?? ''
      let target: string
      if (item.targetType === 'entity' && item.targetId !== null) {
        const name = entityDisplayName(context, item.targetId)
        target =
          proposition !== '' && proposition !== name ? `${name}（${proposition}）` : name
      } else {
        target = proposition !== '' ? proposition : (item.targetId ?? '未注明对象')
      }

      const learnedAt =
        item.learnedAtTick === null ? null : `故事时间 ${item.learnedAtTick}`
      const attributes = [
        item.learnedInOrder === null ? null : `第${item.learnedInOrder}章习得`,
        learnedAt
      ].filter((part): part is string => part !== null)
      const suffix = attributes.length === 0 ? '' : `（${attributes.join('；')}）`

      const lines = [`- ${character} ${KNOWLEDGE_STATUS_LABELS[item.status]}：${target}${suffix}`]
      const chapter = chapterReference(item.learnedInChapterId, item.learnedInOrder, context)
      const quote = item.sourceQuote?.trim() ?? ''
      const origin = [chapter, quote === '' ? null : `「${quote}」`].filter(
        (part): part is string => part !== null
      )
      if (origin.length > 0) {
        lines.push(`  来源：${origin.join('，')}`)
      }
      return lines.join('\n')
    })
    .join('\n')
}

/** Renders open foreshadows with importance, plant order, and due order. */
function formatForeshadows(items: ForeshadowView[], context: StateFormatContext): string {
  return items
    .map((item) => {
      const attributes = [
        FORESHADOW_IMPORTANCE_LABELS[item.importance],
        item.plantedInOrder === null ? null : `埋设：第${item.plantedInOrder}章`,
        item.dueByOrder === null ? null : `应在第${item.dueByOrder}章前回收`
      ].filter((part): part is string => part !== null)
      const lines = [`- ${item.title}（${attributes.join('；')}）`]

      const description = item.description?.trim() ?? ''
      if (description !== '') {
        lines.push(`  ${description}`)
      }
      const related = item.relatedEntityIds.map((id) => entityDisplayName(context, id))
      if (related.length > 0) {
        lines.push(`  相关实体：${related.join('、')}`)
      }
      const quote = item.setupQuote?.trim() ?? ''
      if (quote !== '') {
        lines.push(`  来源：「${quote}」`)
      }
      return lines.join('\n')
    })
    .join('\n')
}

/** Builds the state-slice sections in their documented order; empties omitted. */
function formatStateSections(
  slice: StateSlice,
  context: StateFormatContext
): ChapterContextSection[] {
  const sections: ChapterContextSection[] = []
  if (slice.worldFacts.length > 0) {
    sections.push(
      makeSection(
        'world-state',
        LABELS.worldState,
        slice.worldFacts.map((fact) => formatFact(fact, context)).join('\n')
      )
    )
  }
  if (slice.claims.length > 0) {
    sections.push(makeSection('claims', LABELS.claims, formatClaims(slice.claims, context)))
  }
  if (slice.knowledge.length > 0) {
    sections.push(
      makeSection('knowledge', LABELS.knowledge, formatKnowledge(slice.knowledge, context))
    )
  }
  if (slice.foreshadows.length > 0) {
    sections.push(
      makeSection(
        'foreshadows',
        LABELS.foreshadows,
        formatForeshadows(slice.foreshadows, context)
      )
    )
  }
  return sections
}

/** Label carrying the source chapter so dropped summaries stay identifiable. */
function summaryLabel(summary: RecentChapterSummary): string {
  return `${LABELS.summary}：${summary.chapterTitle}`
}

/**
 * Applies the documented drop order: oldest summary sections first, then
 * `entities`, `style`, `bible`, `previous-ending`, `claims`, and finally
 * `world-state`. `story`, `chapter-plan`, `anchors`, `current-body`,
 * `exceptions`, `knowledge`, `foreshadows`, `seed`, `constraints`, and `instruction` are never
 * dropped. Each dropped section's label is recorded; if the mandatory
 * remainder still exceeds budget, `预算仍超出` is appended.
 */
function applyBudget(
  sections: ChapterContextSection[],
  budgetTokens: number
): { totalEstimatedTokens: number; droppedFor: string[] } {
  let totalEstimatedTokens = sections.reduce(
    (sum, section) => sum + section.estimatedTokens,
    0
  )
  const droppedFor: string[] = []

  // Section order already puts summaries in ascending chapter order, so this
  // list drops the oldest summary first.
  const droppable = [
    ...sections.filter((section) => section.id.startsWith('summary:')),
    ...sections.filter((section) => section.id === 'entities'),
    ...sections.filter((section) => section.id === 'style'),
    ...sections.filter((section) => section.id === 'bible'),
    ...sections.filter((section) => section.id === 'previous-ending'),
    ...sections.filter((section) => section.id === 'claims'),
    ...sections.filter((section) => section.id === 'world-state')
  ]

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

/**
 * Assembles the read-only, budgeted context preview for one chapter from the
 * approved blueprint plus canon sources: the state slice strictly before
 * chapter N (world facts, claims/beliefs, character knowledge, open
 * foreshadows), active author-declared exceptions (book-scoped or scoped to
 * this chapter), prior `active` chapter summaries, and the nearest earlier
 * canon chapter's ending. Draft revisions, pending candidates, revoked
 * exceptions, and staged draft summaries never enter the preview, and nothing
 * is written or materialized. `previewForRepair` adds only the target chapter's
 * current canon body for minimal repair drafts.
 */
export class ChapterContextService {
  private readonly blueprint: BlueprintRepository
  private readonly chapters: ChapterRepository
  private readonly consistency: ConsistencyRepository
  private readonly styleProfiles: StyleProfileRepository | undefined
  private readonly budgetTokens: number

  constructor(deps: ChapterContextDeps) {
    this.blueprint = deps.blueprint
    this.chapters = deps.chapters
    this.consistency = deps.consistency
    this.styleProfiles = deps.styleProfiles
    this.budgetTokens = deps.budgetTokens ?? DEFAULT_CONTEXT_BUDGET_TOKENS
  }

  preview(chapterId: string, instruction?: string): ChapterContextPreview {
    return this.buildPreview(chapterId, instruction, false)
  }

  /**
   * Repair-specific preview: the normal generation context plus the target
   * chapter's current canon revision body as a non-droppable `current-body`
   * section, so a repair draft can minimally edit the existing prose. Only
   * this method includes the section; `preview` never does.
   */
  previewForRepair(chapterId: string, instruction?: string): ChapterContextPreview {
    return this.buildPreview(chapterId, instruction, true)
  }

  private buildPreview(
    chapterId: string,
    instruction: string | undefined,
    includeCurrentBody: boolean
  ): ChapterContextPreview {
    const blueprint = this.blueprint.get()
    if (blueprint === null || !blueprint.approved) {
      throw new AppError('BLUEPRINT_NOT_READY', '蓝图尚未批准')
    }

    const view = this.chapters.get(chapterId)
    const planItem = blueprint.planItems.find((item) => item.id === chapterId)
    if (planItem === undefined || planItem.status !== 'approved') {
      throw new AppError('BLUEPRINT_NOT_READY', '章节规划未批准')
    }

    const sections = this.assemble(view, blueprint, instruction, includeCurrentBody)
    const warnings = protectDisclosure(blueprint, view.chapter.order, sections)
    const { totalEstimatedTokens, droppedFor } = applyBudget(sections, this.budgetTokens)

    return {
      ...(warnings.length ? { warnings } : {}),
      sections,
      totalEstimatedTokens,
      budgetTokens: this.budgetTokens,
      droppedFor
    }
  }

  /** Current canon revision body for repair context; null without canon. */
  private currentCanonBody(view: ChapterView): string | null {
    if (view.chapter.status !== 'canon') {
      return null
    }
    if (view.revision === null || view.revision.id !== view.chapter.canonRevisionId) {
      return null
    }
    return view.revision.content
  }

  private assemble(
    view: ChapterView,
    blueprint: BlueprintView,
    instruction: string | undefined,
    includeCurrentBody: boolean
  ): ChapterContextSection[] {
    const order = view.chapter.order
    const future = blueprint.anchors.some(a => a.status === 'planned' && (a.targetChapterStart ?? 1) > order)
    const sections: ChapterContextSection[] = [
      makeSection('story', LABELS.story, formatStory(blueprint, future)),
      makeSection('chapter-plan', LABELS.chapterPlan, formatChapterPlan(view.plan))
    ]

    const pinned = authorLines(blueprint.seed ?? '')
    if (pinned.length) sections.push(makeSection('seed', '作者必留（故事种子）', pinned.join('\n')))
    const constraints = formatBible(blueprint.bibleEntries.filter(entry => entry.kind === 'constraint'))
    if (constraints) sections.push(makeSection('constraints', '蓝图约束', constraints))
    const bible = formatBible(blueprint.bibleEntries.filter(entry => entry.kind !== 'constraint'))
    if (bible !== '') {
      sections.push(makeSection('bible', LABELS.bible, bible))
    }

    const entities = formatEntities(blueprint.entities)
    if (entities !== '') {
      sections.push(makeSection('entities', LABELS.entities, entities))
    }

    const tasks = formatAnchors(blueprint.anchors.filter(a => inWindow(a, order)))
    const notice = future ? '后续剧情仅可铺垫，禁止提前揭晓。' : ''
    sections.push(makeSection('anchors', LABELS.anchors, [tasks, notice].filter(Boolean).join('\n')))

    const styleProfile = this.styleProfiles?.get() ?? null
    if (styleProfile !== null) {
      const styleContent = formatStyleProfileLines(styleProfile)
      if (styleContent !== '') {
        sections.push(makeSection('style', LABELS.style, styleContent))
      }
    }

    if (includeCurrentBody) {
      const canonBody = this.currentCanonBody(view)
      if (canonBody !== null) {
        sections.push(makeSection('current-body', LABELS.currentBody, canonBody))
      }
    }

    // Active author exceptions (book-scoped everywhere, chapter-scoped to their
    // chapter) sit after anchors/style and are never dropped by applyBudget.
    const exceptions = this.consistency.listActiveExceptionsForChapter(view.chapter.id)
    if (exceptions.length > 0) {
      sections.push(makeSection('exceptions', LABELS.exceptions, formatExceptions(exceptions)))
    }

    // The state slice is evaluated strictly before the target chapter's
    // narrative order (order - 1) and its opening story tick, so a revision is
    // generated against state prior to its chapter (normal drafts have no own
    // rows). A chapter without a recorded story time passes null, which leaves
    // the slice unbounded in time.
    const storyTime = this.chapters.getStoryTime(view.chapter.id)
    const storyTick = storyTime?.startTick ?? null
    const stateSlice = this.consistency.stateSlice(view.chapter.order - 1, storyTick)
    sections.push(...formatStateSections(stateSlice, buildStateFormatContext(blueprint)))

    // Only active summaries (canon chapters) reach this list. The repository
    // applies the "earlier chapter" bound before the limit so out-of-order
    // canon does not starve the window; the filter keeps the target out too.
    const summaries = this.chapters
      .listRecentSummaries(RECENT_SUMMARY_LIMIT, view.chapter.order)
      .filter(
        (summary) =>
          summary.chapterId !== view.chapter.id && summary.chapterOrder < view.chapter.order
      )
      .sort((left, right) => left.chapterOrder - right.chapterOrder)
    for (const summary of summaries) {
      if (summary.content.trim() === '') continue
      sections.push(makeSection(`summary:${summary.chapterId}`, summaryLabel(summary), summary.content))
    }

    const previousEnding = this.chapters.previousCanonContent(
      view.chapter.id,
      PREVIOUS_ENDING_MAX_CHARS
    )
    if (previousEnding !== null && previousEnding.trim() !== '') {
      sections.push(makeSection('previous-ending', LABELS.previousEnding, previousEnding))
    }

    const trimmedInstruction = instruction?.trim() ?? ''
    if (trimmedInstruction !== '') {
      sections.push(makeSection('instruction', LABELS.instruction, trimmedInstruction))
    }

    return sections
  }
}
