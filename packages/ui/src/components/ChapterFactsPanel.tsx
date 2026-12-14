import {
  FACT_PREDICATES,
  NARRATIVE_MODES,
  type ChapterFactView,
  type ChapterFactsView,
  type FactOverrideAction,
  type FactOverridePayload,
  type FactPredicate,
  type NarrativeMode,
  type TruthStatus
} from '@novel-studio/core'
import { useEffect, useId, useRef, useState } from 'react'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { Badge, type BadgeTone } from './Badge'
import { Button } from './Button'

export interface ChapterFactsPanelProps {
  api: UiApi
  chapterId: string
  refreshToken?: number
  onChanged?: () => void
}

type FactsLoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; view: ChapterFactsView }

interface PanelError {
  title: string
  message: string
}

type FactActionForm = { factId: string; kind: 'suppress' | 'replace' }

interface AssertErrors {
  subject: boolean
  predicate: boolean
  reason: boolean
}

const NO_OBJECT_CHANGE = ''
const CLEAR_OBJECT_VALUE = '__clear_object__'

const FACT_PREDICATE_LABELS: Record<FactPredicate, string> = {
  has_ability: '拥有能力',
  owns: '拥有',
  located_at: '位于',
  alive: '存活',
  status: '状态',
  relation: '关系',
  knows: '知道',
  member_of: '属于',
  goal: '目标',
  condition: '处境',
  uses_ability: '使用能力',
  uses_item: '使用物品'
}

const TRUTH_STATUS_LABELS: Record<TruthStatus, string> = {
  true: '真实',
  claim: '声称',
  belief: '信念',
  unknown: '未知',
  contradicted: '矛盾'
}

const TRUTH_STATUS_TONES: Record<TruthStatus, BadgeTone> = {
  true: 'ok',
  claim: 'warn',
  belief: 'info',
  unknown: 'neutral',
  contradicted: 'danger'
}

const NARRATIVE_MODE_LABELS: Record<NarrativeMode, string> = {
  reality: '现实',
  flashback: '回忆',
  dream: '梦境',
  vision: '幻象',
  hypothetical: '假设',
  in_world_fiction: '书中虚构',
  unreliable: '不可靠叙述'
}

const NARRATIVE_MODE_TONES: Record<NarrativeMode, BadgeTone> = {
  reality: 'neutral',
  flashback: 'info',
  dream: 'info',
  vision: 'info',
  hypothetical: 'neutral',
  in_world_fiction: 'neutral',
  unreliable: 'warn'
}

const ASSERT_TRUTH_STATUSES: ReadonlyArray<TruthStatus> = [
  'true',
  'claim',
  'belief',
  'unknown'
]

const OVERRIDE_ACTION_LABELS: Record<FactOverrideAction, string> = {
  suppress: '抑制',
  replace: '替换',
  assert: '补充'
}

function factTarget(fact: ChapterFactView): string {
  if (fact.objectName !== null) return fact.objectName
  if (fact.value !== null && fact.value.trim().length > 0) return fact.value
  return '—'
}

function formatValidity(fact: ChapterFactView): string | null {
  const { validFromTick, validToTick } = fact
  if (validFromTick !== null && validToTick !== null) {
    return validFromTick === validToTick
      ? `第 ${validFromTick} 刻`
      : `第 ${validFromTick}–${validToTick} 刻`
  }
  if (validFromTick !== null) return `第 ${validFromTick} 刻起`
  if (validToTick !== null) return `至第 ${validToTick} 刻`
  return null
}

function blankAssertErrors(): AssertErrors {
  return { subject: false, predicate: false, reason: false }
}

/**
 * Fact correction panel for a canon chapter. It reads the active facts,
 * overrides, and entity options, and keeps its load/action failures local so
 * the review inspector and manuscript stay usable. Only successful
 * corrections notify the page through `onChanged`.
 */
