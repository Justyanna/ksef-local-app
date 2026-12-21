/**
 * Builds the data a person needs to pay an invoice by bank transfer.
 * The app never executes payments — this only prepares values to display and copy.
 */
import type { ParsedInvoice } from './invoice-xml'

export interface TransferAccount {
  /** Grouped for reading, e.g. "61 1090 1014 …" */
  display: string
  /** What to paste into the bank form (no spaces) */
  copy: string
  bankName: string
  swift: string
  factoring: boolean
  /** IBAN checksum result; null when the format is not recognised */
  valid: boolean | null
}

export interface SplitPaymentDetails {
  vatAmount: number | null
  vatText: string
  nip: string
  /** Komunikat przelewu MPP; '' when it cannot be built reliably */
  message: string
}

export interface TransferDetails {
  recipientName: string
  recipientAddress: string
  accounts: TransferAccount[]
  amount: number | null
  /** Amount as typed into a Polish bank form, e.g. "1230,00" */
  amountText: string
  currency: string
  title: string
  dueDates: string[]
  discount: string
  split: SplitPaymentDetails | null
  warnings: string[]
}

export interface TransferInvoiceMeta {
  invoiceNumber: string
  ksefNumber: string
  grossAmount: number
  sellerName: string
  sellerNip: string
  currency: string
  /** Marked as paid in the app */
  isPaid?: boolean
}

const WHITE_LIST_THRESHOLD_PLN = 15000
const MPP_MAX_LENGTH = 140
const MPP_INV_MAX_LENGTH = 35

export function buildTransferDetails(meta: TransferInvoiceMeta, parsed: ParsedInvoice | null): TransferDetails {
  const warnings: string[] = []
  const currency = (parsed?.currency || meta.currency || 'PLN').toUpperCase()
  const number = meta.invoiceNumber || parsed?.invoiceNumber || ''
  const title = number ? `Faktura ${number}` : `Faktura KSeF ${meta.ksefNumber}`

  // Factoring account first: if present, the money must go there
  const rawAccounts = parsed
    ? [...parsed.payment.accounts].sort((a, b) => Number(b.factoring) - Number(a.factoring))
    : []
  const accounts = rawAccounts.map((a) => toTransferAccount(a.number, a.bankName, a.swift, a.factoring))

  // Amount: gross minus partial payments already made
  const gross = parsed?.totals.gross ?? (Number.isFinite(meta.grossAmount) ? meta.grossAmount : null)
  const partial = (parsed?.payment.partialPayments ?? []).reduce((s, p) => s + p.amount, 0)
  const amount = gross === null ? null : round2(gross - partial)

  if (!accounts.length) {
    warnings.push('Faktura nie zawiera numeru konta. Poproś sprzedawcę o numer rachunku do przelewu.')
  }
  if (rawAccounts.some((a) => a.factoring)) {
    warnings.push('Faktura wskazuje rachunek faktora — zapłać na rachunek faktora, nie sprzedawcy.')
  }
  for (const a of accounts) {
    if (a.valid === false) {
      warnings.push(`Numer konta ${a.display} ma błędną sumę kontrolną — sprawdź go u sprzedawcy.`)
    }
  }
  if (meta.isPaid) {
    warnings.push('Faktura jest oznaczona w aplikacji jako opłacona.')
  } else if (parsed?.payment.paid) {
    const when = parsed.payment.paidDate ? ` (${parsed.payment.paidDate})` : ''
    warnings.push(`Faktura jest oznaczona jako zapłacona${when}.`)
  }
  if (partial > 0) {
    warnings.push(`Od kwoty brutto odjęto wpłaty częściowe: ${toBankAmount(partial)} ${currency}.`)
  }
  if (parsed?.kind?.startsWith('KOR')) {
    warnings.push('To faktura korygująca — kwota może oznaczać stan po korekcie, a nie różnicę. Sprawdź ją przed przelewem.')
  }
  if (amount !== null && amount <= 0) {
    warnings.push('Kwota wynosi 0 lub mniej — nic do zapłaty (ewentualnie zwrot od sprzedawcy).')
  }
  if (currency !== 'PLN') {
    warnings.push(`Faktura jest w walucie ${currency} — potrzebny przelew walutowy (IBAN/SWIFT).`)
  }

  let split: SplitPaymentDetails | null = null
  if (parsed?.splitPayment) {
    warnings.push('Faktura objęta mechanizmem podzielonej płatności — w banku wybierz przelew MPP (split payment).')
    const nip = (parsed.seller.taxId.startsWith('NIP ') ? parsed.seller.taxId : meta.sellerNip).replace(/\D/g, '')
    const vat = currency === 'PLN' ? parsed.totals.vat : parsed.totals.vatPln
    let message = ''
    if (vat === null) {
      warnings.push('Brak kwoty VAT w PLN na fakturze — komunikat MPP trzeba uzupełnić ręcznie.')
    } else if (nip.length !== 10) {
      warnings.push('Brak NIP sprzedawcy — komunikat MPP trzeba uzupełnić ręcznie.')
    } else {
      const inv = (number || meta.ksefNumber).slice(0, MPP_INV_MAX_LENGTH)
      const base = `/VAT/${toBankAmount(vat)}/IDC/${nip}/INV/${inv}`
      const withText = `${base}/TXT/Faktura ${inv}`
      message = withText.length <= MPP_MAX_LENGTH ? withText : base.slice(0, MPP_MAX_LENGTH)
    }
    split = { vatAmount: vat, vatText: vat === null ? '' : toBankAmount(vat), nip, message }
  }

  const plnAmount = currency === 'PLN' ? amount : null
  if (plnAmount !== null && plnAmount > WHITE_LIST_THRESHOLD_PLN) {
    warnings.push('Kwota powyżej 15 000 zł — sprawdź numer konta sprzedawcy na białej liście podatników VAT.')
  }

  return {
    recipientName: parsed?.seller.name || meta.sellerName,
    recipientAddress: (parsed?.seller.addressLines ?? []).join(', '),
    accounts,
    amount,
    amountText: amount === null ? '' : toBankAmount(amount),
    currency,
    title,
    dueDates: parsed?.payment.dueDates ?? [],
    discount: parsed?.payment.discount ?? '',
    split,
    warnings
  }
}

