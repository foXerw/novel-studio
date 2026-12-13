import type {
  AiProviderView,
  AiSettingsInput,
  AiSettingsView,
  JobRecord,
  ProjectSummary
} from '@novel-studio/core'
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

/** A provider view safe for the renderer: masked key only. */
export function makeProviderView(overrides: Partial<AiProviderView> = {}): AiProviderView {
  return {
    id: 'p1',
    name: '默认服务',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.example.com/v1',
    defaultModel: 'gpt-4o-mini',
    enabled: true,
    hasKey: false,
    keyMask: null,
    ...overrides
  }
}

export function makeSettingsView(overrides: Partial<AiSettingsView> = {}): AiSettingsView {
  return { providers: [], defaultProviderId: null, ...overrides }
}

function viewFromInput(input: AiSettingsInput): AiSettingsView {
  const { provider } = input
  const apiKey = provider.apiKey
  return {
    providers: [
      makeProviderView({
        id: provider.id,
        name: provider.name,
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        defaultModel: provider.defaultModel,
        hasKey: apiKey.length > 0,
        keyMask: apiKey.length > 0 ? `${apiKey.slice(0, 3)}…${apiKey.slice(-4)}` : null
      })
    ],
    defaultProviderId: input.defaultProviderId ?? provider.id
  }
}

/** A queued blueprint job record for polling tests. */
export function makeJob(overrides: Partial<JobRecord> = {}): JobRecord {
  return {
    id: 'job-1',
    type: 'blueprint',
    status: 'queued',
    progress: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

export interface MockAiOverrides {
  getSettings?: UiApi['ai']['getSettings']
  saveSettings?: UiApi['ai']['saveSettings']
  clearKey?: UiApi['ai']['clearKey']
  testConnection?: UiApi['ai']['testConnection']
}

export interface MockBlueprintOverrides {
  intake?: UiApi['blueprint']['intake']
  generate?: UiApi['blueprint']['generate']
  get?: UiApi['blueprint']['get']
}

export interface MockJobsOverrides {
  get?: UiApi['jobs']['get']
  cancel?: UiApi['jobs']['cancel']
}

export interface MockApiOverrides {
  list?: UiApi['projects']['list']
  create?: UiApi['projects']['create']
  open?: UiApi['projects']['open']
  ai?: MockAiOverrides
  blueprint?: MockBlueprintOverrides
  jobs?: MockJobsOverrides
}

/**
 * Partial `UiApi` mock: tests provide only the methods they exercise and the
 * helper casts to the full interface, so every test does not need all methods.
 */
export function mockApi(overrides: MockApiOverrides = {}): UiApi {
  const ai = overrides.ai ?? {}
  const blueprint = overrides.blueprint ?? {}
  const jobs = overrides.jobs ?? {}

  return {
    projects: {
      list: overrides.list ?? (async () => []),
      create:
        overrides.create ??
        (async (input) => makeProject({ id: 'p-new', name: input.title })),
      open: overrides.open ?? (async ({ projectId }) => makeProject({ id: projectId }))
    },
    ai: {
      getSettings: ai.getSettings ?? (async () => makeSettingsView()),
      saveSettings: ai.saveSettings ?? (async (input) => viewFromInput(input)),
      clearKey: ai.clearKey ?? (async () => makeSettingsView()),
      testConnection: ai.testConnection ?? (async () => ({ ok: true, message: '连接成功' }))
    },
    blueprint: {
      intake: blueprint.intake ?? (async () => makeJob({ id: 'job-intake' })),
      generate: blueprint.generate ?? (async () => makeJob({ id: 'job-generate' })),
      get: blueprint.get ?? (async () => null)
    },
    jobs: {
      get: jobs.get ?? (async () => null),
      cancel:
        jobs.cancel ??
        (async ({ jobId }) => makeJob({ id: jobId, status: 'cancelled' }))
    }
  } as unknown as UiApi
}
