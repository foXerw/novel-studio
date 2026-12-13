import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BlueprintIntakeSchema,
  type BlueprintDirection,
  type BlueprintDraft,
  type BlueprintIntake,
  type JobRecord
} from '@novel-studio/core'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { FakeAiProvider } from '../ai/providers/fake'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { JobRunner } from '../jobs/jobRunner'
import { PROJECT_DB_FILE } from '../projects/workspace'
import { ProjectRegistry } from '../projects/registry'
import { AuditRepository } from '../repositories/audit'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { BlueprintJobService } from '../services/blueprintJobService'

const SEED = '雨夜，失忆少年发现自己能听见影子的低语。'

const INTAKE: BlueprintIntake = {
  premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
  anchors: [
    {
      title: '雨夜初遇',
      description: '少年第一次听见影子说话',
      type: 'event',
      hardness: 'must'
    },
    {
      title: '光影抉择',
      description: '少年必须在两个世界之间做出选择',
      type: 'ending',
      hardness: 'should'
    }
  ],
  gaps: ['影子的真实身份'],
  directions: [
    {
      id: 'd1',
      title: '光与影的平衡',
      tone: '温暖而神秘',
      summary: '少年学会与影子共存，重建两个世界的联系。'
    }
  ]
}

const DIRECTION: BlueprintDirection = INTAKE.directions[0]!

const DRAFT: BlueprintDraft = {
  premise: INTAKE.premise,
  storyContract: {
    genre: '奇幻',
    tone: '温暖而神秘',
    themes: ['成长', '身份认同'],
    audience: '青少年与成年奇幻读者',
    endingDirection: '少年接受光影共存，选择守护两个世界'
  },
  entities: [
    {
      key: 'hero',
      type: 'character',
      name: '林昼',
      aliases: ['影子少年'],
      summary: '能听见影子说话的失忆少年'
    },
    {
      key: 'shadow',
      type: 'character',
      name: '影',
      aliases: [],
      summary: '林昼的影子，拥有王国记忆'
    }
  ],
  bibleEntries: [
    { entityKey: 'hero', kind: 'trait', title: '影语者', content: '能听见影子低语的人。' },
    {
      entityKey: null,
      kind: 'axiom',
      title: '光影守恒',
      content: '一个世界的影，必是另一个世界的光。'
    }
  ],
  anchors: [
    {
      title: '雨夜初遇',
      description: '少年第一次听见影子说话',
      type: 'event',
      hardness: 'must',
      targetChapterStart: 1,
      targetChapterEnd: 1
    },
    {
      title: '光影抉择',
      description: '少年在两个世界之间做出选择',
      type: 'ending',
      hardness: 'should',
      targetChapterStart: 5
    }
  ],
  plan: [
    {
      key: 'v1',
      level: 'volume',
      title: '第一卷 雨夜启程',
      summary: '少年发现自己能与影子对话，进入无光之城。',
      beats: [],
      children: [
        {
          key: 'v1c1',
          level: 'chapter',
          title: '第一章 雨夜低语',
          summary: '少年第一次听见影子说话。',
          beats: ['雨夜相遇', '影子开口'],
          children: []
        }
      ]
    }
  ]
}

const MODEL = 'fake-model'
const PROVIDER_ID = 'fake-provider'

interface FlowFixture {
  root: string
  workspaceDir: string
  library: SqliteDatabase
  registry: ProjectRegistry
}

function createFixture(): FlowFixture {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m1-flow-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const registry = new ProjectRegistry({ library, workspaceDir })
  return { root, workspaceDir, library, registry }
}

function dispose(fixture: FlowFixture): void {
  try {
    fixture.registry.close()
  } finally {
    fixture.library.close()
    rmSync(fixture.root, { recursive: true, force: true })
  }
}

/**
 * Polls the persisted job row until it reaches a terminal state. A bounded wait
 * keeps a wedged handler from hanging the suite; there is no fixed settle sleep.
 */
async function waitForTerminalJob(
  jobs: JobRunner,
  jobId: string,
  timeoutMs = 5000
): Promise<JobRecord> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const job = jobs.get(jobId)
    if (job === null) {
      throw new Error(`任务 ${jobId} 不存在`)
    }
    if (job.status !== 'queued' && job.status !== 'running') {
      return job
    }
    if (Date.now() > deadline) {
      throw new Error(`任务 ${jobId} 在 ${timeoutMs}ms 内未结束（当前 ${job.status}）`)
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function countRows(dbPath: string, table: 'entities' | 'anchors' | 'plan_items'): number {
  const db = new Database(dbPath, { readonly: true })
  try {
    const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }
    return row.count
  } finally {
    db.close()
  }
}

