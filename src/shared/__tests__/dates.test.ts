import { toWarsawDate } from '../dates'

describe('toWarsawDate', () => {
  it('returns the Polish calendar day for a UTC timestamp near midnight', () => {
    // 23:30 UTC on 31 Dec is already 1 Jan in Warsaw (UTC+1)
    expect(toWarsawDate('2026-12-31T23:30:00Z')).toBe('2027-01-01')
    // summer time (UTC+2)
    expect(toWarsawDate('2026-07-14T22:30:00Z')).toBe('2026-07-15')
  })
  it('passes plain dates through and returns empty for junk', () => {
    expect(toWarsawDate('2026-12-10')).toBe('2026-12-10')
    expect(toWarsawDate('')).toBe('')
    expect(toWarsawDate('not a date')).toBe('')
  })
})
