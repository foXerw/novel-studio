import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AppError,
  IpcChannels,
  countCharacters,
  type AppErrorCode,
  type PickPathInput,
  type StyleProfileInput
} from '@novel-studio/core'
import { describe, expect, it } from 'vitest'
import { BudgetService } from '../ai/budget'
import { PricingService } from '../ai/pricing'
import { AiSettingsService } from '../ai/settings'
import { UsageRepository } from '../ai/usage'
import { applyLibraryMigrations } from '../db/libraryMigrations'
import { openSqlite, type SqliteDatabase } from '../db/sqlite'
import { createIpcHandlers, type IpcHandlers } from '../ipc/handlers'
import { PROJECT_LOCK_FILE } from '../projects/lock'
import { ProjectRegistry } from '../projects/registry'
import {
  PROJECT_DB_FILE,
  PROJECT_MANIFEST_FILE,
  makeProjectFolderName,
  readProjectManifest
} from '../projects/workspace'
import { BlueprintRepository } from '../repositories/blueprintRepository'
import { ChapterRepository } from '../repositories/chapterRepository'
import { ExportRecordRepository } from '../repositories/exportRecordRepository'
import { StyleProfileRepository } from '../repositories/styleProfileRepository'
import { MemorySecretStore } from '../secrets/memorySecretStore'
import { ManuscriptImportService } from '../services/manuscriptImportService'
import { readZip } from '../services/zipReader'
import { buildZip } from '../services/zipWriter'

const CH1_PARAGRAPH_1 = '雨落在无光之城的城墙上。'
const CH1_PARAGRAPH_2 = '少年听见影子低语。'
const CH1_CONTENT = `${CH1_PARAGRAPH_1}\n\n${CH1_PARAGRAPH_2}`
const CH2_CONTENT = '少年推开城门，走进无光之城。'
const CH1_WORDS = countCharacters(CH1_CONTENT)
const CH2_WORDS = countCharacters(CH2_CONTENT)
const TOTAL_WORDS = CH1_WORDS + CH2_WORDS
const MANUSCRIPT_TEXT = `# 第一章 雨夜\n\n${CH1_PARAGRAPH_1}\n\n${CH1_PARAGRAPH_2}\n\n# 第二章 归途\n\n${CH2_CONTENT}\n`

const DAY1 = '2026-12-17T00:00:00.000Z'
const DAY1_0100 = '2026-12-17T01:00:00.000Z'
const DAY1_0200 = '2026-12-17T02:00:00.000Z'
const DAY1_0300 = '2026-12-17T03:00:00.000Z'
const DAY2 = '2026-12-18T00:00:00.000Z'

const INVALID_ARCHIVE = '项目压缩包无效'

interface Environment {
  workspaceDir: string
  library: SqliteDatabase
  nowRef: { value: string }
  registry: ProjectRegistry
  importer: ManuscriptImportService
  dispose(): void
}

function createEnvironment(root: string, name: string, now?: string): Environment {
  const base = join(root, name)
  mkdirSync(base, { recursive: true })
  const workspaceDir = join(base, 'workspace')
  const library = openSqlite(join(base, 'library.db'))
  applyLibraryMigrations(library)
  const nowRef = { value: now ?? DAY1 }
  const registry = new ProjectRegistry({
    library,
    workspaceDir,
    now: () => nowRef.value
  })
  const importer = new ManuscriptImportService({ registry })
  return {
    workspaceDir,
    library,
    nowRef,
    registry,
    importer,
    dispose(): void {
      try {
        registry.close()
      } finally {
        library.close()
      }
    }
  }
}

function disposeEnvironment(env: Environment): void {
  try {
    env.dispose()
  } catch {
    // Preserve the test failure; cleanup continues in the caller.
  }
}

function removeRoot(root: string): void {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Best-effort temp cleanup on Windows.
  }
}

