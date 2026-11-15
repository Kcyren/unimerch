/**
 * Shop busy / closed periods (scripts/33, times from scripts/52). A period runs from start_date
 * (optionally from start_time) to end_date (optionally until end_time). Only days the period covers
 * completely block pick-up dates; part-day closures are a notice for buyers.
 */
export type BusyPeriod = {
  id: string
  start_date: string
  end_date: string
  start_time?: string | null
  end_time?: string | null
  note: string | null
}

/** Today in Manila, as YYYY-MM-DD */
export const manilaToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })

/** The shop is closed for all of `day` */
export function fullyBusy(p: BusyPeriod, day: string) {
  return day >= p.start_date && day <= p.end_date
    && (day > p.start_date || !p.start_time)
    && (day < p.end_date || !p.end_time)
}

const dayLabel = (ymd: string, weekday = false) =>
  new Date(`${ymd}T00:00:00`).toLocaleDateString("en-PH", { ...(weekday ? { weekday: "short" as const } : {}), month: "short", day: "numeric" })

/** "13:30:00" → "1:30 PM" */
export function timeLabel(t: string) {
  const [h, m] = t.split(":").map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`
}

/** "Thu, Nov 20, 1:00 PM – 5:00 PM", "Nov 20 – Nov 22", "Thu, Nov 20" */
export function periodLabel(p: BusyPeriod) {
  const s = p.start_time ? timeLabel(p.start_time) : null
  const e = p.end_time ? timeLabel(p.end_time) : null
  if (p.start_date === p.end_date) {
    return s || e ? `${dayLabel(p.start_date, true)}, ${s ?? "opening"} – ${e ?? "closing"}` : dayLabel(p.start_date, true)
  }
  return `${dayLabel(p.start_date)}${s ? ` ${s}` : ""} – ${dayLabel(p.end_date)}${e ? ` ${e}` : ""}`
}
