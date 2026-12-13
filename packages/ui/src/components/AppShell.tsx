import type { ReactNode } from 'react'

export interface AppShellProps {
  topbar?: ReactNode
  rail?: ReactNode
  inspector?: ReactNode
  statusbar?: ReactNode
  children: ReactNode
}

/** Application frame: topbar and statusbar around an optional rail/inspector. */
export function AppShell({ topbar, rail, inspector, statusbar, children }: AppShellProps) {
  return (
    <div className="app-shell">
      {topbar}
      <div className="app-workspace">
        {rail ? <aside className="app-rail">{rail}</aside> : null}
        <main className="app-main">{children}</main>
        {inspector ? <aside className="app-inspector">{inspector}</aside> : null}
      </div>
      {statusbar}
    </div>
  )
}
