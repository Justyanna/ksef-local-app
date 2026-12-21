import { Database } from '../db'
import type { Invoice } from '@shared/types'

function makeInvoice(ksefNumber: string, overrides: Partial<Invoice> = {}): Invoice {
  return {
    ksefNumber,
    invoicingDate: '2024-01-15T00:00:00Z',
    acquisitionTimestamp: '2024-01-15T10:00:00Z',
    sellerName: 'Firma Testowa Sp. z o.o.',
    sellerNip: '9876543210',
    buyerName: 'Kupiec Sp. z o.o.',
    buyerNip: '1234567890',
    netAmount: 1000,
    grossAmount: 1230,
    currency: 'PLN',
    invoiceType: 'FA',
    invoiceNumber: 'FV/1/2024',
    issueDate: '2024-01-15',
    subjectType: 'subject2',
    xmlContent: '<Faktura><NrKSeF>' + ksefNumber + '</NrKSeF></Faktura>',
    downloadedAt: new Date().toISOString(),
    isRead: false,
    isPaid: false,
    paidAt: null,
    ...overrides
  }
}

describe('Database', () => {
  let db: Database

  beforeEach(async () => {
    db = new Database(':memory:')
    await db.init()
  })

  afterEach(() => {
    db.close()
  })

  describe('upsertInvoice()', () => {
    it('should insert a new invoice and return true', () => {
      const invoice = makeInvoice('PL-001')
      const inserted = db.upsertInvoice(invoice)

      expect(inserted).toBe(true)
      const all = db.getAllInvoices()
      expect(all).toHaveLength(1)
      expect(all[0].ksefNumber).toBe('PL-001')
    })

    it('should return false and ignore duplicate ksefNumber (INSERT OR IGNORE)', () => {
      const invoice = makeInvoice('PL-002')
      db.upsertInvoice(invoice)
      const second = db.upsertInvoice(invoice)

      expect(second).toBe(false)
      expect(db.getAllInvoices()).toHaveLength(1)
    })

    it('should store XML content', () => {
      const invoice = makeInvoice('PL-003', { xmlContent: '<xml>test</xml>' })
      db.upsertInvoice(invoice)

      expect(db.getInvoiceXml('PL-003')).toBe('<xml>test</xml>')
    })
  })

  describe('getAllInvoices()', () => {
    it('should return invoices sorted by invoicingDate descending', () => {
      db.upsertInvoice(makeInvoice('OLD', { invoicingDate: '2024-01-01T00:00:00Z' }))
      db.upsertInvoice(makeInvoice('NEW', { invoicingDate: '2024-03-01T00:00:00Z' }))
      db.upsertInvoice(makeInvoice('MID', { invoicingDate: '2024-02-01T00:00:00Z' }))

      const all = db.getAllInvoices()
      expect(all[0].ksefNumber).toBe('NEW')
      expect(all[1].ksefNumber).toBe('MID')
      expect(all[2].ksefNumber).toBe('OLD')
    })

    it('should return empty array when no invoices', () => {
      expect(db.getAllInvoices()).toEqual([])
    })
  })

  describe('markAsRead()', () => {
    it('should mark invoice as read', () => {
      db.upsertInvoice(makeInvoice('PL-004'))
      db.markAsRead('PL-004')

      expect(db.getAllInvoices()[0].isRead).toBe(true)
    })
  })

  describe('getInvoiceXml()', () => {
    it('should return null for non-existent invoice', () => {
      expect(db.getInvoiceXml('DOESNOTEXIST')).toBeNull()
    })
  })

  describe('countUnread()', () => {
    it('should count unread invoices', () => {
      db.upsertInvoice(makeInvoice('PL-005'))
      db.upsertInvoice(makeInvoice('PL-006', { isRead: true }))
      db.upsertInvoice(makeInvoice('PL-007'))

      expect(db.countUnread()).toBe(2)
    })
  })
})

