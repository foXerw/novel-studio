import { useState } from 'react'
import type { UiApi } from './lib/api'
import { errorMessage } from './lib/errors'
import { BlueprintPage } from './pages/BlueprintPage'
import { LibraryPage } from './pages/LibraryPage'
import { NewProjectPage } from './pages/NewProjectPage'
import { SettingsPage } from './pages/SettingsPage'

export type AppView = 'library' | 'new' | 'settings' | 'blueprint'

interface Banner {
  message: string
  tone: 'danger' | 'success'
}

export function App({ api }: { api: UiApi }) {
  const [view, setView] = useState<AppView>('library')
  const [banner, setBanner] = useState<Banner | null>(null)

  function navigate(next: AppView) {
    setBanner(null)
    setView(next)
  }

  async function openProject(projectId: string) {
    setBanner(null)
    try {
      await api.projects.open({ projectId })
      setView('blueprint')
    } catch (error) {
      setBanner({ message: `无法打开项目：${errorMessage(error)}`, tone: 'danger' })
    }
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
          onNew={() => navigate('new')}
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
          api={api}
          onCancel={() => navigate('library')}
          onComplete={() => navigate('blueprint')}
          onOpenSettings={() => navigate('settings')}
        />
      </>
    )
  }

  if (view === 'settings') {
    return (
      <>
        {bannerNode}
        <SettingsPage api={api} onBack={() => navigate('library')} />
      </>
    )
  }

  return (
    <>
      {bannerNode}
      <BlueprintPage
        api={api}
        onBack={() => navigate('library')}
        onApproved={() => {
          setView('library')
          setBanner({ message: '蓝图已批准', tone: 'success' })
        }}
      />
    </>
  )
}
