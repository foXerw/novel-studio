import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  IpcChannels,
  type BlueprintDraft,
  type BlueprintView,
  type PlanItemRow
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { BudgetService } from '../ai/budget'
import { PricingService } from '../ai/pricing'
import { AiSettingsService } from '../ai/settings'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { createIpcHandlers, type IpcHandlers } from '../ipc/handlers'
import { ProjectRegistry } from '../projects/registry'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { MemorySecretStore } from '../secrets/memorySecretStore'

const NOW = '2026-12-18T10:00:00.000Z'
const LOCKED_ERROR = {
  ok: false,
  error: { code: 'INVALID_INPUT', message: '章节已开始生成，不能直接修改规划' }
}

const DRAFT: BlueprintDraft = {
  premise: '失忆少年与自己的影子结盟，寻找被抹去的王国真相。',
  storyContract: {
    genre: '奇幻',
    tone: '温暖而神秘',
    themes: ['成长'],
    audience: '奇幻读者',
    endingDirection: '少年接受光影共存。'
  },
  entities: [],
  bibleEntries: [],
  anchors: [
    {
      title: '雨夜初遇',
      description: '少年第一次听见影子说话',
      type: 'event',
      hardness: 'must',
      targetChapterStart: 1,
      targetChapterEnd: 1
    }
  ],
  plan: [
    {
      key: 'v1',
      level: 'volume',
      title: '第一卷 雨夜启程',
      summary: '少年进入无光之城。',
      beats: [],
      children: [
        {
          key: 'c1',
          level: 'chapter',
          title: '第一章 雨夜低语',
          summary: '少年第一次听见影子说话。',
          beats: ['雨夜相遇'],
          children: []
        },
        {
          key: 'c2',
          level: 'chapter',
          title: '第二章 无光之城',
          summary: '少年进入被抹去的城市。',
          beats: [],
          children: []
        }
      ]
    }
  ]
}

interface M29Environment {
  root: string
  library: SqliteDatabase
  registry: ProjectRegistry
  handlers: IpcHandlers
  dispose(): void
}

