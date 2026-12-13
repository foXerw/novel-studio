import { countCharacters, type ChapterStatus, type ChapterView } from '@novel-studio/core'
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { AppShell } from '../components/AppShell'
import { Badge, type BadgeTone } from '../components/Badge'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import { UiError, type UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { formatWordCount } from '../lib/format'

export interface ChapterPageProps {
  api: UiApi
  chapterId: string
  onBack: () => void
}

type ChapterLoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; view: ChapterView }

/**
 * Visible autosave status. `未保存` marks content that differs from the last
 * server write, including while the 600 ms debounce is still pending.
 */
type SaveState = '未修改' | '未保存' | '保存中' | '已保存' | '保存失败'

interface EditorError {
  title: string
  message: string
}

const AUTOSAVE_DELAY_MS = 600

const STATUS_LABELS: Record<ChapterStatus, string> = {
  planned: '待写',
  drafting: '草稿',
  reviewing: '待审阅',
  canon: '已定稿'
}

const STATUS_TONES: Record<ChapterStatus, BadgeTone> = {
  planned: 'neutral',
  drafting: 'info',
  reviewing: 'warn',
  canon: 'ok'
}

/**
 * A rejected write tells us the local revision is stale (the chapter was
 * committed or the draft revision replaced elsewhere). Only those typed
 * `INVALID_INPUT` messages trigger a reload; validation failures such as an
 * oversized body stay ordinary save errors.
 */
function isStaleRevisionError(error: unknown): boolean {
  if (!(error instanceof UiError) || error.code !== 'INVALID_INPUT') return false
  return (
    error.message.includes('定稿') ||
    error.message.includes('草稿') ||
    error.message.includes('版本')
  )
}

/**
 * P05/P09 chapter editor: the approved plan beside a serif manuscript body.
 *
 * Autosave debounces content changes by 600 ms and only runs for a draft
 * revision of a non-canon chapter. 定稿 clears the pending timer, flushes the
 * latest body through `updateDraft` when it differs from the last saved text,
 * then commits that same revision. A late autosave never wins: the commit
 * freezes autosave, in-flight responses are ignored, and the server's
 * stale-revision rejection stops autosave and reloads the chapter.
 *
 * Navigating back is also a save boundary: when the body is dirty and still
 * editable, the page flushes the latest text first and only then calls
 * `onBack`. A failed flush keeps the author on the page with the typed error
 * and the body editable, so a debounce window can never silently drop edits.
 */
