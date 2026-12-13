import { useId, type ReactNode } from 'react'

export interface EmptyStateProps {
  title: string
  description?: string
  action?: ReactNode
  mark?: string
}

export function EmptyState({ title, description, action, mark = '砚' }: EmptyStateProps) {
  const titleId = useId()

  return (
    <section className="empty-state" aria-labelledby={titleId}>
      <span className="empty-mark" aria-hidden="true">
        {mark}
      </span>
      <h2 id={titleId} className="empty-title">
        {title}
      </h2>
      {description ? <p className="empty-description">{description}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </section>
  )
}
