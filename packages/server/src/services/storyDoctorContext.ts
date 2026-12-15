import type { FactPredicate, NarrativeMode, TruthStatus } from '@novel-studio/core'
import { estimateTokens } from '../ai/tokens'
import type {
  StoryDoctorChapterInfo,
  StoryDoctorEntityInfo,
  StoryDoctorFactRow
} from '../repositories/storyDoctorRepository'

/** Default included-token ceiling for a Story Doctor context. */
export const STORY_DOCTOR_CONTEXT_BUDGET_TOKENS = 10000

/** Maximum number of ledger facts rendered in one Story Doctor context. */
export const STORY_DOCTOR_MAX_FACTS = 160

/** One context section handed to the Story Doctor prompt builder. */
export interface StoryDoctorContextSection {
  id: 'author-message' | 'entities' | 'chapters' | 'facts'
  label: string
  content: string
}

/** Budgeted Story Doctor context plus the fact-selection accounting. */
export interface StoryDoctorContext {
  sections: StoryDoctorContextSection[]
  text: string
  includedFactIds: string[]
  omittedFacts: number
}

/** Snapshot input for the pure Story Doctor context builder. */
export interface StoryDoctorContextInput {
  message: string
  entities: readonly StoryDoctorEntityInfo[]
  chapters: readonly StoryDoctorChapterInfo[]
  facts: readonly StoryDoctorFactRow[]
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

const AUTHOR_MESSAGE_LABEL = '作者的话'
const ENTITIES_LABEL = '实体列表'
const CHAPTERS_LABEL = '已定稿章节'
const FACTS_LABEL = '当前有效事实'

const OMITTED_FACTS_TEMPLATE = (omittedFacts: number): string =>
  `（已省略 ${omittedFacts} 条事实；请只引用上方列出的 ID）`

/** Stable lexicographic id comparison (locale-independent). */
function compareIds(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

/** Chapters are rendered in ascending narrative order, preserving ties. */
function orderedChapters(
  chapters: readonly StoryDoctorChapterInfo[]
): StoryDoctorChapterInfo[] {
  return [...chapters].sort((left, right) => left.order - right.order)
}

function formatEntityLine(entity: StoryDoctorEntityInfo): string {
  const aliases =
    entity.aliases.length > 0 ? `；别名：${entity.aliases.join('、')}` : ''
  return `- ${entity.id}｜${entity.name}（${entity.type}${aliases}）`
}

function formatEntityLines(entities: readonly StoryDoctorEntityInfo[]): string {
  return entities.map(formatEntityLine).join('\n')
}

function formatChapterLine(chapter: StoryDoctorChapterInfo): string {
  const base = `- 第 ${chapter.order} 章《${chapter.title}》（id：${chapter.id}）`
  const summary = chapter.summary?.trim() ?? ''
  return summary === '' ? base : `${base}：${summary}`
}

function formatChapterLines(chapters: readonly StoryDoctorChapterInfo[]): string {
  return chapters.map(formatChapterLine).join('\n')
}

/** Mirrors the M6 long-review validity wording so fact lines stay consistent. */
function formatValidity(fact: StoryDoctorFactRow): string {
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

function formatFactChapter(fact: StoryDoctorFactRow): string {
  if (fact.assertedChapterOrder === null || fact.assertedChapterTitle === null) {
    return '未关联章节'
  }
  return `第 ${fact.assertedChapterOrder} 章《${fact.assertedChapterTitle}》`
}

/** Renders one fact row with Chinese labels and bracketed ledger id. */
function formatFactLine(fact: StoryDoctorFactRow): string {
  const subject = fact.subjectName ?? '世界'
  const target = fact.objectName ?? fact.value ?? ''
  const targetSuffix = target === '' ? '' : `：${target}`
  const truthMode = `${TRUTH_LABELS[fact.truthStatus]}·${NARRATIVE_MODE_LABELS[fact.narrativeMode]}`
  return `- [${fact.id}] ${subject} ${PREDICATE_LABELS[fact.predicate]}${targetSuffix}（${truthMode}；${formatFactChapter(fact)}；${formatValidity(fact)}）`
}

/** Renders facts in ascending asserted-chapter order with nulls last, then id. */
function compareFactsForRender(
  left: StoryDoctorFactRow,
  right: StoryDoctorFactRow
): number {
  const leftOrder = left.assertedChapterOrder
  const rightOrder = right.assertedChapterOrder
  if (leftOrder !== null && rightOrder !== null && leftOrder !== rightOrder) {
    return leftOrder - rightOrder
  }
  if (leftOrder === null && rightOrder !== null) return 1
  if (leftOrder !== null && rightOrder === null) return -1
  return compareIds(left.id, right.id)
}

function isFactMatched(
  fact: StoryDoctorFactRow,
  message: string,
  entityNamesById: ReadonlyMap<string, string>
): boolean {
  if (message === '') return false
  const terms: (string | null)[] = [
    fact.subjectName,
    fact.objectName,
    fact.value,
    fact.sourceQuote
  ]
  if (fact.subjectId !== null) {
    terms.push(entityNamesById.get(fact.subjectId) ?? null)
  }
  if (fact.objectId !== null) {
    terms.push(entityNamesById.get(fact.objectId) ?? null)
  }
  return terms.some((raw) => {
    if (raw === null) return false
    const term = raw.trim()
    return term !== '' && message.includes(term)
  })
}

interface RankedFact {
  fact: StoryDoctorFactRow
  matched: boolean
}

/**
 * Relevance ranking: matched facts first, then asserted chapter newest first
 * (unassociated facts last), then id ascending.
 */
function rankFacts(
  facts: readonly StoryDoctorFactRow[],
  message: string,
  entityNamesById: ReadonlyMap<string, string>
): RankedFact[] {
  return facts
    .map((fact) => ({
      fact,
      matched: isFactMatched(fact, message, entityNamesById)
    }))
    .sort((left, right) => {
      if (left.matched !== right.matched) {
        return left.matched ? -1 : 1
      }
      const leftOrder = left.fact.assertedChapterOrder
      const rightOrder = right.fact.assertedChapterOrder
      if (leftOrder !== null && rightOrder !== null && leftOrder !== rightOrder) {
        return rightOrder - leftOrder
      }
      if (leftOrder === null && rightOrder !== null) return 1
      if (leftOrder !== null && rightOrder === null) return -1
      return compareIds(left.fact.id, right.fact.id)
    })
}

function buildFactsContent(
  renderedFacts: readonly StoryDoctorFactRow[],
  omittedFacts: number
): string {
  const lines = renderedFacts.map(formatFactLine)
  if (omittedFacts > 0) {
    lines.push(OMITTED_FACTS_TEMPLATE(omittedFacts))
  }
  return lines.join('\n')
}

/** Joins sections as `## ${label}\n${content}` with a blank line between. */
function renderSectionsText(sections: readonly StoryDoctorContextSection[]): string {
  return sections
    .map((section) => `## ${section.label}\n${section.content}`)
    .join('\n\n')
}

/**
 * Builds the Story Doctor context: trimmed author message, entity roster,
 * canon chapters in narrative order, and budgeted active ledger facts. Facts
 * are ranked by message relevance and recency when truncation is needed, then
 * rendered in asserted-chapter order; omitted facts are counted and announced
 * in the facts section.
 */
export function buildStoryDoctorContext(
  input: StoryDoctorContextInput
): StoryDoctorContext {
  const message = input.message.trim()
  const baseSections: StoryDoctorContextSection[] = [
    { id: 'author-message', label: AUTHOR_MESSAGE_LABEL, content: message }
  ]

  if (input.entities.length > 0) {
    baseSections.push({
      id: 'entities',
      label: ENTITIES_LABEL,
      content: formatEntityLines(input.entities)
    })
  }

  const chapters = orderedChapters(input.chapters)
  if (chapters.length > 0) {
    baseSections.push({
      id: 'chapters',
      label: CHAPTERS_LABEL,
      content: formatChapterLines(chapters)
    })
  }

  const totalFacts = input.facts.length
  if (totalFacts === 0) {
    const text = renderSectionsText(baseSections)
    return { sections: baseSections, text, includedFactIds: [], omittedFacts: 0 }
  }

  const allRenderedFacts = [...input.facts].sort(compareFactsForRender)
  const allSections: StoryDoctorContextSection[] = [
    ...baseSections,
    {
      id: 'facts',
      label: FACTS_LABEL,
      content: buildFactsContent(allRenderedFacts, 0)
    }
  ]
  const allText = renderSectionsText(allSections)
  if (
    totalFacts <= STORY_DOCTOR_MAX_FACTS &&
    estimateTokens(allText) <= STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
  ) {
    return {
      sections: allSections,
      text: allText,
      includedFactIds: allRenderedFacts.map((fact) => fact.id),
      omittedFacts: 0
    }
  }

  const entityNamesById = new Map(
    input.entities.map((entity) => [entity.id, entity.name])
  )
  const ranked = rankFacts(input.facts, message, entityNamesById)
  const selected: StoryDoctorFactRow[] = []

  for (const entry of ranked) {
    if (selected.length >= STORY_DOCTOR_MAX_FACTS) break
    const trialSelected = [...selected, entry.fact]
    const trialOmitted = totalFacts - trialSelected.length
    const trialRendered = [...trialSelected].sort(compareFactsForRender)
    const trialSections: StoryDoctorContextSection[] = [
      ...baseSections,
      {
        id: 'facts',
        label: FACTS_LABEL,
        content: buildFactsContent(trialRendered, trialOmitted)
      }
    ]
    if (
      estimateTokens(renderSectionsText(trialSections)) <=
      STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    ) {
      selected.push(entry.fact)
    }
  }

  const renderedFacts = [...selected].sort(compareFactsForRender)
  const omittedFacts = totalFacts - renderedFacts.length
  const sections: StoryDoctorContextSection[] = [
    ...baseSections,
    {
      id: 'facts',
      label: FACTS_LABEL,
      content: buildFactsContent(renderedFacts, omittedFacts)
    }
  ]
  const text = renderSectionsText(sections)
  return {
    sections,
    text,
    includedFactIds: renderedFacts.map((fact) => fact.id),
    omittedFacts
  }
}
