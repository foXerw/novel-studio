import type { ChapterContextPreview } from '@novel-studio/core'
import { useId, useState } from 'react'
import { Button } from './Button'

/** Server marker appended to `droppedFor` when mandatory sections still overflow. */
const OVER_BUDGET_LABEL = '预算仍超出'

export interface ContextPreviewProps {
  /** Budgeted preview for the selected chapter, or null before one is chosen. */
  preview: ChapterContextPreview | null
  /** True while the preview request is in flight. */
  loading?: boolean
  /** Chinese error message when the preview request failed. */
  error?: string | null
  onRetry?(): void
}

/** Deterministic thousands separators for token counts (12,000). */
function formatTokens(value: number): string {
  return String(Math.max(0, Math.round(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/**
 * Read-only chapter context inspector. Collapsed by default: the summary shows
 * the estimated total against the budget, and expanding lists each section's
 * label, estimate, and inclusion state plus the labels dropped for budget.
 */
export function ContextPreview({
  preview,
  loading = false,
  error = null,
  onRetry
}: ContextPreviewProps) {
  const [open, setOpen] = useState(false)
  const headingId = useId()
  const bodyId = useId()

  if (loading) {
    return (
      <section className="context-preview" aria-labelledby={headingId} aria-busy="true">
        <h2 id={headingId} className="context-preview-title">
          上下文预览
        </h2>
        <p className="context-preview-loading" role="status">
          正在估算上下文…
        </p>
      </section>
    )
  }

  if (error !== null) {
    return (
      <section className="context-preview" aria-labelledby={headingId}>
        <h2 id={headingId} className="context-preview-title">
          上下文预览
        </h2>
        <div className="alert alert-danger" role="alert">
          <div className="alert-body">
            <strong>上下文预览载入失败</strong>
            <p>{error}</p>
          </div>
          {onRetry ? (
            <Button size="sm" onClick={onRetry}>
              重试
            </Button>
          ) : null}
        </div>
      </section>
    )
  }

  if (preview === null) {
    return (
      <section className="context-preview" aria-labelledby={headingId}>
        <h2 id={headingId} className="context-preview-title">
          上下文预览
        </h2>
        <p className="context-preview-loading">选择章节后，这里会显示生成时会读到的内容。</p>
      </section>
    )
  }

  const overBudget = preview.droppedFor.includes(OVER_BUDGET_LABEL)
  const droppedLabels = preview.droppedFor.filter((label) => label !== OVER_BUDGET_LABEL)

  return (
    <section className="context-preview" aria-labelledby={headingId}>
      <div className="context-preview-head">
        <h2 id={headingId} className="context-preview-title">
          上下文预览
        </h2>
        <button
          type="button"
          className="context-preview-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
        >
          <span>上下文约 {formatTokens(preview.totalEstimatedTokens)} tokens</span>
          <span className="context-preview-budget">
            总预算 {formatTokens(preview.budgetTokens)} tokens
          </span>
          <span>{open ? '收起' : '展开'}</span>
        </button>
      </div>

      {preview.warnings?.map((warning, index) => (
        <p className="context-dropped" key={index}>{warning}</p>
      ))}
      {open ? (
        <div id={bodyId} className="context-preview-body">
          <p className="studio-hint">展开各项查看原文。标记为已丢弃的内容不会用于本次写作。请人工核对同义改写的剧透。</p>
          <ul className="context-sections">
            {preview.sections.map((section) => (
              <li
                key={section.id}
                className={section.included ? 'context-section' : 'context-section dropped'}
              >
                <details className="context-section-label">
                  <summary>{section.label}</summary>
                  <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {section.content || '本章没有生效的条目'}
                  </p>
                </details>
                <span className="context-section-tokens">
                  约 {formatTokens(section.estimatedTokens)} tokens
                </span>
                {section.included ? null : (
                  <span className="context-section-flag">已丢弃</span>
                )}
              </li>
            ))}
          </ul>
          {overBudget ? (
            <p className="context-over-budget" role="status">
              {OVER_BUDGET_LABEL}：即使丢弃可裁剪内容，必要上下文仍超过总预算。
            </p>
          ) : null}
          {droppedLabels.length > 0 ? (
            <p className="context-dropped">已丢弃：{droppedLabels.join('、')}</p>
          ) : null}
          {droppedLabels.length === 0 && !overBudget ? (
            <p className="context-dropped">全部上下文都在预算内。</p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