function createEnvironment(): M29Environment {
  const root = mkdtempSync(join(tmpdir(), 'novel-studio-m29-'))
  const workspaceDir = join(root, 'workspace')
  const library = openSqlite(join(root, 'library.db'))
  applyLibraryMigrations(library)
  const now = (): string => NOW
  const registry = new ProjectRegistry({ library, workspaceDir, now })
  const handlers = createIpcHandlers({
    appInfo: { version: '0.1.0', platform: 'win32', workspaceDir },
    registry,
    aiSettings: new AiSettingsService({
      library,
      secretStore: new MemorySecretStore()
    }),
    usage: new UsageRepository(library, now),
    pricing: new PricingService(library, now),
    budget: new BudgetService(library, now),
    exportRecords: new ExportRecordRepository(library),
    pickPath: async () => null
  })
  return {
    root,
    library,
    registry,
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

function disposeEnvironment(env: M29Environment): void {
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

function expectOk<T>(result: { ok: true; data: T } | { ok: false; error: unknown }): T {
  if (!result.ok) {
    throw new Error(`expected ok result: ${JSON.stringify(result.error)}`)
  }
  return result.data
}

function childrenOf(view: BlueprintView, parentId: string): PlanItemRow[] {
  return view.planItems
    .filter((item) => item.parentId === parentId)
    .sort((a, b) => a.order - b.order)
}

describe('M29 plan structure editing flow', () => {
  it('adds, reorders, edits beats/status, deletes nodes via IPC, then locks once chapters materialize', async () => {
    const env = createEnvironment()
    try {
      const project = env.registry.create({
        title: '结构编辑项目',
        permissionMode: 'director',
        reviewPreset: 'standard'
      })
      env.registry.open(project.id)
      const active = env.registry.getActive()
      if (active === null) throw new Error('expected active project')

      const repo = new BlueprintRepository(active.db)
      const draftView = repo.saveDraft(DRAFT)
      for (const anchor of draftView.anchors) {
        repo.approveAnchor(anchor.id)
      }
      repo.approve()
      const volume = draftView.planItems.find((item) => item.level === 'volume')!

      // Add a volume at the root and a chapter under the first volume.
      const withVolume = expectOk(
        await env.handlers[IpcChannels.blueprintAddPlanItem]({
          parentId: null,
          level: 'volume',
          title: '第二卷 归途',
          summary: '新的旅程'
        })
      ) as BlueprintView
      const secondVolume = withVolume.planItems.find((item) => item.title === '第二卷 归途')!
      expect(secondVolume).toMatchObject({ parentId: null, level: 'volume', order: 1 })
      expect(withVolume.approved).toBe(false)

      const withChapter = expectOk(
        await env.handlers[IpcChannels.blueprintAddPlanItem]({
          parentId: volume.id,
          level: 'chapter',
          title: '第三章 城门',
          beats: ['走近城门', '守卫拦路']
        })
      ) as BlueprintView
      const thirdChapter = withChapter.planItems.find((item) => item.title === '第三章 城门')!
      expect(thirdChapter).toMatchObject({
        parentId: volume.id,
        level: 'chapter',
        beats: ['走近城门', '守卫拦路'],
        order: 2,
        status: 'proposed'
      })

      // Move the new chapter to the front of the volume.
      const moved = expectOk(
        await env.handlers[IpcChannels.blueprintMovePlanItem]({
          id: thirdChapter.id,
          direction: 'up'
        })
      ) as BlueprintView
      expect(childrenOf(moved, volume.id).map((item) => item.title)).toEqual([
        '第一章 雨夜低语',
        '第三章 城门',
        '第二章 无光之城'
      ])
      expect(childrenOf(moved, volume.id).map((item) => item.order)).toEqual([0, 1, 2])

      // Move it up to the front; moving past the top is a no-op.
      expectOk(
        await env.handlers[IpcChannels.blueprintMovePlanItem]({
          id: thirdChapter.id,
          direction: 'up'
        })
      )
      const movedToFront = expectOk(
        await env.handlers[IpcChannels.blueprintMovePlanItem]({
          id: thirdChapter.id,
          direction: 'up'
        })
      ) as BlueprintView
      expect(childrenOf(movedToFront, volume.id).map((item) => item.title)).toEqual([
        '第三章 城门',
        '第一章 雨夜低语',
        '第二章 无光之城'
      ])

      // Edit beats and status of the new chapter.
      const edited = expectOk(
        await env.handlers[IpcChannels.blueprintUpdatePlanItem]({
          id: thirdChapter.id,
          patch: { beats: ['修订节拍'], status: 'approved' }
        })
      ) as BlueprintView
      expect(edited.planItems.find((item) => item.id === thirdChapter.id)).toMatchObject({
        beats: ['修订节拍'],
        status: 'approved'
      })

      // Delete the second chapter and confirm remaining siblings are dense.
      const deleted = expectOk(
        await env.handlers[IpcChannels.blueprintDeletePlanItem]({
          id: draftView.planItems.find((item) => item.title === '第二章 无光之城')!.id
        })
      ) as BlueprintView
      expect(childrenOf(deleted, volume.id).map((item) => [item.title, item.order])).toEqual([
        ['第三章 城门', 0],
        ['第一章 雨夜低语', 1]
      ])

      // Re-approval makes every plan item approved, then chapters materialize.
      const reapproved = expectOk(
        await env.handlers[IpcChannels.blueprintApprove](undefined)
      ) as BlueprintView
      expect(reapproved.approved).toBe(true)
      new ChapterRepository(active.db).materializeFromPlan()

      // Once chapters exist, every structure edit is locked without writes.
      expect(
        await env.handlers[IpcChannels.blueprintAddPlanItem]({
          parentId: volume.id,
          level: 'chapter',
          title: '锁定后新章'
        })
      ).toEqual(LOCKED_ERROR)
      expect(
        await env.handlers[IpcChannels.blueprintUpdatePlanItem]({
          id: thirdChapter.id,
          patch: { beats: ['锁定后节拍'] }
        })
      ).toEqual(LOCKED_ERROR)
      expect(
        await env.handlers[IpcChannels.blueprintMovePlanItem]({
          id: thirdChapter.id,
          direction: 'down'
        })
      ).toEqual(LOCKED_ERROR)
      expect(
        await env.handlers[IpcChannels.blueprintDeletePlanItem]({ id: thirdChapter.id })
      ).toEqual(LOCKED_ERROR)

      const finalView = expectOk(
        await env.handlers[IpcChannels.blueprintGet](undefined)
      ) as BlueprintView
      expect(finalView.planItems.map((item) => item.title)).toContain('第三章 城门')
    } finally {
      disposeEnvironment(env)
    }
  })
})
