import { app, BrowserWindow, nativeTheme, shell } from 'electron'
import path from 'path'
import fs from 'fs'
import { Database } from './db'
import { SettingsStore } from './settings'
import { PollingService } from './polling-service'
import { registerIpcHandlers, broadcastNewInvoice, broadcastInvoicesRefresh } from './ipc-handlers'

function logToFile(msg: string): void {
  try {
    const logPath = path.join(app.getPath('userData'), 'startup.log')
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${msg}\n`)
  } catch {
    // ignore log errors
  }
}

process.on('uncaughtException', (err) => {
  logToFile(`UNCAUGHT: ${err?.stack || err}`)
  console.error('[KSEF] Uncaught exception:', err)
})

let mainWindow: BrowserWindow | null = null
let db: Database
let settingsStore: SettingsStore
let pollingService: PollingService

const LIGHT_BG = '#f5f5f7'
const DARK_BG = '#1c1c1e'

function appIconPath(): string {
  // build/icon.png is the electron-builder icon source; in dev it sits in the project folder
  return path.join(app.getAppPath(), 'build', 'icon.png')
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    backgroundColor: nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG,
    ...(process.platform !== 'darwin' && fs.existsSync(appIconPath()) ? { icon: appIconPath() } : {}),
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    show: false,
    // Inset traffic lights are macOS-only; Windows/Linux keep the normal frame with window controls
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow!.show()
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.NODE_ENV === 'development' && process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

// Windows needs an AppUserModelID for toast notifications (matches build.appId)
if (process.platform === 'win32') app.setAppUserModelId('pl.ksef.local')

app.whenReady().then(async () => {
  // Redirect console.log/error from all main-process modules to the log file
  const _origLog = console.log.bind(console)
  const _origErr = console.error.bind(console)
  console.log = (...args) => { logToFile('LOG ' + args.map(String).join(' ')); _origLog(...args) }
  console.error = (...args) => { logToFile('ERR ' + args.map(String).join(' ')); _origErr(...args) }

  logToFile('app ready')
  try {
    db = new Database()
    await db.init()
    logToFile('db ok')

    settingsStore = new SettingsStore()
    logToFile('settings ok')

    // Apply the saved theme before the first window paints (no white flash in dark mode)
    nativeTheme.themeSource = settingsStore.getTheme()
    nativeTheme.on('updated', () => {
      mainWindow?.setBackgroundColor(nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG)
    })

    // Packaged builds get the icon from electron-builder; in dev set the Dock icon ourselves
    if (process.platform === 'darwin' && !app.isPackaged && fs.existsSync(appIconPath())) {
      app.dock?.setIcon(appIconPath())
    }

    pollingService = new PollingService(broadcastNewInvoice, db, settingsStore, broadcastInvoicesRefresh)
    logToFile('polling ok')

    registerIpcHandlers(db, settingsStore, pollingService)
    createWindow()
    logToFile('window created')

    const settings = settingsStore.getSettings()
    pollingService.runAutoCleanup(settings)
    // Older invoices were stored without sales/purchase type — derive it from the user's NIP
    db.backfillSubjectType(settings.nip)
    console.log(`[Startup] nip=${settings.nip} tokenLen=${settings.ksefToken.length} env=${settings.environment}`)
    if (settings.ksefToken && settings.nip) {
      pollingService.start()
      console.log('[Startup] polling started')
    } else {
      console.log('[Startup] polling NOT started: missing token or nip')
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  } catch (err: unknown) {
    logToFile(`INIT ERROR: ${(err as Error)?.stack || err}`)
    console.error('[KSEF] Init error:', err)
  }
}).catch((err: unknown) => {
  logToFile(`WHENREADY ERROR: ${(err as Error)?.stack || err}`)
  console.error('[KSEF] whenReady error:', err)
})

app.on('window-all-closed', () => {
  pollingService?.stop()
  db?.close()
  if (process.platform !== 'darwin') app.quit()
})
