import { contextBridge, ipcRenderer, clipboard } from 'electron'
import { IPC } from '@shared/types'
import type { AppSettings, Invoice, InvoiceFilters, InvoiceQueryResult, PollingStatus, Theme } from '@shared/types'

const ksefAPI = {
  invoices: {
    getAll: (): Promise<Invoice[]> => ipcRenderer.invoke(IPC.INVOICES_GET_ALL),
    query: (filters: InvoiceFilters): Promise<InvoiceQueryResult> =>
      ipcRenderer.invoke(IPC.INVOICES_QUERY, filters),
    getXml: (ksefNumber: string): Promise<string | null> =>
      ipcRenderer.invoke(IPC.INVOICES_GET_XML, ksefNumber),
    markRead: (ksefNumber: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC.INVOICES_MARK_READ, ksefNumber),
    setPaid: (ksefNumber: string, paid: boolean): Promise<boolean> =>
      ipcRenderer.invoke(IPC.INVOICES_SET_PAID, ksefNumber, paid),
    count: (): Promise<number> => ipcRenderer.invoke(IPC.INVOICES_COUNT),
    clearAll: (): Promise<number> => ipcRenderer.invoke(IPC.INVOICES_CLEAR_ALL),
    onNew: (callback: (invoice: Invoice | null) => void): (() => void) => {
      const handler = (_event: Electron.IpcRendererEvent, invoice: Invoice | null): void =>
        callback(invoice)
      ipcRenderer.on(IPC.INVOICES_NEW, handler)
      return () => ipcRenderer.removeListener(IPC.INVOICES_NEW, handler)
    }
  },
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke(IPC.SETTINGS_GET),
    save: (settings: AppSettings): Promise<{ ok: boolean; error: string | null }> =>
      ipcRenderer.invoke(IPC.SETTINGS_SAVE, settings)
  },
  polling: {
    start: (): Promise<boolean> => ipcRenderer.invoke(IPC.POLLING_START),
    stop: (): Promise<boolean> => ipcRenderer.invoke(IPC.POLLING_STOP),
    getStatus: (): Promise<PollingStatus> => ipcRenderer.invoke(IPC.POLLING_STATUS),
    syncNow: (): Promise<{ ok: boolean; error: string | null }> =>
      ipcRenderer.invoke(IPC.POLLING_SYNC_NOW)
  },
  theme: {
    get: (): Promise<Theme> => ipcRenderer.invoke(IPC.THEME_GET),
    set: (theme: Theme): Promise<Theme> => ipcRenderer.invoke(IPC.THEME_SET, theme)
  },
  clipboard: {
    writeText: (text: string): void => clipboard.writeText(text)
  },
  navigate: {
    onInvoice: (callback: (ksefNumber: string) => void): (() => void) => {
      const handler = (_event: Electron.IpcRendererEvent, ksefNumber: string): void =>
        callback(ksefNumber)
      ipcRenderer.on('navigate:invoice', handler)
      return () => ipcRenderer.removeListener('navigate:invoice', handler)
    }
  }
}

contextBridge.exposeInMainWorld('ksefAPI', ksefAPI)

export type KsefAPI = typeof ksefAPI
