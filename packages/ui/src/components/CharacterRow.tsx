import type { EntityRow } from '@novel-studio/core'
import { Badge } from './Badge'
import { Button } from './Button'

export interface CharacterRowProps {
  entity: EntityRow
}

const ENTITY_TYPE_LABELS: Record<EntityRow['type'], string> = {
  character: '角色',
  location: '地点',
  faction: '势力',
  item: '物品',
  ability: '能力',
  concept: '概念',
  organization: '组织',
  event: '事件',
  creature: '生物',
  deity: '神祇',
  other: '其他'
}

/** Read-only entity card; editing opens in M2. */
export function CharacterRow({ entity }: CharacterRowProps) {
  return (
    <article className="blueprint-row" aria-label={`角色与实体：${entity.name}`}>
      <div className="blueprint-row-head">
        <h3 className="blueprint-row-title">{entity.name}</h3>
        <Badge tone="info">{ENTITY_TYPE_LABELS[entity.type]}</Badge>
        {entity.aliases.length > 0 ? (
          <span className="blueprint-row-meta">别名：{entity.aliases.join('、')}</span>
        ) : null}
        <div className="blueprint-row-actions">
          <Button size="sm" disabled aria-label={`编辑角色：${entity.name}（M2）`}>
            编辑（M2）
          </Button>
        </div>
      </div>
      {entity.summary.length > 0 ? (
        <p className="blueprint-row-text">{entity.summary}</p>
      ) : (
        <p className="blueprint-row-text">还没有摘要。</p>
      )}
    </article>
  )
}
