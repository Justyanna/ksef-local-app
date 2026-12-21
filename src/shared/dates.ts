const WARSAW_DAY = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Warsaw',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

/** Calendar day (YYYY-MM-DD) in Poland for an ISO timestamp; plain dates pass through; '' if invalid. */
export function toWarsawDate(value: string | null | undefined): string {
  if (!value) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '' : WARSAW_DAY.format(d)
}
