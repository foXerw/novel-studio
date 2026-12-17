import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IpcChannels, newId, type ReviewInboxView } from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { BudgetService } from '../ai/budget'
import { PricingService } from '../ai/pricing'
import { AiSettingsService } from '../ai/settings'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { createIpcHandlers, type IpcHandlers } from '../ipc/handlers'
import { ProjectRegistry } from '../projects/registry'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { MemorySecretStore } from '../secrets/memorySecretStore'
import { ManuscriptImportService } from '../services/manuscriptImportService'

const INVALID_INPUT = {
  ok: false,
  error: { code: 'INVALID_INPUT', message: '输入参数无效' }
}
const NOW = '2026-12-18T10:00:00.000Z'
const MANUSCRIPT = '# 雨夜\n\n雨落在无光之城的城墙上。\n'

interface M14Environment {
  root: string
  workspaceDir: string
  library: SqliteDatabase
  registry: ProjectRegistry
  importer: ManuscriptImportService
  handlers: IpcHandlers
  dispose(): void
}

function createEnvironment(): M14Environment {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m14-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const now = (): string => NOW
  const registry = new ProjectRegistry({ library, workspaceDir, now })
  const importer = new ManuscriptImportService({ registry })
  const handlers = createIpcHandlers({
    appInfo: { version: '0.1.0', platform: 'win32', workspaceDir },
    registry,
    aiSettings: new AiSettingsService({ library, secretStore: new MemorySecretStore() }),
    usage: new UsageRepository(library, now),
    pricing: new PricingService(library, now),
    budget: new BudgetService(library, now),
    exportRecords: new ExportRecordRepository(library),
    pickPath: async () => null
  })
  return {
    root,
    workspaceDir,
    library,
    registry,
    importer,
    handlers,
    dispose(): void {
      try {
        registry.close()
      } finally {
        library.close()
      }
    }
  }
}