function writeManuscript(root: string): string {
  const path = join(root, '星海.md')
  writeFileSync(path, MANUSCRIPT_TEXT, 'utf8')
  return path
}

function expectAppError(
  action: () => unknown,
  code: AppErrorCode,
  message: string
): void {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(AppError)
    if (error instanceof AppError) {
      expect(error.code).toBe(code)
      expect(error.message).toBe(message)
    }
    return
  }
  throw new Error('expected an AppError')
}

function styleInput(name: string): StyleProfileInput {
  return {
    name,
    pov: '第三人称',
    tense: '过去时',
    narrativeDistance: '限定视角',
    tone: '冷峻',
    sentenceRhythm: '短句为主',
    vocabulary: '朴素',
    dialogueStyle: '克制',
    bannedPhrases: [],
    sampleText: '雨夜，钟楼传来回声。'
  }
}

function libraryProjectCount(library: SqliteDatabase): number {
  return (
    library
      .prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM projects')
      .get()?.count ?? 0
  )
}

function workspaceListing(workspaceDir: string): string[] {
  return existsSync(workspaceDir) ? readdirSync(workspaceDir).sort() : []
}

function backupRows(
  library: SqliteDatabase,
  projectId: string
): Array<{ id: string; path: string; reason: string; created_at: string }> {
  return library
    .prepare<[string], { id: string; path: string; reason: string; created_at: string }>(
      'SELECT id, path, reason, created_at FROM backups WHERE project_id = ? ORDER BY created_at DESC, rowid DESC'
    )
    .all(projectId)
}

function countFiles(dir: string, predicate: (name: string) => boolean): number {
  if (!existsSync(dir)) return 0
  return readdirSync(dir).filter(predicate).length
}

