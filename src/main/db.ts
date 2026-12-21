import path from 'path'
import fs from 'fs'
import type { Invoice, InvoiceFilters, InvoiceQueryResult } from '@shared/types'
import { toWarsawDate } from '@shared/dates'
import { parseInvoiceXml } from '@shared/invoice-xml'
import type { SqlJsStatic, Database as SqlJsDatabase, QueryExecResult, SqlValue } from 'sql.js'

function getDefaultDbPath(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { app } = require('electron') as typeof import('electron')
    return path.join(app.getPath('userData'), 'invoices.db')
  } catch {
    return path.join(process.cwd(), 'invoices-test.db')
  }
}

function locateWasm(file: string): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { app } = require('electron') as typeof import('electron')
    if (app?.isPackaged) {
      return path.join(
        process.resourcesPath,
        'app.asar.unpacked',
        'node_modules',
        'sql.js',
        'dist',
        file
      )
    }
  } catch {
    // Not in Electron (Jest tests)
  }
  // Dev or Jest: resolve from node_modules
  try {
    return require.resolve(`sql.js/dist/${file}`)
  } catch {
    return path.join(__dirname, '../../node_modules/sql.js/dist', file)
  }
}

export class Database {
  private db!: SqlJsDatabase
  private readonly dbPath: string | null
  private initialized = false

  /**
   * @param dbPath Path to the SQLite file, ':memory:' or null for in-memory (tests)
   */
  constructor(dbPath?: string | null) {
    if (dbPath === ':memory:' || dbPath === null) {
      this.dbPath = null
    } else {
      this.dbPath = dbPath ?? getDefaultDbPath()
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const initSqlJs = require('sql.js') as (config?: object) => Promise<SqlJsStatic>
    const SQL = await initSqlJs({ locateFile: locateWasm })

    if (this.dbPath && fs.existsSync(this.dbPath)) {
      const data = fs.readFileSync(this.dbPath)
      this.db = new SQL.Database(data)
    } else {
      this.db = new SQL.Database()
    }

    this.migrate()
    this.initialized = true
  }

  private migrate(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS invoices (
        ksef_number          TEXT PRIMARY KEY,
        invoicing_date       TEXT NOT NULL,
        acquisition_ts       TEXT NOT NULL,
        seller_name          TEXT NOT NULL DEFAULT '',
        seller_nip           TEXT NOT NULL DEFAULT '',
        buyer_name           TEXT NOT NULL DEFAULT '',
        buyer_nip            TEXT NOT NULL DEFAULT '',
        net_amount           REAL NOT NULL DEFAULT 0,
        gross_amount         REAL NOT NULL DEFAULT 0,
        currency             TEXT NOT NULL DEFAULT 'PLN',
        invoice_type         TEXT NOT NULL DEFAULT 'FA',
        xml_content          TEXT NOT NULL DEFAULT '',
        downloaded_at        TEXT NOT NULL,
        is_read              INTEGER NOT NULL DEFAULT 0
      )
    `)
    this.addInvoiceNumberColumn()
    this.addColumnIfMissing('is_paid', `INTEGER NOT NULL DEFAULT 0`)
    this.addColumnIfMissing('paid_at', `TEXT`)
    this.addColumnIfMissing('subject_type', `TEXT NOT NULL DEFAULT ''`)
    this.addColumnIfMissing('issue_date', `TEXT NOT NULL DEFAULT ''`)
    this.backfillIssueDates()
    // Tombstones: invoices the user (or auto cleanup) removed must not be downloaded again
    this.db.run(`
      CREATE TABLE IF NOT EXISTS deleted_invoices (
        ksef_number TEXT PRIMARY KEY,
        deleted_at  TEXT NOT NULL
      )
    `)
  }

  /** Fills issue_date for rows that lack it: XML P_1, else the Polish day of invoicing_date. Idempotent. */
  private backfillIssueDates(): void {
    const rows = this.db.exec(
      `SELECT ksef_number, xml_content, invoicing_date FROM invoices WHERE issue_date = ''`
    )
    if (!rows.length) return
    let changed = false
    this.db.run('BEGIN')
    try {
      for (const [ksefNumber, xml, invoicingDate] of rows[0].values) {
        const date =
          parseInvoiceXml(xml == null ? '' : String(xml))?.issueDate ||
          toWarsawDate(invoicingDate == null ? '' : String(invoicingDate))
        if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          this.db.run(`UPDATE invoices SET issue_date = ? WHERE ksef_number = ?`, [date, ksefNumber])
          changed = true
        }
      }
      this.db.run('COMMIT')
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    }
    if (changed) this.save()
  }

  /**
   * Sets subject_type for rows that don't have one, from the user's NIP:
   * seller = me → sales (subject1, wins for self-invoices), buyer = me → purchase (subject2).
   */
  backfillSubjectType(nip: string): number {
    const me = (nip ?? '').replace(/\D/g, '')
    if (me.length !== 10) return 0
    const digits = (col: string) => `replace(replace(replace(replace(${col}, '-', ''), ' ', ''), 'PL', ''), 'pl', '')`
    this.db.run('BEGIN')
    try {
      this.db.run(`UPDATE invoices SET subject_type = 'subject1' WHERE subject_type = '' AND ${digits('seller_nip')} = ?`, [me])
      const sales = this.db.getRowsModified()
      this.db.run(`UPDATE invoices SET subject_type = 'subject2' WHERE subject_type = '' AND ${digits('buyer_nip')} = ?`, [me])
      const purchases = this.db.getRowsModified()
      this.db.run('COMMIT')
      if (sales + purchases > 0) this.save()
      return sales + purchases
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    }
  }

  private columnNames(): string[] {
    const cols = this.db.exec(`PRAGMA table_info(invoices)`)
    return cols.length ? cols[0].values.map((r: SqlValue[]) => String(r[1])) : []
  }

  private addColumnIfMissing(name: string, definition: string): void {
    if (!this.columnNames().includes(name)) {
      this.db.run(`ALTER TABLE invoices ADD COLUMN ${name} ${definition}`)
    }
  }

  /** v2: seller's invoice number (P_2). Idempotent; backfills older rows from their XML. */
  private addInvoiceNumberColumn(): void {
    if (!this.columnNames().includes('invoice_number')) {
      this.db.run(`ALTER TABLE invoices ADD COLUMN invoice_number TEXT NOT NULL DEFAULT ''`)
    }
    const missing = this.db.exec(
      `SELECT ksef_number, xml_content FROM invoices WHERE invoice_number = '' AND xml_content != ''`
    )
    if (!missing.length) return
    let changed = false
    this.db.run('BEGIN')
    try {
      for (const [ksefNumber, xml] of missing[0].values) {
        const nr = parseInvoiceXml(String(xml))?.invoiceNumber
        if (nr) {
          this.db.run(`UPDATE invoices SET invoice_number = ? WHERE ksef_number = ?`, [nr, ksefNumber])
          changed = true
        }
      }
      this.db.run('COMMIT')
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    }
    if (changed) this.save()
  }

  private save(): void {
    if (!this.dbPath) return
    const data = this.db.export()
    const dir = path.dirname(this.dbPath)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(this.dbPath, Buffer.from(data))
  }

  /** Returns true if the invoice was actually inserted (false = duplicate, ignored) */
  upsertInvoice(invoice: Invoice): boolean {
    if (this.isDeleted(invoice.ksefNumber)) return false
    this.db.run(
      `INSERT OR IGNORE INTO invoices (
        ksef_number, invoice_number, invoicing_date, acquisition_ts,
        seller_name, seller_nip, buyer_name, buyer_nip,
        net_amount, gross_amount, currency, invoice_type,
        xml_content, downloaded_at, is_read, is_paid, paid_at, subject_type, issue_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        invoice.ksefNumber,
        invoice.invoiceNumber ?? '',
        invoice.invoicingDate,
        invoice.acquisitionTimestamp,
        invoice.sellerName,
        invoice.sellerNip,
        invoice.buyerName,
        invoice.buyerNip,
        invoice.netAmount,
        invoice.grossAmount,
        invoice.currency,
        invoice.invoiceType,
        invoice.xmlContent,
        invoice.downloadedAt,
        invoice.isRead ? 1 : 0,
        invoice.isPaid ? 1 : 0,
        invoice.isPaid ? invoice.paidAt ?? null : null,
        invoice.subjectType ?? '',
        invoice.issueDate || toWarsawDate(invoice.invoicingDate)
      ]
    )
    const inserted = this.db.getRowsModified() > 0
    if (inserted) this.save()
    return inserted
  }

