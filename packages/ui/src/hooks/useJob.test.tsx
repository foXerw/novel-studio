import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import { makeJob, mockApi } from '../test/mockApi'
import { useJob } from './useJob'

const INTERVAL = 100

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

async function settle() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('useJob', () => {
  it('polls until the job is done and then stops', async () => {
    const get = vi
      .fn<UiApi['jobs']['get']>()
      .mockResolvedValueOnce(makeJob({ status: 'queued' }))
      .mockResolvedValueOnce(makeJob({ status: 'running', progress: 0.4 }))
      .mockResolvedValueOnce(makeJob({ status: 'done', progress: 1, outputJson: '{}' }))

    const api = mockApi({ jobs: { get } })
    const { result } = renderHook(() =>
      useJob('job-1', api, { intervalMs: INTERVAL })
    )

    await settle()
    expect(result.current.job?.status).toBe('queued')
    expect(get).toHaveBeenCalledTimes(1)

    await advance(INTERVAL)
    expect(result.current.job?.status).toBe('running')
    expect(result.current.job?.progress).toBe(0.4)

    await advance(INTERVAL)
    expect(result.current.job?.status).toBe('done')

    await advance(INTERVAL * 10)
    expect(get).toHaveBeenCalledTimes(3)
    expect(result.current.job?.status).toBe('done')
  })

  it('clears the timer when unmounted', async () => {
    const get = vi.fn<UiApi['jobs']['get']>(async () => makeJob({ status: 'running' }))

    const api = mockApi({ jobs: { get } })
    const { unmount } = renderHook(() =>
      useJob('job-1', api, { intervalMs: INTERVAL })
    )

    await settle()
    expect(get).toHaveBeenCalledTimes(1)

    await advance(INTERVAL)
    expect(get).toHaveBeenCalledTimes(2)

    unmount()
    await advance(INTERVAL * 10)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('maps a UiError to its Chinese message and stops polling', async () => {
    const get = vi.fn<UiApi['jobs']['get']>(async () => {
      throw new UiError('NOT_FOUND', '任务不存在')
    })

    const api = mockApi({ jobs: { get } })
    const { result } = renderHook(() =>
      useJob('job-1', api, { intervalMs: INTERVAL })
    )

    await settle()
    expect(result.current.error).toBe('任务不存在')
    expect(result.current.job).toBeNull()

    await advance(INTERVAL * 10)
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('stops polling when the job is cancelled', async () => {
    const get = vi
      .fn<UiApi['jobs']['get']>()
      .mockResolvedValueOnce(makeJob({ status: 'running', progress: 0.3 }))
      .mockResolvedValueOnce(makeJob({ status: 'cancelled' }))

    const api = mockApi({ jobs: { get } })
    const { result } = renderHook(() =>
      useJob('job-1', api, { intervalMs: INTERVAL })
    )

    await settle()
    expect(result.current.job?.status).toBe('running')

    await advance(INTERVAL)
    expect(result.current.job?.status).toBe('cancelled')

    await advance(INTERVAL * 10)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('does not poll without a job id', async () => {
    const get = vi.fn<UiApi['jobs']['get']>()

    const api = mockApi({ jobs: { get } })
    const { result } = renderHook(() => useJob(null, api, { intervalMs: INTERVAL }))

    await settle()
    await advance(INTERVAL * 10)
    expect(get).not.toHaveBeenCalled()
    expect(result.current.job).toBeNull()
    expect(result.current.error).toBeNull()
  })

  it('resumes polling the same job after a transient error is refreshed', async () => {
    const get = vi
      .fn<UiApi['jobs']['get']>()
      .mockRejectedValueOnce(new UiError('INTERNAL', '读取任务状态失败，请稍后重试。'))
      .mockResolvedValueOnce(makeJob({ status: 'done', progress: 1, outputJson: '{}' }))

    const api = mockApi({ jobs: { get } })
    const { result } = renderHook(() =>
      useJob('job-1', api, { intervalMs: INTERVAL })
    )

    await settle()
    expect(result.current.error).toBe('读取任务状态失败，请稍后重试。')

    await advance(INTERVAL * 10)
    expect(get).toHaveBeenCalledTimes(1)

    await act(async () => {
      result.current.refresh()
      await Promise.resolve()
    })
    await settle()

    expect(get).toHaveBeenCalledTimes(2)
    expect(result.current.error).toBeNull()
    expect(result.current.job?.status).toBe('done')

    await advance(INTERVAL * 10)
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('surfaces a missing job as a Chinese error and stops', async () => {
    const get = vi.fn<UiApi['jobs']['get']>(async () => null)

    const api = mockApi({ jobs: { get } })
    const { result } = renderHook(() =>
      useJob('job-1', api, { intervalMs: INTERVAL })
    )

    await settle()
    expect(result.current.error).toBe('任务不存在，可能已被取消。')

    await advance(INTERVAL * 10)
    expect(get).toHaveBeenCalledTimes(1)
  })
})
