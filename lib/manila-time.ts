/** Philippine time (UTC+8, no daylight saving) for date-time inputs. */
const OFFSET_MS = 8 * 3600e3

/** An ISO timestamp → "YYYY-MM-DDTHH:MM" for <input type="datetime-local">, in Manila time */
export function toManilaInput(iso: string | null | undefined) {
  if (!iso) return ""
  const t = Date.parse(iso)
  return Number.isFinite(t) ? new Date(t + OFFSET_MS).toISOString().slice(0, 16) : ""
}

/** Now, as a datetime-local value (the earliest a closing time can be) */
export const manilaNowInput = () => toManilaInput(new Date().toISOString())

/** "Nov 27, 5:00 PM" for buyers and sellers */
export function untilLabel(iso: string) {
  return new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
}
