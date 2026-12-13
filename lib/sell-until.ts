import { findMatch } from "@/lib/matches"

/**
 * "Open until", in Philippine time: a date and time ("2026-11-27T17:00"), or just a date, which
 * means the end of that day. Interest checks and pre-orders must have one (`required`).
 * Returns an ISO timestamp, or null when it's left empty.
 */
export function parseSellUntil(value: unknown, { required = false, badge = "" } = {}) {
  const raw = typeof value === "string" ? value.trim() : ""
  if (!raw) {
    if (required) throw new Error(`Set until when this ${badge === "Interest Check" ? "interest check" : "pre-order"} is open (date and time).`)
    return null
  }
  const m = findMatch(raw, /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?$/)
  if (!m) throw new Error("Enter a valid date and time for when it closes.")
  const day = m[1], time = m.at(2)
  const date = new Date(`${day}T${time ?? "23:59"}:${time ? "00" : "59"}+08:00`)
  if (!Number.isFinite(date.getTime()) || new Date(date.getTime() + 8 * 3600e3).toISOString().slice(0, 10) !== day) throw new Error("Enter a valid date and time for when it closes.")
  return date.toISOString()
}

/** Interest checks and pre-orders run for a set time, shown to buyers */
export const needsUntil = (badge: string) => badge === "Interest Check" || badge === "Pre-Order"
