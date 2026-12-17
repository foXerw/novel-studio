import type { PlanItemRow, PlanItemStatus, PlanLevel } from '@novel-studio/core'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Badge } from './Badge'
import { Button } from './Button'

export interface PlanItemPatch {
  title: string
  summary: string
}

export interface PlanTreeProps {
  items: PlanItemRow[]
  /** True once the whole blueprint is approved: edits are then locked in the UI. */
  disabled?: boolean
  busy?: boolean
  /** Resolves true when the save succeeded, so the form only closes on success. */
  onSave?(itemId: string, patch: PlanItemPatch): Promise<boolean>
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

interface PlanNodeViewProps {
  node: PlanNode
  disabled: boolean
  busy: boolean
  onSave?: (itemId: string, patch: PlanItemPatch) => Promise<boolean>
}

function PlanNodeView({ node, disabled, busy, onSave }: PlanNodeViewProps) {
  const { item, children } = node
  const titleFieldId = useId()
  const summaryFieldId = useId()
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(item.title)
  const [summary, setSummary] = useState(item.summary)
  const [saving, setSaving] = useState(false)
  const [fieldError, setFieldError] = useState<string | null>(null)

  useEffect(() => {
    if (disabled && editing) {
      setEditing(false)
    }
  }, [disabled, editing])

  const actionsDisabled = disabled || busy || saving || onSave === undefined

  function startEditing() {
    if (onSave === undefined) return
    setTitle(item.title)
    setSummary(item.summary)
    setFieldError(null)
    setEditing(true)
  }

  function cancelEditing() {
    setEditing(false)
    setFieldError(null)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (onSave === undefined) return
    const trimmedTitle = title.trim()
    if (trimmedTitle.length === 0) {
      setFieldError('规划标题不能为空')
      return
    }

    setFieldError(null)
    setSaving(true)
    const saved = await onSave(item.id, { title: trimmedTitle, summary: summary.trim() })
    setSaving(false)
    if (saved) {
      setEditing(false)
    }
  }

  return (
    <li className="plan-node">
      <div className={`plan-node-card plan-node-${item.level}`}>
        {editing ? (
          <form
            className="anchor-edit"
            onSubmit={(event) => {
              void handleSubmit(event)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                cancelEditing()
              }
            }}
          >
            <div className="plan-node-head">
              <h3 className="plan-node-title">编辑规划</h3>
            </div>

            <label className="anchor-field" htmlFor={titleFieldId}>
              <span>标题</span>
              <input
                id={titleFieldId}
                value={title}
                autoFocus
                onChange={(event) => setTitle(event.target.value)}
                aria-invalid={fieldError !== null}
              />
            </label>

            <label className="anchor-field" htmlFor={summaryFieldId}>
              <span>摘要</span>
              <textarea
                id={summaryFieldId}
                value={summary}
                rows={3}
                onChange={(event) => setSummary(event.target.value)}
              />
            </label>

            {fieldError ? (
              <p className="anchor-field-error" role="alert">
                {fieldError}
              </p>
            ) : null}

            <div className="anchor-edit-actions">
              <Button type="submit" variant="primary" size="sm" disabled={actionsDisabled}>
                保存
              </Button>
              <Button size="sm" onClick={cancelEditing} disabled={saving}>
                取消
              </Button>
            </div>
          </form>
        ) : (
          <>
            <div className="plan-node-head">
              <Badge tone="info">{LEVEL_LABELS[item.level]}</Badge>
              <h3 className="plan-node-title">{item.title}</h3>
              <Badge tone={item.status === 'approved' ? 'ok' : 'neutral'}>
                {STATUS_LABELS[item.status]}
              </Badge>
              <div className="blueprint-row-actions">
                <Button
                  size="sm"
                  disabled={actionsDisabled}
                  onClick={startEditing}
                  aria-label={`编辑规划：${item.title}`}
                >
                  编辑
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
          </>
        )}
      </div>

      {children.length > 0 ? (
        <ul className="plan-tree plan-node-children">
          {children.map((child) => (
            <PlanNodeView
              key={child.item.id}
              node={child}
              disabled={disabled}
              busy={busy}
              onSave={onSave}
            />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

export function PlanTree({ items, disabled = false, busy = false, onSave }: PlanTreeProps) {
  if (items.length === 0) {
    return <p className="blueprint-empty">规划还没有生成。</p>
  }

  const tree = buildPlanTree(items)

  return (
    <ul className="plan-tree">
      {tree.map((node) => (
        <PlanNodeView
          key={node.item.id}
          node={node}
          disabled={disabled}
          busy={busy}
          onSave={onSave}
        />
      ))}
    </ul>
  )
}
