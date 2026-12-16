import type { ProjectSummary } from '@novel-studio/core'
import { useEffect, useState } from 'react'
import { AppShell } from '../components/AppShell'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { ProjectCard } from '../components/ProjectCard'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'

export interface LibraryPageProps {
  api: UiApi
  onNew: () => void
  onOpen: (projectId: string) => void
  onSettings: () => void
  onImport?: () => void
}

type LibraryState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'empty' }
  | { status: 'ready'; projects: ProjectSummary[] }

function LibrarySkeleton() {
  return (
    <section className="library-loading" aria-busy="true" data-testid="library-loading">
      <p className="visually-hidden" role="status">
        正在载入书库…
      </p>
      {[0, 1, 2].map((index) => (
        <div className="skeleton-card" key={index} aria-hidden="true">
          <div className="skeleton-cover skeleton-block" />
          <div className="skeleton-body">
            <div className="skeleton-line skeleton-block" />
            <div className="skeleton-line short skeleton-block" />
          </div>
        </div>
      ))}
    </section>
  )
}

export function LibraryPage({ api, onNew, onOpen, onSettings, onImport }: LibraryPageProps) {
  const [state, setState] = useState<LibraryState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setState({ status: 'loading' })

    api.projects
      .list()
      .then((projects) => {
        if (!active) return
        setState(projects.length === 0 ? { status: 'empty' } : { status: 'ready', projects })
      })
      .catch((error: unknown) => {
        if (!active) return
        setState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, attempt])

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="本地书库"
          actions={
            <>
              <Button variant="primary" onClick={onNew}>
                新建故事
              </Button>
              {onImport !== undefined ? <Button onClick={onImport}>导入</Button> : null}
              <Button variant="ghost" onClick={onSettings}>
                设置
              </Button>
            </>
          }
        />
      }
      statusbar={<Statusbar>本地工作区 · 数据在本机</Statusbar>}
    >
      <div className="library-page">
        {state.status === 'loading' ? <LibrarySkeleton /> : null}

        {state.status === 'error' ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-body">
              <strong>书库载入失败</strong>
              <p>{state.message}</p>
            </div>
            <Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : null}

        {state.status === 'empty' ? (
          <EmptyState
            title="你脑子里那个故事，可以从一句话开始"
            description="新建一个故事，让 AI 陪你把它铺成蓝图纸。"
            action={
              <Button variant="primary" onClick={onNew}>
                新建第一个故事
              </Button>
            }
          />
        ) : null}

        {state.status === 'ready' ? (
          <>
            <header className="library-head">
              <div>
                <p className="eyebrow">本地书库</p>
                <h1 className="library-title">全部故事</h1>
                <p className="library-subtitle">
                  共 {state.projects.length} 个故事 · 数据保存在本机
                </p>
              </div>
            </header>
            <div className="project-grid">
              {state.projects.map((project) => (
                <ProjectCard key={project.id} project={project} onOpen={onOpen} />
              ))}
              <button
                type="button"
                className="new-project-card"
                onClick={onNew}
                aria-label="从一句话开始新建故事"
              >
                <span className="new-project-plus" aria-hidden="true">
                  +
                </span>
                <span className="new-project-title">新建故事</span>
                <span className="new-project-hint">从一句话开始</span>
              </button>
            </div>
          </>
        ) : null}
      </div>
    </AppShell>
  )
}
