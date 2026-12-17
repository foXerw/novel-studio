import type { EntityRow } from '@novel-studio/core'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Badge } from './Badge'
import { Button } from './Button'

export interface EntityPatch {
  name: string
  summary: string
}

export interface CharacterRowProps {
  entity: EntityRow
  /** True once the whole blueprint is approved: edits are then locked in the UI. */
  disabled: boolean
  busy: boolean
  /** Resolves true when the save succeeded, so the form only closes on success. */
  onSave(entityId: string, patch: EntityPatch): Promise<boolean>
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

/** One blueprint entity card with inline editing of its name and summary. */
export function CharacterRow({ entity, disabled, busy, onSave }: CharacterRowProps) {
  const nameFieldId = useId()
  const summaryFieldId = useId()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(entity.name)
  const [summary, setSummary] = useState(entity.summary)
  const [saving, setSaving] = useState(false)
  const [fieldError, setFieldError] = useState<string | null>(null)

  useEffect(() => {
    if (disabled && editing) {
      setEditing(false)
    }
  }, [disabled, editing])

  const actionsDisabled = disabled || busy || saving

  function startEditing() {
    setName(entity.name)
    setSummary(entity.summary)
    setFieldError(null)
    setEditing(true)
  }

  function cancelEditing() {
    setEditing(false)
    setFieldError(null)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmedName = name.trim()
    if (trimmedName.length === 0) {
      setFieldError('实体名称不能为空')
      return
    }

    setFieldError(null)
    setSaving(true)
    const saved = await onSave(entity.id, { name: trimmedName, summary: summary.trim() })
    setSaving(false)
    if (saved) {
      setEditing(false)
    }
  }

  return (
    <article className="blueprint-row" aria-label={`角色与实体：${entity.name}`}>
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
            <h3 className="blueprint-row-title">编辑实体</h3>
          </div>

          <label className="anchor-field" htmlFor={nameFieldId}>
            <span>名称</span>
            <input
              id={nameFieldId}
              value={name}
              autoFocus
              onChange={(event) => setName(event.target.value)}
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
          <div className="blueprint-row-head">
            <h3 className="blueprint-row-title">{entity.name}</h3>
            <Badge tone="info">{ENTITY_TYPE_LABELS[entity.type]}</Badge>
            {entity.aliases.length > 0 ? (
              <span className="blueprint-row-meta">别名：{entity.aliases.join('、')}</span>
            ) : null}
            <div className="blueprint-row-actions">
              <Button
                size="sm"
                disabled={actionsDisabled}
                onClick={startEditing}
                aria-label={`编辑实体：${entity.name}`}
              >
                编辑
              </Button>
            </div>
          </div>
          {entity.summary.length > 0 ? (
            <p className="blueprint-row-text">{entity.summary}</p>
          ) : (
            <p className="blueprint-row-text">还没有摘要。</p>
          )}
        </>
      )}
    </article>
  )
}