  getAllInvoices(): Invoice[] {
    const result = this.db.exec(
      `SELECT * FROM invoices ORDER BY issue_date DESC, invoicing_date DESC, ksef_number DESC LIMIT 500`
    )
    if (!result.length) return []
    const { columns, values } = result[0] as QueryExecResult
    return values.map((row: SqlValue[]) => {
      const obj = Object.fromEntries(columns.map((col: string, i: number) => [col, row[i]]))
      return rowToInvoice(obj as unknown as RawRow)
    })
  }

  /** Filtered list for the main view, newest issue date first. `total` counts all matches. */
  getInvoices(filters: InvoiceFilters, limit = 500): InvoiceQueryResult {
    const where: string[] = []
    const params: SqlValue[] = []
    const valid = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined)
    let from = valid(filters.dateFrom)
    let to = valid(filters.dateTo)
    if (from && to && from > to) [from, to] = [to, from]
    if (from) { where.push('issue_date >= ?'); params.push(from) }
    if (to) { where.push(`issue_date <= ? AND issue_date != ''`); params.push(to) }
    if (filters.direction === 'sales') where.push(`subject_type = 'subject1'`)
    if (filters.direction === 'purchases') where.push(`subject_type = 'subject2'`)
    if (filters.paid === 'paid') where.push('is_paid = 1')
    if (filters.paid === 'unpaid') where.push('is_paid = 0')
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''

