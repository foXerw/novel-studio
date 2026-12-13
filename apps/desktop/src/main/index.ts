import { join } from 'node:path'
import { APP_NAME, APP_VERSION } from '@novel-studio/core'
import {
  AiSettingsService,
  ProjectRegistry,
  UsageRepository,
  applyLibraryMigrations,
  createIpcHandlers,
  openSqlite,
  type SqliteDatabase
} from '@novel-studio/server'
import { app, BrowserWindow } from 'electron'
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

  registerIpcHandlers(
    createIpcHandlers({
      appInfo: {
        version: APP_VERSION,
        platform: process.platform,
        workspaceDir
      },
      registry: projectRegistry,
      aiSettings,
      usage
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

void app.whenReady().then(() => {
  app.setName(APP_NAME)

  initializeServices()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('will-quit', () => {
  closeServices()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
