import { useState, useEffect, useCallback } from 'react'
import type { Invoice, InvoiceFilters } from '@shared/types'

export const DEFAULT_FILTERS: InvoiceFilters = { dateFrom: '', dateTo: '', direction: 'all', paid: 'all' }

interface Props {
  filters: InvoiceFilters
  onFiltersChange: (filters: InvoiceFilters) => void
  onOpenInvoice: (invoice: Invoice) => void
}

export default function InvoiceList({ filters, onFiltersChange, onOpenInvoice }: Props): JSX.Element {
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [total, setTotal] = useState(0)
  const [loaded, setLoaded] = useState(false)

  const loadInvoices = useCallback(async () => {
    try {
      const result = await window.ksefAPI.invoices.query(filters)
      setInvoices(result.items)
      setTotal(result.total)
    } finally {
      setLoaded(true)
    }
  }, [filters])

  useEffect(() => {
    loadInvoices()
    // New invoices, cleanup and paid changes re-run the query with the current filters
    const unsub = window.ksefAPI.invoices.onNew(() => loadInvoices())
    return unsub
  }, [loadInvoices])

  const set = (patch: Partial<InvoiceFilters>): void => onFiltersChange({ ...filters, ...patch })
  const active =
    Boolean(filters.dateFrom) || Boolean(filters.dateTo) || filters.direction !== 'all' || filters.paid !== 'all'
  const swapped = Boolean(filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo)

  if (!loaded) {
    return (
      <div className="empty-state">
        <span>Ładowanie faktur…</span>
      </div>
    )
  }

  if (total === 0 && !active) {
    return (
      <div>
        <div className="page-header">
          <h1>Faktury</h1>
        </div>
        <div className="empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
          </svg>
          <span>Brak faktur. Skonfiguruj połączenie w Ustawienia.</span>
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="page-header">
        <h1>Faktury</h1>
        <span className="list-count">
          {total > invoices.length ? `Pokazano ${invoices.length} z ${total}` : `${total} faktur`}
        </span>
      </div>

      <div className="filter-bar" role="search" aria-label="Filtry faktur">
        <label className="filter-field">
          <span>Data wystawienia od</span>
          <input type="date" value={filters.dateFrom ?? ''} onChange={(e) => set({ dateFrom: e.target.value })} />
        </label>
        <label className="filter-field">
          <span>do</span>
          <input type="date" value={filters.dateTo ?? ''} onChange={(e) => set({ dateTo: e.target.value })} />
        </label>
        <label className="filter-field">
          <span>Rodzaj</span>
          <select
            value={filters.direction ?? 'all'}
            onChange={(e) => set({ direction: e.target.value as InvoiceFilters['direction'] })}
          >
            <option value="all">Wszystkie</option>
            <option value="purchases">Kosztowe (otrzymane)</option>
            <option value="sales">Sprzedażowe (wystawione)</option>
          </select>
        </label>
        <label className="filter-field">
          <span>Status</span>
          <select value={filters.paid ?? 'all'} onChange={(e) => set({ paid: e.target.value as InvoiceFilters['paid'] })}>
            <option value="all">Wszystkie</option>
            <option value="unpaid">Do zapłaty</option>
            <option value="paid">Opłacone</option>
          </select>
        </label>
        {active && (
          <button className="btn btn-secondary btn-small filter-clear" onClick={() => onFiltersChange(DEFAULT_FILTERS)}>
            Wyczyść filtry
          </button>
        )}
      </div>
      {swapped && <p className="filter-note">Data „od” jest późniejsza niż „do” — pokazuję faktury z zakresu między tymi datami.</p>}

      {invoices.length === 0 ? (
        <div className="empty-state">
          <span>Brak faktur pasujących do filtrów.</span>
          <button className="btn btn-secondary btn-small" onClick={() => onFiltersChange(DEFAULT_FILTERS)}>
            Wyczyść filtry
          </button>
        </div>
      ) : (
        <table className="invoice-table">
          <thead>
            <tr>
              <th>Nr faktury</th>
              <th>Data wystawienia</th>
              <th>Rodzaj</th>
              <th>Sprzedawca</th>
              <th>Nabywca</th>
              <th>Kwota brutto</th>
              <th>Waluta</th>
              <th>Status</th>
              <th>Numer KSeF</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => (
              <tr key={inv.ksefNumber} className={inv.isRead ? '' : 'unread'} onClick={() => onOpenInvoice(inv)}>
                <td>{inv.invoiceNumber || '—'}</td>
                <td>{formatDate(inv.issueDate || inv.invoicingDate)}</td>
                <td>
                  {inv.subjectType === 'subject1' && <span className="type-pill sale">Sprzedaż</span>}
                  {inv.subjectType === 'subject2' && <span className="type-pill purchase">Koszt</span>}
                  {inv.subjectType === '' && <span className="type-pill unknown">—</span>}
                </td>
                <td>{inv.sellerName || inv.sellerNip || '—'}</td>
                <td>{inv.buyerName || inv.buyerNip || '—'}</td>
                <td style={{ textAlign: 'right' }}>{formatAmount(inv.grossAmount)}</td>
                <td>{inv.currency}</td>
                <td>
                  <span className={`status-pill ${inv.isPaid ? 'paid' : 'unpaid'}`}>
                    {inv.isPaid ? 'Opłacona' : 'Do zapłaty'}
                  </span>
                </td>
                <td style={{ fontFamily: 'monospace', fontSize: '12px', color: 'var(--muted)' }}>{inv.ksefNumber}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function formatDate(value: string): string {
  if (!value) return '—'
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('pl-PL')
}

function formatAmount(amount: number): string {
  try {
    return new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)
  } catch {
    return String(amount)
  }
}
