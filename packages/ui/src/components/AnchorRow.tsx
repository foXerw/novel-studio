import type { AnchorWindow, AnchorHardness, AnchorRow as AnchorRowData } from '@novel-studio/core'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Badge } from './Badge'
import { Button } from './Button'

export interface AnchorPatch extends AnchorWindow {
  title: string
  description: string
  hardness: AnchorHardness
}

export interface AnchorRowProps {
  anchor: AnchorRowData
  /** True once the whole blueprint is approved: anchors are then locked. */
  disabled: boolean
  busy: boolean
  onApprove(anchorId: string): void
  /** Resolves true when the save succeeded, so the form only closes on success. */
  onSave(anchorId: string, patch: AnchorPatch): Promise<boolean>
}

export const HARDNESS_LABELS: Record<AnchorHardness, string> = {
  must: '必须发生',
  should: '建议发生'
}

/** One key-story anchor with explicit approval and inline editing. */
export function AnchorRow({ anchor, disabled, busy, onApprove, onSave }: AnchorRowProps) {
  const titleFieldId = useId()
  const descriptionFieldId = useId()
  const hardnessFieldId = useId()
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(anchor.title)
  const [description, setDescription] = useState(anchor.description)
  const [hardness, setHardness] = useState<AnchorHardness>(anchor.hardness)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [saving, setSaving] = useState(false)
  const [fieldError, setFieldError] = useState<string | null>(null)

  useEffect(() => {
    if (disabled && editing) {
      setEditing(false)
    }
  }, [disabled, editing])

  const actionsDisabled = disabled || busy || saving

  function startEditing() {
    setStart(String(anchor.targetChapterStart ?? ''))
    setEnd(String(anchor.targetChapterEnd ?? ''))
    setTitle(anchor.title)
    setDescription(anchor.description)
    setHardness(anchor.hardness)
    setFieldError(null)
    setEditing(true)
  }

  function cancelEditing() {
    setEditing(false)
    setFieldError(null)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmedTitle = title.trim()
    if (trimmedTitle.length === 0) {
      setFieldError('锚点标题不能为空')
      return
    }

    const from = start ? Number(start) : null
    const to = end ? Number(end) : null
    if (from != null && to != null && from > to) {
      setFieldError('截止章不得早于生效章')
      return
    }
    setFieldError(null)
    setSaving(true)
    const saved = await onSave(anchor.id, {
      title: trimmedTitle,
      description: description.trim(),
      hardness,
      ...(from !== (anchor.targetChapterStart ?? null) ? { targetChapterStart: from } : {}),
      ...(to !== (anchor.targetChapterEnd ?? null) ? { targetChapterEnd: to } : {})
    })
    setSaving(false)
    if (saved) {
      setEditing(false)
    }
  }

  const classes = ['anchor-row', anchor.hardness === 'must' ? 'anchor-row-must' : '']
    .filter(Boolean)
    .join(' ')

  return (
    <article className={classes} aria-label={`关键剧情：${anchor.title}`}>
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
          <div className="anchor-row-head">
            <h3 className="anchor-row-title">编辑关键剧情</h3>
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

          <label className="anchor-field" htmlFor={descriptionFieldId}>
            <span>描述</span>
            <textarea
              id={descriptionFieldId}
              value={description}
              rows={3}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>

          <label className="anchor-field" htmlFor={hardnessFieldId}>
            <span>硬度</span>
            <select
              id={hardnessFieldId}
              value={hardness}
              onChange={(event) => setHardness(event.target.value as AnchorHardness)}
            >
              <option value="must">{HARDNESS_LABELS.must}</option>
              <option value="should">{HARDNESS_LABELS.should}</option>
            </select>
          </label>

          <label className="anchor-field">
            <span>生效章</span>
            <input type="number" min={1} step={1} placeholder="从第一章" value={start}
              onChange={event => setStart(event.target.value)} />
          </label>
          <label className="anchor-field">
            <span>截止章</span>
            <input type="number" min={1} step={1} placeholder="不限" value={end}
              onChange={event => setEnd(event.target.value)} />
          </label>
          <p className="anchor-row-description">全书连续编号，包含起止章。生效前仅允许铺垫。</p>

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
          <div className="anchor-row-head">
            <Badge tone={anchor.hardness === 'must' ? 'danger' : 'neutral'}>
              {HARDNESS_LABELS[anchor.hardness]}
            </Badge>
            <h3 className="anchor-row-title">{anchor.title}</h3>
            <Badge tone={anchor.approvedAt !== null ? 'ok' : 'warn'}>
              {anchor.approvedAt !== null ? '已批准' : '待批准'}
            </Badge>
          </div>

          <p className="anchor-row-description">
            第 {anchor.targetChapterStart ?? 1} 章起 · {anchor.targetChapterEnd ? '至第 ' + anchor.targetChapterEnd + ' 章' : '不限截止章'}
          </p>
          {anchor.description.length > 0 ? (
            <p className="anchor-row-description">{anchor.description}</p>
          ) : (
            <p className="anchor-row-description">还没有描述。</p>
          )}

          <div className="anchor-row-actions">
            {anchor.approvedAt === null ? (
              <Button
                size="sm"
                variant="primary"
                disabled={actionsDisabled}
                onClick={() => onApprove(anchor.id)}
                aria-label={`批准锚点：${anchor.title}`}
              >
                批准
              </Button>
            ) : null}
            <Button
              size="sm"
              disabled={actionsDisabled}
              onClick={startEditing}
              aria-label={`编辑锚点：${anchor.title}`}
            >
              编辑
            </Button>
          </div>
        </>
      )}
    </article>
  )
}
