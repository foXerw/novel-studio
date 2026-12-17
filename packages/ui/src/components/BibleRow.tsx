import type { BibleEntryRow } from '@novel-studio/core'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Badge } from './Badge'
import { Button } from './Button'

export interface BibleEntryPatch {
  title: string
  content: string
}

export interface BibleRowProps {
  entry: BibleEntryRow
  /** True once the whole blueprint is approved: edits are then locked in the UI. */
  disabled: boolean
  busy: boolean
  /** Resolves true when the save succeeded, so the form only closes on success. */
  onSave(entryId: string, patch: BibleEntryPatch): Promise<boolean>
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

/** One Bible entry card with inline editing of its title and content. */
export function BibleRow({ entry, disabled, busy, onSave }: BibleRowProps) {
  const titleFieldId = useId()
  const contentFieldId = useId()
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(entry.title)
  const [content, setContent] = useState(entry.content)
  const [saving, setSaving] = useState(false)
  const [fieldError, setFieldError] = useState<string | null>(null)

  useEffect(() => {
    if (disabled && editing) {
      setEditing(false)
    }
  }, [disabled, editing])

  const actionsDisabled = disabled || busy || saving

  function startEditing() {
    setTitle(entry.title)
    setContent(entry.content)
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
      setFieldError('设定标题不能为空')
      return
    }

    setFieldError(null)
    setSaving(true)
    const saved = await onSave(entry.id, { title: trimmedTitle, content: content.trim() })
    setSaving(false)
    if (saved) {
      setEditing(false)
    }
  }

  return (
    <article className="blueprint-row" aria-label={`世界观设定：${entry.title}`}>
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
          <div className="blueprint-row-head">
            <h3 className="blueprint-row-title">编辑设定</h3>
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

          <label className="anchor-field" htmlFor={contentFieldId}>
            <span>内容</span>
            <textarea
              id={contentFieldId}
              value={content}
              rows={3}
              onChange={(event) => setContent(event.target.value)}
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
          <div className="blueprint-row-head">
            <h3 className="blueprint-row-title">{entry.title}</h3>
            <Badge tone="info">{BIBLE_KIND_LABELS[entry.kind]}</Badge>
            <div className="blueprint-row-actions">
              <Button
                size="sm"
                disabled={actionsDisabled}
                onClick={startEditing}
                aria-label={`编辑设定：${entry.title}`}
              >
                编辑
              </Button>
            </div>
          </div>
          {entry.content.length > 0 ? (
            <p className="blueprint-row-text">{entry.content}</p>
          ) : (
            <p className="blueprint-row-text">还没有内容。</p>
          )}
        </>
      )}
    </article>
  )
}
