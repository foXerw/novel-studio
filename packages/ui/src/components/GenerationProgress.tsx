import type { JobStatus } from '@novel-studio/core'
import { useId } from 'react'
import { Button } from './Button'

export interface GenerationProgressProps {
  title: string
  description?: string
  /** Job progress in the 0..1 range. */
  progress: number
  status?: JobStatus
  cancelLabel?: string
  cancelling?: boolean
  onCancel(): void
}

const STATUS_LABELS: Record<JobStatus, string> = {
  queued: '排队中',
  running: '进行中',
  paused: '已暂停',
  done: '已完成',
  error: '失败',
  cancelled: '已取消'
}

/** Live job progress with the only exit allowed while a job is running. */
export function GenerationProgress({
  title,
  description,
  progress,
  status,
  cancelLabel = '取消生成',
  cancelling = false,
  onCancel
}: GenerationProgressProps) {
  const headingId = useId()
  const clamped = Math.min(1, Math.max(0, progress))
  const percent = Math.round(clamped * 100)
  const statusLabel = status === undefined ? '正在启动' : STATUS_LABELS[status]

  return (
    <section className="generation-card" aria-labelledby={headingId}>
      <div className="wizard-section-head">
        <h2 id={headingId} className="wizard-section-title">
          {title}
        </h2>
        {description ? <p className="wizard-section-subtitle">{description}</p> : null}
      </div>

      <div
        className="generation-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-labelledby={headingId}
      >
        <div className="generation-bar" aria-hidden="true">
          <div className="generation-fill" style={{ width: `${percent}%` }} />
        </div>
        <p className="generation-meta" role="status">
          {statusLabel} · {percent}%
        </p>
      </div>

      <div className="generation-actions">
        <Button variant="ghost" onClick={onCancel} disabled={cancelling}>
          {cancelling ? '正在取消…' : cancelLabel}
        </Button>
      </div>
    </section>
  )
}
