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

/**
 * Character ceiling equivalent to the token budget: `estimateTokens` rounds
 * `text.length / 2` up, so `ceil(length / 2) <= budget` iff `length <= 2 * budget`.
 */
const CONTEXT_CHAR_BUDGET = STORY_DOCTOR_CONTEXT_BUDGET_TOKENS * 2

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

const OMITTED_ENTITIES_TEMPLATE = (omittedEntities: number): string =>
  `（已省略 ${omittedEntities} 个实体）`
const OMITTED_CHAPTERS_TEMPLATE = (omittedChapters: number): string =>
  `（已省略 ${omittedChapters} 个章节）`
const OMITTED_SUMMARIES_TEMPLATE = (omittedSummaries: number): string =>
  `（已省略 ${omittedSummaries} 个章节摘要）`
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

/** Only facts asserted in one of the supplied canon chapters are correctable. */
function correctableFacts(
  facts: readonly StoryDoctorFactRow[],
  chapters: readonly StoryDoctorChapterInfo[]
): StoryDoctorFactRow[] {
  const chapterIds = new Set(chapters.map((chapter) => chapter.id))
  return facts.filter(
    (fact) =>
      fact.assertedInChapterId !== null && chapterIds.has(fact.assertedInChapterId)
  )
}

function formatEntityLine(entity: StoryDoctorEntityInfo): string {
  const aliases =
    entity.aliases.length > 0 ? `；别名：${entity.aliases.join('、')}` : ''
  return `- ${entity.id}｜${entity.name}（${entity.type}${aliases}）`
}

function formatEntityLines(entities: readonly StoryDoctorEntityInfo[]): string {
  return entities.map(formatEntityLine).join('\n')
}

function formatChapterCoreLine(chapter: StoryDoctorChapterInfo): string {
  return `- 第 ${chapter.order} 章《${chapter.title}》（id：${chapter.id}）`
}

function chapterSummary(chapter: StoryDoctorChapterInfo): string {
  return chapter.summary?.trim() ?? ''
}

