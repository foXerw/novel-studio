import type { BibleEntryRow } from '@novel-studio/core'
import { Badge } from './Badge'
import { Button } from './Button'

export interface BibleRowProps {
  entry: BibleEntryRow
}

const BIBLE_KIND_LABELS: Record<BibleEntryRow['kind'], string> = {
  trait: '特质',
  rule: '规则',
  axiom: '公理',
  constraint: '约束',
  background: '背景',
  voice: '语气',
  other: '其他'
}

/** Read-only Bible entry card; editing opens in M2. */
export function BibleRow({ entry }: BibleRowProps) {
  return (
    <article className="blueprint-row" aria-label={`世界观设定：${entry.title}`}>
      <div className="blueprint-row-head">
        <h3 className="blueprint-row-title">{entry.title}</h3>
        <Badge tone="info">{BIBLE_KIND_LABELS[entry.kind]}</Badge>
        <div className="blueprint-row-actions">
          <Button size="sm" disabled aria-label={`编辑设定：${entry.title}（M2）`}>
            编辑（M2）
          </Button>
        </div>
      </div>
      {entry.content.length > 0 ? (
        <p className="blueprint-row-text">{entry.content}</p>
      ) : (
        <p className="blueprint-row-text">还没有内容。</p>
      )}
    </article>
  )
}
