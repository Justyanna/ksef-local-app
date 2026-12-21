import { ipcMain, BrowserWindow, nativeTheme } from 'electron'
import { Database } from './db'
import { SettingsStore } from './settings'
import { PollingService } from './polling-service'
import { showNewInvoiceNotification } from './notifications'
import { IPC } from '@shared/types'
import type { Invoice, AppSettings, Theme, InvoiceFilters } from '@shared/types'

export function registerIpcHandlers(
  db: Database,
  settingsStore: SettingsStore,
  pollingService: PollingService
): void {
  // --- Invoices ---
  ipcMain.handle(IPC.INVOICES_GET_ALL, () => {
    return db.getAllInvoices()
  })

  ipcMain.handle(IPC.INVOICES_QUERY, (_event, filters: InvoiceFilters) => {
    return db.getInvoices(filters ?? {})
  })

  ipcMain.handle(IPC.INVOICES_GET_XML, (_event, ksefNumber: string) => {
    return db.getInvoiceXml(ksefNumber)
  })

  ipcMain.handle(IPC.INVOICES_MARK_READ, (_event, ksefNumber: string) => {
    db.markAsRead(ksefNumber)
    return true
  })

  ipcMain.handle(IPC.INVOICES_SET_PAID, (_event, ksefNumber: string, paid: boolean) => {
    db.setPaid(ksefNumber, paid)
    broadcastInvoicesRefresh()
    return true
  })

  ipcMain.handle(IPC.INVOICES_COUNT, () => db.countAll())

  // Removes all local invoices; they are remembered so sync won't download them again
  ipcMain.handle(IPC.INVOICES_CLEAR_ALL, () => {
    const removed = db.deleteAll()
    broadcastInvoicesRefresh()
    return removed
  })

  // --- Settings ---
  ipcMain.handle(IPC.SETTINGS_GET, () => {
    return settingsStore.getSettings()
  })

  ipcMain.handle(IPC.SETTINGS_SAVE, async (_event, settings: AppSettings) => {
    settingsStore.saveSettings(settings)
    db.backfillSubjectType(settings.nip)
    // Reset and restart polling with new credentials
    pollingService.stop()
    pollingService.start()
    // Immediately sync so the user doesn't wait for the timer
    const error = await pollingService.syncNow()
    return { ok: true, error }
  })

  // --- Appearance ---
  ipcMain.handle(IPC.THEME_GET, () => settingsStore.getTheme())

  ipcMain.handle(IPC.THEME_SET, (_event, theme: Theme) => {
    const applied = settingsStore.setTheme(theme) // validates; unknown → 'system'
    nativeTheme.themeSource = applied
    return applied
  })

  // --- Polling ---
  ipcMain.handle(IPC.POLLING_START, () => {
    pollingService.start()
    return true
  })

  ipcMain.handle(IPC.POLLING_STOP, () => {
    pollingService.stop()
    return true
  })

  ipcMain.handle(IPC.POLLING_STATUS, () => {
    return pollingService.getStatus()
  })

  ipcMain.handle(IPC.POLLING_SYNC_NOW, async () => {
    const error = await pollingService.syncNow()
    // Push updated invoice list to renderer
    broadcastInvoicesRefresh()
    return { ok: !error, error }
  })
}

export function broadcastNewInvoice(invoice: Invoice): void {
  showNewInvoiceNotification(invoice)
  const wins = BrowserWindow.getAllWindows()
  for (const win of wins) {
    win.webContents.send(IPC.INVOICES_NEW, invoice)
  }
}

export function broadcastInvoicesRefresh(): void {
  const wins = BrowserWindow.getAllWindows()
  for (const win of wins) {
    win.webContents.send(IPC.INVOICES_NEW, null) // null = refresh signal
  }
}
