import { KsefClient } from '../ksef-client'
import type { InvoiceQueryFilters } from '@shared/types'

const mockAxios = {
  post: jest.fn(),
  get: jest.fn()
}

jest.mock('axios', () => ({
  create: jest.fn(() => mockAxios)
}))

const mockGetToken = jest.fn().mockResolvedValue('mock-access-token')
jest.mock('../auth-session', () => ({
  AuthSession: jest.fn().mockImplementation(() => ({
    authenticate: jest.fn().mockResolvedValue({}),
    getValidAccessToken: mockGetToken
  }))
}))

// Real KSeF API v2 response shape:
//  { invoices: [...], hasMore: boolean }
// seller: { nip, name? }  buyer: { identifier: { type, value? }, name? }
const realApiInvoice = {
  ksefNumber: 'PL1234567890-20240101-ABC123',
  invoiceNumber: 'FV/1/2024',
  issueDate: '2023-12-29',
  invoicingDate: '2024-01-01T00:00:00Z',
  acquisitionDate: '2024-01-01T10:00:00Z',
  seller: { nip: '9876543210', name: 'Firma ABC' },
  buyer: { identifier: { type: 'Nip', value: '1234567890' }, name: 'Firma XYZ' },
  netAmount: 1000,
  grossAmount: 1230,
  currency: 'PLN',
  invoiceType: 'FA'
}

describe('KsefClient', () => {
  let client: KsefClient

  beforeEach(() => {
    jest.clearAllMocks()
    mockGetToken.mockResolvedValue('mock-access-token')
    client = new KsefClient('token', '1234567890', 'test')
  })

  describe('queryInvoiceMetadata()', () => {
    it('should send subjectType as capitalized (Subject1/Subject2) to the API', async () => {
      mockAxios.post.mockResolvedValueOnce({ data: { invoices: [], hasMore: false } })

      const filters: InvoiceQueryFilters = {
        subjectType: 'subject1',
        dateFrom: '2024-01-01T00:00:00Z',
        dateTo: '2024-01-31T23:59:59Z'
      }
      await client.queryInvoiceMetadata(filters, 0, 10)

      expect(mockAxios.post).toHaveBeenCalledWith(
        '/invoices/query/metadata',
        expect.objectContaining({ subjectType: 'Subject1' }),
        expect.anything()
      )
    })

    it('should query by PermanentStorage date (required for incremental sync)', async () => {
      mockAxios.post.mockResolvedValueOnce({ data: { invoices: [], hasMore: false } })
      await client.queryInvoiceMetadata(
        { subjectType: 'subject2', dateFrom: '2024-01-01T00:00:00Z', dateTo: '2024-01-31T23:59:59Z' },
        0,
        10
      )
      const body = mockAxios.post.mock.calls[0][1]
      expect(body.dateRange.dateType).toBe('PermanentStorage')
    })

    it('should pass through isTruncated flag', async () => {
      mockAxios.post.mockResolvedValueOnce({ data: { invoices: [], hasMore: false, isTruncated: true } })
      const res = await client.queryInvoiceMetadata(
        { subjectType: 'subject2', dateFrom: '2024-01-01T00:00:00Z', dateTo: '2024-01-31T23:59:59Z' },
        0,
        10
      )
      expect(res.isTruncated).toBe(true)
      expect(res.hasMore).toBe(false)
    })

    it('should return paged invoice metadata from real API response shape', async () => {
      mockAxios.post.mockResolvedValueOnce({
        data: { invoices: [realApiInvoice], hasMore: false }
      })

      const filters: InvoiceQueryFilters = {
        subjectType: 'subject2',
        dateFrom: '2024-01-01T00:00:00Z',
        dateTo: '2024-01-31T23:59:59Z'
      }

      const result = await client.queryInvoiceMetadata(filters, 0, 10)

      expect(result.items).toHaveLength(1)
      expect(result.items[0].ksefNumber).toBe('PL1234567890-20240101-ABC123')
      expect(result.items[0].sellerName).toBe('Firma ABC')
      expect(result.items[0].invoiceNumber).toBe('FV/1/2024')
      expect(result.items[0].issueDate).toBe('2023-12-29')
      expect(result.items[0].sellerNip).toBe('9876543210')     // seller.nip directly
      expect(result.items[0].buyerNip).toBe('1234567890')      // buyer.identifier.value
      expect(result.items[0].grossAmount).toBe(1230)
      expect(result.hasMore).toBe(false)
    })

    it('should return hasMore=true when more pages exist', async () => {
      mockAxios.post.mockResolvedValueOnce({
        data: { invoices: [realApiInvoice], hasMore: true }
      })

      const result = await client.queryInvoiceMetadata(
        { subjectType: 'subject1', dateFrom: '2024-01-01T00:00:00Z', dateTo: '2024-01-31T23:59:59Z' },
        0,
        10
      )

      expect(result.hasMore).toBe(true)
    })

    it('should return empty list when no invoices found', async () => {
      mockAxios.post.mockResolvedValueOnce({
        data: { invoices: [], hasMore: false }
      })

      const filters: InvoiceQueryFilters = {
        subjectType: 'subject2',
        dateFrom: '2024-01-01T00:00:00Z',
        dateTo: '2024-01-31T23:59:59Z'
      }

      const result = await client.queryInvoiceMetadata(filters, 0, 10)
      expect(result.items).toHaveLength(0)
      expect(result.hasMore).toBe(false)
    })

    it('should propagate error on 401 Unauthorized', async () => {
      const error = Object.assign(new Error('Unauthorized'), { response: { status: 401 } })
      mockAxios.post.mockRejectedValueOnce(error)

      await expect(
        client.queryInvoiceMetadata(
          { subjectType: 'subject2', dateFrom: '2024-01-01T00:00:00Z', dateTo: '2024-01-31T23:59:59Z' },
          0,
          10
        )
      ).rejects.toThrow('Unauthorized')
    })
  })

  describe('getInvoice()', () => {
    it('should return raw XML string', async () => {
      const xml = '<?xml version="1.0"?><Faktura><NrKSeF>PL-001</NrKSeF></Faktura>'
      mockAxios.get.mockResolvedValueOnce({ data: xml })

      const result = await client.getInvoice('PL1234567890-20240101-ABC123')
      expect(result).toBe(xml)
      expect(mockAxios.get).toHaveBeenCalledWith(
        '/invoices/ksef/PL1234567890-20240101-ABC123',
        expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer mock-access-token' }) })
      )
    })

    it('should propagate error if invoice not found (404)', async () => {
      const error = Object.assign(new Error('Not Found'), { response: { status: 404 } })
      mockAxios.get.mockRejectedValueOnce(error)
      await expect(client.getInvoice('NONEXISTENT')).rejects.toThrow('Not Found')
    })
  })
})
