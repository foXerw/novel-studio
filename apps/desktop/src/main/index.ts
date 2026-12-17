import { join } from 'node:path'
import { APP_NAME, APP_VERSION, type PickPathInput } from '@novel-studio/core'
import {
  AiSettingsService,
  BudgetService,
  ExportRecordRepository,
  PricingService,
  ProjectRegistry,
  UsageRepository,
  applyLibraryMigrations,
  createIpcHandlers,
  openSqlite,
  type SqliteDatabase
} from '@novel-studio/server'
import { app, BrowserWindow, dialog } from 'electron'
import { registerIpcHandlers } from './ipc'
import { EncryptedFileSecretStore } from './secretStore'

const LIBRARY_DB_FILE = 'library.db'
const SECRETS_FILE = 'ai-secrets.json'

let library: SqliteDatabase | null = null
let registry: ProjectRegistry | null = null

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    title: APP_NAME,
    backgroundColor: '#F7F3EC',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (rendererUrl) {
    void mainWindow.loadURL(rendererUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/**
 * Opens the library DB and wires the main-process services: one registry for
 * the workspace, AI settings backed by OS-encrypted secrets, the usage ledger,
 * and the validated IPC handler map.
 */
function initializeServices(): void {
  const userDataDir = app.getPath('userData')
  const workspaceDir = join(app.getPath('documents'), 'Novel Studio')

  const libraryDb = openSqlite(join(userDataDir, LIBRARY_DB_FILE))
  try {
    applyLibraryMigrations(libraryDb)
  } catch (error) {
    libraryDb.close()
    throw error
  }
  library = libraryDb

  const projectRegistry = new ProjectRegistry({ library: libraryDb, workspaceDir })
  registry = projectRegistry

  const secretStore = new EncryptedFileSecretStore(join(userDataDir, SECRETS_FILE))
  const aiSettings = new AiSettingsService({ library: libraryDb, secretStore })
  const usage = new UsageRepository(libraryDb)
  const pricing = new PricingService(libraryDb)
  const budget = new BudgetService(libraryDb)
  const exportRecords = new ExportRecordRepository(libraryDb)

  registerIpcHandlers(
    createIpcHandlers({
      appInfo: {
        version: APP_VERSION,
        platform: process.platform,
        workspaceDir
      },
      registry: projectRegistry,
      aiSettings,
      usage,
      pricing,
      budget,
      exportRecords,
      pickPath: async ({ kind }: PickPathInput) => {
        const result = await dialog.showOpenDialog(
          kind === 'folder'
            ? { properties: ['openDirectory'] }
            : kind === 'archive'
              ? {
                  properties: ['openFile'],
                  filters: [{ name: '项目压缩包', extensions: ['zip'] }]
                }
              : {
                  properties: ['openFile'],
                  filters: [{ name: '手稿', extensions: ['md', 'markdown', 'txt', 'docx'] }]
                }
        )
        return result.canceled || result.filePaths.length === 0
          ? null
          : (result.filePaths[0] ?? null)
      }
    })
  )
}

/** Releases the active project lock/database, then the library database. */
function closeServices(): void {
  try {
    registry?.close()
  } catch {
    // Keep quitting even if the project DB is already unusable.
  }
  registry = null

  try {
    library?.close()
  } catch {
    // Keep quitting even if the library DB is already unusable.
  }
  library = null
}

/**
 * Initialization failures (unopenable library DB, failed migrations, ...) must
 * reach the user: a packaged build has no visible stderr and would otherwise
 * quit without a window or an explanation.
 */
function reportStartupFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  // Keep the dev console visible for the full stack.
  console.error('[novel-studio] 启动失败：', error)
  dialog.showErrorBox('Novel Studio 启动失败', message)
  app.quit()
}

function startApp(): void {
  app.setName(APP_NAME)

  try {
    initializeServices()
    createWindow()
  } catch (error) {
    reportStartupFailure(error)
    return
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
}

void app.whenReady().then(startApp).catch(reportStartupFailure)

app.on('will-quit', () => {
  closeServices()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
