import { useId, type ReactNode } from 'react'

export interface BlueprintSectionProps {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}

/** One reviewable block of the blueprint (premise, contract, entities, ...). */
export function BlueprintSection({
  title,
  subtitle,
  actions,
  children,
  className
}: BlueprintSectionProps) {
  const titleId = useId()
  const classes = ['blueprint-section', className].filter(Boolean).join(' ')

  return (
    <section className={classes} aria-labelledby={titleId}>
      <header className="blueprint-section-head">
        <div>
          <h2 id={titleId} className="blueprint-section-title">
            {title}
          </h2>
          {subtitle ? <p className="blueprint-section-subtitle">{subtitle}</p> : null}
        </div>
        {actions ? <div className="blueprint-section-actions">{actions}</div> : null}
      </header>
      <div className="blueprint-section-body">{children}</div>
    </section>
  )
}
