import { buildTransferDetails, isValidIban } from '../transfer'
import { parseInvoiceXml } from '../invoice-xml'

const ACC = '61109010140000071219812874' // valid PL checksum
const FACTOR_ACC = '21249000050000460001234567' // valid PL checksum

function xml(opts: {
  currency?: string
  kind?: string
  gross?: string
  vat?: string
  vatW?: string
  mpp?: boolean
  platnosc?: string
} = {}): string {
  return `<Faktura xmlns="http://crd.gov.pl/wzor/2025/06/25/13775/">
  <Podmiot1>
    <DaneIdentyfikacyjne><NIP>9876543210</NIP><Nazwa>Firma &amp; Syn Sp. z o.o.</Nazwa></DaneIdentyfikacyjne>
    <Adres><KodKraju>PL</KodKraju><AdresL1>ul. Prosta 1</AdresL1><AdresL2>00-001 Warszawa</AdresL2></Adres>
  </Podmiot1>
  <Podmiot2><DaneIdentyfikacyjne><NIP>1234567890</NIP><Nazwa>Nabywca</Nazwa></DaneIdentyfikacyjne></Podmiot2>
  <Fa>
    <KodWaluty>${opts.currency ?? 'PLN'}</KodWaluty>
    <P_1>2026-12-10</P_1>
    <P_2>FV/12/2026</P_2>
    <P_13_1>1000.00</P_13_1>
    <P_14_1>${opts.vat ?? '230.00'}</P_14_1>
    ${opts.vatW ? `<P_14_1W>${opts.vatW}</P_14_1W>` : ''}
    <P_15>${opts.gross ?? '1230.00'}</P_15>
    <Adnotacje><P_16>2</P_16><P_17>2</P_17><P_18>2</P_18><P_18A>${opts.mpp ? 1 : 2}</P_18A></Adnotacje>
    <RodzajFaktury>${opts.kind ?? 'VAT'}</RodzajFaktury>
    <Platnosc>${opts.platnosc ?? `
      <TerminPlatnosci><Termin>2026-12-24</Termin></TerminPlatnosci>
      <FormaPlatnosci>6</FormaPlatnosci>
      <RachunekBankowy><NrRB>${ACC}</NrRB><NazwaBanku>Bank Testowy</NazwaBanku></RachunekBankowy>`}
    </Platnosc>
  </Fa>
</Faktura>`
}

const meta = { invoiceNumber: 'FV/12/2026', ksefNumber: 'KSEF-1', grossAmount: 1230, sellerName: 'Meta Name', sellerNip: '9876543210', currency: 'PLN' }

function build(x: string, m: Partial<typeof meta> = {}) {
  return buildTransferDetails({ ...meta, ...m }, parseInvoiceXml(x))
}

describe('isValidIban', () => {
  it('validates PL account checksums', () => {
    expect(isValidIban('PL' + ACC)).toBe(true)
    expect(isValidIban('PL' + ACC.replace(/4$/, '5'))).toBe(false)
  })
})