export function ChapterPage({ api, chapterId, onBack }: ChapterPageProps) {
  const [loadState, setLoadState] = useState<ChapterLoadState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [content, setContent] = useState('')
  const [lastSavedContent, setLastSavedContent] = useState('')
  const [saveState, setSaveState] = useState<SaveState>('未修改')
  const [frozen, setFrozen] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [navigating, setNavigating] = useState(false)
  const [actionError, setActionError] = useState<EditorError | null>(null)

  const contentId = useId()
  const planHeadingId = useId()
  const summaryHeadingId = useId()

  const mountedRef = useRef(true)
  const activeChapterRef = useRef(chapterId)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const savingRef = useRef(false)
  const savingPromiseRef = useRef<Promise<void> | null>(null)
  const committedRef = useRef(false)
  const commitInFlightRef = useRef(false)
  const navigatingRef = useRef(false)
  const contentRef = useRef('')
  const lastSavedContentRef = useRef('')
  const viewRef = useRef<ChapterView | null>(null)

  activeChapterRef.current = chapterId

  function clearSaveTimer() {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  function applyLoadedView(next: ChapterView, keepFrozen: boolean, keepSaveState: boolean) {
    const revisionContent = next.revision?.content ?? ''
    viewRef.current = next
    setLoadState({ status: 'ready', view: next })
    contentRef.current = revisionContent
    lastSavedContentRef.current = revisionContent
    setContent(revisionContent)
    setLastSavedContent(revisionContent)
    savingRef.current = false
    clearSaveTimer()
    setCommitting(false)
    commitInFlightRef.current = false
    setFrozen(keepFrozen || next.chapter.status === 'canon')
    committedRef.current = keepFrozen || next.chapter.status === 'canon'
    if (!keepSaveState) setSaveState('未修改')
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearSaveTimer()
    }
  }, [])

  useEffect(() => {
    let active = true
    clearSaveTimer()
    setLoadState({ status: 'loading' })
    setCommitting(false)
    setFrozen(false)
    setActionError(null)
    setSaveState('未修改')
    savingRef.current = false
    committedRef.current = false
    commitInFlightRef.current = false
    lastSavedContentRef.current = ''

    api.chapters
      .get({ chapterId })
      .then((next) => {
        if (!active) return
        applyLoadedView(next, false, false)
      })
      .catch((error: unknown) => {
        if (!active) return
        setLoadState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, chapterId, attempt])

  const readyView = loadState.status === 'ready' ? loadState.view : null
  const chapter = readyView !== null ? readyView.chapter : null
  const revision = readyView !== null ? readyView.revision : null
  const isCanon = chapter !== null && chapter.status === 'canon'
  const hasDraftRevision = revision !== null && revision.status === 'draft'
  const readOnly = chapter !== null && (isCanon || frozen || !hasDraftRevision)
  const canEdit = chapter !== null && !readOnly
  const count = countCharacters(content)

  // Dirty means the body differs from the last server write, including while
  // the debounce timer is still pending. In-flight and failed writes keep
  // their own labels; once a failed/settled state is no longer dirty, the view
  // returns to the saved state instead of sticking.
  const isDirty = canEdit && content !== lastSavedContent
  const visibleSaveState: SaveState =
    saveState === '保存中' || saveState === '保存失败'
      ? saveState
      : isDirty
        ? '未保存'
        : saveState === '未保存'
          ? '已保存'
          : saveState

  const planSummary =
    readyView !== null && readyView.plan.summary.trim().length > 0
      ? readyView.plan.summary.trim()
      : null
  const beats =
    readyView !== null
      ? readyView.plan.beats.map((beat) => beat.trim()).filter((beat) => beat.length > 0)
      : []
  const summary =
    readyView !== null && readyView.summary !== null && readyView.summary.trim().length > 0
      ? readyView.summary.trim()
      : null

  const showCommit =
    chapter !== null && chapter.status !== 'canon' && hasDraftRevision
  // Canon content is non-empty by plan constraint; block the button here too so
  // an empty body never reaches the server's commit guard.
  const commitDisabled = committing || frozen || saveState === '保存中' || count === 0

  /**
   * Reloads the server view after a stale-revision rejection. Keeps the typed
   * error and the failed save state visible, and keeps autosave frozen even if
   * the fresh view still looks like a draft (the same stale revision must not
   * be retried in a loop).
   */
  async function reloadAfterRejection() {
    try {
      const next = await api.chapters.get({ chapterId })
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return
      applyLoadedView(next, true, true)
    } catch (error) {
      if (!mountedRef.current) return
      setActionError((current) =>
        current ?? { title: '重新载入失败', message: errorMessage(error) }
      )
    }
  }

  async function saveDraft(revisionId: string, contentToSave: string) {
    if (savingRef.current || committedRef.current) return
    savingRef.current = true
    setSaveState('保存中')
    setActionError(null)

    try {
      const next = await api.chapters.updateDraft({
        chapterId,
        revisionId,
        content: contentToSave
      })
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return
      if (committedRef.current) return

      viewRef.current = next
      setLoadState({ status: 'ready', view: next })
      setLastSavedContent(contentToSave)
      lastSavedContentRef.current = contentToSave
      if (next.chapter.status === 'canon') {
        committedRef.current = true
        setFrozen(true)
      }
      // Text equality is the source of truth: a response whose text equals the
      // latest body settles at 已保存; otherwise the newer edit stays dirty and
      // the debounced effect schedules the next write.
      setSaveState(contentRef.current === contentToSave ? '已保存' : '未保存')
    } catch (error) {
      if (!mountedRef.current) return
      if (isStaleRevisionError(error)) {
        committedRef.current = true
        setFrozen(true)
        setSaveState('保存失败')
        setActionError({ title: '自动保存失败', message: errorMessage(error) })
        await reloadAfterRejection()
        return
      }
      if (committedRef.current) return
      setSaveState('保存失败')
      setActionError({ title: '自动保存失败', message: errorMessage(error) })
    } finally {
      savingRef.current = false
    }
  }

  /**
   * Tracks the in-flight autosave so navigation can await it instead of racing
   * a second write. The promise never rejects (saveDraft handles its errors).
   */
  function runSave(revisionId: string, contentToSave: string): Promise<void> {
    const promise = saveDraft(revisionId, contentToSave)
    savingPromiseRef.current = promise
    void promise.finally(() => {
      if (savingPromiseRef.current === promise) {
        savingPromiseRef.current = null
      }
    })
    return promise
  }

  // Debounced autosave: only a non-canon chapter with a draft revision writes,
  // and only when the body differs from the last successful save.
  useEffect(() => {
    const revisionId = revision?.id
    if (!canEdit || !hasDraftRevision || revisionId === undefined) return
    if (committedRef.current || savingRef.current) return
    if (content === lastSavedContent) return

    const contentToSave = content
    const timer = setTimeout(() => {
      if (timerRef.current === timer) timerRef.current = null
      void runSave(revisionId, contentToSave)
    }, AUTOSAVE_DELAY_MS)
    timerRef.current = timer

    return () => {
      clearTimeout(timer)
      if (timerRef.current === timer) timerRef.current = null
    }
  }, [api, canEdit, chapterId, content, hasDraftRevision, lastSavedContent, revision?.id])

  function handleContentChange(event: ChangeEvent<HTMLTextAreaElement>) {
    if (!canEdit) return
    const next = event.target.value
    contentRef.current = next
    setContent(next)
    setActionError(null)
  }

  async function handleCommit() {
    const current = viewRef.current
    const currentRevision = current !== null ? current.revision : null
    if (
      current === null ||
      current.chapter.status === 'canon' ||
      currentRevision === null ||
      currentRevision.status !== 'draft' ||
      commitInFlightRef.current
    ) {
      return
    }

    const startChapterId = chapterId
    const contentToCommit = contentRef.current
    // Defense in depth: the disabled button cannot be the only guard.
    if (contentToCommit.trim().length === 0) return
    const needsFlush = contentToCommit !== lastSavedContent
    let revisionId = currentRevision.id

    clearSaveTimer()
    commitInFlightRef.current = true
    committedRef.current = true
    setCommitting(true)
    setFrozen(true)
    setActionError(null)

    let flushed = false
    try {
      if (needsFlush) {
        flushed = true
        setSaveState('保存中')
        const updated = await api.chapters.updateDraft({
          chapterId,
          revisionId,
          content: contentToCommit
        })
        if (!mountedRef.current || activeChapterRef.current !== startChapterId) return

        viewRef.current = updated
        setLoadState({ status: 'ready', view: updated })
        setLastSavedContent(contentToCommit)
        lastSavedContentRef.current = contentToCommit
        revisionId = updated.revision?.id ?? revisionId
      }

      const committed = await api.chapters.commit({ chapterId, revisionId })
      if (!mountedRef.current || activeChapterRef.current !== startChapterId) return

      const committedContent = committed.revision?.content ?? contentToCommit
      viewRef.current = committed
      setLoadState({ status: 'ready', view: committed })
      contentRef.current = committedContent
      setContent(committedContent)
      setLastSavedContent(committedContent)
      lastSavedContentRef.current = committedContent
      setSaveState('已保存')
      setFrozen(true)
      committedRef.current = true
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== startChapterId) return
      if (isStaleRevisionError(error)) {
        committedRef.current = true
        setFrozen(true)
        setSaveState('保存失败')
        setActionError({ title: '无法定稿', message: errorMessage(error) })
        await reloadAfterRejection()
        return
      }
      committedRef.current = false
      setFrozen(false)
      if (flushed) setSaveState('保存失败')
      setActionError({ title: '无法定稿', message: errorMessage(error) })
    } finally {
      if (mountedRef.current && activeChapterRef.current === startChapterId) {
        commitInFlightRef.current = false
        setCommitting(false)
      }
    }
  }

  /** Revision that can still receive autosaves, or null when read-only/frozen. */
  function editableRevisionId(): string | null {
    const view = viewRef.current
    if (view === null || view.chapter.status === 'canon' || committedRef.current) {
      return null
    }
    const currentRevision = view.revision
    return currentRevision !== null && currentRevision.status === 'draft'
      ? currentRevision.id
      : null
  }

  /**
   * 返回工作室 is a save boundary. Dirty editable content is flushed first and
   * only a successful write navigates; a failed flush keeps the page mounted
   * with the typed error and the body editable. Read-only/canon chapters
   * navigate directly, and the navigating guard prevents double navigation.
   */
  async function handleBack() {
    if (navigatingRef.current || commitInFlightRef.current) return
    clearSaveTimer()

    const pendingSave = savingPromiseRef.current
    if (
      pendingSave === null &&
      (editableRevisionId() === null ||
        contentRef.current === lastSavedContentRef.current)
    ) {
      onBack()
      return
    }

    navigatingRef.current = true
    setNavigating(true)
    setActionError(null)

    try {
      // Reuse the in-flight autosave instead of racing a second write.
      if (pendingSave !== null) await pendingSave
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return

      const latest = contentRef.current
      const revisionId = editableRevisionId()
      if (revisionId === null || latest === lastSavedContentRef.current) {
        onBack()
        return
      }

      setSaveState('保存中')
      const updated = await api.chapters.updateDraft({
        chapterId,
        revisionId,
        content: latest
      })
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return

      viewRef.current = updated
      setLoadState({ status: 'ready', view: updated })
      setLastSavedContent(latest)
      lastSavedContentRef.current = latest
      if (updated.chapter.status === 'canon') {
        committedRef.current = true
        setFrozen(true)
      }

      // An edit that landed while the final write was in flight is still
      // unsaved; stay and let the debounce persist it.
      if (contentRef.current !== latest) {
        setSaveState('未保存')
        return
      }

      setSaveState('已保存')
      onBack()
    } catch (error) {
      if (!mountedRef.current || activeChapterRef.current !== chapterId) return
      setSaveState('保存失败')
      setActionError({ title: '自动保存失败', message: errorMessage(error) })
    } finally {
      if (mountedRef.current && activeChapterRef.current === chapterId) {
        navigatingRef.current = false
        setNavigating(false)
      }
    }
  }

  const editorHint = committing
    ? '正在定稿，请稍候…'
    : isCanon
      ? '本章已定稿，只能阅读。'
      : frozen
        ? '本章版本已变化，自动保存已停止；请返回工作室重新打开。'
        : !hasDraftRevision
          ? '当前版本不是草稿，只能阅读。'
          : count === 0
            ? '正文为空，不能定稿；先写一点正文。'
            : '停笔 600 毫秒后自动保存；定稿前会先保存最新正文。'

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="手稿编辑器"
          actions={
            <>
              <Button
                variant="ghost"
                disabled={navigating}
                onClick={() => {
                  void handleBack()
                }}
              >
                返回工作室
              </Button>
              {showCommit ? (
                <Button
                  variant="primary"
                  onClick={() => {
                    void handleCommit()
                  }}
                  disabled={commitDisabled}
                >
                  定稿
                </Button>
              ) : null}
            </>
          }
        />
      }
      statusbar={
        <Statusbar>
          {chapter !== null ? (
            <>
              第 {chapter.order} 章 · {formatWordCount(count)} ·{' '}
              <span className="editor-save-state" aria-live="polite">
                {visibleSaveState}
              </span>
            </>
          ) : (
            '手稿编辑器 · 数据在本机'
          )}
        </Statusbar>
      }
    >
      {loadState.status === 'loading' ? (
        <section className="editor-loading" aria-busy="true" data-testid="chapter-loading">
          <p role="status">正在载入章节…</p>
        </section>
      ) : null}

      {loadState.status === 'error' ? (
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>章节载入失败</strong>
            <p>{loadState.message}</p>
          </div>
          <Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>
        </div>
      ) : null}

      {readyView !== null && chapter !== null ? (
        <div className="editor-page">
          <header className="editor-head">
            <div>
              <p className="eyebrow">手稿编辑器</p>
              <h1 className="editor-title">{chapter.title}</h1>
              <div className="editor-meta">
                <Badge tone={STATUS_TONES[chapter.status]}>
                  {STATUS_LABELS[chapter.status]}
                </Badge>
                <span>第 {chapter.order} 章</span>
                {chapter.targetWordCount !== null ? (
                  <span>目标 {formatWordCount(chapter.targetWordCount)}</span>
                ) : null}
              </div>
            </div>
          </header>

          {actionError !== null ? (
            <div className="alert alert-danger" role="alert">
              <div className="alert-body">
                <strong>{actionError.title}</strong>
                <p>{actionError.message}</p>
              </div>
              <div className="alert-actions">
                <Button
                  variant="ghost"
                  disabled={navigating}
                  onClick={() => {
                    void handleBack()
                  }}
                >
                  返回工作室
                </Button>
              </div>
            </div>
          ) : null}

          {readyView.revision === null ? (
            <EmptyState
              title="本章还没有草稿"
              description="先在章节工作室生成本章草稿，再回来编辑。"
              action={
                <Button
                  onClick={() => {
                    void handleBack()
                  }}
                >
                  返回工作室
                </Button>
              }
            />
          ) : (
            <div className="editor-layout">
              <div className="editor-column">
                <section className="editor-body">
                  <div className="editor-body-head">
                    <label className="editor-label" htmlFor={contentId}>
                      正文
                    </label>
                    <span className="editor-count" aria-live="polite">
                      字数 {count}
                    </span>
                  </div>
                  <textarea
                    id={contentId}
                    className="editor-textarea"
                    value={content}
                    readOnly={readOnly}
                    rows={18}
                    placeholder={canEdit ? '从这里开始写这一章的正文……' : undefined}
                    onChange={handleContentChange}
                  />
                  <p className="editor-hint">{editorHint}</p>
                </section>

                {summary !== null ? (
                  <section className="editor-summary" aria-labelledby={summaryHeadingId}>
                    <h2 id={summaryHeadingId} className="editor-section-title">
                      本章摘要
                    </h2>
                    <p className="editor-summary-text">{summary}</p>
                  </section>
                ) : null}
              </div>

              <aside className="editor-aside">
                <section className="editor-plan" aria-labelledby={planHeadingId}>
                  <h2 id={planHeadingId} className="editor-section-title">
                    本章计划
                  </h2>
                  <h3 className="editor-plan-title">{readyView.plan.title}</h3>
                  {planSummary !== null ? (
                    <p className="editor-plan-summary">{planSummary}</p>
                  ) : null}
                  {beats.length > 0 ? (
                    <>
                      <h4 className="editor-plan-beats-title">节拍</h4>
                      <ul className="editor-beats">
                        {beats.map((beat, index) => (
                          <li key={`${beat}-${index}`}>{beat}</li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <p className="editor-hint">这一章还没有批准节拍。</p>
                  )}
                </section>
              </aside>
            </div>
          )}
        </div>
      ) : null}
    </AppShell>
  )
}
