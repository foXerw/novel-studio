import { PLAN_ITEM_STATUSES } from '@novel-studio/core'
import type { PlanItemRow, PlanItemStatus, PlanLevel } from '@novel-studio/core'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Badge } from './Badge'
import { Button } from './Button'

export interface PlanItemPatch {
  title: string
  summary: string
  beats: string[]
  status: PlanItemStatus
}

export interface PlanItemAddInput {
  parentId: string | null
  level: PlanLevel
  title: string
  summary: string
  beats: string[]
}

export type PlanMoveDirection = 'up' | 'down'

export interface PlanTreeProps {
  items: PlanItemRow[]
  /** True once the whole blueprint is approved: edits are then locked in the UI. */
  disabled?: boolean
  busy?: boolean
  /** Resolves true when the save succeeded, so the form only closes on success. */
  onSave?(itemId: string, patch: PlanItemPatch): Promise<boolean>
  onAdd?(input: PlanItemAddInput): Promise<boolean>
  onDelete?(itemId: string): Promise<boolean>
  onMove?(itemId: string, direction: PlanMoveDirection): Promise<boolean>
  onReparent?(itemId: string, parentId: string | null): Promise<boolean>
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

const ADD_HEADINGS: Record<PlanLevel, string> = {
  volume: '添加卷',
  arc: '添加弧',
  chapter: '添加章节'
}

const STATUS_LABELS: Record<PlanItemStatus, string> = {
  proposed: '待批准',
  approved: '已批准',
  superseded: '已替换'
}

const MAX_BEATS = 20
const MAX_BEAT_LENGTH = 200

function parseBeatsInput(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

function parsePlanForm(
  titleInput: string,
  beatsInput: string
): { title: string; beats: string[] } | { error: string } {
  const title = titleInput.trim()
  if (title.length === 0) {
    return { error: '规划标题不能为空' }
  }
  const beats = parseBeatsInput(beatsInput)
  if (beats.length > MAX_BEATS) {
    return { error: `规划节拍不能超过 ${MAX_BEATS} 条` }
  }
  if (beats.some((beat) => beat.length > MAX_BEAT_LENGTH)) {
    return { error: `单条节拍不能超过 ${MAX_BEAT_LENGTH} 字` }
  }
  return { title, beats }
}

function childLevelsOf(level: PlanLevel): PlanLevel[] {
  if (level === 'volume') return ['arc', 'chapter']
  if (level === 'arc') return ['chapter']
  return []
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

/** Flattens the plan tree in DFS pre-order (the order shown in the UI). */
function orderedPlanItems(nodes: PlanNode[]): PlanItemRow[] {
  const ordered: PlanItemRow[] = []
  const visit = (list: PlanNode[]): void => {
    for (const node of list) {
      ordered.push(node.item)
      visit(node.children)
    }
  }
  visit(nodes)
  return ordered
}

/**
 * Valid new parents for a node: arcs move under other volumes; chapters move
 * under other volumes or any arc. The current parent and the node itself are
 * excluded, so an empty list means the node cannot be reparented in the UI.
 */
function reparentCandidatesFor(item: PlanItemRow, ordered: PlanItemRow[]): PlanItemRow[] {
  if (item.level === 'volume') return []
  const allowedLevels: PlanLevel[] = item.level === 'arc' ? ['volume'] : ['volume', 'arc']
  return ordered.filter(
    (candidate) =>
      candidate.id !== item.id &&
      candidate.id !== item.parentId &&
      allowedLevels.includes(candidate.level)
  )
}

interface PlanItemFormProps {
  heading: string
  initialTitle: string
  initialSummary: string
  initialBeats: string[]
  /** Omitted for the add form, where new nodes always start as proposed. */
  initialStatus?: PlanItemStatus
  busy: boolean
  /** Resolves true when the value was persisted, which closes the form. */
  onSubmit(
    title: string,
    summary: string,
    beats: string[],
    status: PlanItemStatus | undefined
  ): Promise<boolean>
  onCancel(): void
}

function PlanItemForm({
  heading,
  initialTitle,
  initialSummary,
  initialBeats,
  initialStatus,
  busy,
  onSubmit,
  onCancel
}: PlanItemFormProps) {
  const titleFieldId = useId()
  const summaryFieldId = useId()
  const beatsFieldId = useId()
  const statusFieldId = useId()
  const [title, setTitle] = useState(initialTitle)
  const [summary, setSummary] = useState(initialSummary)
  const [beatsText, setBeatsText] = useState(initialBeats.join('\n'))
  const [status, setStatus] = useState<PlanItemStatus>(initialStatus ?? 'proposed')
  const [saving, setSaving] = useState(false)
  const [fieldError, setFieldError] = useState<string | null>(null)

  const formBusy = busy || saving

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const parsed = parsePlanForm(title, beatsText)
    if ('error' in parsed) {
      setFieldError(parsed.error)
      return
    }

    setFieldError(null)
    setSaving(true)
    const saved = await onSubmit(
      parsed.title,
      summary.trim(),
      parsed.beats,
      initialStatus === undefined ? undefined : status
    )
    setSaving(false)
    if (saved) {
      onCancel()
    }
  }

  return (
    <form
      className="anchor-edit"
      onSubmit={(event) => {
        void handleSubmit(event)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          if (!saving) onCancel()
        }
      }}
    >
      <div className="plan-node-head">
        <h3 className="plan-node-title">{heading}</h3>
      </div>

      <label className="anchor-field" htmlFor={titleFieldId}>
        <span>标题</span>
        <input
          id={titleFieldId}
          value={title}
          autoFocus
          disabled={formBusy}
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
          disabled={formBusy}
          onChange={(event) => setSummary(event.target.value)}
        />
      </label>

      <label className="anchor-field" htmlFor={beatsFieldId}>
        <span>节拍（每行一条）</span>
        <textarea
          id={beatsFieldId}
          value={beatsText}
          rows={3}
          disabled={formBusy}
          onChange={(event) => setBeatsText(event.target.value)}
        />
      </label>

      {initialStatus !== undefined ? (
        <label className="anchor-field" htmlFor={statusFieldId}>
          <span>状态</span>
          <select
            id={statusFieldId}
            value={status}
            disabled={formBusy}
            onChange={(event) => setStatus(event.target.value as PlanItemStatus)}
          >
            {PLAN_ITEM_STATUSES.map((value) => (
              <option key={value} value={value}>
                {STATUS_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {fieldError ? (
        <p className="anchor-field-error" role="alert">
          {fieldError}
        </p>
      ) : null}

      <div className="anchor-edit-actions">
        <Button type="submit" variant="primary" size="sm" disabled={formBusy}>
          保存
        </Button>
        <Button size="sm" onClick={onCancel} disabled={saving}>
          取消
        </Button>
      </div>
    </form>
  )
}

interface PlanNodeViewProps {
  node: PlanNode
  disabled: boolean
  busy: boolean
  isFirst: boolean
  isLast: boolean
  orderedItems: PlanItemRow[]
  onSave?: (itemId: string, patch: PlanItemPatch) => Promise<boolean>
  onAdd?: (input: PlanItemAddInput) => Promise<boolean>
  onDelete?: (itemId: string) => Promise<boolean>
  onMove?: (itemId: string, direction: PlanMoveDirection) => Promise<boolean>
  onReparent?: (itemId: string, parentId: string | null) => Promise<boolean>
}

function PlanNodeView({
  node,
  disabled,
  busy,
  isFirst,
  isLast,
  orderedItems,
  onSave,
  onAdd,
  onDelete,
  onMove,
  onReparent
}: PlanNodeViewProps) {
  const { item, children } = node
  const parentFieldId = useId()
  const [editing, setEditing] = useState(false)
  const [addingLevel, setAddingLevel] = useState<PlanLevel | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [moving, setMoving] = useState(false)
  const [reparenting, setReparenting] = useState(false)
  const [reparentTarget, setReparentTarget] = useState('')
  const [reparentError, setReparentError] = useState<string | null>(null)
  const [reparentBusy, setReparentBusy] = useState(false)

  useEffect(() => {
    if (disabled) {
      setEditing(false)
      setAddingLevel(null)
      setConfirmingDelete(false)
      setReparenting(false)
    }
  }, [disabled])

  const locked = disabled || busy || deleting || moving || reparentBusy
  const childLevels = childLevelsOf(item.level)
  const candidates = reparentCandidatesFor(item, orderedItems)

  function startEditing() {
    if (onSave === undefined) return
    setAddingLevel(null)
    setConfirmingDelete(false)
    setReparenting(false)
    setEditing(true)
  }

  function startAdding(level: PlanLevel) {
    if (onAdd === undefined) return
    setEditing(false)
    setConfirmingDelete(false)
    setReparenting(false)
    setAddingLevel(level)
  }

  function startReparenting() {
    if (onReparent === undefined) return
    setEditing(false)
    setAddingLevel(null)
    setConfirmingDelete(false)
    setReparentTarget('')
    setReparentError(null)
    setReparenting(true)
  }

  async function handleReparentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (onReparent === undefined || reparentBusy) return
    if (reparentTarget === '') {
      setReparentError('请选择新的父节点')
      return
    }
    setReparentError(null)
    setReparentBusy(true)
    const ok = await onReparent(item.id, reparentTarget)
    setReparentBusy(false)
    if (ok) {
      setReparenting(false)
      setReparentTarget('')
    }
  }

  async function handleMove(direction: PlanMoveDirection) {
    if (onMove === undefined) return
    setMoving(true)
    await onMove(item.id, direction)
    setMoving(false)
  }

  async function handleDelete() {
    if (onDelete === undefined) return
    setDeleting(true)
    await onDelete(item.id)
    setDeleting(false)
    setConfirmingDelete(false)
  }

  return (
    <li className="plan-node">
      <div className={`plan-node-card plan-node-${item.level}`}>
        {editing ? (
          <PlanItemForm
            heading="编辑规划"
            initialTitle={item.title}
            initialSummary={item.summary}
            initialBeats={item.beats}
            initialStatus={item.status}
            busy={busy}
            onSubmit={async (title, summary, beats, status) => {
              if (onSave === undefined || status === undefined) return false
              return onSave(item.id, { title, summary, beats, status })
            }}
            onCancel={() => setEditing(false)}
          />
        ) : reparenting ? (
          <form
            className="anchor-edit"
            onSubmit={(event) => {
              void handleReparentSubmit(event)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                if (!reparentBusy) setReparenting(false)
              }
            }}
          >
            <div className="plan-node-head">
              <h3 className="plan-node-title">移动规划</h3>
            </div>
            <label className="anchor-field" htmlFor={parentFieldId}>
              <span>新的父节点</span>
              <select
                id={parentFieldId}
                value={reparentTarget}
                disabled={reparentBusy || busy}
                onChange={(event) => {
                  setReparentTarget(event.target.value)
                  setReparentError(null)
                }}
              >
                <option value="">请选择新的父节点</option>
                {candidates.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.title}
                  </option>
                ))}
              </select>
            </label>
            {reparentError ? (
              <p className="anchor-field-error" role="alert">
                {reparentError}
              </p>
            ) : null}
            <div className="anchor-edit-actions">
              <Button type="submit" variant="primary" size="sm" disabled={reparentBusy || busy}>
                保存
              </Button>
              <Button size="sm" disabled={reparentBusy} onClick={() => setReparenting(false)}>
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
                  disabled={locked || confirmingDelete || onSave === undefined}
                  onClick={startEditing}
                  aria-label={`编辑规划：${item.title}`}
                >
                  编辑
                </Button>
                <Button
                  size="sm"
                  disabled={locked || confirmingDelete || isFirst || onMove === undefined}
                  onClick={() => {
                    void handleMove('up')
                  }}
                  aria-label={`上移规划：${item.title}`}
                >
                  上移
                </Button>
                <Button
                  size="sm"
                  disabled={locked || confirmingDelete || isLast || onMove === undefined}
                  onClick={() => {
                    void handleMove('down')
                  }}
                  aria-label={`下移规划：${item.title}`}
                >
                  下移
                </Button>
                {candidates.length > 0 ? (
                  <Button
                    size="sm"
                    disabled={
                      locked || confirmingDelete || reparenting || onReparent === undefined
                    }
                    onClick={startReparenting}
                    aria-label={`移动规划：${item.title}`}
                  >
                    移动
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  disabled={locked || onDelete === undefined}
                  onClick={() => setConfirmingDelete(true)}
                  aria-label={`删除规划：${item.title}`}
                >
                  删除
                </Button>
                {childLevels.map((level) => (
                  <Button
                    key={level}
                    size="sm"
                    disabled={locked || confirmingDelete || onAdd === undefined}
                    onClick={() => startAdding(level)}
                    aria-label={`${ADD_HEADINGS[level]}：${item.title}`}
                  >
                    {ADD_HEADINGS[level]}
                  </Button>
                ))}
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

      {addingLevel !== null && onAdd !== undefined ? (
        <div className="plan-node-add">
          <PlanItemForm
            heading={ADD_HEADINGS[addingLevel]}
            initialTitle=""
            initialSummary=""
            initialBeats={[]}
            busy={busy}
            onSubmit={async (title, summary, beats) =>
              onAdd({ parentId: item.id, level: addingLevel, title, summary, beats })
            }
            onCancel={() => setAddingLevel(null)}
          />
        </div>
      ) : null}

      {confirmingDelete ? (
        <div className="backup-confirm plan-delete-confirm">
          <span>确认删除该规划及其子节点？</span>
          <div className="backup-actions">
            <Button
              size="sm"
              disabled={busy || deleting}
              aria-label={`确认删除规划：${item.title}`}
              onClick={() => {
                void handleDelete()
              }}
            >
              确认删除
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || deleting}
              onClick={() => setConfirmingDelete(false)}
            >
              取消
            </Button>
          </div>
        </div>
      ) : null}

      {children.length > 0 ? (
        <ul className="plan-tree plan-node-children">
          {children.map((child, index) => (
            <PlanNodeView
              key={child.item.id}
              node={child}
              disabled={disabled}
              busy={busy}
              isFirst={index === 0}
              isLast={index === children.length - 1}
              orderedItems={orderedItems}
              onSave={onSave}
              onAdd={onAdd}
              onDelete={onDelete}
              onMove={onMove}
              onReparent={onReparent}
            />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

export function PlanTree({
  items,
  disabled = false,
  busy = false,
  onSave,
  onAdd,
  onDelete,
  onMove,
  onReparent
}: PlanTreeProps) {
  const [addingRoot, setAddingRoot] = useState(false)

  useEffect(() => {
    if (disabled) {
      setAddingRoot(false)
    }
  }, [disabled])

  const tree = buildPlanTree(items)
  const orderedItems = orderedPlanItems(tree)

  return (
    <div className="plan-tree-wrap">
      <div className="plan-tree-toolbar">
        <Button
          size="sm"
          disabled={disabled || busy || onAdd === undefined || addingRoot}
          onClick={() => setAddingRoot(true)}
        >
          添加卷
        </Button>
      </div>

      {items.length === 0 ? (
        <p className="blueprint-empty">规划还没有生成。</p>
      ) : (
        <ul className="plan-tree">
          {tree.map((node, index) => (
            <PlanNodeView
              key={node.item.id}
              node={node}
              disabled={disabled}
              busy={busy}
              isFirst={index === 0}
              isLast={index === tree.length - 1}
              orderedItems={orderedItems}
              onSave={onSave}
              onAdd={onAdd}
              onDelete={onDelete}
              onMove={onMove}
              onReparent={onReparent}
            />
          ))}
        </ul>
      )}

      {addingRoot && onAdd !== undefined ? (
        <div className="plan-node-add">
          <PlanItemForm
            heading={ADD_HEADINGS.volume}
            initialTitle=""
            initialSummary=""
            initialBeats={[]}
            busy={busy}
            onSubmit={async (title, summary, beats) => {
              const ok = await onAdd({ parentId: null, level: 'volume', title, summary, beats })
              if (ok) setAddingRoot(false)
              return ok
            }}
            onCancel={() => setAddingRoot(false)}
          />
        </div>
      ) : null}
    </div>
  )
}
