import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { UsageRepository } from './usage'

describe('UsageRepository', () => {
  let dir: string
  let library: SqliteDatabase
  let usage: UsageRepository

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'novel-studio-usage-'))
    library = openSqlite(join(dir, 'library.db'))
    applyLibraryMigrations(library)
    const now = new Date().toISOString()
    library
      .prepare<[string, string, string, string, string]>(
        `INSERT INTO projects (id, name, folder_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('project-1', '测试项目', join(dir, 'project-1'), now, now)
    usage = new UsageRepository(library)
  })

  afterEach(() => {
    library.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('records usage with defaults and lists rows newest first', () => {
    const first = usage.record({
      projectId: null,
      feature: 'blueprint',
      providerId: 'p1',
      model: 'model-a',
      inputTokens: 10,
      outputTokens: 20
    })
    const second = usage.record({
      projectId: 'project-1',
      feature: 'blueprint',
      providerId: 'p1',
      model: 'model-a',
      inputTokens: 1,
      outputTokens: 2,
      cachedTokens: 1,
      costEstimate: 0.0005
    })

    expect(first.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    )
    expect(first).toMatchObject({
      projectId: null,
      feature: 'blueprint',
      providerId: 'p1',
      model: 'model-a',
      inputTokens: 10,
      outputTokens: 20,
      cachedTokens: 0,
      costEstimate: null
    })
    expect(Number.isFinite(Date.parse(first.createdAt))).toBe(true)

    expect(usage.list()).toEqual([second, first])
    expect(usage.list('project-1')).toEqual([second])
    expect(usage.list('project-2')).toEqual([])
  })

  it('sums project totals and lists only populated features in enum order', () => {
    // Recorded out of enum order to prove the summary reorders deterministically.
    usage.record({
      projectId: 'project-1',
      feature: 'review_l1',
      inputTokens: 10,
      outputTokens: 20,
      cachedTokens: 1
    })
    usage.record({
      projectId: 'project-1',
      feature: 'generation',
      inputTokens: 3,
      outputTokens: 4
    })
    usage.record({
      projectId: 'project-1',
      feature: 'review_l1',
      inputTokens: 5,
      outputTokens: 6,
      cachedTokens: 2
    })
    usage.record({
      projectId: null,
      feature: 'extraction',
      inputTokens: 100,
      outputTokens: 200,
      cachedTokens: 50
    })

    expect(usage.summary('project-1')).toEqual({
      inputTokens: 18,
      outputTokens: 30,
      cachedTokens: 3,
      byFeature: [
        { feature: 'generation', inputTokens: 3, outputTokens: 4 },
        { feature: 'review_l1', inputTokens: 15, outputTokens: 26 }
      ]
    })

    // Another project's rows and unattributed rows are excluded entirely.
    expect(usage.summary('missing-project')).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      byFeature: []
    })
  })
})