describe('buildTransferDetails', () => {
  it('should produce the basic transfer data', () => {
    const t = build(xml())
    expect(t.recipientName).toBe('Firma & Syn Sp. z o.o.')
    expect(t.recipientAddress).toBe('ul. Prosta 1, 00-001 Warszawa')
    expect(t.accounts).toEqual([
      {
        display: '61 1090 1014 0000 0712 1981 2874',
        copy: ACC,
        bankName: 'Bank Testowy',
        swift: '',
        factoring: false,
        valid: true
      }
    ])
    expect(t.amount).toBe(1230)
    expect(t.amountText).toBe('1230,00')
    expect(t.currency).toBe('PLN')
    expect(t.title).toBe('Faktura FV/12/2026')
    expect(t.dueDates).toEqual(['2026-12-24'])
    expect(t.split).toBeNull()
    expect(t.warnings).toEqual([])
  })

  it('should build the MPP message with digits-only NIP and comma VAT', () => {
    const t = build(xml({ mpp: true }))
    expect(t.split).toEqual({
      vatAmount: 230,
      vatText: '230,00',
      nip: '9876543210',
      message: '/VAT/230,00/IDC/9876543210/INV/FV/12/2026/TXT/Faktura FV/12/2026'
    })
    expect(t.warnings.join(' ')).toMatch(/podzielonej płatności/)
  })

  it('should keep the MPP message within 140 characters and INV within 35', () => {
    const long = 'X'.repeat(60)
    const t = build(xml({ mpp: true }).replace('<P_2>FV/12/2026</P_2>', `<P_2>${long}</P_2>`), { invoiceNumber: long })
    expect(t.split!.message.length).toBeLessThanOrEqual(140)
    expect(t.split!.message).toContain(`/INV/${'X'.repeat(35)}`)
    expect(t.split!.message).not.toContain('X'.repeat(36))
  })

  it('should use PLN VAT (P_14_xW) for MPP in foreign currency', () => {
    const t = build(xml({ mpp: true, currency: 'EUR', vat: '23.00', vatW: '98.50', gross: '123.00' }), { currency: 'EUR' })
    expect(t.split!.vatText).toBe('98,50')
    expect(t.warnings.join(' ')).toMatch(/EUR/)
  })

  it('should not build an MPP message when PLN VAT is unknown for a foreign-currency invoice', () => {
    const t = build(xml({ mpp: true, currency: 'EUR', vat: '23.00', gross: '123.00' }), { currency: 'EUR' })
    expect(t.split!.message).toBe('')
    expect(t.warnings.join(' ')).toMatch(/VAT w PLN/)
  })

  it('should warn and show no account when the invoice has none (never guess)', () => {
    const t = build(xml({ platnosc: '<FormaPlatnosci>6</FormaPlatnosci>' }))
    expect(t.accounts).toEqual([])
    expect(t.warnings.join(' ')).toMatch(/nie zawiera numeru (konta|rachunku)/)
  })

  it('should list the factoring account first and warn', () => {
    const t = build(xml({ platnosc: `
      <RachunekBankowy><NrRB>${ACC}</NrRB></RachunekBankowy>
      <RachunekBankowyFaktora><NrRB>${FACTOR_ACC}</NrRB></RachunekBankowyFaktora>` }))
    expect(t.accounts.map((a) => a.copy)).toEqual([FACTOR_ACC, ACC])
    expect(t.accounts[0].factoring).toBe(true)
    expect(t.warnings.join(' ')).toMatch(/faktor/i)
  })

  it('should flag an account with a wrong checksum', () => {
    const bad = ACC.replace(/4$/, '5')
    const t = build(xml({ platnosc: `<RachunekBankowy><NrRB>${bad}</NrRB></RachunekBankowy>` }))
    expect(t.accounts[0].valid).toBe(false)
    expect(t.warnings.join(' ')).toMatch(/sum[aę] kontroln/)
  })

  it('should subtract partial payments and warn when already paid', () => {
    const t = build(xml({ platnosc: `
      <RachunekBankowy><NrRB>${ACC}</NrRB></RachunekBankowy>
      <ZnacznikZaplatyCzesciowej>1</ZnacznikZaplatyCzesciowej>
      <ZaplataCzesciowa><KwotaZaplatyCzesciowej>230.00</KwotaZaplatyCzesciowej><DataZaplatyCzesciowej>2026-12-11</DataZaplatyCzesciowej></ZaplataCzesciowa>` }))
    expect(t.amount).toBe(1000)
    expect(t.amountText).toBe('1000,00')

    const paid = build(xml({ platnosc: `<Zaplacono>1</Zaplacono><DataZaplaty>2026-12-12</DataZaplaty>` }))
    expect(paid.warnings.join(' ')).toMatch(/zapłacon/)
  })

  it('should warn for correction invoices and non-positive amounts', () => {
    const kor = build(xml({ kind: 'KOR' }))
    expect(kor.warnings.join(' ')).toMatch(/korygując/)
    const neg = build(xml({ kind: 'KOR', gross: '-123.00' }), { grossAmount: -123 })
    expect(neg.warnings.join(' ')).toMatch(/nic do zapłaty|zwrot/)
  })

  it('should warn about the VAT white list above 15 000 PLN', () => {
    const t = build(xml({ gross: '20000.00' }), { grossAmount: 20000 })
    expect(t.warnings.join(' ')).toMatch(/biał(ej|a) li/)
  })

  it('should fall back to metadata when XML cannot be parsed', () => {
    const t = buildTransferDetails(meta, null)
    expect(t.recipientName).toBe('Meta Name')
    expect(t.amount).toBe(1230)
    expect(t.accounts).toEqual([])
    expect(t.title).toBe('Faktura FV/12/2026')
  })
})

describe('buildTransferDetails — paid in app', () => {
  it('should warn when the invoice is marked as paid in the app', () => {
    const t = buildTransferDetails({ ...meta, isPaid: true }, parseInvoiceXml(xml()))
    expect(t.warnings.join(' ')).toMatch(/oznaczona w aplikacji jako opłacona/)
  })
})
