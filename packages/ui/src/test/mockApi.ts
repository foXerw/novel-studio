import type { ProjectSummary } from '@novel-studio/core'
import type { UiApi } from '../lib/api'

export function makeProject(overrides: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id: 'p1',
    name: '测试项目',
    genre: null,
    status: 'active',
    folderPath: 'C:/novel-studio/p1',
    wordCount: 0,
    chapterCount: 0,
    lastOpenedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    pinned: false,
    ...overrides
  }
}

/** ISO timestamp for `days` days before now, for relative-time assertions. */
export function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString()
}

/** A list promise that never settles, used to hold the loading state. */
export function pendingList(): Promise<ProjectSummary[]> {
  return new Promise<ProjectSummary[]>(() => {})
}

export interface MockApiOverrides {
  list?: UiApi['projects']['list']
  open?: UiApi['projects']['open']
}

/**
 * Partial `UiApi` mock: tests provide only the methods they exercise and the
 * helper casts to the full interface, so every test does not need all methods.
 */
export function mockApi(overrides: MockApiOverrides = {}): UiApi {
  return {
    projects: {
      list: overrides.list ?? (async () => []),
      open: overrides.open ?? (async ({ projectId }) => makeProject({ id: projectId }))
    }
  } as unknown as UiApi
}
