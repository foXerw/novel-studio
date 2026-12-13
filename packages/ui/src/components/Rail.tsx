import type { ReactNode } from 'react'

export interface RailItem {
  id: string
  label: string
  active?: boolean
  onSelect?: () => void
}

export interface RailProps {
  title?: string
  items: RailItem[]
  footer?: ReactNode
}

export function Rail({ title = '项目导航', items, footer }: RailProps) {
  return (
    <nav className="rail" aria-label={title}>
      <div className="rail-title">{title}</div>
      <div className="rail-nav">
        {items.map((item) => {
          const className = item.active ? 'rail-item active' : 'rail-item'
          const current = item.active ? 'page' : undefined
          return item.onSelect ? (
            <button
              key={item.id}
              type="button"
              className={className}
              aria-current={current}
              onClick={item.onSelect}
            >
              <span className="rail-item-label">{item.label}</span>
            </button>
          ) : (
            <span key={item.id} className={className} aria-current={current}>
              <span className="rail-item-label">{item.label}</span>
            </span>
          )
        })}
      </div>
      {footer ? <div className="rail-note">{footer}</div> : null}
    </nav>
  )
}
