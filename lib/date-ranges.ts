/**
 * Quick report periods (Today, This week, This month, Last month, This semester), as yyyy-mm-dd
 * days in Philippine time (UTC+8, no daylight saving), whatever the server's time zone.
 */

export type QuickRange = { key: string; label: string; from: string; to: string }

const iso = (d: Date) => d.toISOString().slice(0, 10)
/** A calendar day in Manila, as a UTC date at midnight (so date arithmetic stays simple) */
const manilaToday = (now = new Date()) => {
  const m = new Date(now.getTime() + 8 * 3_600_000)
  return new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), m.getUTCDate()))
}

export function quickRanges(now = new Date()): QuickRange[] {
  const today = manilaToday(now)
  const y = today.getUTCFullYear(), mo = today.getUTCMonth()
  const day = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd))
  const weekStart = day(y, mo, today.getUTCDate() - ((today.getUTCDay() + 6) % 7)) // Monday
  // SorSU calendar: 1st semester Aug–Dec, 2nd semester Jan–May, midyear Jun–Jul
  const sem = mo >= 7 ? { label: "1st semester", from: day(y, 7, 1), to: day(y, 11, 31) }
    : mo <= 4 ? { label: "2nd semester", from: day(y, 0, 1), to: day(y, 4, 31) }
    : { label: "Midyear", from: day(y, 5, 1), to: day(y, 6, 31) }
  return [
    { key: "today", label: "Today", from: iso(today), to: iso(today) },
    { key: "week", label: "This week", from: iso(weekStart), to: iso(today) },
    { key: "month", label: "This month", from: iso(day(y, mo, 1)), to: iso(today) },
    { key: "last-month", label: "Last month", from: iso(day(y, mo - 1, 1)), to: iso(day(y, mo, 0)) },
    { key: "semester", label: `This semester (${sem.label})`, from: iso(sem.from), to: iso(sem.to < today ? sem.to : today) },
  ]
}
