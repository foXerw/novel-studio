import type { ManuscriptPreviewView } from '@novel-studio/core'
import { useEffect, useId, useRef, useState } from 'react'
import { AppShell } from '../components/AppShell'
import { Button } from '../components/Button'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'

export interface ImportPageProps {
  api: UiApi
  onBack: () => void
  onImported: (projectId: string) => void
}

type ImportMode = 'manuscript' | 'folder' | 'archive'

const MAX_TITLE_LENGTH = 100
const MAX_GENRE_LENGTH = 50
const MAX_PATH_LENGTH = 4096
const OVER_LIMIT_MESSAGES = {
  title: '项目标题不能超过 100 字',
  genre: '类型不能超过 50 字',
  path: '路径不能超过 4096 个字符'
} as const

/** Clamps a suggested title to 100 UTF-16 units without splitting a surrogate. */
function clampSuggestedTitle(title: string): string {
  if (title.length <= MAX_TITLE_LENGTH) {
    return title
  }
  let clamped = title.slice(0, MAX_TITLE_LENGTH)
  const lastCodeUnit = clamped.charCodeAt(clamped.length - 1)
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
    clamped = clamped.slice(0, -1)
  }
  const trimmed = clamped.trimEnd()
  return trimmed === '' ? '导入手稿' : trimmed
}

/**
 * M8 import entry: imports a manuscript file/folder as a new project, or clones
 * an existing project folder into the local library. Parsing a manuscript is
 * always previewed before anything is created; folder imports are confirmed on
 * one explicit action. The two modes keep independent form state.
 */