describe('Database — invoice_number', () => {
  it('should round-trip invoiceNumber', async () => {
    const db = new Database(':memory:')
    await db.init()
    db.upsertInvoice(makeInvoice('PL-NR', { invoiceNumber: 'FV/77/2026' }))
    expect(db.getAllInvoices()[0].invoiceNumber).toBe('FV/77/2026')
    db.close()
  })

  it('should migrate an old-schema DB file and backfill invoice_number from XML (idempotent)', async () => {
    const os = await import('os')
    const fs = await import('fs')
    const pathMod = await import('path')
    const file = pathMod.join(os.tmpdir(), `ksef-old-${Date.now()}.db`)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const initSqlJs = require('sql.js')
    const SQL = await initSqlJs()
    const old = new SQL.Database()
    old.run(`CREATE TABLE invoices (
      ksef_number TEXT PRIMARY KEY, invoicing_date TEXT NOT NULL, acquisition_ts TEXT NOT NULL,
      seller_name TEXT NOT NULL DEFAULT '', seller_nip TEXT NOT NULL DEFAULT '',
      buyer_name TEXT NOT NULL DEFAULT '', buyer_nip TEXT NOT NULL DEFAULT '',
      net_amount REAL NOT NULL DEFAULT 0, gross_amount REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'PLN', invoice_type TEXT NOT NULL DEFAULT 'FA',
      xml_content TEXT NOT NULL DEFAULT '', downloaded_at TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0)`)
    old.run(`INSERT INTO invoices (ksef_number, invoicing_date, acquisition_ts, xml_content, downloaded_at)
      VALUES ('PL-OLD', '2026-01-01', '2026-01-01', '<Faktura><Fa><P_1>2025-12-30</P_1><P_2>FV/OLD/1</P_2></Fa></Faktura>', '2026-01-01')`)
    fs.writeFileSync(file, Buffer.from(old.export()))
    old.close()

    for (let i = 0; i < 2; i++) {
      const db = new Database(file)
      await db.init()
      expect(db.getAllInvoices()[0].invoiceNumber).toBe('FV/OLD/1')
      expect(db.getAllInvoices()[0].issueDate).toBe('2025-12-30')
      expect(db.getAllInvoices()[0].subjectType).toBe('')
      db.close()
    }
    fs.unlinkSync(file)
  })
})

describe('Database — cleanup and paid flag', () => {
  let db: Database
  beforeEach(async () => {
    db = new Database(':memory:')
    await db.init()
  })
  afterEach(() => db.close())

  it('deleteAll should remove everything and block re-insert (tombstones)', () => {
    db.upsertInvoice(makeInvoice('PL-A'))
    db.upsertInvoice(makeInvoice('PL-B'))
    expect(db.countAll()).toBe(2)
    expect(db.deleteAll()).toBe(2)
    expect(db.getAllInvoices()).toEqual([])
    expect(db.isDeleted('PL-A')).toBe(true)
    expect(db.upsertInvoice(makeInvoice('PL-A'))).toBe(false)
    expect(db.countAll()).toBe(0)
  })

  it('deletePaidDownloadedBefore should remove only older PAID invoices, never unpaid', () => {
    db.upsertInvoice(makeInvoice('PL-OLD-PAID', { downloadedAt: '2026-10-01T10:00:00.000Z', isPaid: true }))
    db.upsertInvoice(makeInvoice('PL-OLD-UNPAID', { downloadedAt: '2026-10-01T10:00:00.000Z' }))
    db.upsertInvoice(makeInvoice('PL-NEW-PAID', { downloadedAt: '2026-12-10T10:00:00.000Z', isPaid: true }))
    expect(db.deletePaidDownloadedBefore('2026-11-17T00:00:00.000Z')).toBe(1)
    expect(db.getAllInvoices().map((i) => i.ksefNumber).sort()).toEqual(['PL-NEW-PAID', 'PL-OLD-UNPAID'])
    expect(db.isDeleted('PL-OLD-PAID')).toBe(true)
    expect(db.isDeleted('PL-OLD-UNPAID')).toBe(false)
  })

  it('deleteDownloadedBefore should remove older invoices including unpaid', () => {
    db.upsertInvoice(makeInvoice('PL-OLD-PAID', { downloadedAt: '2026-10-01T10:00:00.000Z', isPaid: true }))
    db.upsertInvoice(makeInvoice('PL-OLD-UNPAID', { downloadedAt: '2026-10-01T10:00:00.000Z' }))
    db.upsertInvoice(makeInvoice('PL-NEW', { downloadedAt: '2026-12-10T10:00:00.000Z' }))
    expect(db.deleteDownloadedBefore('2026-11-17T00:00:00.000Z')).toBe(2)
    expect(db.getAllInvoices().map((i) => i.ksefNumber)).toEqual(['PL-NEW'])
  })

  it('should store paid flag on insert and let the user change it', () => {
    db.upsertInvoice(makeInvoice('PL-PAID', { isPaid: true, paidAt: '2026-12-01' }))
    db.upsertInvoice(makeInvoice('PL-UNPAID'))
    const byNr = (n: string) => db.getAllInvoices().find((i) => i.ksefNumber === n)!
    expect(byNr('PL-PAID').isPaid).toBe(true)
    expect(byNr('PL-PAID').paidAt).toBe('2026-12-01')
    expect(byNr('PL-UNPAID').isPaid).toBe(false)

    db.setPaid('PL-UNPAID', true)
    expect(byNr('PL-UNPAID').isPaid).toBe(true)
    expect(byNr('PL-UNPAID').paidAt).toMatch(/^\d{4}-\d{2}-\d{2}/)

    // a later sync of the same invoice must not overwrite the user's flag
    db.upsertInvoice(makeInvoice('PL-UNPAID', { isPaid: false }))
    expect(byNr('PL-UNPAID').isPaid).toBe(true)

    db.setPaid('PL-UNPAID', false)
    expect(byNr('PL-UNPAID').isPaid).toBe(false)
    expect(byNr('PL-UNPAID').paidAt).toBeNull()
  })
})

