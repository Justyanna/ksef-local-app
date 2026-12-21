/**
 * Lightweight, dependency-free reader for KSeF FA(3) invoice XML.
 * String based so it runs in both the main process (Node) and the renderer,
 * and never throws — returns null when the input is not an invoice.
 */

export interface InvoiceParty {
  name: string
  /** e.g. "NIP 1234567890", "VAT UE DE123456789", "ID 123" or "" */
  taxId: string
  addressLines: string[]
}

export interface InvoiceLine {
  no: string
  name: string
  unit: string
  quantity: string
  unitNetPrice: string
  unitGrossPrice: string
  netValue: string
  grossValue: string
  vatRate: string
  /** Correction invoices: line shows the state before the correction */
  beforeCorrection: boolean
}

export interface InvoiceTotals {
  net: number | null
  vat: number | null
  /** VAT converted to PLN (P_14_xW) — present on foreign-currency invoices */
  vatPln: number | null
  gross: number | null
}

export interface BankAccount {
  number: string
  bankName: string
  swift: string
  /** RachunekBankowyFaktora — payment must go here instead of the seller's account */
  factoring: boolean
}

export interface PartialPayment {
  amount: number
  date: string
}

export interface InvoicePayment {
  dueDates: string[]
  method: string
  bankAccounts: string[]
  accounts: BankAccount[]
  partialPayments: PartialPayment[]
  /** Skonto (early-payment discount) description, e.g. "7 dni: 2%" */
  discount: string
  paid: boolean
  paidDate: string
}

export interface ParsedInvoice {
  invoiceNumber: string
  issueDate: string
  saleDate: string
  currency: string
  kind: string
  /** Adnotacje/P_18A = 1 — mechanizm podzielonej płatności (MPP) */
  splitPayment: boolean
  correctedInvoiceNumbers: string[]
  seller: InvoiceParty
  buyer: InvoiceParty
  lines: InvoiceLine[]
  totals: InvoiceTotals
  payment: InvoicePayment
}

const PAYMENT_METHODS: Record<string, string> = {
  '1': 'Gotówka',
  '2': 'Karta',
  '3': 'Bon',
  '4': 'Czek',
  '5': 'Kredyt',
  '6': 'Przelew',
  '7': 'Płatność mobilna'
}

export function parseInvoiceXml(xml: string | null | undefined): ParsedInvoice | null {
  try {
    if (!xml) return null
    // Drop namespace prefixes from tag names (<tns:Fa> → <Fa>)
    const doc = xml.replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, '<$1')
    if (!/<Faktura[\s>]/.test(doc)) return null

    const fa = block(doc, 'Fa') ?? ''
    const platnosc = block(fa, 'Platnosc') ?? ''

    return {
      invoiceNumber: text(fa, 'P_2'),
      issueDate: text(fa, 'P_1'),
      saleDate: text(fa, 'P_6'),
      currency: text(fa, 'KodWaluty'),
      kind: text(fa, 'RodzajFaktury'),
      splitPayment: text(block(fa, 'Adnotacje') ?? '', 'P_18A') === '1',
      correctedInvoiceNumbers: blocks(fa, 'DaneFaKorygowanej')
        .map((b) => text(b, 'NrFaKorygowanej'))
        .filter(Boolean),
      seller: parseParty(block(doc, 'Podmiot1') ?? ''),
      buyer: parseParty(block(doc, 'Podmiot2') ?? ''),
      lines: blocks(fa, 'FaWiersz').map(parseLine),
      totals: {
        net: sumTags(fa, /<P_13_[0-9_]+>([^<]*)</g),
        // P_14_xW are PLN conversions of the same VAT — exclude them
        vat: sumTags(fa, /<P_14_[0-9]+>([^<]*)</g),
        vatPln: sumTags(fa, /<P_14_[0-9]+W>([^<]*)</g) ?? (/<KodWaluty>\s*PLN\s*</.test(fa) || !/<KodWaluty>/.test(fa) ? sumTags(fa, /<P_14_[0-9]+>([^<]*)</g) : null),
        gross: toNumber(text(fa, 'P_15'))
      },
      payment: parsePayment(platnosc)
    }
  } catch {
    return null
  }
}