function formatChapterLine(chapter: StoryDoctorChapterInfo): string {
  const base = formatChapterCoreLine(chapter)
  const summary = chapterSummary(chapter)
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

function isEntityMatched(entity: StoryDoctorEntityInfo, message: string): boolean {
  if (message === '') return false
  const terms = [entity.name, ...entity.aliases]
  return terms.some((raw) => {
    const term = raw.trim()
    return term !== '' && message.includes(term)
  })
}

/** Message-matched entities first, then input order, preserving ties. */
function prioritizedEntities(
  entities: readonly StoryDoctorEntityInfo[],
  message: string
): StoryDoctorEntityInfo[] {
  return entities
    .map((entity, index) => ({
      entity,
      index,
      matched: isEntityMatched(entity, message)
    }))
    .sort((left, right) => {
      if (left.matched !== right.matched) {
        return left.matched ? -1 : 1
      }
      return left.index - right.index
    })
    .map((entry) => entry.entity)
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

function headingLength(label: string): number {
  return `## ${label}\n`.length
}

function sectionCharLength(section: StoryDoctorContextSection): number {
  return headingLength(section.label) + section.content.length
}

function joinedLinesLength(lines: readonly string[]): number {
  if (lines.length === 0) return 0
  let total = lines.length - 1
  for (const line of lines) {
    total += line.length
  }
  return total
}

function buildLinesContent(
  lines: readonly string[],
  marker: string | null
): string {
  if (marker === null) return lines.join('\n')
  if (lines.length === 0) return marker
  return `${lines.join('\n')}\n${marker}`
}

function truncateToChars(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  if (maxChars <= 0) return ''
  const ellipsis = '…'
  if (maxChars <= ellipsis.length) return text.slice(0, maxChars)
  return `${text.slice(0, maxChars - ellipsis.length)}${ellipsis}`
}

/** Author messages are normally <= 2000 chars; clamp defensively if not. */
function fitAuthorMessage(message: string): string {
  const maxChars = CONTEXT_CHAR_BUDGET - headingLength(AUTHOR_MESSAGE_LABEL)
  return truncateToChars(message, maxChars)
}

interface FittedLines {
  kept: readonly string[]
  omitted: number
  marker: string | null
}

/**
 * Keeps the longest prefix of `lines` that fits in `availableChars`; when
 * lines are dropped, the omission marker is included in the measurement. Returns
 * null when not even the bare omission marker fits.
 */
function fitLinesWithMarker(
  lines: readonly string[],
  availableChars: number,
  markerForOmitted: (omitted: number) => string
): FittedLines | null {
  const total = lines.length
  if (joinedLinesLength(lines) <= availableChars) {
    return { kept: lines, omitted: 0, marker: null }
  }
  const prefixLengths: number[] = [0]
  for (let index = 0; index < total; index += 1) {
    const previous = prefixLengths[index]!
    const lineLength = lines[index]!.length
    prefixLengths.push(index === 0 ? lineLength : previous + 1 + lineLength)
  }
  for (let keptCount = total - 1; keptCount >= 0; keptCount -= 1) {
    const omitted = total - keptCount
    const marker = markerForOmitted(omitted)
    const contentLength =
      prefixLengths[keptCount]! + (keptCount > 0 ? 1 : 0) + marker.length
    if (contentLength <= availableChars) {
      return { kept: lines.slice(0, keptCount), omitted, marker }
    }
  }
  return null
}

/** Joins sections as `## ${label}\n${content}` with a blank line between. */
function renderSectionsText(sections: readonly StoryDoctorContextSection[]): string {
  return sections
    .map((section) => `## ${section.label}\n${section.content}`)
    .join('\n\n')
}

/**
 * Builds the Story Doctor context: trimmed author message, entity roster,
 * canon chapters in narrative order, and budgeted active ledger facts. Only
 * facts asserted in one of the supplied canon chapters are rendered, and under
 * budget trimming facts whose asserting chapter was omitted from the rendered
 * chapter list are excluded and counted as omitted. The entire rendered text
 * (headings and omission markers included) is guaranteed to stay within the
 * token budget: chapter core lines and message-relevant entities/facts are kept
 * first, optional chapter summaries are added greedily with leftover budget,
 * and omitted entities/chapters/summaries/facts are counted in explicit markers.
 */
export function buildStoryDoctorContext(
  input: StoryDoctorContextInput
): StoryDoctorContext {
  const message = input.message.trim()
  const chapters = orderedChapters(input.chapters)
  const facts = correctableFacts(input.facts, input.chapters)
  const totalFacts = facts.length

  const authorSection: StoryDoctorContextSection = {
    id: 'author-message',
    label: AUTHOR_MESSAGE_LABEL,
    content: message
  }

  // Full rendering fast path: unchanged output whenever everything fits.
  const fullSections: StoryDoctorContextSection[] = [authorSection]
  if (input.entities.length > 0) {
    fullSections.push({
      id: 'entities',
      label: ENTITIES_LABEL,
      content: formatEntityLines(input.entities)
    })
  }
  if (chapters.length > 0) {
    fullSections.push({
      id: 'chapters',
      label: CHAPTERS_LABEL,
      content: formatChapterLines(chapters)
    })
  }

  if (totalFacts === 0) {
    const text = renderSectionsText(fullSections)
    if (estimateTokens(text) <= STORY_DOCTOR_CONTEXT_BUDGET_TOKENS) {
      return { sections: fullSections, text, includedFactIds: [], omittedFacts: 0 }
    }
  } else {
    const allRenderedFacts = [...facts].sort(compareFactsForRender)
    const allSections: StoryDoctorContextSection[] = [
      ...fullSections,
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
  }

  // Budgeted path: every section, heading, and omission marker counts toward
  // the char budget. Chapter core lines come first, then entities, then facts;
  // chapter summaries are added greedily from whatever budget remains. When
  // summaries may be omitted, reserve room for the summary omission marker.
  const totalSummaryCount = chapters.reduce(
    (count, chapter) => (chapterSummary(chapter) === '' ? count : count + 1),
    0
  )
  const summaryMarkerReserve =
    totalSummaryCount > 0
      ? 1 + OMITTED_SUMMARIES_TEMPLATE(totalSummaryCount).length
      : 0
  const contentBudget = CONTEXT_CHAR_BUDGET - summaryMarkerReserve

  const trimmedAuthorSection: StoryDoctorContextSection = {
    ...authorSection,
    content: fitAuthorMessage(message)
  }
  let usedChars = sectionCharLength(trimmedAuthorSection)
  const sections: StoryDoctorContextSection[] = [trimmedAuthorSection]

  let keptChapters: StoryDoctorChapterInfo[] = []
  let chapterCoreLines: string[] = []
  let chapterMarker: string | null = null
  let chapterContent: string | null = null
  if (chapters.length > 0) {
    const available =
      contentBudget - usedChars - 2 - headingLength(CHAPTERS_LABEL)
    const fitted = fitLinesWithMarker(
      chapters.map(formatChapterCoreLine),
      available,
      OMITTED_CHAPTERS_TEMPLATE
    )
    if (fitted !== null) {
      keptChapters = chapters.slice(0, fitted.kept.length)
      chapterCoreLines = [...fitted.kept]
      chapterMarker = fitted.marker
      chapterContent = buildLinesContent(chapterCoreLines, chapterMarker)
      usedChars += 2 + headingLength(CHAPTERS_LABEL) + chapterContent.length
    }
  }

  let entityContent: string | null = null
  if (input.entities.length > 0) {
    const available =
      contentBudget - usedChars - 2 - headingLength(ENTITIES_LABEL)
    const inputLines = input.entities.map(formatEntityLine)
    let fitted: FittedLines | null
    if (joinedLinesLength(inputLines) <= available) {
      fitted = { kept: inputLines, omitted: 0, marker: null }
    } else {
      fitted = fitLinesWithMarker(
        prioritizedEntities(input.entities, message).map(formatEntityLine),
        available,
        OMITTED_ENTITIES_TEMPLATE
      )
    }
    if (fitted !== null) {
      entityContent = buildLinesContent(fitted.kept, fitted.marker)
      usedChars += 2 + headingLength(ENTITIES_LABEL) + entityContent.length
    }
  }

  if (entityContent !== null) {
    sections.push({ id: 'entities', label: ENTITIES_LABEL, content: entityContent })
  }
  let chapterSection: StoryDoctorContextSection | null = null
  if (chapterContent !== null) {
    chapterSection = {
      id: 'chapters',
      label: CHAPTERS_LABEL,
      content: chapterContent
    }
    sections.push(chapterSection)
  }

  const renderedChapterIds = new Set(keptChapters.map((chapter) => chapter.id))
  let includedFactIds: string[] = []
  let omittedFacts = 0
  if (totalFacts > 0) {
    const entityNamesById = new Map(
      input.entities.map((entity) => [entity.id, entity.name])
    )
    // Facts whose asserting chapter was trimmed from the rendered chapter list
    // cannot be targeted; exclude them from selection but count them as omitted.
    const renderableFacts = facts.filter(
      (fact) =>
        fact.assertedInChapterId !== null &&
        renderedChapterIds.has(fact.assertedInChapterId)
    )
    const ranked = rankFacts(renderableFacts, message, entityNamesById)
    const available = contentBudget - usedChars - 2 - headingLength(FACTS_LABEL)
    const selected: StoryDoctorFactRow[] = []
    let selectedLinesLength = 0

    for (const entry of ranked) {
      if (selected.length >= STORY_DOCTOR_MAX_FACTS) break
      const line = formatFactLine(entry.fact)
      const trialLinesLength =
        selectedLinesLength + (selected.length > 0 ? 1 : 0) + line.length
      const trialOmitted = totalFacts - (selected.length + 1)
      const markerLength =
        trialOmitted > 0
          ? 1 + OMITTED_FACTS_TEMPLATE(trialOmitted).length
          : 0
      if (trialLinesLength + markerLength <= available) {
        selected.push(entry.fact)
        selectedLinesLength = trialLinesLength
      }
    }

    if (selected.length > 0) {
      const renderedFacts = [...selected].sort(compareFactsForRender)
      const omitted = totalFacts - renderedFacts.length
      const content = buildFactsContent(renderedFacts, omitted)
      const sectionLength = 2 + headingLength(FACTS_LABEL) + content.length
      if (usedChars + sectionLength <= contentBudget) {
        sections.push({ id: 'facts', label: FACTS_LABEL, content })
        usedChars += sectionLength
        includedFactIds = renderedFacts.map((fact) => fact.id)
        omittedFacts = omitted
      } else {
        omittedFacts = totalFacts
      }
    } else {
      omittedFacts = totalFacts
    }
  }

  if (chapterSection !== null) {
    let addedChars = 0
    let addedSummaries = 0
    for (let index = 0; index < keptChapters.length; index += 1) {
      const summary = chapterSummary(keptChapters[index]!)
      if (summary === '') continue
      const delta = 1 + summary.length
      if (usedChars + addedChars + delta <= contentBudget) {
        chapterCoreLines[index] = `${chapterCoreLines[index]}：${summary}`
        addedChars += delta
        addedSummaries += 1
      }
    }
    const omittedSummaries = totalSummaryCount - addedSummaries
    const summaryMarker =
      omittedSummaries > 0 ? OMITTED_SUMMARIES_TEMPLATE(omittedSummaries) : null
    const summaryMarkerDelta = summaryMarker === null ? 0 : 1 + summaryMarker.length
    if (addedChars > 0 || summaryMarker !== null) {
      const chapterLines = [...chapterCoreLines]
      if (chapterMarker !== null) chapterLines.push(chapterMarker)
      if (summaryMarker !== null) chapterLines.push(summaryMarker)
      chapterSection.content = chapterLines.join('\n')
      usedChars += addedChars + summaryMarkerDelta
    }
  }

  let text = renderSectionsText(sections)
  if (estimateTokens(text) > STORY_DOCTOR_CONTEXT_BUDGET_TOKENS) {
    // Defensive clamp: exact char accounting above should make this
    // unreachable, but keep the binding budget guarantee even if it drifts.
    while (
      sections.length > 1 &&
      estimateTokens(text) > STORY_DOCTOR_CONTEXT_BUDGET_TOKENS
    ) {
      const removed = sections.pop()!
      if (removed.id === 'facts') {
        includedFactIds = []
        omittedFacts = totalFacts
      }
      text = renderSectionsText(sections)
    }
    if (estimateTokens(text) > STORY_DOCTOR_CONTEXT_BUDGET_TOKENS) {
      const first = sections[0]!
      sections[0] = { ...first, content: fitAuthorMessage(first.content) }
      text = renderSectionsText(sections)
    }
  }

  return { sections, text, includedFactIds, omittedFacts }
}
