import type { JobRecord } from '@novel-studio/core'
import { useEffect, useState } from 'react'
import { UiError, type UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'

export interface UseJobOptions {
  /** Delay between polls in milliseconds. Defaults to 500. */
  intervalMs?: number
}

export interface UseJobResult {
  /** Latest job snapshot, or null until the first poll returns. */
  job: JobRecord | null
  /** Chinese message when polling fails; polling stops when set. */
  error: string | null
}

const TERMINAL_STATUSES: ReadonlySet<JobRecord['status']> = new Set([
  'done',
  'error',
  'cancelled'
])

function describePollError(error: unknown): string {
  if (error instanceof UiError) {
    const message = error.message.trim()
    return message.length > 0 ? message : '读取任务状态失败，请稍后重试。'
  }
  return `读取任务状态失败：${errorMessage(error)}`
}

/**
 * Polls `jobs:get` for `jobId` until the job reaches a terminal status
 * (`done`/`error`/`cancelled`). A null `jobId` never polls. Polling is
 * sequential: the next request is scheduled only after the previous one
 * settles, so a slow IPC call cannot stack requests. Everything is torn down
 * on unmount or when `jobId` changes.
 */
export function useJob(
  jobId: string | null,
  api: UiApi,
  opts: UseJobOptions = {}
): UseJobResult {
  const intervalMs = opts.intervalMs ?? 500
  const [result, setResult] = useState<UseJobResult>({ job: null, error: null })

  useEffect(() => {
    if (jobId === null) {
      setResult({ job: null, error: null })
      return
    }

    const id = jobId
    let active = true
    let timer: ReturnType<typeof setTimeout> | null = null

    setResult({ job: null, error: null })

    async function poll(): Promise<void> {
      try {
        const job = await api.jobs.get({ jobId: id })
        if (!active) {
          return
        }
        if (job === null) {
          setResult({ job: null, error: '任务不存在，可能已被取消。' })
          return
        }
        setResult({ job, error: null })
        if (!TERMINAL_STATUSES.has(job.status)) {
          timer = setTimeout(() => {
            void poll()
          }, intervalMs)
        }
      } catch (error) {
        if (!active) {
          return
        }
        setResult((current) => ({ job: current.job, error: describePollError(error) }))
      }
    }

    void poll()

    return () => {
      active = false
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }
  }, [jobId, api, intervalMs])

  return result
}
