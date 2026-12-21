import axios, { AxiosInstance } from 'axios'
import { AuthSession } from './auth-session'
import type {
  InvoiceMetadata,
  InvoiceQueryFilters,
  KsefEnvironment,
  PagedInvoiceMetadataResponse
} from '@shared/types'

const BASE_URLS: Record<KsefEnvironment, string> = {
  test: 'https://api-test.ksef.mf.gov.pl/api/v2',
  prod: 'https://api.ksef.mf.gov.pl/api/v2'
}

// KSeF API v2 uses capitalized enum values
const SUBJECT_TYPE_MAP: Record<string, string> = {
  subject1: 'Subject1',
  subject2: 'Subject2'
}

export class KsefClient {
  private http: AxiosInstance
  private session: AuthSession

  constructor(ksefToken: string, nip: string, environment: KsefEnvironment) {
    this.http = axios.create({ baseURL: BASE_URLS[environment] })
    this.session = new AuthSession(ksefToken, nip, environment)
  }

  async queryInvoiceMetadata(
    filters: InvoiceQueryFilters,
    pageOffset: number,
    pageSize: number
  ): Promise<PagedInvoiceMetadataResponse> {
    const token = await this.session.getValidAccessToken()
    // KSeF API v2 expects capitalized subjectType: 'Subject1' not 'subject1'
    const apiSubjectType = SUBJECT_TYPE_MAP[filters.subjectType] ?? filters.subjectType
    const requestBody = {
      subjectType: apiSubjectType,
      // PermanentStorage is the only date type reliable for incremental sync (KSeF docs)
      dateRange: { from: filters.dateFrom, to: filters.dateTo, dateType: 'PermanentStorage' }
    }
    console.log('[KsefClient] query request:', JSON.stringify(requestBody), `pageOffset=${pageOffset}`)
    const res = await this.http.post('/invoices/query/metadata', requestBody, {
      params: { pageOffset, pageSize },
      headers: { Authorization: `Bearer ${token}` }
    })
    console.log('[KsefClient] query raw response:', JSON.stringify(res.data).slice(0, 500))
    return this.mapMetadataResponse(res.data)
  }

  async getInvoice(ksefNumber: string): Promise<string> {
    const token = await this.session.getValidAccessToken()
    const res = await this.http.get<string>(`/invoices/ksef/${ksefNumber}`, {
      headers: { Authorization: `Bearer ${token}` },
      responseType: 'text'
    })
    return res.data
  }

  private mapMetadataResponse(raw: RawPagedResponse): PagedInvoiceMetadataResponse {
    return {
      // KSeF API v2 returns 'invoices' array (not 'items')
      items: (raw.invoices ?? raw.items ?? []).map((r) => this.mapInvoiceMetadata(r)),
      hasMore: raw.hasMore ?? false,
      isTruncated: raw.isTruncated ?? false,
      pageOffset: raw.pageOffset ?? 0,
      pageSize: raw.pageSize ?? 0,
      totalCount: raw.totalCount ?? 0
    }
  }

  private mapInvoiceMetadata(raw: RawInvoiceMetadata): InvoiceMetadata {
    return {
      ksefNumber: raw.ksefNumber ?? raw.ksefReferenceNumber ?? '',
      invoiceNumber: raw.invoiceNumber ?? '',
      issueDate: raw.issueDate ?? '',
      invoicingDate: raw.invoicingDate ?? raw.issuingDate ?? raw.issueDate ?? '',
      acquisitionTimestamp: raw.acquisitionDate ?? raw.acquisitionTimestamp ?? raw.receptionDate ?? '',
      // Seller: KSeF v2 returns { nip, name? } directly
      sellerName: raw.seller?.name ?? raw.sellerName ?? '',
      sellerNip: raw.seller?.nip ?? raw.sellerNip ?? '',
      // Buyer: KSeF v2 returns { identifier: { type, value? }, name? }
      buyerName: raw.buyer?.name ?? raw.buyerName ?? '',
      buyerNip: raw.buyer?.identifier?.value ?? raw.buyerNip ?? '',
      netAmount: raw.netAmount ?? raw.net ?? 0,
      grossAmount: raw.grossAmount ?? raw.gross ?? 0,
      currency: raw.currency ?? 'PLN',
      invoiceType: raw.invoiceType ?? 'FA'
    }
  }
}

// Raw API response shapes — KSeF v2 primary fields + legacy fallbacks
interface RawInvoiceMetadata {
  // Primary KSeF v2 fields
  ksefNumber?: string
  invoiceNumber?: string
  invoicingDate?: string
  acquisitionDate?: string
  issueDate?: string
  seller?: { nip?: string; name?: string }
  buyer?: { identifier?: { type?: string; value?: string }; name?: string }
  netAmount?: number
  grossAmount?: number
  currency?: string
  invoiceType?: string
  // Legacy/fallback field names kept for resilience
  ksefReferenceNumber?: string
  issuingDate?: string
  acquisitionTimestamp?: string
  receptionDate?: string
  sellerName?: string
  sellerNip?: string
  buyerName?: string
  buyerNip?: string
  net?: number
  gross?: number
}

interface RawPagedResponse {
  invoices?: RawInvoiceMetadata[]  // KSeF API v2 field name
  items?: RawInvoiceMetadata[]     // legacy fallback
  hasMore?: boolean
  isTruncated?: boolean
  pageOffset?: number
  pageSize?: number
  totalCount?: number
}
