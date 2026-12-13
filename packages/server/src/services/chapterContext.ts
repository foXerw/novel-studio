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
  type EntityRow
} from '@novel-studio/core'
import { estimateTokens } from '../ai/tokens'
import type { BlueprintRepository } from '../repositories/blueprintRepository'
import type { ChapterRepository, RecentChapterSummary } from '../repositories'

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

export interface ChapterContextDeps {
  blueprint: BlueprintRepository
  chapters: ChapterRepository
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
function formatStory(blueprint: BlueprintView): string {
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
  if (contract.endingDirection.trim() !== '') {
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
      const header = `【${ANCHOR_HARDNESS_LABELS[anchor.hardness]}】${anchor.title}`
      const description = anchor.description.trim()
      return description === '' ? header : `${header}\n${description}`
    })
    .join('\n\n')
}

/** Label carrying the source chapter so dropped summaries stay identifiable. */
function summaryLabel(summary: RecentChapterSummary): string {
  return `${LABELS.summary}：${summary.chapterTitle}`
}

/**
 * Applies the documented drop order: oldest summary sections first, then
 * `entities`, then `bible`, then `previous-ending`. `story`, `chapter-plan`,
 * `anchors`, and `instruction` are never dropped. Each dropped section's label
 * is recorded; if the mandatory remainder still exceeds budget, `预算仍超出`
 * is appended.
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
    ...sections.filter((section) => section.id === 'bible'),
    ...sections.filter((section) => section.id === 'previous-ending')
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
 * approved blueprint plus canon sources: prior `active` chapter summaries and
 * the nearest earlier canon chapter's ending. Draft revisions and staged draft
 * summaries never enter the preview, and nothing is written or materialized.
 */
export class ChapterContextService {
  private readonly blueprint: BlueprintRepository
  private readonly chapters: ChapterRepository
  private readonly budgetTokens: number

  constructor(deps: ChapterContextDeps) {
    this.blueprint = deps.blueprint
    this.chapters = deps.chapters
    this.budgetTokens = deps.budgetTokens ?? DEFAULT_CONTEXT_BUDGET_TOKENS
  }

  preview(chapterId: string, instruction?: string): ChapterContextPreview {
    const blueprint = this.blueprint.get()
    if (blueprint === null || !blueprint.approved) {
      throw new AppError('BLUEPRINT_NOT_READY', '蓝图尚未批准')
    }

    const view = this.chapters.get(chapterId)
    const planItem = blueprint.planItems.find((item) => item.id === chapterId)
    if (planItem === undefined || planItem.status !== 'approved') {
      throw new AppError('BLUEPRINT_NOT_READY', '章节规划未批准')
    }

    const sections = this.assemble(view, blueprint, instruction)
    const { totalEstimatedTokens, droppedFor } = applyBudget(sections, this.budgetTokens)

    return {
      sections,
      totalEstimatedTokens,
      budgetTokens: this.budgetTokens,
      droppedFor
    }
  }

  private assemble(
    view: ChapterView,
    blueprint: BlueprintView,
    instruction?: string
  ): ChapterContextSection[] {
    const sections: ChapterContextSection[] = [
      makeSection('story', LABELS.story, formatStory(blueprint)),
      makeSection('chapter-plan', LABELS.chapterPlan, formatChapterPlan(view.plan))
    ]

    const bible = formatBible(blueprint.bibleEntries)
    if (bible !== '') {
      sections.push(makeSection('bible', LABELS.bible, bible))
    }

    const entities = formatEntities(blueprint.entities)
    if (entities !== '') {
      sections.push(makeSection('entities', LABELS.entities, entities))
    }

    sections.push(makeSection('anchors', LABELS.anchors, formatAnchors(blueprint.anchors)))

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