export function ImportPage({ api, onBack, onImported }: ImportPageProps) {
  const baseId = useId()
  const manuscriptTabId = `${baseId}-manuscript-tab`
  const manuscriptPanelId = `${baseId}-manuscript-panel`
  const folderTabId = `${baseId}-folder-tab`
  const folderPanelId = `${baseId}-folder-panel`
  const archiveTabId = `${baseId}-archive-tab`
  const archivePanelId = `${baseId}-archive-panel`
  const manuscriptPathId = `${baseId}-manuscript-path`
  const titleId = `${baseId}-title`
  const genreId = `${baseId}-genre`
  const folderPathId = `${baseId}-folder-path`
  const archivePathId = `${baseId}-archive-path`

  const [mode, setMode] = useState<ImportMode>('manuscript')

  const [manuscriptPath, setManuscriptPath] = useState('')
  const [order, setOrder] = useState<number[]>([])
  const [preview, setPreview] = useState<ManuscriptPreviewView | null>(null)
  const [parsing, setParsing] = useState(false)
  const [pathHint, setPathHint] = useState<string | null>(null)
  const [pickerError, setPickerError] = useState<string | null>(null)
  const [parseError, setParseError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const titleEditedRef = useRef(false)
  const [titleHint, setTitleHint] = useState<string | null>(null)
  const [genre, setGenre] = useState('')
  const [genreHint, setGenreHint] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const parseTokenRef = useRef(0)

  const [folderPath, setFolderPath] = useState('')
  const [folderHint, setFolderHint] = useState<string | null>(null)
  const [folderPickerError, setFolderPickerError] = useState<string | null>(null)
  const [folderImporting, setFolderImporting] = useState(false)
  const [folderError, setFolderError] = useState<string | null>(null)

  const [archivePath, setArchivePath] = useState('')
  const [archiveHint, setArchiveHint] = useState<string | null>(null)
  const [archivePickerError, setArchivePickerError] = useState<string | null>(null)
  const [archiveImporting, setArchiveImporting] = useState(false)
  const [archiveError, setArchiveError] = useState<string | null>(null)

  // Invalidate any in-flight preview continuation once the page unmounts.
  useEffect(() => {
    return () => {
      parseTokenRef.current += 1
    }
  }, [])

  /** Any source change invalidates prior preview, errors, and in-flight parsing. */
  function updateManuscriptPath(nextPath: string) {
    parseTokenRef.current += 1
    setParsing(false)
    setManuscriptPath(nextPath)
    setPreview(null)
    setPathHint(null)
    setTitleHint(null)
    setGenreHint(null)
    setPickerError(null)
    setParseError(null)
    setImportError(null)
  }

  async function pickManuscriptPath(kind: 'file' | 'folder') {
    setPickerError(null)
    try {
      const picked = await api.app.pickPath({ kind })
      if (picked !== null) {
        updateManuscriptPath(picked)
      }
    } catch (error) {
      setPickerError(errorMessage(error))
    }
  }

  async function handleParse() {
    if (parsing || importing) return
    const trimmedPath = manuscriptPath.trim()
    setTitleHint(null)
    setGenreHint(null)
    if (trimmedPath === '') {
      setPathHint('请选择手稿文件或文件夹')
      setParseError(null)
      setImportError(null)
      return
    }
    if (trimmedPath.length > MAX_PATH_LENGTH) {
      setPathHint(OVER_LIMIT_MESSAGES.path)
      setParseError(null)
      setImportError(null)
      return
    }

    const token = parseTokenRef.current + 1
    parseTokenRef.current = token
    setParsing(true)
    setPreview(null)
    setPathHint(null)
    setPickerError(null)
    setParseError(null)
    setImportError(null)

    try {
      const result = await api.projects.previewManuscript({ path: trimmedPath })
      if (parseTokenRef.current !== token) return
      setOrder(result.chapters.map((_, index) => index))
      setPreview(result)
      if (!titleEditedRef.current) {
        setTitle(clampSuggestedTitle(result.suggestedTitle))
      }
    } catch (error) {
      if (parseTokenRef.current !== token) return
      setParseError(errorMessage(error))
    } finally {
      if (parseTokenRef.current === token) {
        setParsing(false)
      }
    }
  }

  function moveChapter(index: number, offset: number) {
    setOrder(current => {
      const next = [...current]
      next.splice(index + offset, 0, ...next.splice(index, 1))
      return next
    })
  }

  async function handleImportManuscript() {
    if (preview === null || parsing || importing) return
    const trimmedPath = manuscriptPath.trim()
    setImportError(null)
    setPathHint(null)
    setTitleHint(null)
    setGenreHint(null)
    if (trimmedPath === '') {
      setPathHint('请选择手稿文件或文件夹')
      return
    }
    if (trimmedPath.length > MAX_PATH_LENGTH) {
      setPathHint(OVER_LIMIT_MESSAGES.path)
      return
    }

    const trimmedTitle = title.trim()
    if (trimmedTitle.length > MAX_TITLE_LENGTH) {
      setTitleHint(OVER_LIMIT_MESSAGES.title)
      return
    }
    const trimmedGenre = genre.trim()
    if (trimmedGenre.length > MAX_GENRE_LENGTH) {
      setGenreHint(OVER_LIMIT_MESSAGES.genre)
      return
    }

    setImporting(true)

    try {
      const summary = await api.projects.importManuscript({
        path: trimmedPath,
        ...(preview.previewId ? { previewId: preview.previewId, order } : {}),
        ...(trimmedTitle !== '' ? { title: trimmedTitle } : {}),
        ...(trimmedGenre !== '' ? { genre: trimmedGenre } : {})
      })
      onImported(summary.id)
    } catch (error) {
      setImportError(errorMessage(error))
    } finally {
      setImporting(false)
    }
  }

  function updateFolderPath(nextPath: string) {
    setFolderPath(nextPath)
    setFolderHint(null)
    setFolderPickerError(null)
    setFolderError(null)
  }

  async function pickFolderPath() {
    setFolderPickerError(null)
    try {
      const picked = await api.app.pickPath({ kind: 'folder' })
      if (picked !== null) {
        updateFolderPath(picked)
      }
    } catch (error) {
      setFolderPickerError(errorMessage(error))
    }
  }

  async function handleImportFolder() {
    if (folderImporting) return
    const trimmedPath = folderPath.trim()
    if (trimmedPath === '') {
      setFolderHint('请选择项目文件夹')
      setFolderError(null)
      return
    }
    if (trimmedPath.length > MAX_PATH_LENGTH) {
      setFolderHint(OVER_LIMIT_MESSAGES.path)
      setFolderError(null)
      return
    }

    setFolderImporting(true)
    setFolderHint(null)
    setFolderPickerError(null)
    setFolderError(null)

    try {
      const summary = await api.projects.importFolder({ sourcePath: trimmedPath })
      onImported(summary.id)
    } catch (error) {
      setFolderError(errorMessage(error))
    } finally {
      setFolderImporting(false)
    }
  }

  function updateArchivePath(nextPath: string) {
    setArchivePath(nextPath)
    setArchiveHint(null)
    setArchivePickerError(null)
    setArchiveError(null)
  }

  async function pickArchivePath() {
    setArchivePickerError(null)
    try {
      const picked = await api.app.pickPath({ kind: 'archive' })
      if (picked !== null) {
        updateArchivePath(picked)
      }
    } catch (error) {
      setArchivePickerError(errorMessage(error))
    }
  }

  async function handleImportArchive() {
    if (archiveImporting) return
    const trimmedPath = archivePath.trim()
    if (trimmedPath === '') {
      setArchiveHint('请选择项目压缩包')
      setArchiveError(null)
      return
    }
    if (trimmedPath.length > MAX_PATH_LENGTH) {
      setArchiveHint(OVER_LIMIT_MESSAGES.path)
      setArchiveError(null)
      return
    }

    setArchiveImporting(true)
    setArchiveHint(null)
    setArchivePickerError(null)
    setArchiveError(null)

    try {
      const summary = await api.projects.importArchive({ path: trimmedPath })
      onImported(summary.id)
    } catch (error) {
      setArchiveError(errorMessage(error))
    } finally {
      setArchiveImporting(false)
    }
  }

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="导入"
          actions={
            <Button variant="ghost" onClick={onBack}>
              返回书库
            </Button>
          }
        />
      }
      statusbar={<Statusbar>导入 · 数据保存在本机</Statusbar>}
    >
      <div className="import-page">
        <header className="import-head">
          <p className="eyebrow">导入</p>
          <h1 className="import-title">导入手稿或项目</h1>
          <p className="import-subtitle">
            把手稿文件、手稿文件夹、已有的 Novel Studio 项目文件夹或项目压缩包复制进本地书库，原文件不会被修改。
          </p>
        </header>

        <div className="import-tabs" role="tablist" aria-label="导入方式">
          <button
            type="button"
            role="tab"
            id={manuscriptTabId}
            aria-selected={mode === 'manuscript'}
            aria-controls={manuscriptPanelId}
            className="import-tab"
            onClick={() => setMode('manuscript')}
          >
            导入手稿
          </button>
          <button
            type="button"
            role="tab"
            id={folderTabId}
            aria-selected={mode === 'folder'}
            aria-controls={folderPanelId}
            className="import-tab"
            onClick={() => setMode('folder')}
          >
            导入项目文件夹
          </button>
          <button
            type="button"
            role="tab"
            id={archiveTabId}
            aria-selected={mode === 'archive'}
            aria-controls={archivePanelId}
            className="import-tab"
            onClick={() => setMode('archive')}
          >
            导入项目压缩包
          </button>
        </div>

        {mode === 'manuscript' ? (
          <section
            className="import-panel"
            role="tabpanel"
            id={manuscriptPanelId}
            aria-labelledby={manuscriptTabId}
          >
            <div className="import-card">
              <div className="import-field">
                <label className="import-label" htmlFor={manuscriptPathId}>
                  手稿文件或文件夹路径
                </label>
                <div className="import-path-row">
                  <input
                    id={manuscriptPathId}
                    className="import-input"
                    value={manuscriptPath}
                    maxLength={MAX_PATH_LENGTH}
                    placeholder="例如：D:/手稿/第一卷.md 或 D:/手稿/第一卷.docx"
                    autoComplete="off"
                    aria-invalid={pathHint !== null}
                    onChange={(event) => updateManuscriptPath(event.target.value)}
                  />
                  <Button
                    onClick={() => {
                      void pickManuscriptPath('file')
                    }}
                    disabled={parsing || importing}
                  >
                    选择文件
                  </Button>
                  <Button
                    onClick={() => {
                      void pickManuscriptPath('folder')
                    }}
                    disabled={parsing || importing}
                  >
                    选择文件夹
                  </Button>
                </div>
                <p className="import-hint-text">
                  支持 Markdown、纯文本或 DOCX 手稿；选择文件夹时按文件名中的数字排序，预览时可以调整章序。
                </p>
                {pathHint !== null ? (
                  <p className="import-hint-error" role="alert">
                    {pathHint}
                  </p>
                ) : null}
              </div>

              {pickerError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>无法选择路径</strong>
                    <p>{pickerError}</p>
                  </div>
                </div>
              ) : null}

              <div className="import-actions">
                <Button
                  variant="primary"
                  onClick={() => {
                    void handleParse()
                  }}
                  disabled={parsing || importing}
                >
                  解析手稿
                </Button>
                {parsing ? (
                  <p className="import-busy" role="status">
                    正在解析手稿…
                  </p>
                ) : null}
              </div>

              {parseError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>解析失败</strong>
                    <p>{parseError}</p>
                  </div>
                </div>
              ) : null}

              {preview !== null ? (
                <section className="import-preview" aria-label="手稿预览">
                  <div className="import-preview-head">
                    <h2 className="import-section-title">手稿预览</h2>
                    <p className="import-preview-summary">
                      {`共 ${preview.chapters.length} 章 · 约 ${preview.totalWords} 字`}
                    </p>
                  </div>
                  <ul className="import-chapter-list" aria-label="章节列表">
                    {order.map((original, index) => {
                      const chapter = preview.chapters[original]!
                      return (
                        <li className="import-chapter-item" key={original}>
                          <span className="import-chapter-title">{chapter.title}</span>
                          <span className="import-chapter-words">{`${chapter.wordCount} 字`}</span>
                          {preview.previewId && order.length > 1 && (
                            <span className="import-order">
                              <Button size="sm" aria-label={`上移第 ${index + 1} 章`}
                                disabled={importing || index === 0} onClick={() => moveChapter(index, -1)}>上移</Button>
                              <Button size="sm" aria-label={`下移第 ${index + 1} 章`}
                                disabled={importing || index === order.length - 1} onClick={() => moveChapter(index, 1)}>下移</Button>
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </section>
              ) : null}

              <div className="import-fields">
                <div className="import-field">
                  <label className="import-label" htmlFor={titleId}>
                    项目标题
                  </label>
                  <input
                    id={titleId}
                    className="import-input"
                    value={title}
                    maxLength={MAX_TITLE_LENGTH}
                    placeholder="留空则使用手稿标题"
                    autoComplete="off"
                    aria-invalid={titleHint !== null}
                    onChange={(event) => {
                      titleEditedRef.current = true
                      setTitle(event.target.value)
                      setTitleHint(null)
                    }}
                  />
                  {titleHint !== null ? (
                    <p className="import-hint-error" role="alert">
                      {titleHint}
                    </p>
                  ) : null}
                </div>
                <div className="import-field">
                  <label className="import-label" htmlFor={genreId}>
                    类型（可选）
                  </label>
                  <input
                    id={genreId}
                    className="import-input"
                    value={genre}
                    maxLength={MAX_GENRE_LENGTH}
                    placeholder="例如：仙侠、悬疑"
                    autoComplete="off"
                    aria-invalid={genreHint !== null}
                    onChange={(event) => {
                      setGenre(event.target.value)
                      setGenreHint(null)
                    }}
                  />
                  {genreHint !== null ? (
                    <p className="import-hint-error" role="alert">
                      {genreHint}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="import-actions">
                <Button
                  variant="primary"
                  disabled={preview === null || parsing || importing}
                  onClick={() => {
                    void handleImportManuscript()
                  }}
                >
                  导入手稿
                </Button>
                {importing ? (
                  <p className="import-busy" role="status">
                    正在导入手稿…
                  </p>
                ) : null}
              </div>

              {importError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>导入失败</strong>
                    <p>{importError}</p>
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        ) : mode === 'folder' ? (
          <section
            className="import-panel"
            role="tabpanel"
            id={folderPanelId}
            aria-labelledby={folderTabId}
          >
            <div className="import-card">
              <div className="import-field">
                <label className="import-label" htmlFor={folderPathId}>
                  项目文件夹路径
                </label>
                <div className="import-path-row">
                  <input
                    id={folderPathId}
                    className="import-input"
                    value={folderPath}
                    maxLength={MAX_PATH_LENGTH}
                    placeholder="例如：D:/NovelStudio/旧项目"
                    autoComplete="off"
                    aria-invalid={folderHint !== null}
                    onChange={(event) => updateFolderPath(event.target.value)}
                  />
                  <Button
                    onClick={() => {
                      void pickFolderPath()
                    }}
                    disabled={folderImporting}
                  >
                    选择文件夹
                  </Button>
                </div>
                <p className="import-hint-text">
                  选择一个包含 project.json 与 project.db 的 Novel Studio
                  项目文件夹，复制到书库后继续创作。
                </p>
                {folderHint !== null ? (
                  <p className="import-hint-error" role="alert">
                    {folderHint}
                  </p>
                ) : null}
              </div>

              {folderPickerError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>无法选择路径</strong>
                    <p>{folderPickerError}</p>
                  </div>
                </div>
              ) : null}

              <div className="import-actions">
                <Button
                  variant="primary"
                  onClick={() => {
                    void handleImportFolder()
                  }}
                  disabled={folderImporting}
                >
                  导入项目文件夹
                </Button>
                {folderImporting ? (
                  <p className="import-busy" role="status">
                    正在导入项目文件夹…
                  </p>
                ) : null}
              </div>

              {folderError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>导入失败</strong>
                    <p>{folderError}</p>
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        ) : (
          <section
            className="import-panel"
            role="tabpanel"
            id={archivePanelId}
            aria-labelledby={archiveTabId}
          >
            <div className="import-card">
              <div className="import-field">
                <label className="import-label" htmlFor={archivePathId}>
                  项目压缩包路径
                </label>
                <div className="import-path-row">
                  <input
                    id={archivePathId}
                    className="import-input"
                    value={archivePath}
                    maxLength={MAX_PATH_LENGTH}
                    placeholder="例如：D:/分享/星海.zip"
                    autoComplete="off"
                    aria-invalid={archiveHint !== null}
                    onChange={(event) => updateArchivePath(event.target.value)}
                  />
                  <Button
                    onClick={() => {
                      void pickArchivePath()
                    }}
                    disabled={archiveImporting}
                  >
                    选择文件
                  </Button>
                </div>
                <p className="import-hint-text">
                  支持 Novel Studio 导出的 .zip 项目压缩包（包含 project.json 与 project.db）。
                </p>
                {archiveHint !== null ? (
                  <p className="import-hint-error" role="alert">
                    {archiveHint}
                  </p>
                ) : null}
              </div>

              {archivePickerError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>无法选择路径</strong>
                    <p>{archivePickerError}</p>
                  </div>
                </div>
              ) : null}

              <div className="import-actions">
                <Button
                  variant="primary"
                  onClick={() => {
                    void handleImportArchive()
                  }}
                  disabled={archiveImporting}
                >
                  导入项目压缩包
                </Button>
                {archiveImporting ? (
                  <p className="import-busy" role="status">
                    正在导入项目压缩包…
                  </p>
                ) : null}
              </div>

              {archiveError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>导入失败</strong>
                    <p>{archiveError}</p>
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        )}
      </div>
    </AppShell>
  )
}
