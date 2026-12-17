import type { UsageFeature } from '@novel-studio/core'

/** Chinese display labels for the AI usage features in `USAGE_FEATURES` order. */
export const USAGE_FEATURE_LABELS: Record<UsageFeature, string> = {
  blueprint: '蓝图',
  plan: '规划',
  generation: '生成',
  extraction: '抽取',
  review_l1: 'L1 审阅',
  review_l2: 'L2 审阅',
  review_l3: 'L3 审阅',
  summary: '摘要',
  impact: '影响分析',
  import: '导入',
  story_doctor: '故事医生',
  other: '其他'
}

/** Deterministic thousands separators for token counts (12,000). */
export function formatTokens(value: number): string {
  return String(Math.max(0, Math.round(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
