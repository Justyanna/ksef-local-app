import { useState, useEffect, useCallback } from 'react'
import InvoiceList, { DEFAULT_FILTERS } from './pages/InvoiceList'
import InvoiceDetail from './pages/InvoiceDetail'
import Settings from './pages/Settings'
import Logo from './components/Logo'
import type { Invoice, InvoiceFilters } from '@shared/types'
import './App.css'

type Page = 'invoices' | 'settings' | 'detail'

export default function App(): JSX.Element {
  const [page, setPage] = useState<Page>('invoices')
  const [selectedKsefNumber, setSelectedKsefNumber] = useState<string | null>(null)
  const [unreadCount, setUnreadCount] = useState(0)
  // Kept here so filters survive opening an invoice and coming back
  const [listFilters, setListFilters] = useState<InvoiceFilters>(DEFAULT_FILTERS)

  const refreshUnread = useCallback(async () => {
    const all = await window.ksefAPI.invoices.getAll()
    setUnreadCount(all.filter((i) => !i.isRead).length)
  }, [])

  useEffect(() => {
    refreshUnread()

    const unsubNew = window.ksefAPI.invoices.onNew(() => {
      refreshUnread()
    })

    const unsubNav = window.ksefAPI.navigate.onInvoice((ksefNumber) => {
      setSelectedKsefNumber(ksefNumber)
      setPage('detail')
    })

    return () => {
      unsubNew()
      unsubNav()
    }
  }, [refreshUnread])

  const openInvoice = (invoice: Invoice): void => {
    setSelectedKsefNumber(invoice.ksefNumber)
    setPage('detail')
  }

  const goBack = (): void => {
    setPage('invoices')
    refreshUnread()
  }

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="logo">
          <Logo size={28} />
          <span>KSeF <span className="logo-local">Local</span></span>
        </div>
        <button
          className={`nav-item ${page === 'invoices' || page === 'detail' ? 'active' : ''}`}
          onClick={() => setPage('invoices')}
        >
          Faktury
          {unreadCount > 0 && <span className="badge">{unreadCount}</span>}
        </button>
        <button
          className={`nav-item ${page === 'settings' ? 'active' : ''}`}
          onClick={() => setPage('settings')}
        >
          Ustawienia
        </button>
      </nav>

      <main className="content">
        {page === 'invoices' && (
          <InvoiceList filters={listFilters} onFiltersChange={setListFilters} onOpenInvoice={openInvoice} />
        )}
        {page === 'detail' && selectedKsefNumber && (
          <InvoiceDetail ksefNumber={selectedKsefNumber} onBack={goBack} />
        )}
        {page === 'settings' && <Settings />}
      </main>
    </div>
  )
}
