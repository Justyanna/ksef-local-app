import { Notification, BrowserWindow } from 'electron'
import type { Invoice } from '@shared/types'

export function showNewInvoiceNotification(invoice: Invoice): void {
  if (!Notification.isSupported()) return

  const title = 'Nowa faktura w KSeF'
  const body = formatNotificationBody(invoice)

  const notification = new Notification({ title, body, silent: false })

  notification.on('click', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
      win.webContents.send('navigate:invoice', invoice.ksefNumber)
    }
  })

  notification.show()
}

function formatNotificationBody(invoice: Invoice): string {
  const amount = formatAmount(invoice.grossAmount, invoice.currency)
  const party =
    invoice.sellerName || invoice.sellerNip
      ? `od: ${invoice.sellerName || invoice.sellerNip}`
      : ''
  const date = formatDate(invoice.invoicingDate)
  return [party, amount, date].filter(Boolean).join(' • ')
}

function formatAmount(amount: number, currency: string): string {
  return new Intl.NumberFormat('pl-PL', { style: 'currency', currency }).format(amount)
}

function formatDate(isoDate: string): string {
  try {
    return new Date(isoDate).toLocaleDateString('pl-PL')
  } catch {
    return isoDate
  }
}
