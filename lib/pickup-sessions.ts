import { createClient } from "@/lib/supabase/client"
import { timeLabel } from "@/lib/busy-periods"

/** A pick-up session (scripts/80): a time and place the shop serves up to `capacity` people */
export type PickupSession = {
  id: string
  day: string
  starts: string
  ends: string
  location: string | null
  capacity: number
  booked: number
  seats_left: number
  label: string
}

/** Sessions still to come, with seats left. null = sessions aren't set up on this database (before scripts/80). */
export async function loadSessions(storeId: string, days = 14): Promise<PickupSession[] | null> {
  const { data, error } = await createClient().rpc("upcoming_sessions", { p_store: storeId, p_days: days })
  if (error) return /upcoming_sessions|pickup_sessions/.test(error.message) ? null : []
  return (data ?? []) as PickupSession[]
}

const dayWords = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })

/** "Thu, Nov 20 · 1:00 PM – 4:00 PM" (+ " · place") */
export function sessionWhen(s: Pick<PickupSession, "day" | "starts" | "ends">) {
  return `${dayWords(s.day)} · ${timeLabel(s.starts)} – ${timeLabel(s.ends)}`
}
export function sessionText(s: Pick<PickupSession, "day" | "starts" | "ends" | "location">) {
  return sessionWhen(s) + (s.location ? ` · ${s.location}` : "")
}

/** "Morning" / "Afternoon" / "Evening", for grouping and short names */
export function partOfDay(starts: string) {
  const h = Number(starts.slice(0, 2))
  return h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening"
}
