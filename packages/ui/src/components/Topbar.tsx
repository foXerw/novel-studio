import { APP_NAME } from '@novel-studio/core'
import type { ReactNode } from 'react'

export interface TopbarProps {
  title?: string
  subtitle?: string
  actions?: ReactNode
}

export function Topbar({ title = APP_NAME, subtitle, actions }: TopbarProps) {
  return (
    <header className="topbar">
      <div className="topbar-brand">
        <span className="topbar-mark" aria-hidden="true">
          砚
        </span>
        <span className="topbar-title">{title}</span>
        {subtitle ? <span className="topbar-subtitle">{subtitle}</span> : null}
      </div>
      <div className="topbar-spacer" />
      {actions ? <div className="topbar-actions">{actions}</div> : null}
    </header>
  )
}
