import { useState, useEffect, useMemo } from 'react'
import type { Invoice } from '@shared/types'
import { parseInvoiceXml } from '@shared/invoice-xml'
import type { InvoiceParty, ParsedInvoice } from '@shared/invoice-xml'
import PayDialog from '../components/PayDialog'

interface Props {
  ksefNumber: string
  onBack: () => void
}

const KIND_LABELS: Record<string, string> = {
  VAT: 'Faktura VAT',
  KOR: 'Faktura korygująca',
  ZAL: 'Faktura zaliczkowa',
  ROZ: 'Faktura rozliczeniowa',
  UPR: 'Faktura uproszczona',
  KOR_ZAL: 'Korekta faktury zaliczkowej',
  KOR_ROZ: 'Korekta faktury rozliczeniowej'
}

export default function InvoiceDetail({ ksefNumber, onBack }: Props): JSX.Element {
  const [invoice, setInvoice] = useState<Invoice | null>(null)
  const [xml, setXml] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [payOpen, setPayOpen] = useState(false)

  useEffect(() => {
    setLoading(true)
    Promise.all([
      window.ksefAPI.invoices.getAll().then((all) => all.find((i) => i.ksefNumber === ksefNumber) ?? null),
      window.ksefAPI.invoices.getXml(ksefNumber)
    ]).then(([inv, rawXml]) => {
      setInvoice(inv)
      setXml(rawXml)
      if (inv && !inv.isRead) {
        window.ksefAPI.invoices.markRead(ksefNumber)
      }
    }).finally(() => setLoading(false))
  }, [ksefNumber])

  const parsed = useMemo(() => parseInvoiceXml(xml), [xml])

  if (loading) {
    return <div className="empty-state"><span>Ładowanie…</span></div>
  }

  if (!invoice) {
    return (
      <div>
        <div className="page-header">
          <button className="btn btn-secondary" onClick={onBack}>← Wstecz</button>
          <h1>Faktura nie znaleziona</h1>
        </div>
      </div>
    )
  }

  const currency = parsed?.currency || invoice.currency
  const number = invoice.invoiceNumber || parsed?.invoiceNumber || ''
  const kind = parsed?.kind || invoice.invoiceType

  return (
    <div className="invoice-detail">
      <div className="page-header">
        <button className="btn btn-secondary" onClick={onBack}>← Wstecz</button>
        <div>
          <h1>{number ? `Faktura nr ${number}` : 'Faktura'}</h1>
          <div className="invoice-subtitle">{KIND_LABELS[kind] ?? kind}</div>
        </div>
        <div className="header-actions">
          <button
            className={`btn ${invoice.isPaid ? 'btn-paid' : 'btn-secondary'}`}
            onClick={async () => {
              const paid = !invoice.isPaid
              await window.ksefAPI.invoices.setPaid(invoice.ksefNumber, paid)
              setInvoice({ ...invoice, isPaid: paid, paidAt: paid ? new Date().toISOString().slice(0, 10) : null })
            }}
            title={invoice.isPaid ? 'Kliknij, aby cofnąć' : 'Oznacz fakturę jako opłaconą'}
          >
            {invoice.isPaid ? '✓ Opłacona' : 'Oznacz jako opłaconą'}
          </button>
          <button className="btn btn-primary" onClick={() => setPayOpen(true)}>
            Zapłać
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => downloadXml(xml, ksefNumber)}
            disabled={!xml}
          >
            Pobierz XML
          </button>
        </div>
      </div>

      {payOpen && <PayDialog invoice={invoice} parsed={parsed} onClose={() => setPayOpen(false)} />}

      {parsed && parsed.correctedInvoiceNumbers.length > 0 && (
        <div className="alert alert-info">
          Korekta faktury nr {parsed.correctedInvoiceNumbers.join(', ')}
        </div>
      )}

      <div className="invoice-meta-grid">
        <MetaItem label="Numer faktury" value={number || '—'} />
        <MetaItem label="Numer KSeF" value={invoice.ksefNumber} mono />
        <MetaItem label="Data wystawienia" value={formatDay(parsed?.issueDate || invoice.invoicingDate)} />
        <MetaItem label="Data sprzedaży" value={formatDay(parsed?.saleDate || '') || '—'} />
        <MetaItem label="Przyjęto w KSeF" value={formatDateTime(invoice.acquisitionTimestamp)} />
        <MetaItem label="Pobrano" value={formatDateTime(invoice.downloadedAt)} />
        <MetaItem
          label="Status płatności"
          value={invoice.isPaid ? `Opłacona${invoice.paidAt ? ` (${formatDay(invoice.paidAt)})` : ''}` : 'Do zapłaty'}
        />
      </div>

      <div className="party-grid">
        <PartyCard
          title="Sprzedawca"
          party={parsed?.seller}
          fallbackName={invoice.sellerName}
          fallbackNip={invoice.sellerNip}
        />
        <PartyCard
          title="Nabywca"
          party={parsed?.buyer}
          fallbackName={invoice.buyerName}
          fallbackNip={invoice.buyerNip}
        />
      </div>

      {parsed && parsed.lines.length > 0 && <LinesTable parsed={parsed} currency={currency} />}

      <Totals invoice={invoice} parsed={parsed} currency={currency} />

      {parsed && hasPayment(parsed) && (
        <div className="card">
          <h2 className="card-title">Płatność</h2>
          <div className="invoice-meta-grid flat">
            {parsed.payment.method && <MetaItem label="Forma płatności" value={parsed.payment.method} />}
            {parsed.payment.dueDates.length > 0 && (
              <MetaItem label="Termin płatności" value={parsed.payment.dueDates.map(formatDay).join(', ')} />
            )}
            {parsed.payment.bankAccounts.length > 0 && (
              <MetaItem
                label="Rachunek bankowy"
                value={parsed.payment.bankAccounts.map(formatAccount).join(', ')}
                mono
              />
            )}
            {parsed.payment.paid && (
              <MetaItem
                label="Zapłacono"
                value={parsed.payment.paidDate ? formatDay(parsed.payment.paidDate) : 'Tak'}
              />
            )}
          </div>
        </div>
      )}

      {xml ? (
        <details className="xml-details">
          <summary>Treść faktury (XML)</summary>
          <div className="xml-viewer">
            <pre>{formatXml(xml)}</pre>
          </div>
        </details>
      ) : (
        <div className="empty-state"><span>Brak treści XML</span></div>
      )}
    </div>
  )
}

