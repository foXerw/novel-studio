import type { ReactNode } from 'react'

export interface StatusbarProps {
  children?: ReactNode
}

export function Statusbar({ children }: StatusbarProps) {
  return (
    <footer className="statusbar" aria-label="状态栏">
      {children}
    </footer>
  )
}