    const count = this.db.exec(`SELECT COUNT(*) FROM invoices ${clause}`, params)
    const total = count.length ? (count[0].values[0][0] as number) : 0
    const result = this.db.exec(
      `SELECT * FROM invoices ${clause}
       ORDER BY issue_date DESC, invoicing_date DESC, ksef_number DESC LIMIT ?`,
      [...params, Math.max(1, Math.floor(limit))]
    )
    if (!result.length) return { items: [], total }
    const { columns, values } = result[0] as QueryExecResult
    const items = values.map((row: SqlValue[]) => {
      const obj = Object.fromEntries(columns.map((col: string, i: number) => [col, row[i]]))
      return rowToInvoice(obj as unknown as RawRow)
    })
    return { items, total }
  }

  getInvoiceXml(ksefNumber: string): string | null {
    const stmt = this.db.prepare(`SELECT xml_content FROM invoices WHERE ksef_number = ?`)
    stmt.bind([ksefNumber])
    const found = stmt.step()
    const result = found ? (stmt.getAsObject() as { xml_content: string }).xml_content : null
    stmt.free()
    return result
  }

  markAsRead(ksefNumber: string): void {
    this.db.run(`UPDATE invoices SET is_read = 1 WHERE ksef_number = ?`, [ksefNumber])
    this.save()
  }

  isDeleted(ksefNumber: string): boolean {
    const stmt = this.db.prepare(`SELECT 1 FROM deleted_invoices WHERE ksef_number = ?`)
    stmt.bind([ksefNumber])
    const found = stmt.step()
    stmt.free()
    return found
  }

  setPaid(ksefNumber: string, paid: boolean): void {
    this.db.run(`UPDATE invoices SET is_paid = ?, paid_at = ? WHERE ksef_number = ?`, [
      paid ? 1 : 0,
      paid ? new Date().toISOString().slice(0, 10) : null,
      ksefNumber
    ])
    this.save()
  }

  countAll(): number {
    const result = this.db.exec(`SELECT COUNT(*) FROM invoices`)
    return result.length ? (result[0].values[0][0] as number) : 0
  }

  /** Removes every invoice; they will not be downloaded again. Returns how many were removed. */
  deleteAll(): number {
    return this.deleteWhere('1 = 1', [])
  }

  /** Removes ALL invoices (paid and unpaid) downloaded before the given ISO time. */
  deleteDownloadedBefore(iso: string): number {
    return this.deleteWhere('downloaded_at < ?', [iso])
  }

  /** Removes PAID invoices downloaded before the given ISO time (unpaid ones are kept). */
  deletePaidDownloadedBefore(iso: string): number {
    return this.deleteWhere('is_paid = 1 AND downloaded_at < ?', [iso])
  }

  private deleteWhere(where: string, params: SqlValue[]): number {
    const now = new Date().toISOString()
    this.db.run('BEGIN')
    try {
      this.db.run(
        `INSERT OR IGNORE INTO deleted_invoices (ksef_number, deleted_at)
         SELECT ksef_number, ? FROM invoices WHERE ${where}`,
        [now, ...params]
      )
      this.db.run(`DELETE FROM invoices WHERE ${where}`, params)
      const removed = this.db.getRowsModified()
      this.db.run('COMMIT')
      if (removed > 0) this.save()
      return removed
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    }
  }

  countUnread(): number {
    const result = this.db.exec(`SELECT COUNT(*) as cnt FROM invoices WHERE is_read = 0`)
    if (!result.length) return 0
    return result[0].values[0][0] as number
  }

  close(): void {
    this.save()
    this.db.close()
  }
}

interface RawRow {
  ksef_number: string
  invoice_number: string | null
  invoicing_date: string
  acquisition_ts: string
  seller_name: string
  seller_nip: string
  buyer_name: string
  buyer_nip: string
  net_amount: number
  gross_amount: number
  currency: string
  invoice_type: string
  xml_content: string
  downloaded_at: string
  is_read: number
  is_paid: number | null
  paid_at: string | null
  subject_type: string | null
  issue_date: string | null
}

function rowToInvoice(row: RawRow): Invoice {
  return {
    ksefNumber: row.ksef_number,
    invoiceNumber: row.invoice_number ?? '',
    invoicingDate: row.invoicing_date,
    acquisitionTimestamp: row.acquisition_ts,
    sellerName: row.seller_name,
    sellerNip: row.seller_nip,
    buyerName: row.buyer_name,
    buyerNip: row.buyer_nip,
    netAmount: row.net_amount,
    grossAmount: row.gross_amount,
    currency: row.currency,
    invoiceType: row.invoice_type,
    xmlContent: row.xml_content,
    downloadedAt: row.downloaded_at,
    isRead: row.is_read === 1,
    isPaid: row.is_paid === 1,
    paidAt: row.paid_at ?? null,
    subjectType: row.subject_type === 'subject1' || row.subject_type === 'subject2' ? row.subject_type : '',
    issueDate: row.issue_date ?? ''
  }
}