describe('M1 end-to-end flow with a fake provider', () => {
  it('runs intake and generation jobs, approves, survives a project switch, and records usage', async () => {
    const fixture = createFixture()
    try {
      // --- Project A: create and open -------------------------------------
      const projectA = fixture.registry.create({
        title: '项目A',
        permissionMode: 'director',
        reviewPreset: 'standard'
      })
      fixture.registry.open(projectA.id)
      const activeA = fixture.registry.getActive()
      expect(activeA).not.toBeNull()
      expect(activeA!.summary.id).toBe(projectA.id)

      const repoA = new BlueprintRepository(activeA!.db)
      const jobsA = new JobRunner(activeA!.db)
      const usage = new UsageRepository(fixture.library)

      const provider = new FakeAiProvider()
      provider.enqueue(INTAKE, { inputTokens: 80, outputTokens: 40, cachedTokens: 10 })
      provider.enqueue(DRAFT, { inputTokens: 1500, outputTokens: 900 })

      const service = new BlueprintJobService({
        repo: repoA,
        jobs: jobsA,
        usage,
        resolveAi: async () => ({ provider, model: MODEL, providerId: PROVIDER_ID })
      })

      // --- Intake job ------------------------------------------------------
      const intakeJob = service.startIntake({ seed: SEED, projectId: projectA.id })
      expect(intakeJob.status).toBe('queued')

      const doneIntake = await waitForTerminalJob(jobsA, intakeJob.id)
      expect(doneIntake.status).toBe('done')
      expect(doneIntake.error).toBeUndefined()
      expect(doneIntake.progress).toBe(1)

      const intakeOutput = BlueprintIntakeSchema.parse(
        JSON.parse(doneIntake.outputJson ?? 'null')
      )
      expect(intakeOutput).toEqual(INTAKE)
      // Intake is not persisted as a blueprint.
      expect(repoA.get()).toBeNull()

      // --- Generate job ----------------------------------------------------
      const generateJob = service.startGenerate({
        intake: intakeOutput,
        direction: DIRECTION,
        projectId: projectA.id
      })

      const doneGenerate = await waitForTerminalJob(jobsA, generateJob.id)
      expect(doneGenerate.status).toBe('done')
      expect(doneGenerate.error).toBeUndefined()

      const generated = repoA.get()
      expect(generated).not.toBeNull()
      expect(generated!.premise).toBe(DRAFT.premise)
      expect(generated!.entities.length).toBeGreaterThan(0)
      expect(generated!.anchors.length).toBeGreaterThan(0)
      expect(generated!.planItems.length).toBeGreaterThan(0)
      expect(generated!.entities.map((entity) => entity.name)).toEqual(
        expect.arrayContaining(['林昼', '影'])
      )
      expect(generated!.mustAnchorCount).toBeGreaterThan(0)
      expect(generated!.approved).toBe(false)

      // --- Approve every must anchor, then the blueprint --------------------
      const mustAnchors = generated!.anchors.filter((anchor) => anchor.hardness === 'must')
      expect(mustAnchors.length).toBeGreaterThan(0)
      for (const anchor of mustAnchors) {
        repoA.approveAnchor(anchor.id)
      }
      expect(repoA.get()!.approvedMustAnchorCount).toBe(generated!.mustAnchorCount)

      const approved = repoA.approve()
      expect(approved.approved).toBe(true)
      expect(approved.planItems.every((item) => item.status === 'approved')).toBe(true)

      const auditRows = new AuditRepository(activeA!.db).list()
      expect(
        auditRows.some(
          (row) => row.entityType === 'plan' && row.action === 'approve' && row.actor === 'user'
        )
      ).toBe(true)

      const approvedEntityIds = approved.entities.map((entity) => entity.id).sort()
      const approvedAnchorIds = approved.anchors.map((anchor) => anchor.id).sort()

      // --- Switch to project B: fresh, empty blueprint ----------------------
      fixture.registry.close()
      expect(fixture.registry.getActive()).toBeNull()

      const projectB = fixture.registry.create({
        title: '项目B',
        permissionMode: 'director',
        reviewPreset: 'standard'
      })
      fixture.registry.open(projectB.id)
      const activeB = fixture.registry.getActive()
      expect(activeB).not.toBeNull()
      expect(activeB!.summary.id).toBe(projectB.id)
      expect(new BlueprintRepository(activeB!.db).get()).toBeNull()

      // A's database file still holds every approved row while B is active.
      const projectADbPath = join(projectA.folderPath, PROJECT_DB_FILE)
      expect(countRows(projectADbPath, 'entities')).toBe(approved.entities.length)
      expect(countRows(projectADbPath, 'anchors')).toBe(approved.anchors.length)
      expect(countRows(projectADbPath, 'plan_items')).toBe(approved.planItems.length)

      // --- Reopen A: approval and IDs persist -------------------------------
      fixture.registry.open(projectA.id)
      const activeA2 = fixture.registry.getActive()
      expect(activeA2).not.toBeNull()
      expect(activeA2!.summary.id).toBe(projectA.id)

      const reopened = new BlueprintRepository(activeA2!.db).get()
      expect(reopened).not.toBeNull()
      expect(reopened!.approved).toBe(true)
      expect(reopened!.entities.map((entity) => entity.id).sort()).toEqual(approvedEntityIds)
      expect(reopened!.anchors.map((anchor) => anchor.id).sort()).toEqual(approvedAnchorIds)

      // --- Usage ledger: one row per AI call, scoped to project A -----------
      const usageRows = usage.list(projectA.id)
      expect(usageRows).toHaveLength(2)
      expect(usageRows.every((row) => row.feature === 'blueprint')).toBe(true)
      expect(usageRows.every((row) => row.projectId === projectA.id)).toBe(true)
      expect(usageRows.every((row) => row.providerId === PROVIDER_ID)).toBe(true)
      expect(usageRows.every((row) => row.model === MODEL)).toBe(true)
      expect(usageRows.some((row) => row.inputTokens === 80 && row.outputTokens === 40)).toBe(
        true
      )
      expect(
        usageRows.some((row) => row.inputTokens === 1500 && row.outputTokens === 900)
      ).toBe(true)
      expect(usageRows.reduce((total, row) => total + row.inputTokens, 0)).toBe(1580)
      expect(usageRows.reduce((total, row) => total + row.outputTokens, 0)).toBe(940)
      expect(usage.list(projectB.id)).toEqual([])

      // Both jobs were served by the injected fake provider, never the network.
      expect(provider.calls).toHaveLength(2)
      expect(provider.calls.every((call) => call.model === MODEL)).toBe(true)
    } finally {
      dispose(fixture)
    }
  })
})
