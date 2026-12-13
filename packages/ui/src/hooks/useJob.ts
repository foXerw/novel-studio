import type { JobRecord } from '@novel-studio/core'
import { useCallback, useEffect, useState } from 'react'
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
  /**
   * Resumes polling for the same job after a transient error. The next poll
   * runs immediately; the last known job snapshot is preserved.
   */
  refresh: () => void
}

interface UseJobState {
  job: JobRecord | null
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
 *
 * A failed poll stops the loop but keeps the last snapshot. `refresh()`
 * restarts the loop for the same job, which lets pages recover from transient
 * IPC failures without starting a second job.
 */
export function useJob(
  jobId: string | null,
  api: UiApi,
  opts: UseJobOptions = {}
): UseJobResult {
  const intervalMs = opts.intervalMs ?? 500
  const [pollNonce, setPollNonce] = useState(0)
  const [state, setState] = useState<UseJobState>({ job: null, error: null })

  const refresh = useCallback(() => {
    setPollNonce((value) => value + 1)
  }, [])

  useEffect(() => {
    if (jobId === null) {
      setState({ job: null, error: null })
      return
    }

    const id = jobId
    let active = true
    let timer: ReturnType<typeof setTimeout> | null = null

    // Preserve a snapshot for the same job (refresh after a poll error), but
    // never leak a previous job's snapshot into a new job id.
    setState((current) =>
      current.job !== null && current.job.id === id
        ? { job: current.job, error: null }
        : { job: null, error: null }
    )

    async function poll(): Promise<void> {
      try {
        const job = await api.jobs.get({ jobId: id })
        if (!active) {
          return
        }
        if (job === null) {
          setState({ job: null, error: '任务不存在，可能已被取消。' })
          return
        }
        setState({ job, error: null })
        if (!TERMINAL_STATUSES.has(job.status)) {
          timer = setTimeout(() => {
            void poll()
          }, intervalMs)
        }
      } catch (error) {
        if (!active) {
          return
        }
        setState((current) => ({ job: current.job, error: describePollError(error) }))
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
  }, [jobId, api, intervalMs, pollNonce])

  return { job: state.job, error: state.error, refresh }
}
