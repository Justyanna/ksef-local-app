import { PollingService } from '../polling-service'
import type { Invoice, InvoiceMetadata, AppSettings } from '@shared/types'
import type { Database } from '../db'
import type { SettingsStore } from '../settings'

jest.useFakeTimers()

const mockQueryMetadata = jest.fn()
const mockGetInvoice = jest.fn()

jest.mock('../ksef-client', () => ({
  KsefClient: jest.fn().mockImplementation(() => ({
    queryInvoiceMetadata: mockQueryMetadata,
    getInvoice: mockGetInvoice
  }))
}))

const mockUpsertInvoice = jest.fn().mockReturnValue(true)
const mockIsDeleted = jest.fn().mockReturnValue(false)
const mockDeleteBefore = jest.fn().mockReturnValue(0)
const mockDeleteAllBefore = jest.fn().mockReturnValue(0)
const mockGetAllInvoices = jest.fn()
const mockDb = {
  upsertInvoice: mockUpsertInvoice,
  isDeleted: mockIsDeleted,
  deletePaidDownloadedBefore: mockDeleteBefore,
  deleteDownloadedBefore: mockDeleteAllBefore,
  getAllInvoices: mockGetAllInvoices,
  close: jest.fn(),
  init: jest.fn(),
  getInvoiceXml: jest.fn(),
  markAsRead: jest.fn(),
  countUnread: jest.fn()
} as unknown as Database

const mockSaveLastChecked = jest.fn()
const mockGetLastCleanup = jest.fn().mockReturnValue(null)
const mockSaveLastCleanup = jest.fn()
const mockGetSettings = jest.fn()
const mockSettingsStore = {
  getSettings: mockGetSettings,
  saveLastCheckedAt: mockSaveLastChecked,
  getLastCleanupAt: mockGetLastCleanup,
  saveLastCleanupAt: mockSaveLastCleanup
} as unknown as SettingsStore

const mockOnNewInvoice = jest.fn()

function makeMetadata(ksefNumber: string): InvoiceMetadata {
  return {
    ksefNumber,
    invoicingDate: '2024-01-15T00:00:00Z',
    acquisitionTimestamp: '2024-01-15T10:00:00Z',
    sellerName: 'Sprzedawca Sp. z o.o.',
    sellerNip: '9876543210',
    buyerName: 'Nabywca',
    buyerNip: '1234567890',
    netAmount: 100,
    grossAmount: 123,
    currency: 'PLN',
    invoiceType: 'FA',
    invoiceNumber: '',
    issueDate: ''
  }
}

const defaultSettings: AppSettings = {
  nip: '1234567890',
  ksefToken: 'test-token',
  environment: 'test',
  pollingIntervalMinutes: 5,
  subjectType: 'subject2',
  // recent → one query window (long ranges are split into 90-day windows)
  lastCheckedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
  syncFromDate: null,
  autoCleanup: false,
  autoCleanupIncludeUnpaid: false
}

