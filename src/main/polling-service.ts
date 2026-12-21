import { KsefClient } from './ksef-client'
import { Database } from './db'
import { SettingsStore } from './settings'
import { parseInvoiceXml } from '@shared/invoice-xml'
import { toWarsawDate } from '@shared/dates'
import type { AppSettings, Invoice, InvoiceMetadata, InvoiceSubjectType, PollingStatus } from '@shared/types'

const PAGE_SIZE = 50
// Overlap window to handle clock skew — re-query last 2 minutes
const OVERLAP_MINUTES = 2
// After this many consecutive cycles with failed downloads, advance the window anyway
// so one permanently broken invoice can't block syncing forever
const MAX_FAILED_CYCLES = 3
// KSeF limits the date range of one metadata query — stay well inside it
const MAX_WINDOW_DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000
// Auto cleanup runs at most once per this period
const CLEANUP_INTERVAL_DAYS = 30

type NewInvoiceCallback = (invoice: Invoice) => void

export class PollingService {
  private timer: ReturnType<typeof setTimeout> | null = null
  private isPolling = false
  private client: KsefClient | null = null
  private db: Database
  private settingsStore: SettingsStore
  private lastError: string | null = null
  private lastPollAt: string | null = null
  private failedCycles = 0

  constructor(
    private onNewInvoice: NewInvoiceCallback,
    db: Database,
    settingsStore: SettingsStore,
    private onInvoicesRemoved: () => void = () => {}
  ) {
    this.db = db
    this.settingsStore = settingsStore
  }

