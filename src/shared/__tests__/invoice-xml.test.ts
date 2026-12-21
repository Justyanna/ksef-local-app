import { parseInvoiceXml } from '../invoice-xml'

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<Faktura xmlns="http://crd.gov.pl/wzor/2025/06/25/13775/">
  <Naglowek><KodFormularza kodSystemowy="FA (3)" wersjaSchemy="1-0E">FA</KodFormularza></Naglowek>
  <Podmiot1>
    <DaneIdentyfikacyjne><NIP>9876543210</NIP><Nazwa>Firma &amp; Syn Sp. z o.o.</Nazwa></DaneIdentyfikacyjne>
    <Adres><KodKraju>PL</KodKraju><AdresL1>ul. Prosta 1</AdresL1><AdresL2>00-001 Warszawa</AdresL2></Adres>
    <AdresKoresp><KodKraju>PL</KodKraju><AdresL1>Skrytka 99</AdresL1></AdresKoresp>
  </Podmiot1>
  <Podmiot2>
    <DaneIdentyfikacyjne><NIP>1234567890</NIP><Nazwa>Nabywca S.A.</Nazwa></DaneIdentyfikacyjne>
    <Adres><KodKraju>PL</KodKraju><AdresL1>ul. Krzywa 2</AdresL1></Adres>
  </Podmiot2>
  <Fa>
    <KodWaluty>PLN</KodWaluty>
    <P_1>2026-12-10</P_1>
    <P_2>FV/12/2026</P_2>
    <P_6>2026-12-09</P_6>
    <P_13_1>150.00</P_13_1>
    <P_14_1>34.50</P_14_1>
    <P_14_1W>34.50</P_14_1W>
    <P_15>184.50</P_15>
    <RodzajFaktury>VAT</RodzajFaktury>
    <FaWiersz>
      <NrWierszaFa>1</NrWierszaFa><P_7>Usługa A</P_7><P_8A>szt.</P_8A><P_8B>2</P_8B>
      <P_9A>50.00</P_9A><P_11>100.00</P_11><P_12>23</P_12>
    </FaWiersz>
    <FaWiersz>
      <NrWierszaFa>2</NrWierszaFa><P_7>Towar &lt;B&gt;</P_7><P_8A>kg</P_8A><P_8B>1</P_8B>
      <P_9A>50.00</P_9A><P_11>50.00</P_11><P_12>23</P_12>
    </FaWiersz>
    <Platnosc>
      <TerminPlatnosci><Termin>2026-12-24</Termin></TerminPlatnosci>
      <FormaPlatnosci>6</FormaPlatnosci>
      <RachunekBankowy><NrRB>12345678901234567890123456</NrRB></RachunekBankowy>
    </Platnosc>
  </Fa>
