import { APP_NAME } from '@novel-studio/core'
import { useState } from 'react'
import { AppShell } from './components/AppShell'
import { Button } from './components/Button'
import { Rail, type RailItem } from './components/Rail'
import { Statusbar } from './components/Statusbar'
import { Topbar } from './components/Topbar'
import type { UiApi } from './lib/api'
import { errorMessage } from './lib/errors'
import { LibraryPage } from './pages/LibraryPage'
import { NewProjectPage } from './pages/NewProjectPage'
import { SettingsPage } from './pages/SettingsPage'

export type AppView = 'library' | 'new' | 'settings' | 'blueprint'

const PLACEHOLDERS: Record<
  Exclude<AppView, 'library' | 'settings' | 'new'>,
  { title: string; description: string }
> = {
  blueprint: {
    title: '蓝图纸',
    description: '项目已打开，蓝图纸审阅将在这里显示。'
  }
}

const BLUEPRINT_RAIL_ITEMS: RailItem[] = [{ id: 'blueprint', label: '蓝图纸', active: true }]

export function App({ api }: { api: UiApi }) {
  const [view, setView] = useState<AppView>('library')
  const [banner, setBanner] = useState<string | null>(null)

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
      setBanner(`无法打开项目：${errorMessage(error)}`)
    }
  }

  const bannerNode = banner ? (
    <div className="app-banner" role="alert">
      <span className="app-banner-text">{banner}</span>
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

  const placeholder = PLACEHOLDERS[view]

  return (
    <>
      {bannerNode}
      <AppShell
        topbar={
          <Topbar
            title={APP_NAME}
            subtitle={placeholder.title}
            actions={
              <Button variant="ghost" onClick={() => navigate('library')}>
                返回书库
              </Button>
            }
          />
        }
        rail={
          view === 'blueprint' ? (
            <Rail title="项目导航" items={BLUEPRINT_RAIL_ITEMS} />
          ) : undefined
        }
        statusbar={<Statusbar>本地工作区 · 数据在本机</Statusbar>}
      >
        <section className="placeholder-page">
          <p className="eyebrow">M1 地基</p>
          <h1>{placeholder.title}</h1>
          <p>{placeholder.description}</p>
        </section>
      </AppShell>
    </>
  )
}