  start(): void {
    if (this.timer) return
    this.scheduleNext()
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  isRunning(): boolean {
    return this.timer !== null
  }

  getStatus(): PollingStatus {
    return {
      running: this.timer !== null,
      isSyncing: this.isPolling,
      lastPollAt: this.lastPollAt,
      lastError: this.lastError
    }
  }

  /** Trigger an immediate sync and return error message on failure, null on success */
  async syncNow(): Promise<string | null> {
    const settings = this.settingsStore.getSettings()
    if (!settings.ksefToken || !settings.nip) {
      return 'Brak tokenu KSeF lub NIP. Skonfiguruj ustawienia.'
    }
    // reset client to pick up any new credentials
    this.client = null
    await this.pollOnce(settings)
    return this.lastError
  }

  /** Exposed for testing — runs one full poll cycle with given settings */
  async pollOnce(settings: AppSettings): Promise<void> {
    if (this.isPolling) return
    this.isPolling = true
    this.lastError = null
    try {
      this.ensureClient(settings)
      await this.fetchAllNewInvoices(settings)
      this.lastPollAt = new Date().toISOString()
      this.runAutoCleanup(settings)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.lastError = msg
      console.error('[PollingService] Poll error:', err)
    } finally {
      this.isPolling = false
    }
  }

  private scheduleNext(): void {
    const settings = this.settingsStore.getSettings()
    const intervalMs = (settings.pollingIntervalMinutes ?? 5) * 60 * 1000
    this.timer = setTimeout(async () => {
      await this.pollOnce(settings)
      if (this.timer !== null) {
        this.scheduleNext()
      }
    }, intervalMs)
  }

  private ensureClient(settings: AppSettings): void {
    if (!this.client) {
      this.client = new KsefClient(settings.ksefToken, settings.nip, settings.environment)
    }
  }

  private async fetchAllNewInvoices(settings: AppSettings): Promise<void> {
    const dateTo = new Date().toISOString()
    const dateFrom = this.getDateFrom(settings.lastCheckedAt, settings.syncFromDate)
    const subjectTypes = resolveSubjectTypes(settings.subjectType)
    const warnings: string[] = []

    for (const window of splitRange(dateFrom, dateTo, MAX_WINDOW_DAYS)) {
      const failed: string[] = []
      let truncated = false
      for (const subjectType of subjectTypes) {
        const result = await this.fetchSubjectTypeInvoices(subjectType, window.from, window.to)
        failed.push(...result.failed)
        truncated = truncated || result.truncated
      }

      if (truncated) {
        warnings.push('KSeF obciął wyniki (limit 10 000 faktur) — część faktur mogła zostać pominięta')
      }

      if (failed.length > 0) {
        this.failedCycles++
        warnings.push(`Nie udało się pobrać ${failed.length} faktur: ${failed.join(', ')}`)
        if (this.failedCycles < MAX_FAILED_CYCLES) {
          // Keep progress up to the previous window; the next poll retries this one
          this.lastError = warnings.join('. ')
          return
        }
        console.error(
          `[PollingService] Giving up on ${failed.length} invoices after ${this.failedCycles} attempts:`,
          failed.join(', ')
        )
      }

      this.failedCycles = 0
      // Save progress after every window so a long backfill never starts over
      this.settingsStore.saveLastCheckedAt(window.to)
    }

    if (warnings.length > 0) this.lastError = warnings.join('. ')
  }

  /** Monthly cleanup of invoices downloaded more than a month ago (if enabled).
   *  Only paid ones, unless autoCleanupIncludeUnpaid is on. */
  runAutoCleanup(settings: AppSettings): void {
    if (!settings.autoCleanup) return
    const last = this.settingsStore.getLastCleanupAt()
    if (last && Date.now() - new Date(last).getTime() < CLEANUP_INTERVAL_DAYS * DAY_MS) return
    const cutoff = new Date()
    cutoff.setMonth(cutoff.getMonth() - 1)
    try {
      const removed = settings.autoCleanupIncludeUnpaid
        ? this.db.deleteDownloadedBefore(cutoff.toISOString())
        : this.db.deletePaidDownloadedBefore(cutoff.toISOString())
      this.settingsStore.saveLastCleanupAt(new Date().toISOString())
      console.log(`[PollingService] Auto cleanup removed ${removed} ${settings.autoCleanupIncludeUnpaid ? '' : 'paid '}invoices downloaded before ${cutoff.toISOString()}`)
      if (removed > 0) this.onInvoicesRemoved()
    } catch (err) {
      console.error('[PollingService] Auto cleanup failed:', err)
    }
  }

  private async fetchSubjectTypeInvoices(
    subjectType: Exclude<InvoiceSubjectType, 'both'>,
    dateFrom: string,
    dateTo: string
  ): Promise<{ failed: string[]; truncated: boolean }> {
    // KSeF API v2: pageOffset is a page index (0, 1, 2, …)
    let pageOffset = 0
    const failed: string[] = []
    let truncated = false

    while (true) {
      const page = await this.client!.queryInvoiceMetadata(
        { subjectType, dateFrom, dateTo },
        pageOffset,
        PAGE_SIZE
      )
      truncated = truncated || page.isTruncated === true

      for (const meta of page.items) {
        const ok = await this.downloadAndSave(meta, subjectType)
        if (!ok) failed.push(meta.ksefNumber)
      }

      // Guard against infinite loop on empty page
      if (!page.hasMore || page.items.length === 0) break
      pageOffset += 1
    }

    return { failed, truncated }
  }

  /** Returns false if the invoice could not be downloaded */
  private async downloadAndSave(
    meta: InvoiceMetadata,
    subjectType: Exclude<InvoiceSubjectType, 'both'>
  ): Promise<boolean> {
    // Removed by the user or by cleanup — never download again
    if (this.db.isDeleted(meta.ksefNumber)) return true
    try {
      const xml = await this.client!.getInvoice(meta.ksefNumber)
      const parsed = parseInvoiceXml(xml)
      const invoice: Invoice = {
        ...meta,
        // Metadata may lack the invoice number — fall back to P_2 from the XML
        invoiceNumber: meta.invoiceNumber || parsed?.invoiceNumber || '',
        // Which query found it: subject1 = sales, subject2 = purchases (sales run first, so self-invoices are sales)
        subjectType,
        issueDate: meta.issueDate || parsed?.issueDate || toWarsawDate(meta.invoicingDate),
        xmlContent: xml,
        downloadedAt: new Date().toISOString(),
        isRead: false,
        // Initial paid state from the invoice itself (Zaplacono=1); the user can change it later
        isPaid: parsed?.payment.paid ?? false,
        paidAt: parsed?.payment.paid ? parsed.payment.paidDate || null : null
      }
      const isNew = this.db.upsertInvoice(invoice)
      if (isNew) this.onNewInvoice(invoice)
      return true
    } catch (err) {
      console.error(`[PollingService] Failed to download invoice ${meta.ksefNumber}:`, err)
      return false
    }
  }

  private getDateFrom(lastCheckedAt: string | null, syncFromDate?: string | null): string {
    if (!lastCheckedAt) {
      // User-chosen start date (local midnight), never in the future
      if (syncFromDate && /^\d{4}-\d{2}-\d{2}$/.test(syncFromDate)) {
        const d = new Date(`${syncFromDate}T00:00:00`)
        if (!Number.isNaN(d.getTime()) && d.getTime() < Date.now()) return d.toISOString()
      }
      // Default: last 30 days
      const d = new Date()
      d.setDate(d.getDate() - 30)
      return d.toISOString()
    }
    // Apply overlap window
    const d = new Date(lastCheckedAt)
    d.setMinutes(d.getMinutes() - OVERLAP_MINUTES)
    return d.toISOString()
  }
}

function resolveSubjectTypes(
  subjectType: InvoiceSubjectType
): Array<Exclude<InvoiceSubjectType, 'both'>> {
  if (subjectType === 'both') return ['subject1', 'subject2']
  return [subjectType]
}

/** Splits [from, to] into consecutive windows of at most maxDays */
function splitRange(fromIso: string, toIso: string, maxDays: number): Array<{ from: string; to: string }> {
  const end = new Date(toIso).getTime()
  let start = new Date(fromIso).getTime()
  const windows: Array<{ from: string; to: string }> = []
  while (start < end) {
    const next = Math.min(start + maxDays * DAY_MS, end)
    windows.push({ from: new Date(start).toISOString(), to: new Date(next).toISOString() })
    start = next
  }
  if (windows.length === 0) windows.push({ from: fromIso, to: toIso })
  return windows
}