describe('M9 backup, restore, and project archive flow', () => {
  it('runs the backup lifecycle: automatic snapshots, manual backup, restore, retention, and deletion', () => {
    const root = mkdtempSync(join(tmpdir(), 'novel-studio-m9-backup-'))
    const env = createEnvironment(root, 'a')
    try {
      const manuscriptPath = writeManuscript(root)
      const project = env.importer.importManuscript({
        path: manuscriptPath,
        genre: '奇幻'
      })
      expect(project.chapterCount).toBe(2)
      expect(project.wordCount).toBe(TOTAL_WORDS)
      expect(env.registry.listBackups(project.id)).toEqual([])

      env.registry.open(project.id)
      let backups = env.registry.listBackups(project.id)
      expect(backups.map((backup) => backup.reason)).toEqual(['daily'])
      expect(backups[0]).toMatchObject({
        projectId: project.id,
        schemaVersion: 8,
        createdAt: DAY1,
        exists: true,
        fileName: backups[0]?.path.split(/[\\/]/).pop()
      })
      const dailyBackupPath = backups[0]?.path ?? ''
      expect(statSync(dailyBackupPath).size).toBe(backups[0]?.sizeBytes)

      const active = env.registry.getActive()
      if (active === null) throw new Error('expected an open project')
      new StyleProfileRepository(active.db).save(styleInput('初始风格'))

      env.nowRef.value = DAY1_0100
      const manualPath = env.registry.backup(project.id, 'manual')
      const manualRow = backupRows(env.library, project.id).find(
        (row) => row.reason === 'manual'
      )
      if (manualRow === undefined) throw new Error('expected a manual backup row')
      expect(manualRow.path).toBe(manualPath)
      expect(manualRow.created_at).toBe(DAY1_0100)

      const manualCopy = openSqlite(manualPath)
      try {
        expect(
          manualCopy
            .prepare<[], { content_text: string }>(
              `SELECT r.content_text FROM chapters c
               JOIN chapter_revisions r ON r.id = c.canon_revision_id
               ORDER BY c."order"`
            )
            .all()
        ).toEqual([{ content_text: CH1_CONTENT }, { content_text: CH2_CONTENT }])
      } finally {
        manualCopy.close()
      }
      const manualStyleCopy = openSqlite(manualPath)
      try {
        expect(
          manualStyleCopy
            .prepare<[], { name: string }>('SELECT name FROM style_profiles')
            .all()
        ).toEqual([{ name: '初始风格' }])
      } finally {
        manualStyleCopy.close()
      }

      // Mutate after the manual backup, then cycle close/reopen on the same day.
      new StyleProfileRepository(active.db).save(styleInput('改动后风格'))
      env.registry.close()
      env.registry.open(project.id)
      backups = env.registry.listBackups(project.id)
      expect(backups.map((backup) => backup.reason)).toEqual([
        'auto_open',
        'auto_close',
        'manual',
        'daily'
      ])
      const backupsBeforeRestore = backups.length

      const reopened = env.registry.getActive()
      if (reopened === null) throw new Error('expected a reopened project')
      expect(new StyleProfileRepository(reopened.db).get()?.name).toBe('改动后风格')

      // Restore while active: style returns to the backup, content/counts stay in sync.
      const restored = env.registry.restoreBackup(manualRow.id)
      expect(restored.id).toBe(project.id)
      expect(restored.chapterCount).toBe(2)
      expect(restored.wordCount).toBe(TOTAL_WORDS)
      expect(env.registry.getActive()?.summary.id).toBe(project.id)
      const afterRestore = env.registry.getActive()
      if (afterRestore === null) throw new Error('expected active project after restore')
      expect(new StyleProfileRepository(afterRestore.db).get()?.name).toBe('初始风格')
      expect(new ChapterRepository(afterRestore.db).list().map((chapter) => chapter.title)).toEqual([
        '第一章 雨夜',
        '第二章 归途'
      ])
      expect(env.registry.listBackups(project.id)).toHaveLength(backupsBeforeRestore + 1)
      expect(env.registry.listBackups(project.id).map((backup) => backup.reason)).toEqual([
        'pre_restore',
        'auto_open',
        'auto_close',
        'manual',
        'daily'
      ])
      const libraryRow = env.library
        .prepare<[string], { chapter_count: number; word_count: number; schema_version: number }>(
          'SELECT chapter_count, word_count, schema_version FROM projects WHERE id = ?'
        )
        .get(project.id)
      expect(libraryRow).toEqual({
        chapter_count: 2,
        word_count: TOTAL_WORDS,
        schema_version: 8
      })

      // Retention: keep the newest 2 and prune the rest (rows and files).
      expect(env.registry.setBackupRetention(2)).toBe(2)
      expect(
        env.library
          .prepare<[], { value_json: string }>(
            "SELECT value_json FROM app_settings WHERE key = 'backup_retention'"
          )
          .get()
      ).toEqual({ value_json: '2' })
      env.nowRef.value = DAY1_0200
      const newestPath = env.registry.backup(project.id, 'manual')
      backups = env.registry.listBackups(project.id)
      expect(backups).toHaveLength(2)
      expect(backups.map((backup) => backup.reason)).toEqual(['manual', 'pre_restore'])
      expect(backups[0]?.path).toBe(newestPath)
      expect(backups.every((backup) => backup.exists)).toBe(true)
      expect(existsSync(dailyBackupPath)).toBe(false)
      expect(existsSync(manualPath)).toBe(false)
      expect(countFiles(join(project.folderPath, 'backups'), (name) => name.endsWith('.db'))).toBe(2)
      expect(backupRows(env.library, project.id)).toHaveLength(2)

      // A corrupt backup is rejected without touching the active project.
      const corruptPath = join(project.folderPath, 'backups', 'manual-corrupt.db')
      writeFileSync(corruptPath, 'garbage')
      env.library
        .prepare<[string, string, string, string]>(
          `INSERT INTO backups (id, project_id, path, reason, schema_version, size_bytes, created_at)
           VALUES (?, ?, ?, 'manual', 8, 7, ?)`
        )
        .run('backup-corrupt', project.id, corruptPath, DAY1_0300)
      expectAppError(
        () => env.registry.restoreBackup('backup-corrupt'),
        'INVALID_INPUT',
        '备份数据库无效'
      )
      const stillOpen = env.registry.getActive()
      if (stillOpen === null) throw new Error('expected project to remain open')
      expect(new StyleProfileRepository(stillOpen.db).get()?.name).toBe('初始风格')

      // Delete removes the file and row.
      const newest = backups[0]
      if (newest === undefined) throw new Error('expected newest backup')
      env.registry.deleteBackup(newest.id)
      expect(existsSync(newestPath)).toBe(false)
      expect(env.registry.listBackups(project.id).map((backup) => backup.id)).not.toContain(
        newest.id
      )
      expectAppError(
        () => env.registry.deleteBackup(newest.id),
        'NOT_FOUND',
        '备份不存在'
      )

      // Next UTC day creates a fresh daily snapshot.
      env.nowRef.value = DAY2
      env.registry.close()
      env.registry.open(project.id)
      expect(
        env.registry.listBackups(project.id).filter((backup) => backup.reason === 'daily')
      ).toHaveLength(1)
    } finally {
      disposeEnvironment(env)
      removeRoot(root)
    }
  })

  it('exports a consistent project archive and imports it into a fresh workspace as a clone', () => {
    const root = mkdtempSync(join(tmpdir(), 'novel-studio-m9-archive-'))
    const envA = createEnvironment(root, 'a')
    const envB = createEnvironment(root, 'b')
    try {
      const manuscriptPath = writeManuscript(root)
      const source = envA.importer.importManuscript({ path: manuscriptPath, genre: '奇幻' })
      envA.registry.open(source.id)
      const active = envA.registry.getActive()
      if (active === null) throw new Error('expected active project')
      new StyleProfileRepository(active.db).save(styleInput('原始风格'))

      mkdirSync(join(source.folderPath, 'assets'), { recursive: true })
      writeFileSync(join(source.folderPath, 'assets', 'cover.txt'), '封面说明')
      writeFileSync(join(source.folderPath, 'notes.txt'), '作者笔记')
      writeFileSync(join(source.folderPath, 'backups', 'old.db'), 'old backup')
      mkdirSync(join(source.folderPath, 'exports', 'snap'), { recursive: true })
      writeFileSync(join(source.folderPath, 'exports', 'snap', 'x.md'), 'old export')
      writeFileSync(join(source.folderPath, '.restore-temp.db'), 'temp')
      writeFileSync(join(source.folderPath, PROJECT_LOCK_FILE), 'lock')

      const destinationDir = join(root, 'exports-dest')
      mkdirSync(destinationDir)
      const sourceManifestHash = createHash('sha256')
        .update(readFileSync(join(source.folderPath, PROJECT_MANIFEST_FILE)))
        .digest('hex')
      const sourceNotesHash = createHash('sha256')
        .update(readFileSync(join(source.folderPath, 'notes.txt')))
        .digest('hex')

      const exported = envA.registry.exportArchive(source.id, destinationDir)
      expect(exported.path).toBe(join(destinationDir, `${makeProjectFolderName('星海', source.id)}.zip`))
      expect(existsSync(exported.path)).toBe(true)
      expect(exported.sizeBytes).toBe(statSync(exported.path).size)
      const archiveBuffer = readFileSync(exported.path)
      const archiveHash = createHash('sha256').update(archiveBuffer).digest('hex')

      const entries = readZip(archiveBuffer)
      expect(entries.map((entry) => entry.path)).toEqual(
        expect.arrayContaining(['project.json', 'project.db', 'assets/cover.txt', 'notes.txt'])
      )
      expect(entries.some((entry) => entry.path === PROJECT_LOCK_FILE)).toBe(false)
      expect(entries.some((entry) => entry.path.startsWith('backups/'))).toBe(false)
      expect(entries.some((entry) => entry.path.startsWith('exports/'))).toBe(false)
      expect(entries.some((entry) => entry.path.startsWith('.restore-'))).toBe(false)
      expect(entries[0]?.path).toBe('project.json')
      expect(entries[1]?.path).toBe('project.db')
      expect(
        createHash('sha256')
          .update(readFileSync(join(source.folderPath, PROJECT_MANIFEST_FILE)))
          .digest('hex')
      ).toBe(sourceManifestHash)
      expect(
        createHash('sha256').update(readFileSync(join(source.folderPath, 'notes.txt'))).digest('hex')
      ).toBe(sourceNotesHash)

      const snapshotPath = join(root, 'snapshot.db')
      writeFileSync(snapshotPath, entries[1]?.content ?? Buffer.alloc(0))
      const snapshot = openSqlite(snapshotPath)
      try {
        expect(snapshot.prepare<[], { id: string; title: string }>('SELECT id, title FROM project').get()).toEqual({
          id: source.id,
          title: '星海'
        })
        expect(
          snapshot.prepare<[], { name: string }>('SELECT name FROM style_profiles').all()
        ).toEqual([{ name: '原始风格' }])
        expect(
          snapshot
            .prepare<[], { content_text: string }>(
              `SELECT r.content_text FROM chapters c
               JOIN chapter_revisions r ON r.id = c.canon_revision_id
               ORDER BY c."order"`
            )
            .all()
        ).toEqual([{ content_text: CH1_CONTENT }, { content_text: CH2_CONTENT }])
      } finally {
        snapshot.close()
      }

      const imported = envB.registry.importArchive(`  ${exported.path}  `)
      expect(imported.id).not.toBe(source.id)
      expect(imported.name).toBe('星海')
      expect(imported.genre).toBe('奇幻')
      expect(imported.chapterCount).toBe(2)
      expect(imported.wordCount).toBe(TOTAL_WORDS)
      expect(imported.folderPath).toBe(
        join(envB.workspaceDir, makeProjectFolderName('星海', imported.id))
      )
      expect(libraryProjectCount(envB.library)).toBe(1)
      expect(existsSync(join(imported.folderPath, PROJECT_LOCK_FILE))).toBe(false)
      expect(readFileSync(join(imported.folderPath, 'assets', 'cover.txt'), 'utf8')).toBe(
        '封面说明'
      )
      expect(readFileSync(join(imported.folderPath, 'notes.txt'), 'utf8')).toBe('作者笔记')
      expect(readProjectManifest(imported.folderPath)).toMatchObject({
        projectId: imported.id,
        title: '星海'
      })
      expect(workspaceListing(envB.workspaceDir)).toEqual([makeProjectFolderName('星海', imported.id)])

      const importedDb = openSqlite(join(imported.folderPath, PROJECT_DB_FILE))
      try {
        expect(importedDb.prepare<[], { id: string; title: string }>('SELECT id, title FROM project').get()).toEqual({
          id: imported.id,
          title: '星海'
        })
        expect(
          importedDb.prepare<[], { name: string }>('SELECT name FROM style_profiles').all()
        ).toEqual([{ name: '原始风格' }])
        expect(
          importedDb
            .prepare<[], { content_text: string }>(
              `SELECT r.content_text FROM chapters c
               JOIN chapter_revisions r ON r.id = c.canon_revision_id
               ORDER BY c."order"`
            )
            .all()
        ).toEqual([{ content_text: CH1_CONTENT }, { content_text: CH2_CONTENT }])
      } finally {
        importedDb.close()
      }

      // Opening through the normal flow works, and importing twice yields distinct projects.
      envB.registry.open(imported.id)
      const opened = envB.registry.getActive()
      if (opened === null) throw new Error('expected imported project to open')
      expect(new BlueprintRepository(opened.db).get()?.approved).toBe(true)
      expect(new ChapterRepository(opened.db).list()).toHaveLength(2)
      const second = envB.registry.importArchive(exported.path)
      expect(second.id).not.toBe(imported.id)
      expect(second.folderPath).not.toBe(imported.folderPath)
      expect(libraryProjectCount(envB.library)).toBe(2)
      expect(
        createHash('sha256').update(readFileSync(exported.path)).digest('hex')
      ).toBe(archiveHash)

      const manifestBytes = entries[0]?.content ?? Buffer.alloc(0)
      const dbBytes = entries[1]?.content ?? Buffer.alloc(0)
      const listingBefore = workspaceListing(envB.workspaceDir)
      const countBefore = libraryProjectCount(envB.library)
      const expectInvalidImport = (archivePath: string, code: AppErrorCode, message: string) => {
        expectAppError(() => envB.registry.importArchive(archivePath), code, message)
        expect(workspaceListing(envB.workspaceDir)).toEqual(listingBefore)
        expect(libraryProjectCount(envB.library)).toBe(countBefore)
      }

      const wrongExt = join(root, 'archive.tar')
      writeFileSync(wrongExt, buildZip([{ path: PROJECT_MANIFEST_FILE, content: manifestBytes }]))
      expectInvalidImport(wrongExt, 'INVALID_INPUT', '只支持导入 .zip 项目压缩包')

      const corruptZip = join(root, 'corrupt.zip')
      writeFileSync(corruptZip, 'not a zip')
      expectInvalidImport(corruptZip, 'INVALID_INPUT', INVALID_ARCHIVE)

      const missingManifest = join(root, 'missing-manifest.zip')
      writeFileSync(missingManifest, buildZip([{ path: 'assets/a.txt', content: 'x' }]))
      expectInvalidImport(missingManifest, 'NOT_FOUND', '项目压缩包缺少 project.json')

      const missingDb = join(root, 'missing-db.zip')
      writeFileSync(missingDb, buildZip([{ path: PROJECT_MANIFEST_FILE, content: manifestBytes }]))
      expectInvalidImport(missingDb, 'NOT_FOUND', '项目压缩包缺少 project.db')

      const manifestBuffer = Buffer.from(manifestBytes)
      const corruptDb = join(root, 'corrupt-db.zip')
      writeFileSync(
        corruptDb,
        buildZip([
          { path: PROJECT_MANIFEST_FILE, content: manifestBuffer },
          { path: PROJECT_DB_FILE, content: 'garbage bytes' }
        ])
      )
      expectInvalidImport(corruptDb, 'INVALID_INPUT', '项目数据库无效')

      const newerDbPath = join(root, 'newer.db')
      writeFileSync(newerDbPath, dbBytes)
      const newerDb = openSqlite(newerDbPath)
      try {
        newerDb
          .prepare<[number, string, string]>(
            'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)'
          )
          .run(999, 'future', DAY1)
      } finally {
        newerDb.close()
      }
      const newerZip = join(root, 'newer.zip')
      writeFileSync(
        newerZip,
        buildZip([
          { path: PROJECT_MANIFEST_FILE, content: manifestBuffer },
          { path: PROJECT_DB_FILE, content: readFileSync(newerDbPath) }
        ])
      )
      expectAppError(
        () => envB.registry.importArchive(newerZip),
        'SCHEMA_TOO_NEW',
        '[project] 数据库 schema 版本 999 高于当前应用支持的版本 8，请升级 Novel Studio 后再打开'
      )
      expect(workspaceListing(envB.workspaceDir)).toEqual(listingBefore)
      expect(libraryProjectCount(envB.library)).toBe(countBefore)

      const unsafeZip = Buffer.from(
        buildZip([
          { path: 'aaaaaaa', content: 'x' },
          { path: PROJECT_MANIFEST_FILE, content: manifestBuffer },
          { path: PROJECT_DB_FILE, content: dbBytes }
        ])
      )
      const placeholder = Buffer.from('aaaaaaa')
      const replacement = Buffer.from('../evil')
      for (
        let at = unsafeZip.indexOf(placeholder);
        at !== -1;
        at = unsafeZip.indexOf(placeholder, at + replacement.length)
      ) {
        replacement.copy(unsafeZip, at)
      }
      const unsafePath = join(root, 'unsafe.zip')
      writeFileSync(unsafePath, unsafeZip)
      expectInvalidImport(unsafePath, 'INVALID_INPUT', INVALID_ARCHIVE)

      expect(
        workspaceListing(envB.workspaceDir).some((name) => name.startsWith('.archive-import-'))
      ).toBe(false)
    } finally {
      disposeEnvironment(envA)
      disposeEnvironment(envB)
      removeRoot(root)
    }
  })

  it('drives backups, restore runtime refresh, and archives end-to-end through IPC handlers', async () => {
    const root = mkdtempSync(join(tmpdir(), 'novel-studio-m9-ipc-'))
    const env = createEnvironment(root, 'a')
    try {
      const manuscriptPath = writeManuscript(root)
      const project = env.importer.importManuscript({ path: manuscriptPath, genre: '奇幻' })
      const exportDest = join(root, 'ipc-export')
      mkdirSync(exportDest)
      const pickerCalls: PickPathInput[] = []
      let pickedArchive = ''
      const handlers: IpcHandlers = createIpcHandlers({
        appInfo: { version: '0.1.0', platform: 'win32', workspaceDir: env.workspaceDir },
        registry: env.registry,
        aiSettings: new AiSettingsService({
          library: env.library,
          secretStore: new MemorySecretStore()
        }),
        usage: new UsageRepository(env.library),
        pricing: new PricingService(env.library),
        budget: new BudgetService(env.library),
        exportRecords: new ExportRecordRepository(env.library),
        pickPath: async (input) => {
          pickerCalls.push(input)
          if (input.kind === 'archive') return pickedArchive
          if (input.kind === 'folder') return exportDest
          return null
        }
      })

      expect(await handlers[IpcChannels.projectsOpen]({ projectId: project.id })).toMatchObject({
        ok: true
      })
      const styleSave = await handlers[IpcChannels.styleSave](styleInput('初始风格'))
      expect(styleSave.ok).toBe(true)

      const createResult = await handlers[IpcChannels.backupsCreate](undefined)
      expect(createResult.ok).toBe(true)
      if (!createResult.ok) throw new Error('expected backup create to succeed')
      const created = createResult.data as {
        backups: Array<{ id: string; reason: string; exists: boolean }>
        retention: number
      }
      expect(created.retention).toBe(5)
      expect(created.backups.map((backup) => backup.reason)).toEqual(['manual', 'daily'])
      const manualBackup = created.backups.find((backup) => backup.reason === 'manual')
      if (manualBackup === undefined) throw new Error('expected manual backup')

      expect(await handlers[IpcChannels.styleSave](styleInput('改动后风格'))).toMatchObject({
        ok: true
      })
      const staleStyle = await handlers[IpcChannels.styleGet](undefined)
      expect(staleStyle).toMatchObject({ ok: true })

      const restoreResult = await handlers[IpcChannels.backupsRestore]({
        backupId: manualBackup.id
      })
      expect(restoreResult.ok).toBe(true)
      if (!restoreResult.ok) throw new Error('expected restore to succeed')
      expect((restoreResult.data as { id: string }).id).toBe(project.id)

      // The cached runtime was discarded: style now reads the restored database.
      const restoredStyle = await handlers[IpcChannels.styleGet](undefined)
      expect(restoredStyle.ok).toBe(true)
      if (!restoredStyle.ok) throw new Error('expected style get to succeed')
      expect((restoredStyle.data as { name: string } | null)?.name).toBe('初始风格')
      const chapters = await handlers[IpcChannels.chaptersList](undefined)
      expect(chapters.ok).toBe(true)
      if (chapters.ok) expect(chapters.data).toHaveLength(2)

      expect(await handlers[IpcChannels.backupsSetRetention]({ retention: 3 })).toMatchObject({
        ok: true,
        data: { retention: 3 }
      })
      expect(
        await handlers[IpcChannels.backupsSetRetention]({ retention: 0 })
      ).toEqual({ ok: false, error: { code: 'INVALID_INPUT', message: '输入参数无效' } })

      const exportResult = await handlers[IpcChannels.projectsExportArchive]({
        destinationDir: ` ${exportDest} `
      })
      expect(exportResult.ok).toBe(true)
      if (!exportResult.ok) throw new Error('expected export to succeed')
      const exported = exportResult.data as { path: string; sizeBytes: number }
      expect(existsSync(exported.path)).toBe(true)
      expect(exported.path.startsWith(exportDest)).toBe(true)
      expect(exported.sizeBytes).toBe(statSync(exported.path).size)

      pickedArchive = exported.path
      expect(await handlers[IpcChannels.appPickPath]({ kind: 'archive' })).toEqual({
        ok: true,
        data: exported.path
      })
      expect(pickerCalls).toContainEqual({ kind: 'archive' })

      const importResult = await handlers[IpcChannels.projectsImportArchive]({
        path: ` ${exported.path} `
      })
      expect(importResult.ok).toBe(true)
      if (!importResult.ok) throw new Error('expected import to succeed')
      const imported = importResult.data as { id: string; name: string }
      expect(imported.id).not.toBe(project.id)
      expect(imported.name).toBe('星海')
      const listResult = await handlers[IpcChannels.projectsList](undefined)
      expect(listResult.ok).toBe(true)
      if (listResult.ok) expect(listResult.data).toHaveLength(2)

      expect(
        await handlers[IpcChannels.backupsRestore]({ backupId: 'missing-backup' })
      ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '备份不存在' } })
      expect(
        await handlers[IpcChannels.backupsDelete]({ backupId: 'missing-backup' })
      ).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: '备份不存在' } })

      const dailyBackup = created.backups.find((backup) => backup.reason === 'daily')
      if (dailyBackup === undefined) throw new Error('expected daily backup')
      const deleteResult = await handlers[IpcChannels.backupsDelete]({
        backupId: dailyBackup.id
      })
      expect(deleteResult.ok).toBe(true)
      if (deleteResult.ok) {
        expect(
          (deleteResult.data as { backups: Array<{ id: string }> }).backups.some(
            (backup) => backup.id === dailyBackup.id
          )
        ).toBe(false)
      }

      expect(
        await handlers[IpcChannels.projectsExportArchive]({ destinationDir: '   ' })
      ).toEqual({ ok: false, error: { code: 'INVALID_INPUT', message: '输入参数无效' } })
      expect(
        await handlers[IpcChannels.backupsRestore]({ backupId: '' })
      ).toEqual({ ok: false, error: { code: 'INVALID_INPUT', message: '输入参数无效' } })

      expect(await handlers[IpcChannels.projectsClose](undefined)).toEqual({
        ok: true,
        data: undefined
      })
      expect(await handlers[IpcChannels.backupsList](undefined)).toEqual({
        ok: false,
        error: { code: 'NO_ACTIVE_PROJECT', message: '请先打开一个项目' }
      })
      expect(
        await handlers[IpcChannels.projectsExportArchive]({ destinationDir: exportDest })
      ).toEqual({
        ok: false,
        error: { code: 'NO_ACTIVE_PROJECT', message: '请先打开一个项目' }
      })
    } finally {
      disposeEnvironment(env)
      removeRoot(root)
    }
  })
})