function toTransferAccount(raw: string, bankName: string, swift: string, factoring: boolean): TransferAccount {
  const compact = raw.replace(/[\s-]/g, '').toUpperCase()
  if (/^\d{26}$/.test(compact) || /^PL\d{26}$/.test(compact)) {
    const digits = compact.replace(/^PL/, '')
    return {
      display: digits.replace(/^(\d{2})(\d{4})(\d{4})(\d{4})(\d{4})(\d{4})(\d{4})$/, '$1 $2 $3 $4 $5 $6 $7'),
      copy: digits,
      bankName,
      swift,
      factoring,
      valid: isValidIban('PL' + digits)
    }
  }
  const isIban = /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(compact)
  return {
    display: isIban ? compact.replace(/(.{4})(?=.)/g, '$1 ') : raw.trim(),
    copy: isIban ? compact : raw.trim(),
    bankName,
    swift,
    factoring,
    valid: isIban ? isValidIban(compact) : null
  }
}

/** ISO 13616 mod-97 check */
export function isValidIban(iban: string): boolean {
  const s = iban.replace(/\s/g, '').toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s)) return false
  const rearranged = s.slice(4) + s.slice(0, 4)
  let rem = 0
  for (const ch of rearranged) {
    const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch
    for (const d of v) rem = (rem * 10 + Number(d)) % 97
  }
  return rem === 1
}

/** "1234.5" → "1234,50" (no thousands separator — what bank forms expect) */
export function toBankAmount(n: number): string {
  return round2(n).toFixed(2).replace('.', ',')
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