describe('PollingService', () => {
  let service: PollingService

  beforeEach(() => {
    jest.clearAllMocks()
    mockGetSettings.mockReturnValue(defaultSettings)
    mockUpsertInvoice.mockReturnValue(true)
    mockIsDeleted.mockReturnValue(false)
    mockGetLastCleanup.mockReturnValue(null)
    service = new PollingService(mockOnNewInvoice, mockDb, mockSettingsStore)
  })

  afterEach(() => {
    service.stop()
  })

  describe('poll()', () => {
    it('should download, save new invoices and notify callback', async () => {
      const xml = '<Faktura>test</Faktura>'
      mockQueryMetadata.mockResolvedValueOnce({
        items: [makeMetadata('PL-001')],
        hasMore: false,
        pageOffset: 0,
        pageSize: 50,
        totalCount: 1
      })
      mockGetInvoice.mockResolvedValueOnce(xml)

      await service.pollOnce(defaultSettings)

      expect(mockUpsertInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ ksefNumber: 'PL-001', xmlContent: xml })
      )
      expect(mockOnNewInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ ksefNumber: 'PL-001' })
      )
    })

    it('should NOT call onNewInvoice for duplicate invoices (upsert returns false)', async () => {
      mockUpsertInvoice.mockReturnValue(false) // duplicate
      mockQueryMetadata.mockResolvedValueOnce({
        items: [makeMetadata('PL-DUP')],
        hasMore: false,
        pageOffset: 0,
        pageSize: 50,
        totalCount: 1
      })
      mockGetInvoice.mockResolvedValueOnce('<xml/>')

      await service.pollOnce(defaultSettings)

      expect(mockUpsertInvoice).toHaveBeenCalled()
      expect(mockOnNewInvoice).not.toHaveBeenCalled()
    })

    it('should paginate using hasMore flag and treat pageOffset as a page index', async () => {
      // First page: 50 items, hasMore=true → fetch next
      mockQueryMetadata.mockResolvedValueOnce({
        items: Array.from({ length: 50 }, (_, i) => makeMetadata(`PL-${i.toString().padStart(3, '0')}`)),
        hasMore: true,
        pageOffset: 0,
        pageSize: 50,
        totalCount: 75
      })
      // Second page: 25 items, hasMore=false → stop
      mockQueryMetadata.mockResolvedValueOnce({
        items: Array.from({ length: 25 }, (_, i) =>
          makeMetadata(`PL-${(50 + i).toString().padStart(3, '0')}`)
        ),
        hasMore: false,
        pageOffset: 1,
        pageSize: 50,
        totalCount: 75
      })
      mockGetInvoice.mockResolvedValue('<xml/>')

      await service.pollOnce(defaultSettings)

      expect(mockQueryMetadata).toHaveBeenCalledTimes(2)
      // KSeF 2.0 pageOffset is a page index: second call uses pageOffset=1
      expect(mockQueryMetadata).toHaveBeenNthCalledWith(1, expect.anything(), 0, 50)
      expect(mockQueryMetadata).toHaveBeenNthCalledWith(2, expect.anything(), 1, 50)
      expect(mockUpsertInvoice).toHaveBeenCalledTimes(75)
    })

    it('should stop immediately when hasMore=false (no infinite loop)', async () => {
      mockQueryMetadata.mockResolvedValueOnce({
        items: [],
        hasMore: false,
        pageOffset: 0,
        pageSize: 50,
        totalCount: 0
      })

      await service.pollOnce(defaultSettings)

      expect(mockQueryMetadata).toHaveBeenCalledTimes(1)
      expect(mockOnNewInvoice).not.toHaveBeenCalled()
    })

    it('should not call onNewInvoice when no new invoices', async () => {
      mockQueryMetadata.mockResolvedValueOnce({
        items: [],
        hasMore: false,
        pageOffset: 0,
        pageSize: 50,
        totalCount: 0
      })

      await service.pollOnce(defaultSettings)

      expect(mockOnNewInvoice).not.toHaveBeenCalled()
      expect(mockUpsertInvoice).not.toHaveBeenCalled()
    })

    it('should update lastCheckedAt after successful poll', async () => {
      mockQueryMetadata.mockResolvedValueOnce({
        items: [],
        hasMore: false,
        pageOffset: 0,
        pageSize: 50,
        totalCount: 0
      })

      await service.pollOnce(defaultSettings)

      expect(mockSaveLastChecked).toHaveBeenCalledWith(
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
      )
    })

    it('should NOT advance lastCheckedAt when an invoice download fails, and report it', async () => {
      mockQueryMetadata.mockResolvedValueOnce({
        items: [makeMetadata('PL-OK'), makeMetadata('PL-FAIL')],
        hasMore: false, pageOffset: 0, pageSize: 50
      })
      mockGetInvoice.mockResolvedValueOnce('<xml/>').mockRejectedValueOnce(new Error('HTTP 500'))

      await service.pollOnce(defaultSettings)

      expect(mockSaveLastChecked).not.toHaveBeenCalled()
      expect(service.getStatus().lastError).toMatch(/PL-FAIL/)
      expect(mockUpsertInvoice).toHaveBeenCalledTimes(1)
    })

    it('should advance lastCheckedAt anyway after 3 consecutive failing cycles (no permanent block)', async () => {
      for (let i = 0; i < 3; i++) {
        mockQueryMetadata.mockResolvedValueOnce({
          items: [makeMetadata('PL-BROKEN')], hasMore: false, pageOffset: 0, pageSize: 50
        })
        mockGetInvoice.mockRejectedValueOnce(new Error('HTTP 404'))
        await service.pollOnce(defaultSettings)
      }
      expect(mockSaveLastChecked).toHaveBeenCalledTimes(1)
      expect(service.getStatus().lastError).toMatch(/PL-BROKEN/)
    })

    it('should surface query errors in lastError', async () => {
      mockQueryMetadata.mockRejectedValueOnce(new Error('Request failed with status code 401'))
      await service.pollOnce(defaultSettings)
      expect(service.getStatus().lastError).toMatch(/401/)
      expect(mockSaveLastChecked).not.toHaveBeenCalled()
    })

    it('should warn when results are truncated', async () => {
      mockQueryMetadata.mockResolvedValueOnce({
        items: [], hasMore: false, isTruncated: true, pageOffset: 0, pageSize: 50
      })
      await service.pollOnce(defaultSettings)
      expect(service.getStatus().lastError).toMatch(/10 ?000|obcięt|limit/i)
    })

    it('should fill invoiceNumber from XML P_2 when metadata has none', async () => {
      mockQueryMetadata.mockResolvedValueOnce({
        items: [makeMetadata('PL-NONR')], hasMore: false, pageOffset: 0, pageSize: 50
      })
      mockGetInvoice.mockResolvedValueOnce('<Faktura><Fa><P_2>FV/XML/9</P_2></Fa></Faktura>')
      await service.pollOnce(defaultSettings)
      expect(mockUpsertInvoice).toHaveBeenCalledWith(expect.objectContaining({ invoiceNumber: 'FV/XML/9' }))
    })

    it('should start from syncFromDate and split long ranges into <=90-day windows', async () => {
      const from = new Date(Date.now() - 200 * 86400000).toISOString().slice(0, 10)
      mockQueryMetadata.mockResolvedValue({ items: [], hasMore: false, pageOffset: 0, pageSize: 50 })
      await service.pollOnce({ ...defaultSettings, lastCheckedAt: null, syncFromDate: from })

      const windows = mockQueryMetadata.mock.calls.map((c) => c[0])
      expect(windows.length).toBeGreaterThanOrEqual(3)
      expect(new Date(windows[0].dateFrom).getTime()).toBe(new Date(`${from}T00:00:00`).getTime())
      for (let i = 0; i < windows.length; i++) {
        const span = new Date(windows[i].dateTo).getTime() - new Date(windows[i].dateFrom).getTime()
        expect(span).toBeLessThanOrEqual(90 * 86400000)
        if (i > 0) expect(windows[i].dateFrom).toBe(windows[i - 1].dateTo)
      }
      mockQueryMetadata.mockReset()
    })

    it('should save progress after each successful window and stop at a failing one', async () => {
      const from = new Date(Date.now() - 200 * 86400000).toISOString().slice(0, 10)
      mockQueryMetadata
        .mockResolvedValueOnce({ items: [], hasMore: false, pageOffset: 0, pageSize: 50 })
        .mockResolvedValueOnce({ items: [makeMetadata('PL-X')], hasMore: false, pageOffset: 0, pageSize: 50 })
      mockGetInvoice.mockRejectedValueOnce(new Error('HTTP 500'))

      await service.pollOnce({ ...defaultSettings, lastCheckedAt: null, syncFromDate: from })

      expect(mockQueryMetadata).toHaveBeenCalledTimes(2)
      expect(mockSaveLastChecked).toHaveBeenCalledTimes(1)
      const firstWindowEnd = mockQueryMetadata.mock.calls[0][0].dateTo
      expect(mockSaveLastChecked).toHaveBeenCalledWith(firstWindowEnd)
      expect(service.getStatus().lastError).toMatch(/PL-X/)
    })

    it('should not download invoices the user deleted', async () => {
      mockIsDeleted.mockReturnValue(true)
      mockQueryMetadata.mockResolvedValueOnce({
        items: [makeMetadata('PL-GONE')], hasMore: false, pageOffset: 0, pageSize: 50
      })
      await service.pollOnce(defaultSettings)
      expect(mockGetInvoice).not.toHaveBeenCalled()
      expect(mockUpsertInvoice).not.toHaveBeenCalled()
    })

    it('should set isPaid from the XML (Zaplacono=1) on new invoices', async () => {
      mockQueryMetadata.mockResolvedValueOnce({
        items: [makeMetadata('PL-PAIDXML')], hasMore: false, pageOffset: 0, pageSize: 50
      })
      mockGetInvoice.mockResolvedValueOnce(
        '<Faktura><Fa><P_2>A</P_2><Platnosc><Zaplacono>1</Zaplacono><DataZaplaty>2026-12-01</DataZaplaty></Platnosc></Fa></Faktura>'
      )
      await service.pollOnce(defaultSettings)
      expect(mockUpsertInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ isPaid: true, paidAt: '2026-12-01' })
      )
    })

    it('should run monthly auto cleanup of PAID invoices downloaded over a month ago', async () => {
      mockQueryMetadata.mockResolvedValueOnce({ items: [], hasMore: false, pageOffset: 0, pageSize: 50 })
      mockDeleteBefore.mockReturnValueOnce(3)
      await service.pollOnce({ ...defaultSettings, autoCleanup: true })
      expect(mockDeleteBefore).toHaveBeenCalledTimes(1)
      expect(mockDeleteAllBefore).not.toHaveBeenCalled()
      const cutoff = new Date(mockDeleteBefore.mock.calls[0][0])
      const expected = new Date()
      expected.setMonth(expected.getMonth() - 1)
      expect(Math.abs(cutoff.getTime() - expected.getTime())).toBeLessThan(60000)
      expect(mockSaveLastCleanup).toHaveBeenCalled()
    })

    it('should also delete unpaid invoices when autoCleanupIncludeUnpaid is on', async () => {
      mockQueryMetadata.mockResolvedValueOnce({ items: [], hasMore: false, pageOffset: 0, pageSize: 50 })
      await service.pollOnce({ ...defaultSettings, autoCleanup: true, autoCleanupIncludeUnpaid: true })
      expect(mockDeleteAllBefore).toHaveBeenCalledTimes(1)
      expect(mockDeleteBefore).not.toHaveBeenCalled()
    })

    it('should not auto clean again within 30 days', async () => {
      mockGetLastCleanup.mockReturnValue(new Date(Date.now() - 5 * 86400000).toISOString())
      mockQueryMetadata.mockResolvedValueOnce({ items: [], hasMore: false, pageOffset: 0, pageSize: 50 })
      await service.pollOnce({ ...defaultSettings, autoCleanup: true })
      expect(mockDeleteBefore).not.toHaveBeenCalled()
    })

    it('should record which query found the invoice and its issue date', async () => {
      mockQueryMetadata.mockResolvedValueOnce({
        items: [makeMetadata('PL-SALE')], hasMore: false, pageOffset: 0, pageSize: 50
      })
      mockGetInvoice.mockResolvedValueOnce('<Faktura><Fa><P_1>2026-12-03</P_1><P_2>S/1</P_2></Fa></Faktura>')
      await service.pollOnce({ ...defaultSettings, subjectType: 'subject1' })
      expect(mockUpsertInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ subjectType: 'subject1', issueDate: '2026-12-03' })
      )
    })

    it('should query sales before purchases so self-invoices count as sales', async () => {
      mockQueryMetadata.mockResolvedValue({ items: [], hasMore: false, pageOffset: 0, pageSize: 50 })
      await service.pollOnce({ ...defaultSettings, subjectType: 'both' })
      expect(mockQueryMetadata.mock.calls.map((c) => c[0].subjectType)).toEqual(['subject1', 'subject2'])
      mockQueryMetadata.mockReset()
    })

    it('should fall back to the Polish date of invoicingDate when there is no issue date', async () => {
      mockQueryMetadata.mockResolvedValueOnce({
        items: [{ ...makeMetadata('PL-TZ'), invoicingDate: '2026-12-31T23:30:00Z' }],
        hasMore: false, pageOffset: 0, pageSize: 50
      })
      mockGetInvoice.mockResolvedValueOnce('<Faktura><Fa></Fa></Faktura>')
      await service.pollOnce(defaultSettings)
      expect(mockUpsertInvoice).toHaveBeenCalledWith(expect.objectContaining({ issueDate: '2027-01-01' }))
    })

    it('should not block on API error (logs and continues)', async () => {
      mockQueryMetadata.mockRejectedValueOnce(new Error('Network error'))

      await expect(service.pollOnce(defaultSettings)).resolves.not.toThrow()
    })
  })

  describe('start() / stop()', () => {
    it('should not run concurrently if previous poll is still running', async () => {
      let resolvePoll!: () => void
      const slowPoll = new Promise<void>((resolve) => {
        resolvePoll = resolve
      })

      mockQueryMetadata.mockReturnValueOnce(
        slowPoll.then(() => ({
          items: [],
          hasMore: false,
          pageOffset: 0,
          pageSize: 50,
          totalCount: 0
        }))
      )

      service.start()
      jest.advanceTimersByTime(5 * 60 * 1000)

      expect(mockQueryMetadata).toHaveBeenCalledTimes(1)

      resolvePoll()
    })
  })
})
