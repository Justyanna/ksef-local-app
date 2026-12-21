export type KsefEnvironment = 'test' | 'prod'
export type Theme = 'system' | 'light' | 'dark'
export const THEMES: readonly Theme[] = ['system', 'light', 'dark']

export type InvoiceSubjectType = 'subject1' | 'subject2' | 'both'

export interface AppSettings {
  nip: string
  ksefToken: string // przechowywany zaszyfrowany przez safeStorage
  environment: KsefEnvironment
  pollingIntervalMinutes: number
  subjectType: InvoiceSubjectType
  lastCheckedAt: string | null // ISO 8601
  syncFromDate: string | null // YYYY-MM-DD — pobieraj faktury od tej daty
  autoCleanup: boolean // co miesiąc usuwaj opłacone faktury pobrane ponad miesiąc temu
  autoCleanupIncludeUnpaid: boolean // ...także nieopłacone
}

export interface InvoiceMetadata {
  ksefNumber: string
  invoiceNumber: string // numer faktury nadany przez sprzedawcę (P_2)
  issueDate: string // data wystawienia YYYY-MM-DD (P_1); '' gdy brak
  invoicingDate: string // ISO 8601
  acquisitionTimestamp: string // ISO 8601
  sellerName: string
  sellerNip: string
  buyerName: string
  buyerNip: string
  netAmount: number
  grossAmount: number
  currency: string
  invoiceType: string
}

export interface Invoice extends InvoiceMetadata {
  xmlContent: string
  downloadedAt: string // ISO 8601
  isRead: boolean
  isPaid: boolean // oznaczona jako opłacona (z XML przy pobraniu lub ręcznie)
  // subject1 = sprzedażowa (wystawiona), subject2 = kosztowa (otrzymana), '' = nieznany
  subjectType: 'subject1' | 'subject2' | ''
  paidAt: string | null
}

export interface InvoiceFilters {
  dateFrom?: string // YYYY-MM-DD, inclusive (issue date)
  dateTo?: string // YYYY-MM-DD, inclusive
  direction?: 'all' | 'sales' | 'purchases'
  paid?: 'all' | 'paid' | 'unpaid'
}

export interface InvoiceQueryResult {
  items: Invoice[]
  total: number // all matches, before the display limit
}

export interface PagedInvoiceMetadataResponse {
  items: InvoiceMetadata[]
  hasMore: boolean
  /** true when KSeF capped the result set (10 000 records) — narrow the date range */
  isTruncated?: boolean
  pageOffset: number
  pageSize: number
  totalCount?: number
}

export interface InvoiceQueryFilters {
  subjectType: Exclude<InvoiceSubjectType, 'both'>
  dateFrom: string // ISO 8601
  dateTo: string // ISO 8601
}

export interface AuthChallenge {
  challenge: string
  timestampMs: number // Unix ms
}

export interface AuthTokens {
  accessToken: string
  refreshToken: string
  accessTokenExpiresAt: number // Unix ms
  refreshTokenExpiresAt: number // Unix ms
}

export interface PollingStatus {
  running: boolean
  isSyncing: boolean
  lastPollAt: string | null
  lastError: string | null
}

// IPC channel names
export const IPC = {
  INVOICES_GET_ALL: 'invoices:getAll',
  INVOICES_QUERY: 'invoices:query',
  INVOICES_GET_XML: 'invoices:getXml',
  INVOICES_MARK_READ: 'invoices:markRead',
  INVOICES_NEW: 'invoices:new',
  INVOICES_SET_PAID: 'invoices:setPaid',
  INVOICES_CLEAR_ALL: 'invoices:clearAll',
  INVOICES_COUNT: 'invoices:count',
  SETTINGS_GET: 'settings:get',
  SETTINGS_SAVE: 'settings:save',
  POLLING_START: 'polling:start',
  POLLING_STOP: 'polling:stop',
  POLLING_STATUS: 'polling:status',
  POLLING_SYNC_NOW: 'polling:syncNow',
  THEME_GET: 'theme:get',
  THEME_SET: 'theme:set'
} as const