</Faktura>`

describe('parseInvoiceXml', () => {
  it('should parse header fields without confusing P_1/P_13_1 or P_2/P_22', () => {
    const inv = parseInvoiceXml(SAMPLE)!
    expect(inv.invoiceNumber).toBe('FV/12/2026')
    expect(inv.issueDate).toBe('2026-12-10')
    expect(inv.saleDate).toBe('2026-12-09')
    expect(inv.currency).toBe('PLN')
    expect(inv.kind).toBe('VAT')
  })

  it('should parse seller and buyer, address only from Adres, decoding entities', () => {
    const inv = parseInvoiceXml(SAMPLE)!
    expect(inv.seller.name).toBe('Firma & Syn Sp. z o.o.')
    expect(inv.seller.taxId).toBe('NIP 9876543210')
    expect(inv.seller.addressLines).toEqual(['ul. Prosta 1', '00-001 Warszawa'])
    expect(inv.buyer.name).toBe('Nabywca S.A.')
    expect(inv.buyer.taxId).toBe('NIP 1234567890')
  })

  it('should parse line items', () => {
    const inv = parseInvoiceXml(SAMPLE)!
    expect(inv.lines).toHaveLength(2)
    expect(inv.lines[0]).toMatchObject({
      no: '1', name: 'Usługa A', unit: 'szt.', quantity: '2', unitNetPrice: '50.00', netValue: '100.00', vatRate: '23'
    })
    expect(inv.lines[1].name).toBe('Towar <B>')
  })

  it('should total VAT from P_14_x without double counting P_14_xW', () => {
    const inv = parseInvoiceXml(SAMPLE)!
    expect(inv.totals).toMatchObject({ net: 150, vat: 34.5, gross: 184.5 })
  })

  it('should parse payment info with Polish payment method label', () => {
    const inv = parseInvoiceXml(SAMPLE)!
    expect(inv.payment.dueDates).toEqual(['2026-12-24'])
    expect(inv.payment.method).toBe('Przelew')
    expect(inv.payment.bankAccounts).toEqual(['12345678901234567890123456'])
  })

  it('should handle namespace-prefixed tags', () => {
    const prefixed = SAMPLE.replace(/<(\/?)([A-Za-z_][\w]*)/g, (m, slash, name) =>
      name === 'xml' ? m : `<${slash}tns:${name}`
    )
    const inv = parseInvoiceXml(prefixed)!
    expect(inv.invoiceNumber).toBe('FV/12/2026')
    expect(inv.lines).toHaveLength(2)
  })

  it('should show EU VAT id for a buyer without NIP', () => {
    const xml = SAMPLE.replace(
      '<NIP>1234567890</NIP><Nazwa>Nabywca S.A.</Nazwa>',
      '<KodUE>DE</KodUE><NrVatUE>123456789</NrVatUE><Nazwa>Kunde GmbH</Nazwa>'
    )
    expect(parseInvoiceXml(xml)!.buyer.taxId).toBe('VAT UE DE123456789')
  })

  it('should mark correction invoice data', () => {
    const xml = SAMPLE.replace('<RodzajFaktury>VAT</RodzajFaktury>',
      '<RodzajFaktury>KOR</RodzajFaktury><DaneFaKorygowanej><NrFaKorygowanej>FV/11/2026</NrFaKorygowanej></DaneFaKorygowanej>')
      .replace('<NrWierszaFa>1</NrWierszaFa>', '<NrWierszaFa>1</NrWierszaFa><StanPrzed>1</StanPrzed>')
    const inv = parseInvoiceXml(xml)!
    expect(inv.kind).toBe('KOR')
    expect(inv.correctedInvoiceNumbers).toEqual(['FV/11/2026'])
    expect(inv.lines[0].beforeCorrection).toBe(true)
    expect(inv.lines[1].beforeCorrection).toBe(false)
  })

  it('should return null for non-invoice or malformed input instead of throwing', () => {
    expect(parseInvoiceXml('')).toBeNull()
    expect(parseInvoiceXml('not xml at all')).toBeNull()
    expect(parseInvoiceXml('<Faktura><Fa>')).not.toBeUndefined()
  })

  it('should tolerate missing optional sections', () => {
    const minimal = '<Faktura><Fa><P_2>X/1</P_2></Fa></Faktura>'
    const inv = parseInvoiceXml(minimal)!
    expect(inv.invoiceNumber).toBe('X/1')
    expect(inv.lines).toEqual([])
    expect(inv.payment.dueDates).toEqual([])
    expect(inv.seller.name).toBe('')
  })

  it('should parse split payment flag, bank details and partial payments', () => {
    const xml = SAMPLE
      .replace('<RodzajFaktury>', '<Adnotacje><P_18A>1</P_18A></Adnotacje><RodzajFaktury>')
      .replace('<NrRB>12345678901234567890123456</NrRB>',
        '<NrRB>12345678901234567890123456</NrRB><SWIFT>BPKOPLPW</SWIFT><NazwaBanku>PKO</NazwaBanku>')
      .replace('<FormaPlatnosci>6</FormaPlatnosci>',
        '<FormaPlatnosci>6</FormaPlatnosci><ZaplataCzesciowa><KwotaZaplatyCzesciowej>10.00</KwotaZaplatyCzesciowej><DataZaplatyCzesciowej>2026-12-11</DataZaplatyCzesciowej></ZaplataCzesciowa><Skonto><WarunkiSkonta>7 dni</WarunkiSkonta><WysokoscSkonta>2%</WysokoscSkonta></Skonto>')
    const inv = parseInvoiceXml(xml)!
    expect(inv.splitPayment).toBe(true)
    expect(inv.payment.accounts).toEqual([
      { number: '12345678901234567890123456', bankName: 'PKO', swift: 'BPKOPLPW', factoring: false }
    ])
    expect(inv.payment.partialPayments).toEqual([{ amount: 10, date: '2026-12-11' }])
    expect(inv.payment.discount).toBe('7 dni: 2%')
    expect(inv.totals.vatPln).toBe(34.5)
  })
})
