import type { StyleProfileView } from '@novel-studio/core'
import { useEffect, useId, useRef, useState } from 'react'
import { AppShell } from '../components/AppShell'
import { Button } from '../components/Button'
import { Rail, type RailItem } from '../components/Rail'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'

export interface StyleProfilePageProps {
  api: UiApi
  onBack: () => void
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready' }

interface StyleFormState {
  name: string
  pov: string
  tense: string
  narrativeDistance: string
  tone: string
  sentenceRhythm: string
  vocabulary: string
  dialogueStyle: string
  bannedPhrasesText: string
  sampleText: string
}

const DEFAULT_NAME = '默认文风'

function createDefaultForm(): StyleFormState {
  return {
    name: DEFAULT_NAME,
    pov: '',
    tense: '',
    narrativeDistance: '',
    tone: '',
    sentenceRhythm: '',
    vocabulary: '',
    dialogueStyle: '',
    bannedPhrasesText: '',
    sampleText: ''
  }
}

/** Maps a stored profile (or no profile) to the editable form state. */
function formFromProfile(profile: StyleProfileView | null): StyleFormState {
  if (profile === null) return createDefaultForm()
  return {
    name: profile.name,
    pov: profile.pov,
    tense: profile.tense,
    narrativeDistance: profile.narrativeDistance,
    tone: profile.tone,
    sentenceRhythm: profile.sentenceRhythm,
    vocabulary: profile.vocabulary,
    dialogueStyle: profile.dialogueStyle,
    bannedPhrasesText: profile.bannedPhrases.join('\n'),
    sampleText: profile.sampleText
  }
}

/** One banned phrase per line; surrounding whitespace and blank lines are dropped. */
function parseBannedPhrases(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/**
 * M6 project style profile: narrative perspective, tone, vocabulary, banned
 * phrases, and a sample passage used as the shared style reference for
 * generation and review.
 *
 * The profile loads on mount and retry; a missing profile starts from defaults.
 * Saving trims the name, splits banned phrases by line, adopts the
 * server-returned view as the new form state, and keeps inputs intact on errors.
 */
export function StyleProfilePage({ api, onBack }: StyleProfilePageProps) {
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' })
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [form, setForm] = useState<StyleFormState>(createDefaultForm)
  const [nameError, setNameError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const baseId = useId()

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let active = true
    setLoadState({ status: 'loading' })
    api.style
      .get()
      .then((profile) => {
        if (!active) return
        setForm(formFromProfile(profile))
        setNameError(false)
        setSaved(false)
        setSaveError(null)
        setLoadState({ status: 'ready' })
      })
      .catch((error: unknown) => {
        if (!active) return
        setLoadState({ status: 'error', message: errorMessage(error) })
      })
    return () => {
      active = false
    }
  }, [api, loadAttempt])

  function updateField(field: keyof StyleFormState, value: string) {
    setForm((current) => ({ ...current, [field]: value }))
    if (field === 'name') setNameError(false)
    setSaved(false)
    setSaveError(null)
  }

  async function handleSave() {
    if (loadState.status !== 'ready' || saving) return

    const trimmedName = form.name.trim()
    if (trimmedName.length === 0) {
      setNameError(true)
      setSaved(false)
      return
    }

    setNameError(false)
    setSaved(false)
    setSaveError(null)
    setSaving(true)

    try {
      const savedProfile = await api.style.save({
        name: trimmedName,
        pov: form.pov,
        tense: form.tense,
        narrativeDistance: form.narrativeDistance,
        tone: form.tone,
        sentenceRhythm: form.sentenceRhythm,
        vocabulary: form.vocabulary,
        dialogueStyle: form.dialogueStyle,
        bannedPhrases: parseBannedPhrases(form.bannedPhrasesText),
        sampleText: form.sampleText
      })
      if (!mountedRef.current) return
      setForm(formFromProfile(savedProfile))
      setSaved(true)
    } catch (error) {
      if (!mountedRef.current) return
      setSaveError(errorMessage(error))
    } finally {
      if (mountedRef.current) setSaving(false)
    }
  }

  const railItems: RailItem[] = [
    { id: 'studio', label: '章节工作室', onSelect: onBack },
    { id: 'style', label: '文风', active: true }
  ]

  const ids = {
    name: `${baseId}-name`,
    pov: `${baseId}-pov`,
    tense: `${baseId}-tense`,
    narrativeDistance: `${baseId}-narrative-distance`,
    tone: `${baseId}-tone`,
    sentenceRhythm: `${baseId}-sentence-rhythm`,
    vocabulary: `${baseId}-vocabulary`,
    dialogueStyle: `${baseId}-dialogue-style`,
    bannedPhrases: `${baseId}-banned-phrases`,
    sampleText: `${baseId}-sample-text`,
    nameError: `${baseId}-name-error`
  }

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="文风档案"
          actions={
            <Button variant="ghost" onClick={onBack}>
              返回工作室
            </Button>
          }
        />
      }
      rail={
        <Rail
          title="项目导航"
          items={railItems}
          footer="文风档案用于生成与审阅时的风格参考；不会改写已定稿内容。"
        />
      }
      statusbar={<Statusbar>文风档案 · 数据在本机</Statusbar>}
    >
      <div className="style-page">
        <header className="style-head">
          <div>
            <p className="eyebrow">文风</p>
            <h1 className="style-title">文风档案</h1>
            <p className="style-subtitle">
              记录叙述视角、语气、用词与禁用表达，供生成与审阅统一参考。
            </p>
          </div>
        </header>