function disposeEnvironment(env: M14Environment): void {
  try {
    env.dispose()
  } catch {
    // Preserve the test failure.
  }
  try {
    rmSync(env.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Best-effort temp cleanup on Windows.
  }
}

function errorOf(result: { ok: boolean }): { code: string; message: string } {
  if (result.ok) throw new Error('expected an error envelope')
  return (result as { ok: false; error: { code: string; message: string } }).error
}

interface SeededIssue {
  id: string
  runId: string
  title: string
}

function seedIssue(
  db: SqliteDatabase,
  input: {
    layer: 'L0' | 'L1' | 'L2'
    scope: 'chapter' | 'volume'
    targetId: string
    revisionId: string | null
    severity: 'blocker' | 'high' | 'medium' | 'low'
    title: string
    status?: 'open' | 'dismissed'
    resolutionReason?: string | null
  }
): SeededIssue {
  const runId = newId()
  db.prepare(
    `INSERT INTO review_runs (
       id, scope, target_id, revision_id, layer, status, started_at, finished_at, created_at
     ) VALUES (?, ?, ?, ?, ?, 'done', ?, ?, ?)`
  ).run(runId, input.scope, input.targetId, input.revisionId, input.layer, NOW, NOW, NOW)
  const issueId = newId()
  db.prepare(
    `INSERT INTO review_issues (
       id, run_id, severity, category, title, status, resolution_reason, created_at, updated_at
     ) VALUES (?, ?, ?, 'pacing', ?, ?, ?, ?, ?)`
  ).run(
    issueId,
    runId,
    input.severity,
    input.title,
    input.status ?? 'open',
    input.resolutionReason ?? null,
    NOW,
    NOW
  )
  return { id: issueId, runId, title: input.title }
}

describe('M14 bulk inbox dismissal flow', () => {
  it('bulk-dismisses issues atomically through IPC and keeps single dismissal working', async () => {
    const env = createEnvironment()
    try {
      const manuscriptPath = join(env.root, 'm14.md')
      writeFileSync(manuscriptPath, MANUSCRIPT, 'utf8')
      const project = env.importer.importManuscript({ path: manuscriptPath, genre: '奇幻' })
      const opened = await env.handlers[IpcChannels.projectsOpen]({ projectId: project.id })
      if (!opened.ok) throw new Error('expected project to open')
      const active = env.registry.getActive()
      if (active === null) throw new Error('expected active project')
      const db = active.db
      const chapter = db
        .prepare<[], { id: string; canon_revision_id: string }>(
          'SELECT id, canon_revision_id FROM chapters LIMIT 1'
        )
        .get()
      const volume = db.prepare<[], { id: string }>('SELECT id FROM volumes LIMIT 1').get()
      if (chapter === undefined || volume === undefined) {
        throw new Error('expected imported chapter and volume')
      }

      const first = seedIssue(db, {
        layer: 'L1',
        scope: 'chapter',
        targetId: chapter.id,
        revisionId: chapter.canon_revision_id,
        severity: 'high',
        title: '批量一'
      })
      const second = seedIssue(db, {
        layer: 'L1',
        scope: 'chapter',
        targetId: chapter.id,
        revisionId: chapter.canon_revision_id,
        severity: 'medium',
        title: '批量二'
      })
      const untouched = seedIssue(db, {
        layer: 'L1',
        scope: 'chapter',
        targetId: chapter.id,
        revisionId: chapter.canon_revision_id,
        severity: 'low',
        title: '单条驳回用'
      })
      const blocker = seedIssue(db, {
        layer: 'L0',
        scope: 'chapter',
        targetId: chapter.id,
        revisionId: chapter.canon_revision_id,
        severity: 'blocker',
        title: '硬冲突'
      })
      const l2 = seedIssue(db, {
        layer: 'L2',
        scope: 'volume',
        targetId: volume.id,
        revisionId: null,
        severity: 'medium',
        title: '卷级批量'
      })

      const before = await env.handlers[IpcChannels.reviewsInbox](undefined)
      if (!before.ok) throw new Error('expected inbox')
      const beforeIssues = (before.data as ReviewInboxView).issues
      for (const seeded of [first, second, untouched, blocker, l2]) {
        expect(beforeIssues.find((issue) => issue.id === seeded.id)).toMatchObject({
          status: 'open',
          resolutionReason: null
        })
      }

      const invalidInputs: unknown[] = [
        { issueIds: [], reason: '误报' },
        { issueIds: [first.id], reason: '误报', extra: true },
        { issueIds: [''], reason: '误报' },
        { issueIds: Array.from({ length: 501 }, (_, index) => `id-${index}`), reason: '误报' },
        { issueIds: [first.id], reason: 'x'.repeat(1001) },
        { reason: '误报' },
        null
      ]
      for (const input of invalidInputs) {
        expect(await env.handlers[IpcChannels.reviewsInboxDismissMany](input)).toEqual(
          INVALID_INPUT
        )
      }

      expect(
        errorOf(
          await env.handlers[IpcChannels.reviewsInboxDismissMany]({
            issueIds: [first.id],
            reason: '   '
          })
        )
      ).toEqual({ code: 'INVALID_INPUT', message: '驳回理由不能为空' })
      expect(
        errorOf(
          await env.handlers[IpcChannels.reviewsInboxDismissMany]({
            issueIds: [first.id, 'missing-issue'],
            reason: '误报'
          })
        )
      ).toEqual({ code: 'NOT_FOUND', message: '问题不存在' })
      expect(
        errorOf(
          await env.handlers[IpcChannels.reviewsInboxDismissMany]({
            issueIds: [first.id, blocker.id],
            reason: '误报'
          })
        )
      ).toEqual({ code: 'INVALID_INPUT', message: 'L0 硬冲突不能驳回，请修复或标为例外' })

      // Rejected batches leave every issue untouched.
      const afterRejections = await env.handlers[IpcChannels.reviewsInbox](undefined)
      if (!afterRejections.ok) throw new Error('expected inbox')
      expect(
        (afterRejections.data as ReviewInboxView).issues.find((issue) => issue.id === first.id)
      ).toMatchObject({ status: 'open', resolutionReason: null })

      const dismissed = await env.handlers[IpcChannels.reviewsInboxDismissMany]({
        issueIds: [first.id, second.id, l2.id, first.id],
        reason: '  批量误报  '
      })
      if (!dismissed.ok) {
        throw new Error(`expected bulk dismissal to succeed: ${JSON.stringify(dismissed.error)}`)
      }
      const inbox = dismissed.data as ReviewInboxView
      for (const seeded of [first, second, l2]) {
        expect(inbox.issues.find((issue) => issue.id === seeded.id)).toMatchObject({
          status: 'dismissed',
          resolutionReason: '批量误报'
        })
      }
      expect(inbox.issues.find((issue) => issue.id === untouched.id)).toMatchObject({
        status: 'open',
        resolutionReason: null
      })
      expect(inbox.issues.find((issue) => issue.id === blocker.id)).toMatchObject({
        status: 'open',
        resolutionReason: null
      })

      const rows = db
        .prepare<[], { id: string; status: string; resolution_reason: string | null }>(
          'SELECT id, status, resolution_reason FROM review_issues'
        )
        .all()
      const byId = new Map(rows.map((row) => [row.id, row]))
      for (const seeded of [first, second, l2]) {
        expect(byId.get(seeded.id)).toEqual({
          id: seeded.id,
          status: 'dismissed',
          resolution_reason: '批量误报'
        })
      }
      expect(byId.get(untouched.id)?.status).toBe('open')
      expect(byId.get(blocker.id)?.status).toBe('open')

      expect(
        errorOf(
          await env.handlers[IpcChannels.reviewsInboxDismissMany]({
            issueIds: [first.id],
            reason: '再次驳回'
          })
        )
      ).toEqual({ code: 'INVALID_INPUT', message: '只能驳回未处理的问题' })

      // The existing single-issue path still dismisses one issue at a time.
      const single = await env.handlers[IpcChannels.reviewsInboxDismiss]({
        issueId: untouched.id,
        reason: '  单条误报  '
      })
      if (!single.ok) throw new Error('expected single dismissal to succeed')
      expect(
        (single.data as ReviewInboxView).issues.find((issue) => issue.id === untouched.id)
      ).toMatchObject({ status: 'dismissed', resolutionReason: '单条误报' })
    } finally {
      disposeEnvironment(env)
    }
  })
})
