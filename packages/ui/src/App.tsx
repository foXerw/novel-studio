import { useState } from 'react'
import type { BlueprintResume } from '@novel-studio/core'
import type { UiApi } from './lib/api'
import { errorMessage } from './lib/errors'
import { BackupPage } from './pages/BackupPage'
import { BlueprintPage } from './pages/BlueprintPage'
import { BudgetPage } from './pages/BudgetPage'
import { ChapterPage } from './pages/ChapterPage'
import { ConsistencyPage } from './pages/ConsistencyPage'
import { ImportPage } from './pages/ImportPage'
import { LibraryPage } from './pages/LibraryPage'
import { NewProjectPage } from './pages/NewProjectPage'
import { ReviewInboxPage } from './pages/ReviewInboxPage'
import { SettingsPage } from './pages/SettingsPage'
import { StoryDoctorPage } from './pages/StoryDoctorPage'
import { StudioPage } from './pages/StudioPage'
import { StyleProfilePage } from './pages/StyleProfilePage'

export type AppView =
  | 'library'
  | 'new'
  | 'import'
  | 'settings'
  | 'blueprint'
  | 'studio'
  | 'consistency'
  | 'reviews'
  | 'style'
  | 'storyDoctor'
  | 'backup'
  | 'budget'
  | 'chapter'

interface Banner {
  message: string
  tone: 'danger' | 'success'
}

export function App({ api }: { api: UiApi }) {
  const [resume, setResume] = useState<(BlueprintResume & { id: string; title: string }) | null>(null)
  const [view, setView] = useState<AppView>('library')
  const [generationJobId, setGenerationJobId] = useState<string | null>(null)
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null)
  const [banner, setBanner] = useState<Banner | null>(null)

  function navigate(next: AppView) {
    setBanner(null)
    setView(next)
  }

  function backToLibrary() {
    setActiveChapterId(null)
    navigate('library')
  }

  async function openProject(projectId: string) {
    setBanner(null)
    setActiveChapterId(null)
    try {
      const project = await api.projects.open({ projectId })
      const blueprint = await api.blueprint.get()
      if (blueprint === null) {
        const saved = await api.blueprint.resume()
        setResume({ ...saved, id: project.id, title: project.name })
        setView('new')
        return
      }
      setView(blueprint.approved ? 'studio' : 'blueprint')
    } catch (error) {
      setBanner({ message: `无法打开项目：${errorMessage(error)}`, tone: 'danger' })
      setView('library')
    }
  }

  function openChapter(chapterId: string, jobId?: string) {
    setGenerationJobId(jobId ?? null)
    setActiveChapterId(chapterId)
    navigate('chapter')
  }

  const bannerNode = banner ? (
    <div
      className={`app-banner${banner.tone === 'success' ? ' app-banner-success' : ''}`}
      role={banner.tone === 'success' ? 'status' : 'alert'}
    >
      <span className="app-banner-text">{banner.message}</span>
      <button
        type="button"
        className="app-banner-close"
        onClick={() => setBanner(null)}
        aria-label="关闭提示"
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  ) : null

  if (view === 'library') {
    return (
      <>
        {bannerNode}
        <LibraryPage
          api={api}
          onNew={() => {
            setResume(null)
            navigate('new')
          }}
          onImport={() => navigate('import')}
          onOpen={(projectId) => {
            void openProject(projectId)
          }}
          onSettings={() => navigate('settings')}
        />
      </>
    )
  }

  if (view === 'new') {
    return (
      <>
        {bannerNode}
        <NewProjectPage
          resume={resume}
          api={api}
          onCancel={backToLibrary}
          onComplete={() => {
            setActiveChapterId(null)
            navigate('blueprint')
          }}
          onOpenSettings={() => navigate('settings')}
        />
      </>
    )
  }

  if (view === 'import') {
    return (
      <>
        {bannerNode}
        <ImportPage
          api={api}
          onBack={() => navigate('library')}
          onImported={(projectId) => {
            void openProject(projectId)
          }}
        />
      </>
    )
  }

  if (view === 'settings') {
    return (
      <>
        {bannerNode}
        <SettingsPage api={api} onBack={backToLibrary} />
      </>
    )
  }

  if (view === 'blueprint') {
    return (
      <>
        {bannerNode}
        <BlueprintPage
          api={api}
          onBack={backToLibrary}
          onApproved={() => {
            setActiveChapterId(null)
            setView('studio')
            setBanner({ message: '蓝图已批准', tone: 'success' })
          }}
        />
      </>
    )
  }

  if (view === 'consistency') {
    return (
      <>
        {bannerNode}
        <ConsistencyPage
          api={api}
          onBack={() => navigate('studio')}
          onOpenChapter={openChapter}
        />
      </>
    )
  }

  if (view === 'reviews') {
    return (
      <>
        {bannerNode}
        <ReviewInboxPage
          api={api}
          onBack={() => navigate('studio')}
          onOpenChapter={openChapter}
        />
      </>
    )
  }

  if (view === 'style') {
    return (
      <>
        {bannerNode}
        <StyleProfilePage api={api} onBack={() => navigate('studio')} />
      </>
    )
  }

  if (view === 'storyDoctor') {
    return (
      <>
        {bannerNode}
        <StoryDoctorPage api={api} onBack={() => navigate('studio')} />
      </>
    )
  }

  if (view === 'backup') {
    return (
      <>
        {bannerNode}
        <BackupPage api={api} onBack={() => navigate('studio')} />
      </>
    )
  }

  if (view === 'budget') {
    return (
      <>
        {bannerNode}
        <BudgetPage api={api} onBack={() => navigate('studio')} />
      </>
    )
  }

  if (view === 'chapter' && activeChapterId !== null) {
    return (
      <>
        {bannerNode}
        <ChapterPage api={api} generationJobId={generationJobId} chapterId={activeChapterId} onBack={() => navigate('studio')} />
      </>
    )
  }

  return (
    <>
      {bannerNode}
      <StudioPage
        api={api}
        onOpenChapter={openChapter}
        onBlueprint={() => navigate('blueprint')}
        onBack={backToLibrary}
        onConsistency={() => navigate('consistency')}
        onReviews={() => navigate('reviews')}
        onStyle={() => navigate('style')}
        onStoryDoctor={() => navigate('storyDoctor')}
        onBackups={() => navigate('backup')}
        onBudget={() => navigate('budget')}
      />
    </>
  )
}