export function ChapterFactsPanel({
  api,
  chapterId,
  refreshToken,
  onChanged
}: ChapterFactsPanelProps) {
  const [loadState, setLoadState] = useState<FactsLoadState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [actionError, setActionError] = useState<PanelError | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const [activeForm, setActiveForm] = useState<FactActionForm | null>(null)
  const [suppressReason, setSuppressReason] = useState('')
  const [suppressBlank, setSuppressBlank] = useState(false)

  const [replaceValue, setReplaceValue] = useState('')
  const [replaceObject, setReplaceObject] = useState(NO_OBJECT_CHANGE)
  const [replaceReason, setReplaceReason] = useState('')
  const [replaceReasonBlank, setReplaceReasonBlank] = useState(false)
  const [replaceNoChange, setReplaceNoChange] = useState(false)

  const [assertSubjectId, setAssertSubjectId] = useState('')
  const [assertPredicate, setAssertPredicate] = useState('')
  const [assertObjectId, setAssertObjectId] = useState('')
  const [assertValue, setAssertValue] = useState('')
  const [assertTruthStatus, setAssertTruthStatus] = useState<TruthStatus>('true')
  const [assertNarrativeMode, setAssertNarrativeMode] = useState<NarrativeMode>('reality')
  const [assertReason, setAssertReason] = useState('')
  const [assertErrors, setAssertErrors] = useState<AssertErrors>(blankAssertErrors)

  const baseId = useId()
  const mountedRef = useRef(true)
  const chapterRef = useRef(chapterId)
  chapterRef.current = chapterId

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  function resetFactForm(): void {
    setActiveForm(null)
    setSuppressReason('')
    setSuppressBlank(false)
    setReplaceValue('')
    setReplaceObject(NO_OBJECT_CHANGE)
    setReplaceReason('')
    setReplaceReasonBlank(false)
    setReplaceNoChange(false)
  }

  function resetAssertForm(): void {
    setAssertSubjectId('')
    setAssertPredicate('')
    setAssertObjectId('')
    setAssertValue('')
    setAssertTruthStatus('true')
    setAssertNarrativeMode('reality')
    setAssertReason('')
    setAssertErrors(blankAssertErrors())
  }

  useEffect(() => {
    let active = true
    setLoadState({ status: 'loading' })
    setActionError(null)
    setSubmitting(false)
    resetFactForm()
    resetAssertForm()

    api.chapters
      .facts({ chapterId })
      .then((view) => {
        if (!active) return
        setLoadState({ status: 'ready', view })
      })
      .catch((error: unknown) => {
        if (!active) return
        setLoadState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, chapterId, refreshToken, attempt])

  function isCurrentChapter(targetChapterId: string): boolean {
    return mountedRef.current && chapterRef.current === targetChapterId
  }

  function openSuppress(factId: string): void {
    if (submitting) return
    setActionError(null)
    setActiveForm({ factId, kind: 'suppress' })
    setSuppressReason('')
    setSuppressBlank(false)
  }

  function openReplace(fact: ChapterFactView): void {
    if (submitting) return
    setActionError(null)
    setActiveForm({ factId: fact.id, kind: 'replace' })
    setReplaceValue(fact.value ?? '')
    setReplaceObject(NO_OBJECT_CHANGE)
    setReplaceReason('')
    setReplaceReasonBlank(false)
    setReplaceNoChange(false)
  }

  function cancelFactForm(): void {
    if (submitting) return
    resetFactForm()
  }

  async function handleSuppress(factId: string): Promise<void> {
    if (submitting) return
    const reason = suppressReason.trim()
    if (reason.length === 0) {
      setSuppressBlank(true)
      return
    }

    const targetChapterId = chapterId
    setSubmitting(true)
    setSuppressBlank(false)
    setActionError(null)

    try {
      const view = await api.facts.correct({
        chapterId: targetChapterId,
        action: 'suppress',
        factId,
        reason
      })
      if (!isCurrentChapter(targetChapterId)) return
      setLoadState({ status: 'ready', view })
      resetFactForm()
      onChanged?.()
    } catch (error) {
      if (!isCurrentChapter(targetChapterId)) return
      setActionError({ title: '修正失败', message: errorMessage(error) })
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }

  async function handleReplace(fact: ChapterFactView): Promise<void> {
    if (submitting) return

    const reason = replaceReason.trim()
    const normalizedValue = replaceValue.trim()
    const currentValue = fact.value ?? ''
    const patch: FactOverridePayload = {}

    if (normalizedValue !== currentValue) {
      patch.value = normalizedValue.length === 0 ? null : normalizedValue
    }
    if (replaceObject === CLEAR_OBJECT_VALUE) {
      if (fact.objectId !== null) patch.objectId = null
    } else if (
      replaceObject !== NO_OBJECT_CHANGE &&
      replaceObject !== fact.objectId
    ) {
      patch.objectId = replaceObject
    }

    const reasonBlank = reason.length === 0
    const noChange = Object.keys(patch).length === 0
    setReplaceReasonBlank(reasonBlank)
    setReplaceNoChange(noChange)
    if (reasonBlank || noChange) return

    const targetChapterId = chapterId
    setSubmitting(true)
    setActionError(null)

    try {
      const view = await api.facts.correct({
        chapterId: targetChapterId,
        action: 'replace',
        factId: fact.id,
        patch,
        reason
      })
      if (!isCurrentChapter(targetChapterId)) return
      setLoadState({ status: 'ready', view })
      resetFactForm()
      onChanged?.()
    } catch (error) {
      if (!isCurrentChapter(targetChapterId)) return
      setActionError({ title: '修正失败', message: errorMessage(error) })
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }

  async function handleAssert(): Promise<void> {
    if (submitting) return

    const reason = assertReason.trim()
    const subjectMissing = assertSubjectId.length === 0
    const predicateMissing = assertPredicate.length === 0
    const reasonMissing = reason.length === 0
    setAssertErrors({
      subject: subjectMissing,
      predicate: predicateMissing,
      reason: reasonMissing
    })
    if (subjectMissing || predicateMissing || reasonMissing) return

    const trimmedValue = assertValue.trim()
    const assertion: FactOverridePayload = {
      subjectId: assertSubjectId,
      predicate: assertPredicate as FactPredicate,
      ...(assertObjectId.length > 0 ? { objectId: assertObjectId } : {}),
      ...(trimmedValue.length > 0 ? { value: trimmedValue } : {}),
      truthStatus: assertTruthStatus,
      narrativeMode: assertNarrativeMode
    }

    const targetChapterId = chapterId
    setSubmitting(true)
    setActionError(null)

    try {
      const view = await api.facts.correct({
        chapterId: targetChapterId,
        action: 'assert',
        assertion,
        reason
      })
      if (!isCurrentChapter(targetChapterId)) return
      setLoadState({ status: 'ready', view })
      resetAssertForm()
      onChanged?.()
    } catch (error) {
      if (!isCurrentChapter(targetChapterId)) return
      setActionError({ title: '修正失败', message: errorMessage(error) })
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }

  function renderSuppressForm(fact: ChapterFactView) {
    const inputId = `${baseId}-suppress-${fact.id}`
    return (
      <>
        <div className="facts-form">
          <div className="facts-field">
            <label className="facts-label" htmlFor={inputId}>
              抑制理由
            </label>
            <input
              id={inputId}
              className="facts-input"
              value={suppressReason}
              aria-invalid={suppressBlank ? true : undefined}
              disabled={submitting}
              onChange={(event) => {
                setSuppressReason(event.target.value)
                setSuppressBlank(false)
              }}
            />
          </div>
          <Button
            size="sm"
            disabled={submitting}
            onClick={() => {
              void handleSuppress(fact.id)
            }}
          >
            确认抑制
          </Button>
          <Button size="sm" variant="ghost" disabled={submitting} onClick={cancelFactForm}>
            取消
          </Button>
        </div>
        {suppressBlank ? (
          <p className="facts-hint" role="status">
            请填写抑制理由。
          </p>
        ) : null}
      </>
    )
  }

  function renderReplaceForm(fact: ChapterFactView, view: ChapterFactsView) {
    const valueId = `${baseId}-replace-value-${fact.id}`
    const objectId = `${baseId}-replace-object-${fact.id}`
    const reasonId = `${baseId}-replace-reason-${fact.id}`
    return (
      <>
        <div className="facts-form">
          <div className="facts-field">
            <label className="facts-label" htmlFor={valueId}>
              新值
            </label>
            <input
              id={valueId}
              className="facts-input"
              value={replaceValue}
              disabled={submitting}
              onChange={(event) => {
                setReplaceValue(event.target.value)
                setReplaceNoChange(false)
              }}
            />
          </div>
          <div className="facts-field">
            <label className="facts-label" htmlFor={objectId}>
              替换对象
            </label>
            <select
              id={objectId}
              className="facts-select"
              value={replaceObject}
              disabled={submitting}
              onChange={(event) => {
                setReplaceObject(event.target.value)
                setReplaceNoChange(false)
              }}
            >
              <option value={NO_OBJECT_CHANGE}>（不修改）</option>
              {fact.objectId !== null ? (
                <option value={CLEAR_OBJECT_VALUE}>（清空对象）</option>
              ) : null}
              {view.entities.map((entity) => (
                <option key={entity.id} value={entity.id}>
                  {entity.name}
                </option>
              ))}
            </select>
          </div>
          <div className="facts-field">
            <label className="facts-label" htmlFor={reasonId}>
              替换理由
            </label>
            <input
              id={reasonId}
              className="facts-input"
              value={replaceReason}
              aria-invalid={replaceReasonBlank ? true : undefined}
              disabled={submitting}
              onChange={(event) => {
                setReplaceReason(event.target.value)
                setReplaceReasonBlank(false)
              }}
            />
          </div>
          <Button
            size="sm"
            disabled={submitting}
            onClick={() => {
              void handleReplace(fact)
            }}
          >
            确认替换
          </Button>
          <Button size="sm" variant="ghost" disabled={submitting} onClick={cancelFactForm}>
            取消
          </Button>
        </div>
        {replaceReasonBlank ? (
          <p className="facts-hint" role="status">
            请填写替换理由。
          </p>
        ) : null}
        {replaceNoChange ? (
          <p className="facts-hint" role="status">
            请至少修改新值或替换对象。
          </p>
        ) : null}
      </>
    )
  }

  function renderAssertForm(view: ChapterFactsView) {
    return (
      <section className="facts-assert" aria-label="补充事实">
        <h3 className="facts-subheading">补充事实</h3>
        <form
          className="facts-form-grid"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void handleAssert()
          }}
        >
          <div className="facts-field">
            <label className="facts-label" htmlFor={`${baseId}-assert-subject`}>
              主体
            </label>
            <select
              id={`${baseId}-assert-subject`}
              className="facts-select"
              value={assertSubjectId}
              aria-invalid={assertErrors.subject ? true : undefined}
              disabled={submitting}
              onChange={(event) => {
                setAssertSubjectId(event.target.value)
                if (assertErrors.subject) {
                  setAssertErrors((current) => ({ ...current, subject: false }))
                }
              }}
            >
              <option value="">请选择主体</option>
              {view.entities.map((entity) => (
                <option key={entity.id} value={entity.id}>
                  {entity.name}
                </option>
              ))}
            </select>
          </div>

          <div className="facts-field">
            <label className="facts-label" htmlFor={`${baseId}-assert-predicate`}>
              谓词
            </label>
            <select
              id={`${baseId}-assert-predicate`}
              className="facts-select"
              value={assertPredicate}
              aria-invalid={assertErrors.predicate ? true : undefined}
              disabled={submitting}
              onChange={(event) => {
                setAssertPredicate(event.target.value)
                if (assertErrors.predicate) {
                  setAssertErrors((current) => ({ ...current, predicate: false }))
                }
              }}
            >
              <option value="">请选择谓词</option>
              {FACT_PREDICATES.map((predicate) => (
                <option key={predicate} value={predicate}>
                  {FACT_PREDICATE_LABELS[predicate]}
                </option>
              ))}
            </select>
          </div>

          <div className="facts-field">
            <label className="facts-label" htmlFor={`${baseId}-assert-object`}>
              对象
            </label>
            <select
              id={`${baseId}-assert-object`}
              className="facts-select"
              value={assertObjectId}
              disabled={submitting}
              onChange={(event) => setAssertObjectId(event.target.value)}
            >
              <option value="">无</option>
              {view.entities.map((entity) => (
                <option key={entity.id} value={entity.id}>
                  {entity.name}
                </option>
              ))}
            </select>
          </div>

          <div className="facts-field">
            <label className="facts-label" htmlFor={`${baseId}-assert-value`}>
              值
            </label>
            <input
              id={`${baseId}-assert-value`}
              className="facts-input"
              value={assertValue}
              disabled={submitting}
              onChange={(event) => setAssertValue(event.target.value)}
            />
          </div>

          <div className="facts-field">
            <label className="facts-label" htmlFor={`${baseId}-assert-truth`}>
              真值
            </label>
            <select
              id={`${baseId}-assert-truth`}
              className="facts-select"
              value={assertTruthStatus}
              disabled={submitting}
              onChange={(event) =>
                setAssertTruthStatus(event.target.value as TruthStatus)
              }
            >
              {ASSERT_TRUTH_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {TRUTH_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </div>

          <div className="facts-field">
            <label className="facts-label" htmlFor={`${baseId}-assert-mode`}>
              叙事模式
            </label>
            <select
              id={`${baseId}-assert-mode`}
              className="facts-select"
              value={assertNarrativeMode}
              disabled={submitting}
              onChange={(event) =>
                setAssertNarrativeMode(event.target.value as NarrativeMode)
              }
            >
              {NARRATIVE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {NARRATIVE_MODE_LABELS[mode]}
                </option>
              ))}
            </select>
          </div>

          <div className="facts-field facts-field-wide">
            <label className="facts-label" htmlFor={`${baseId}-assert-reason`}>
              补充理由
            </label>
            <input
              id={`${baseId}-assert-reason`}
              className="facts-input"
              value={assertReason}
              aria-invalid={assertErrors.reason ? true : undefined}
              disabled={submitting}
              onChange={(event) => {
                setAssertReason(event.target.value)
                if (assertErrors.reason) {
                  setAssertErrors((current) => ({ ...current, reason: false }))
                }
              }}
            />
          </div>

          <div className="facts-form-actions">
            <Button type="submit" size="sm" disabled={submitting}>
              补充事实
            </Button>
          </div>
        </form>

        {assertErrors.subject ? (
          <p className="facts-hint" role="status">
            请选择主体。
          </p>
        ) : null}
        {assertErrors.predicate ? (
          <p className="facts-hint" role="status">
            请选择谓词。
          </p>
        ) : null}
        {assertErrors.reason ? (
          <p className="facts-hint" role="status">
            请填写补充理由。
          </p>
        ) : null}
      </section>
    )
  }

  function renderReady(view: ChapterFactsView) {
    const nonEditableHint =
      view.canonRevisionId === null
        ? '本章尚未定稿，暂无可纠正的事实'
        : '当前章节有未定稿草稿，定稿后再纠正事实'
    const activeOverrides = view.overrides.filter(
      (override) => override.status === 'active'
    )

    return (
      <>
        {actionError !== null ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-body">
              <strong>{actionError.title}</strong>
              <p>{actionError.message}</p>
            </div>
          </div>
        ) : null}

        {!view.editable ? <p className="review-note">{nonEditableHint}</p> : null}

        {view.facts.length === 0 ? (
          <p className="editor-hint">本章还没有可纠正的已入账事实。</p>
        ) : (
          <ul className="facts-list">
            {view.facts.map((fact) => {
              const validity = formatValidity(fact)
              const hasQuote =
                fact.quote !== null && fact.quote.trim().length > 0
              const showingForm =
                activeForm !== null && activeForm.factId === fact.id
              return (
                <li key={fact.id} className="facts-item" data-fact-id={fact.id}>
                  <div className="facts-item-head">
                    <p className="facts-line">
                      {`${fact.subjectName} ${FACT_PREDICATE_LABELS[fact.predicate]} ${factTarget(fact)}`}
                    </p>
                    <Badge tone={TRUTH_STATUS_TONES[fact.truthStatus]}>
                      {TRUTH_STATUS_LABELS[fact.truthStatus]}
                    </Badge>
                    <Badge tone={NARRATIVE_MODE_TONES[fact.narrativeMode]}>
                      {NARRATIVE_MODE_LABELS[fact.narrativeMode]}
                    </Badge>
                    {validity !== null ? (
                      <span className="facts-validity">有效：{validity}</span>
                    ) : null}
                  </div>

                  {hasQuote && fact.quote !== null ? (
                    <div className="facts-quote">
                      <span className="facts-label">原文引文</span>
                      <blockquote>{fact.quote}</blockquote>
                    </div>
                  ) : null}

                  {view.editable ? (
                    <div className="facts-item-actions">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={submitting}
                        onClick={() => openSuppress(fact.id)}
                      >
                        抑制
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={submitting}
                        onClick={() => openReplace(fact)}
                      >
                        替换
                      </Button>
                    </div>
                  ) : null}

                  {showingForm && activeForm?.kind === 'suppress'
                    ? renderSuppressForm(fact)
                    : null}
                  {showingForm && activeForm?.kind === 'replace'
                    ? renderReplaceForm(fact, view)
                    : null}
                </li>
              )
            })}
          </ul>
        )}

        {view.editable ? renderAssertForm(view) : null}

        <section className="facts-overrides" aria-label="事实覆盖">
          <h3 className="facts-subheading">事实覆盖</h3>
          {activeOverrides.length === 0 ? (
            <p className="editor-hint">暂无事实覆盖记录。</p>
          ) : (
            <ul className="facts-overrides-list">
              {activeOverrides.map((override) => (
                <li key={override.id} className="facts-override">
                  <Badge tone="info">{OVERRIDE_ACTION_LABELS[override.action]}</Badge>
                  <span className="facts-override-key">
                    匹配键：{override.matchKey}
                  </span>
                  <span className="facts-override-reason">理由：{override.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </>
    )
  }

  return (
    <div className="facts-panel">
      {loadState.status === 'loading' ? (
        <p className="editor-hint" role="status">
          正在读取本章事实…
        </p>
      ) : null}

      {loadState.status === 'error' ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>事实读取失败</strong>
            <p>{loadState.message}</p>
          </div>
          <Button size="sm" onClick={() => setAttempt((value) => value + 1)}>
            重试读取
          </Button>
        </div>
      ) : null}

      {loadState.status === 'ready' ? renderReady(loadState.view) : null}
    </div>
  )
}