        {loadState.status === 'loading' ? (
          <section className="style-loading" aria-busy="true" data-testid="style-loading">
            <p role="status">正在载入文风档案…</p>
            {[0, 1, 2].map((index) => (
              <div className="studio-loading-line" key={index} aria-hidden="true" />
            ))}
          </section>
        ) : null}

        {loadState.status === 'error' ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-body">
              <strong>文风档案载入失败</strong>
              <p>{loadState.message}</p>
            </div>
            <Button onClick={() => setLoadAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : null}

        {loadState.status === 'ready' ? (
          <form
            className="style-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              void handleSave()
            }}
          >
            {saved ? (
              <p className="style-success" role="status">
                已保存
              </p>
            ) : null}

            {saveError !== null ? (
              <div className="alert alert-danger" role="alert">
                <div className="alert-body">
                  <strong>保存失败</strong>
                  <p>{saveError}</p>
                </div>
              </div>
            ) : null}

            <div className="style-fields">
              <div className="style-field">
                <label className="style-label" htmlFor={ids.name}>
                  名称
                </label>
                <input
                  id={ids.name}
                  className="style-input"
                  value={form.name}
                  autoComplete="off"
                  aria-invalid={nameError ? true : undefined}
                  aria-describedby={nameError ? ids.nameError : undefined}
                  onChange={(event) => updateField('name', event.target.value)}
                />
                {nameError ? (
                  <p className="style-field-error" id={ids.nameError}>
                    请填写文风名称
                  </p>
                ) : null}
              </div>

              <div className="style-field">
                <label className="style-label" htmlFor={ids.pov}>
                  视角
                </label>
                <input
                  id={ids.pov}
                  className="style-input"
                  value={form.pov}
                  autoComplete="off"
                  onChange={(event) => updateField('pov', event.target.value)}
                />
              </div>

              <div className="style-field">
                <label className="style-label" htmlFor={ids.tense}>
                  时态
                </label>
                <input
                  id={ids.tense}
                  className="style-input"
                  value={form.tense}
                  autoComplete="off"
                  onChange={(event) => updateField('tense', event.target.value)}
                />
              </div>

              <div className="style-field">
                <label className="style-label" htmlFor={ids.narrativeDistance}>
                  叙述距离
                </label>
                <input
                  id={ids.narrativeDistance}
                  className="style-input"
                  value={form.narrativeDistance}
                  autoComplete="off"
                  onChange={(event) => updateField('narrativeDistance', event.target.value)}
                />
              </div>

              <div className="style-field">
                <label className="style-label" htmlFor={ids.tone}>
                  语气
                </label>
                <input
                  id={ids.tone}
                  className="style-input"
                  value={form.tone}
                  autoComplete="off"
                  onChange={(event) => updateField('tone', event.target.value)}
                />
              </div>

              <div className="style-field">
                <label className="style-label" htmlFor={ids.sentenceRhythm}>
                  句长节奏
                </label>
                <input
                  id={ids.sentenceRhythm}
                  className="style-input"
                  value={form.sentenceRhythm}
                  autoComplete="off"
                  onChange={(event) => updateField('sentenceRhythm', event.target.value)}
                />
              </div>

              <div className="style-field">
                <label className="style-label" htmlFor={ids.vocabulary}>
                  用词偏好
                </label>
                <input
                  id={ids.vocabulary}
                  className="style-input"
                  value={form.vocabulary}
                  autoComplete="off"
                  onChange={(event) => updateField('vocabulary', event.target.value)}
                />
              </div>

              <div className="style-field">
                <label className="style-label" htmlFor={ids.dialogueStyle}>
                  对话风格
                </label>
                <input
                  id={ids.dialogueStyle}
                  className="style-input"
                  value={form.dialogueStyle}
                  autoComplete="off"
                  onChange={(event) => updateField('dialogueStyle', event.target.value)}
                />
              </div>

              <div className="style-field style-field-wide">
                <label className="style-label" htmlFor={ids.bannedPhrases}>
                  禁用表达（每行一条）
                </label>
                <textarea
                  id={ids.bannedPhrases}
                  className="style-textarea"
                  rows={4}
                  value={form.bannedPhrasesText}
                  spellCheck={false}
                  onChange={(event) => updateField('bannedPhrasesText', event.target.value)}
                />
                <p className="style-hint">每行写一条禁用表达；空行与首尾空白会被忽略。</p>
              </div>

              <div className="style-field style-field-wide">
                <label className="style-label" htmlFor={ids.sampleText}>
                  风格样章
                </label>
                <textarea
                  id={ids.sampleText}
                  className="style-textarea"
                  rows={5}
                  value={form.sampleText}
                  onChange={(event) => updateField('sampleText', event.target.value)}
                />
              </div>
            </div>

            <div className="style-actions">
              <Button variant="primary" type="submit" disabled={saving}>
                保存
              </Button>
              <span className="style-action-hint">
                保存后会用于后续的生成与审阅参考。
              </span>
            </div>
          </form>
        ) : null}
      </div>
    </AppShell>
  )
}