describe('Database — filtering', () => {
  let db: Database
  beforeEach(async () => {
    db = new Database(':memory:')
    await db.init()
    db.upsertInvoice(makeInvoice('S-DEC', { issueDate: '2026-12-10', subjectType: 'subject1' }))
    db.upsertInvoice(makeInvoice('P-DEC', { issueDate: '2026-12-05', subjectType: 'subject2', isPaid: true }))
    db.upsertInvoice(makeInvoice('P-NOV', { issueDate: '2026-11-20', subjectType: 'subject2' }))
    db.upsertInvoice(makeInvoice('U-DEC', { issueDate: '2026-12-01', subjectType: '' }))
  })
  afterEach(() => db.close())
  const nrs = (r: { items: { ksefNumber: string }[] }) => r.items.map((i) => i.ksefNumber)

  it('returns everything newest issue date first with a total', () => {
    const r = db.getInvoices({})
    expect(nrs(r)).toEqual(['S-DEC', 'P-DEC', 'U-DEC', 'P-NOV'])
    expect(r.total).toBe(4)
  })

  it('filters by inclusive issue date range', () => {
    expect(nrs(db.getInvoices({ dateFrom: '2026-12-01', dateTo: '2026-12-05' }))).toEqual(['P-DEC', 'U-DEC'])
    expect(nrs(db.getInvoices({ dateFrom: '2026-12-06' }))).toEqual(['S-DEC'])
    expect(nrs(db.getInvoices({ dateTo: '2026-11-30' }))).toEqual(['P-NOV'])
  })

  it('swaps an inverted range instead of returning nothing', () => {
    expect(nrs(db.getInvoices({ dateFrom: '2026-12-05', dateTo: '2026-12-01' }))).toEqual(['P-DEC', 'U-DEC'])
  })

  it('ignores empty or malformed dates', () => {
    expect(db.getInvoices({ dateFrom: '', dateTo: 'garbage' }).total).toBe(4)
  })

  it('filters sales vs purchases; unknown type only under all', () => {
    expect(nrs(db.getInvoices({ direction: 'sales' }))).toEqual(['S-DEC'])
    expect(nrs(db.getInvoices({ direction: 'purchases' }))).toEqual(['P-DEC', 'P-NOV'])
  })

  it('filters by paid status and combines filters', () => {
    expect(nrs(db.getInvoices({ paid: 'paid' }))).toEqual(['P-DEC'])
    expect(nrs(db.getInvoices({ paid: 'unpaid', direction: 'purchases' }))).toEqual(['P-NOV'])
    db.setPaid('P-NOV', true)
    expect(nrs(db.getInvoices({ paid: 'unpaid', direction: 'purchases' }))).toEqual([])
  })

  it('caps items at the limit but reports the full total', () => {
    const r = db.getInvoices({}, 2)
    expect(r.items).toHaveLength(2)
    expect(r.total).toBe(4)
  })

  it('backfills unknown types from the user NIP; sales wins for self-invoices; known types untouched', () => {
    db.upsertInvoice(makeInvoice('X-SALE', { subjectType: '', sellerNip: '111-111-11-11', buyerNip: '2222222222' }))
    db.upsertInvoice(makeInvoice('X-BUY', { subjectType: '', sellerNip: '2222222222', buyerNip: '1111111111' }))
    db.upsertInvoice(makeInvoice('X-SELF', { subjectType: '', sellerNip: '1111111111', buyerNip: '1111111111' }))
    db.upsertInvoice(makeInvoice('X-NONE', { subjectType: '', sellerNip: '3', buyerNip: '4' }))
    db.upsertInvoice(makeInvoice('X-KEEP', { subjectType: 'subject2', sellerNip: '1111111111' }))
    db.backfillSubjectType('1111111111')
    const type = (n: string) => db.getAllInvoices().find((i) => i.ksefNumber === n)!.subjectType
    expect(type('X-SALE')).toBe('subject1')
    expect(type('X-BUY')).toBe('subject2')
    expect(type('X-SELF')).toBe('subject1')
    expect(type('X-NONE')).toBe('')
    expect(type('X-KEEP')).toBe('subject2')
  })
})
