import { AppError, type AnchorRow, type BlueprintView, type ChapterContextSection } from '@novel-studio/core'
import { estimateTokens } from '../ai/tokens'

/** Chapter numbers are global, one-based, and inclusive on both sides. */
export function inWindow(anchor: AnchorRow, order: number): boolean {
  return anchor.status === 'planned' &&
    (anchor.targetChapterStart == null || order >= anchor.targetChapterStart) &&
    (anchor.targetChapterEnd == null || order <= anchor.targetChapterEnd)
}

export function authorLines(seed: string): string[] {
  return seed.split(/\r?\n/u).map(line => line.trim())
    .filter(line => /^必留\s*[:：]\s*\S/u.test(line))
}

// Keep whole titles/descriptions and distinctive clauses. For example, the
// premise may repeat only the part after “得知”. Avoid tiny fragments of names.
function withheldTerms(anchor: AnchorRow): string[] {
  const terms = [anchor.title.trim(), anchor.description.trim()].filter(Boolean)
  const clauses = terms.flatMap(text => text.split(/[，。！？；：、,.!?:;“”「」\n]/u))
  for (const clause of clauses) {
    const fact = clause.split(/得知|发现|揭晓|意识到|证实|查明|原来|真相是|知晓|看见/u).at(-1)!
    for (const text of [clause.trim(), fact.trim()]) {
      if (text.length >= 4) terms.push(text)
    }
  }
  return terms
}

/** Do not put future anchor text into diagnostics or into the saved snapshot. */
export function protectDisclosure(
  blueprint: BlueprintView, order: number, sections: ChapterContextSection[]
): string[] {
  const warnings: string[] = []
  const future = blueprint.anchors.filter(a =>
    a.status === 'planned' && a.targetChapterStart != null && order < a.targetChapterStart)
  const expired = blueprint.anchors.filter(a =>
    a.status === 'planned' && a.targetChapterEnd != null && order > a.targetChapterEnd)
  if (expired.length) warnings.push(`${expired.length} 条锚点已过截止章，不再作为本章任务。`)
  if (blueprint.seed && sections.some(section => section.id === 'seed')) {
    warnings.push('从种子中仅提取“必留：”行。请核对蓝图中的相关设定。')
  } else if (blueprint.seed) {
    warnings.push('种子原文仅供蓝图使用。本章沿用已批准设定，未找到单独标注的必留行。')
  }
  if (!future.length) return warnings
  warnings.push(`${future.length} 条锚点尚未生效，已隐藏详情和结局方向。这些剧情只允许铺垫。`)
  // A literal mention can also appear in the plan, instruction or an entity bio.
  // Semantic paraphrases still need the author's review.
  const terms = [...new Set(future.flatMap(withheldTerms))].sort((a, b) => b.length - a.length)
  for (const section of sections) {
    let content = section.content
    let label = section.label
    for (const term of terms) {
      content = content.replaceAll(term, '〔暂不揭晓〕')
      label = label.replaceAll(term, '〔暂不揭晓〕')
    }
    if (content !== section.content || label !== section.label) {
      if (section.id === 'current-body') {
        throw new AppError('INVALID_INPUT', '定稿正文含未生效的锚点原文。请人工核对，已停止自动修复。')
      }
      warnings.push(`${label}与未生效剧情冲突，已屏蔽重复的原文，请核对。`)
      section.label = label
      section.content = content
      section.estimatedTokens = estimateTokens(content)
    }
  }
  return warnings
}
