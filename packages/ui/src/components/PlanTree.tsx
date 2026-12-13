import type { PlanItemRow, PlanItemStatus, PlanLevel } from '@novel-studio/core'
import { Badge } from './Badge'
import { Button } from './Button'

export interface PlanTreeProps {
  items: PlanItemRow[]
}

export interface PlanNode {
  item: PlanItemRow
  children: PlanNode[]
}

const LEVEL_LABELS: Record<PlanLevel, string> = {
  volume: '卷',
  arc: '弧',
  chapter: '章'
}

const STATUS_LABELS: Record<PlanItemStatus, string> = {
  proposed: '待批准',
  approved: '已批准',
  superseded: '已替换'
}

/**
 * Builds the volume/arc/chapter tree from the flat `parentId` rows and keeps
 * the server-assigned `order` inside each sibling group.
 */
export function buildPlanTree(items: PlanItemRow[]): PlanNode[] {
  const ids = new Set(items.map((item) => item.id))
  const byParent = new Map<string | null, PlanItemRow[]>()

  for (const item of items) {
    const parentKey = item.parentId !== null && ids.has(item.parentId) ? item.parentId : null
    const siblings = byParent.get(parentKey) ?? []
    siblings.push(item)
    byParent.set(parentKey, siblings)
  }

  function build(parentId: string | null): PlanNode[] {
    const siblings = [...(byParent.get(parentId) ?? [])].sort((a, b) => a.order - b.order)
    return siblings.map((item) => ({ item, children: build(item.id) }))
  }

  return build(null)
}

function PlanNodeView({ node }: { node: PlanNode }) {
  const { item, children } = node

  return (
    <li className="plan-node">
      <div className={`plan-node-card plan-node-${item.level}`}>
        <div className="plan-node-head">
          <Badge tone="info">{LEVEL_LABELS[item.level]}</Badge>
          <h3 className="plan-node-title">{item.title}</h3>
          <Badge tone={item.status === 'approved' ? 'ok' : 'neutral'}>
            {STATUS_LABELS[item.status]}
          </Badge>
          <div className="blueprint-row-actions">
            <Button size="sm" disabled aria-label={`编辑规划：${item.title}（M2）`}>
              编辑（M2）
            </Button>
          </div>
        </div>

        {item.summary.length > 0 ? (
          <p className="plan-node-summary">{item.summary}</p>
        ) : null}

        {item.beats.length > 0 ? (
          <ul className="plan-node-beats">
            {item.beats.map((beat, index) => (
              <li key={`${item.id}-beat-${index}`}>{beat}</li>
            ))}
          </ul>
        ) : null}
      </div>

      {children.length > 0 ? (
        <ul className="plan-tree plan-node-children">
          {children.map((child) => (
            <PlanNodeView key={child.item.id} node={child} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

export function PlanTree({ items }: PlanTreeProps) {
  if (items.length === 0) {
    return <p className="blueprint-empty">规划还没有生成。</p>
  }

  const tree = buildPlanTree(items)

  return (
    <ul className="plan-tree">
      {tree.map((node) => (
        <PlanNodeView key={node.item.id} node={node} />
      ))}
    </ul>
  )
}