function PartyCard({
  title,
  party,
  fallbackName,
  fallbackNip
}: {
  title: string
  party?: InvoiceParty
  fallbackName: string
  fallbackNip: string
}): JSX.Element {
  const name = party?.name || fallbackName || '—'
  const taxId = party?.taxId || (fallbackNip ? `NIP ${fallbackNip}` : '')
  return (
    <div className="card party-card">
      <h2 className="card-title">{title}</h2>
      <div className="party-name">{name}</div>
      {taxId && <div className="party-line">{taxId}</div>}
      {party?.addressLines.map((line, i) => (
        <div className="party-line" key={i}>{line}</div>
      ))}
    </div>
  )
}

function LinesTable({ parsed, currency }: { parsed: ParsedInvoice; currency: string }): JSX.Element {
  const showGross = parsed.lines.some((l) => !l.netValue && l.grossValue)
  return (
    <div className="card">
      <h2 className="card-title">Pozycje</h2>
      <table className="invoice-table lines-table">
        <thead>
          <tr>
            <th>Lp.</th>
            <th>Nazwa</th>
            <th className="num">Ilość</th>
            <th>J.m.</th>
            <th className="num">{showGross ? 'Cena brutto' : 'Cena netto'}</th>
            <th className="num">{showGross ? 'Wartość brutto' : 'Wartość netto'}</th>
            <th className="num">VAT</th>
          </tr>
        </thead>
        <tbody>
          {parsed.lines.map((l, i) => (
            <tr key={i} className={l.beforeCorrection ? 'before-correction' : ''}>
              <td>{l.no || i + 1}</td>
              <td>
                {l.name || '—'}
                {l.beforeCorrection && <span className="tag">przed korektą</span>}
              </td>
              <td className="num">{l.quantity}</td>
              <td>{l.unit}</td>
              <td className="num">{formatAmountStr(showGross ? l.unitGrossPrice : l.unitNetPrice, currency)}</td>
              <td className="num">{formatAmountStr(showGross ? l.grossValue : l.netValue, currency)}</td>
              <td className="num">{formatRate(l.vatRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Totals({
  invoice,
  parsed,
  currency
}: {
  invoice: Invoice
  parsed: ParsedInvoice | null
  currency: string
}): JSX.Element {
  // Prefer KSeF metadata amounts; fall back to sums from the XML
  const net = invoice.netAmount || parsed?.totals.net || 0
  const gross = invoice.grossAmount || parsed?.totals.gross || 0
  const vat = parsed?.totals.vat ?? Math.round((gross - net) * 100) / 100
  return (
    <div className="card totals">
      <div><label>Netto</label><span>{formatAmount(net, currency)}</span></div>
      <div><label>VAT</label><span>{formatAmount(vat, currency)}</span></div>
      <div className="total-gross"><label>Do zapłaty (brutto)</label><span>{formatAmount(gross, currency)}</span></div>
    </div>
  )
}

function MetaItem({ label, value, mono }: { label: string; value: string; mono?: boolean }): JSX.Element {
  return (
    <div className="meta-item">
      <label>{label}</label>
      <span className={mono ? 'mono' : undefined}>{value}</span>
    </div>
  )
}

function hasPayment(p: ParsedInvoice): boolean {
  const pay = p.payment
  return Boolean(pay.method || pay.dueDates.length || pay.bankAccounts.length || pay.paid)
}

function formatDay(value: string): string {
  if (!value) return ''
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('pl-PL')
}

function formatDateTime(value: string): string {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString('pl-PL')
}

function formatAmount(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('pl-PL', { style: 'currency', currency: currency || 'PLN' }).format(amount)
  } catch {
    return amount.toFixed(2)
  }
}

function formatAmountStr(value: string, currency: string): string {
  if (!value) return ''
  const n = Number(value.replace(',', '.'))
  return Number.isFinite(n) ? formatAmount(n, currency) : value
}

function formatRate(rate: string): string {
  if (!rate) return ''
  return /^\d+(\.\d+)?$/.test(rate) ? `${rate}%` : rate // e.g. "zw", "np", "oo"
}

function formatAccount(nr: string): string {
  // 26-digit Polish account: 2 + groups of 4
  return /^\d{26}$/.test(nr) ? nr.replace(/^(\d{2})(\d{4})(\d{4})(\d{4})(\d{4})(\d{4})(\d{4})$/, '$1 $2 $3 $4 $5 $6 $7') : nr
}

function formatXml(xml: string): string {
  // Simple indent-based formatting
  let formatted = ''
  let indent = 0
  const tab = '  '
  xml.replace(/>\s*</g, '>\n<').split('\n').forEach((node) => {
    if (node.match(/^<\/\w/)) indent--
    formatted += tab.repeat(Math.max(0, indent)) + node.trim() + '\n'
    if (node.match(/^<\w[^>]*[^/]>.*$/) && !node.includes('</')) indent++
  })
  return formatted.trim()
}

function downloadXml(xml: string | null, ksefNumber: string): void {
  if (!xml) return
  const blob = new Blob([xml], { type: 'application/xml' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `faktura-${ksefNumber}.xml`
  a.click()
  URL.revokeObjectURL(url)
}
