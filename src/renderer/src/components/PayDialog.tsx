import { useEffect, useMemo, useState } from 'react'
import type { Invoice } from '@shared/types'
import type { ParsedInvoice } from '@shared/invoice-xml'
import { buildTransferDetails } from '@shared/transfer'

interface Props {
  invoice: Invoice
  parsed: ParsedInvoice | null
  onClose: () => void
}

/** Shows only what is needed for a bank transfer. Nothing is paid from the app. */
export default function PayDialog({ invoice, parsed, onClose }: Props): JSX.Element {
  const t = useMemo(() => buildTransferDetails(invoice, parsed), [invoice, parsed])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Dane do przelewu" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Dane do przelewu</h2>
          <button className="btn btn-secondary" onClick={onClose}>Zamknij</button>
        </div>

        {t.warnings.length > 0 && (
          <div className="alert alert-warning">
            {t.warnings.map((w, i) => <div key={i}>{w}</div>)}
          </div>
        )}

        <PayRow label="Odbiorca" value={t.recipientName} />
        {t.recipientAddress && <PayRow label="Adres odbiorcy" value={t.recipientAddress} />}

        {t.accounts.map((a, i) => (
          <PayRow
            key={i}
            label={a.factoring ? 'Numer konta (rachunek faktora)' : 'Numer konta'}
            value={a.display}
            copyValue={a.copy}
            mono
            note={[a.bankName, a.swift && `SWIFT ${a.swift}`, a.valid === false && 'błędna suma kontrolna']
              .filter(Boolean)
              .join(' · ')}
            danger={a.valid === false}
          />
        ))}

        <PayRow
          label="Kwota"
          value={t.amountText ? `${t.amountText} ${t.currency}` : '—'}
          copyValue={t.amountText}
          strong
        />

        {t.split ? (
          <>
            <PayRow label="Kwota VAT (MPP)" value={t.split.vatText ? `${t.split.vatText} PLN` : '—'} copyValue={t.split.vatText} />
            <PayRow label="NIP sprzedawcy (MPP)" value={t.split.nip || '—'} copyValue={t.split.nip} mono />
            <PayRow label="Numer faktury (MPP)" value={invoice.invoiceNumber || parsed?.invoiceNumber || '—'} copyValue={invoice.invoiceNumber || parsed?.invoiceNumber} />
            {t.split.message && <PayRow label="Komunikat MPP" value={t.split.message} copyValue={t.split.message} mono />}
          </>
        ) : (
          <PayRow label="Tytuł przelewu" value={t.title} copyValue={t.title} />
        )}

        {t.dueDates.length > 0 && <PayRow label="Termin płatności" value={t.dueDates.map(formatDay).join(', ')} />}
        {t.discount && <PayRow label="Skonto" value={t.discount} />}

        <p className="modal-footnote">
          Aplikacja nie wykonuje przelewów — skopiuj dane do swojego banku.
        </p>
      </div>
    </div>
  )
}

function PayRow({
  label,
  value,
  copyValue,
  mono,
  strong,
  note,
  danger
}: {
  label: string
  value: string
  copyValue?: string
  mono?: boolean
  strong?: boolean
  note?: string
  danger?: boolean
}): JSX.Element {
  const [copied, setCopied] = useState(false)
  const copy = (): void => {
    if (!copyValue) return
    window.ksefAPI.clipboard.writeText(copyValue)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className={`pay-row${danger ? ' danger' : ''}`}>
      <div className="pay-row-text">
        <label>{label}</label>
        <span className={[mono && 'mono', strong && 'strong'].filter(Boolean).join(' ') || undefined}>{value}</span>
        {note && <small>{note}</small>}
      </div>
      {copyValue ? (
        <button className="btn btn-secondary btn-small" onClick={copy}>
          {copied ? 'Skopiowano' : 'Kopiuj'}
        </button>
      ) : null}
    </div>
  )
}

function formatDay(value: string): string {
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString('pl-PL')
}