function parseParty(xml: string): InvoiceParty {
  const id = block(xml, 'DaneIdentyfikacyjne') ?? ''
  const adres = block(xml, 'Adres') ?? ''
  let taxId = ''
  const nip = text(id, 'NIP')
  const vatUe = text(id, 'NrVatUE')
  const nrId = text(id, 'NrID')
  if (nip) taxId = `NIP ${nip}`
  else if (vatUe) taxId = `VAT UE ${text(id, 'KodUE')}${vatUe}`
  else if (nrId) taxId = `ID ${text(id, 'KodKraju')} ${nrId}`.replace(/\s+/g, ' ')
  return {
    name: text(id, 'Nazwa'),
    taxId,
    addressLines: [text(adres, 'AdresL1'), text(adres, 'AdresL2')].filter(Boolean)
  }
}

function parseLine(xml: string): InvoiceLine {
  return {
    no: text(xml, 'NrWierszaFa'),
    name: text(xml, 'P_7'),
    unit: text(xml, 'P_8A'),
    quantity: text(xml, 'P_8B'),
    unitNetPrice: text(xml, 'P_9A'),
    unitGrossPrice: text(xml, 'P_9B'),
    netValue: text(xml, 'P_11'),
    grossValue: text(xml, 'P_11A'),
    vatRate: text(xml, 'P_12'),
    beforeCorrection: text(xml, 'StanPrzed') === '1'
  }
}

function parsePayment(xml: string): InvoicePayment {
  const dueDates = blocks(xml, 'TerminPlatnosci')
    .map((b) => (b.includes('<') ? text(b, 'Termin') || text(b, 'TerminOpis') : decode(b.trim())))
    .filter(Boolean)
  const code = text(xml, 'FormaPlatnosci')
  const method = code
    ? PAYMENT_METHODS[code] ?? code
    : text(xml, 'PlatnoscInna') === '1'
      ? text(xml, 'OpisPlatnosci')
      : ''
  const toAccount = (factoring: boolean) => (b: string): BankAccount => ({
    number: text(b, 'NrRB'),
    bankName: text(b, 'NazwaBanku'),
    swift: text(b, 'SWIFT'),
    factoring
  })
  const accounts = [
    ...blocks(xml, 'RachunekBankowy').map(toAccount(false)),
    ...blocks(xml, 'RachunekBankowyFaktora').map(toAccount(true))
  ].filter((a) => a.number)
  const partialPayments = blocks(xml, 'ZaplataCzesciowa')
    .map((b) => ({ amount: toNumber(text(b, 'KwotaZaplatyCzesciowej')), date: text(b, 'DataZaplatyCzesciowej') }))
    .filter((p): p is PartialPayment => p.amount !== null)
  const skonto = block(xml, 'Skonto') ?? ''
  const discount = [text(skonto, 'WarunkiSkonta'), text(skonto, 'WysokoscSkonta')].filter(Boolean).join(': ')
  return {
    dueDates,
    method,
    bankAccounts: accounts.map((a) => a.number),
    accounts,
    partialPayments,
    discount,
    paid: text(xml, 'Zaplacono') === '1',
    paidDate: text(xml, 'DataZaplaty')
  }
}

// --- tiny XML helpers (tag names matched exactly: P_1 never matches P_13_1) ---

function tagRegex(tag: string, flags: string): RegExp {
  return new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${tag}\\s*>)`, flags)
}

function block(xml: string, tag: string): string | null {
  const m = tagRegex(tag, '').exec(xml)
  return m ? m[1] ?? '' : null
}

function blocks(xml: string, tag: string): string[] {
  return Array.from(xml.matchAll(tagRegex(tag, 'g')), (m) => m[1] ?? '')
}

function text(xml: string, tag: string): string {
  const b = block(xml, tag)
  return b === null ? '' : decode(b.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim())
}

function decode(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&')
}

function toNumber(s: string): number | null {
  if (!s) return null
  const n = Number(s.replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

function sumTags(xml: string, re: RegExp): number | null {
  let sum = 0
  let found = false
  for (const m of xml.matchAll(re)) {
    const n = toNumber(m[1].trim())
    if (n !== null) {
      sum += n
      found = true
    }
  }
  return found ? Math.round(sum * 100) / 100 : null
}
