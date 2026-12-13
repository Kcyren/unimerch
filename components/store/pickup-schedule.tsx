"use client"

import { useCallback, useEffect, useState } from "react"
import { CalendarRange, Check, Loader2, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { confirmAction } from "@/components/ui/confirm"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import type { PickupSession } from "@/lib/pickup-sessions"
import type { Fn } from "@/lib/types"

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const // weekday 1..7
type Pattern = { id: string; weekday: number; starts: string; ends: string; capacity: number; location: string | null }
const hm = (t: string) => t.slice(0, 5)
const show12 = (t: string) => {
  const [h, m] = t.split(":").map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`
}
/** Today in the Philippines, as a date at noon UTC (safe to add days to) */
const todayPH = () => new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })}T12:00:00Z`)
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000)
const showDate = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })
/** The dates of one weekday (1 = Mon … 7 = Sun) in the next `weeks` weeks, starting today */
function datesOf(weekday: number, weeks: number): Date[] {
  const t = todayPH()
  const isoDow = ((t.getUTCDay() + 6) % 7) + 1
  const first = addDays(t, (weekday - isoDow + 7) % 7)
  return Array.from({ length: weeks }, (_, i) => addDays(first, i * 7))
}

function groupPatterns(rows: Pattern[] | undefined) {
  const groups = new Map<string, Pattern[]>()
  for (const p of rows ?? []) {
    const k = `${p.starts}|${p.ends}|${p.capacity}|${p.location ?? ""}`
    groups.set(k, [...(groups.get(k) ?? []), p])
  }
  return groups
}

/**
 * Pick-ups → "Weekly pattern" (scripts/97): the usual pick-up times of each weekday, e.g.
 * Mon–Fri 8:00–12:00, 60 buyers. "Create sessions" turns it into real sessions for the next weeks;
 * dates the store already set by hand, busy / closed times and past times are left alone. Any single
 * date can then be changed (hours, place, limit) or cancelled in the list below.
 */
export function WeeklyPattern({ storeId, defaultPlace, onCreated }: { storeId: string; defaultPlace: string | null; onCreated: () => void }) {
  const [rows, setRows] = useState<Pattern[] | null | undefined>(undefined)
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [starts, setStarts] = useState("08:00")
  const [ends, setEnds] = useState("12:00")
  const [capacity, setCapacity] = useState("50")
  const [place, setPlace] = useState(defaultPlace ?? "")
  const [weeks, setWeeks] = useState("2")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The form below the saved pattern is a draft until "Add to the weekly pattern": remember when the
  // store changed it, so "Create sessions" can ask before leaving a chosen day out
  const [edited, setEdited] = useState(false)
  const [askDraft, setAskDraft] = useState(false)
  const draft = <T,>(set: Fn<[v: T]>) => (v: T) => { set(v); setEdited(true); setAskDraft(false) }

  const load = useCallback(async () => {
    const { data, error: err } = await createClient().from("pickup_weekly_pattern")
      .select("id, weekday, starts, ends, capacity, location").eq("store_id", storeId).order("weekday").order("starts")
    setRows(err ? null : data)
  }, [storeId])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  // The store's pick-up place arrives after the first render: use it as the starting place
  useEffect(() => { if (defaultPlace) void Promise.resolve().then(() => setPlace((p) => p || defaultPlace)) }, [defaultPlace])

  if (rows === null) return null // scripts/97 not run yet

  /** Adds the form's days to the weekly pattern; true when it was saved */
  async function add(): Promise<boolean> {
    if (!days.length) { setError("Choose at least one day."); return false }
    if (!(ends > starts)) { setError("The time must end after it starts."); return false }
    // Two times on the same day are fine (e.g. morning and afternoon), but they can't overlap
    const clash = (rows ?? []).find((p) => days.includes(p.weekday) && hm(p.starts) < ends && hm(p.ends) > starts)
    if (clash) {
      setError(`${DAYS[clash.weekday - 1]} already has ${show12(clash.starts)}–${show12(clash.ends)}. You can add another time on the same day, but the times can't overlap: start it at ${show12(clash.ends)} or later, or end it by ${show12(clash.starts)}.`)
      return false
    }
    const cap = Number(capacity)
    if (!Number.isInteger(cap) || cap < 1 || cap > 5000) { setError("How many people: 1 to 5000."); return false }
    if (!(await confirmUnusual(starts, ends, cap))) return false
    setBusy(true); setError(null)
    const { error: err } = await createClient().from("pickup_weekly_pattern").insert(days.map((weekday) => ({
      store_id: storeId, weekday, starts, ends, capacity: cap, location: place.trim() || null,
    })))
    setBusy(false)
    if (err) { setError(err.message.includes("duplicate") ? "One of these days already has a time starting then." : err.message); return false }
    setEdited(false); setAskDraft(false)
    await load()
    return true
  }

  // Chosen in the form but not in the saved pattern (same day and time)
  const unsaved = days.filter((d) => !(rows ?? []).some((p) => p.weekday === d && hm(p.starts) === starts && hm(p.ends) === ends))
  const draftText = `${[...unsaved].sort((a, b) => a - b).map((d) => DAYS[d - 1]).join(", ")} ${show12(starts)}–${show12(ends)}`
  const weekCount = Number(weeks) || 2
  const until = addDays(todayPH(), weekCount * 7 - 1)

  async function remove(p: Pattern) {
    await createClient().from("pickup_weekly_pattern").delete().eq("id", p.id)
    void load()
  }

  async function createSessions(how: "ask" | "add" | "without" = "ask") {
    // A day chosen in the form but never added would be left out: ask first
    if (how === "ask" && edited && unsaved.length > 0) { setAskDraft(true); return }
    setAskDraft(false)
    if (how === "add" && !(await add())) return
    if (how === "without") setEdited(false)
    setBusy(true); setError(null)
    const { data, error: err } = await createClient().rpc("apply_pickup_pattern", { p_store: storeId, p_weeks: Number(weeks) || 2 })
    setBusy(false)
    if (err) { setError(err.message); return }
    const r = data as { made: number; skipped_busy: number; skipped_existing: number }
    toast({
      title: r.made ? `${r.made} session${r.made === 1 ? "" : "s"} created` : "No new sessions",
      description: [r.skipped_existing && `${r.skipped_existing} skipped: that date already has a session at the same or an overlapping time (kept as you set it)`, r.skipped_busy && `${r.skipped_busy} skipped: the shop is busy or closed then`].filter(Boolean).join(" · ") || undefined,
      variant: "success",
    })
    onCreated()
  }

  // Group the pattern by time, e.g. "Mon, Tue, Wed 8:00 AM–12:00 PM · 60 · Lobby"
  const groups = groupPatterns(rows)

  return (
    <details className="mt-3 rounded-xl border border-border bg-muted/20 p-3 text-sm" open={rows !== undefined && rows.length === 0 ? undefined : true}>
      <summary className="flex cursor-pointer items-center gap-2 font-semibold"><CalendarRange className="size-4 text-primary" />Weekly pattern <span className="font-normal text-muted-foreground">(optional shortcut)</span></summary>
      <p className="mt-1 text-xs text-muted-foreground">Your usual pick-up times. Different hours or limits on some dates? Create the sessions, then change those dates in the list below, or add extra dates.</p>

      {rows === undefined ? <Loader2 className="mt-2 size-4 animate-spin text-primary" /> : rows.length > 0 && (
        <ul className="mt-2 space-y-1">
          {[...groups.values()].map((g) => (
            <li key={g[0].id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2">
              <span>
                <span className="font-semibold">{g.map((p) => DAYS[p.weekday - 1]).join(", ")}</span>{" "}
                {show12(g[0].starts)}–{show12(g[0].ends)} · up to {g[0].capacity}{g[0].location ? ` · ${g[0].location}` : ""}
                <span className="block text-[11px] text-muted-foreground">Next: {g.map((p) => datesOf(p.weekday, 1)[0]).sort((a, b) => a.getTime() - b.getTime()).map(showDate).join(", ")}</span>
              </span>
              <span className="flex gap-1">
                {g.map((p) => (
                  <button key={p.id} type="button" onClick={() => { void remove(p) }} aria-label={`Remove ${DAYS[p.weekday - 1]} ${show12(p.starts)}`}
                    className="inline-flex items-center gap-0.5 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-destructive/10 hover:text-destructive">
                    {DAYS[p.weekday - 1]}<Trash2 className="size-3" />
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 space-y-2 rounded-lg border border-dashed border-border p-3">
        <div role="group" aria-label="Days of the week" className="flex flex-wrap gap-1">
          {DAYS.map((d, i) => {
            const on = days.includes(i + 1)
            return (
              <button key={d} type="button" aria-pressed={on} onClick={() => draft(setDays)(on ? days.filter((y) => y !== i + 1) : [...days, i + 1])}
                className={on ? "rounded-full bg-primary px-3 py-2 text-xs sm:py-1 font-semibold text-primary-foreground" : "rounded-full border border-border px-3 py-2 text-xs sm:py-1 text-muted-foreground hover:bg-muted"}>
                {d}
              </button>
            )
          })}
        </div>
        {days.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            Once added, it covers: {days.flatMap((d) => datesOf(d, weekCount)).sort((a, b) => a.getTime() - b.getTime()).map(showDate).join(", ")}
            {" "}(the next {weekCount} week{weekCount === 1 ? "" : "s"})
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-4">
          <label className="text-xs font-medium">From<Input type="time" value={starts} onChange={(e) => draft(setStarts)(e.target.value)} className="mt-1 h-9" /></label>
          <label className="text-xs font-medium">Until<Input type="time" value={ends} onChange={(e) => draft(setEnds)(e.target.value)} className="mt-1 h-9" /></label>
          <label className="text-xs font-medium">How many people<Input type="number" min={1} max={5000} inputMode="numeric" value={capacity} onChange={(e) => draft(setCapacity)(e.target.value)} className="mt-1 h-9" /></label>
          <label className="text-xs font-medium">Place<Input value={place} onChange={(e) => draft(setPlace)(e.target.value)} maxLength={160} placeholder="e.g. Supply Office lobby" className="mt-1 h-9" /></label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => void add()} disabled={busy}><Plus className="size-3.5" />Add to the weekly pattern</Button>
          {edited && unsaved.length > 0 && <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">Not added yet: {draftText}</span>}
        </div>
      </div>

      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}

      {rows !== undefined && rows.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs">Create sessions for the next</span>
          <select value={weeks} onChange={(e) => setWeeks(e.target.value)} aria-label="Weeks" className="h-8 rounded-md border border-input bg-background px-2 text-xs">
            {[1, 2, 3, 4, 6, 8].map((w) => <option key={w} value={w}>{w} week{w === 1 ? "" : "s"}</option>)}
          </select>
          <Button type="button" size="sm" className="gap-1" onClick={() => void createSessions()} disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <CalendarRange className="size-3.5" />}Create sessions
          </Button>
          <span className="text-xs text-muted-foreground">{showDate(todayPH())} – {showDate(until)}</span>
          <p className="basis-full text-[11px] text-muted-foreground">Uses only the saved weekly pattern above. Dates that already have a session are skipped.</p>
        </div>
      )}

      {askDraft && (
        <div role="alertdialog" aria-label="Add the chosen day first?" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-500/40 dark:bg-amber-500/10">
          <p className="text-sm font-semibold">Add {draftText} to the weekly pattern first?</p>
          <p className="mt-1 text-muted-foreground">You chose it above but didn&apos;t tap &quot;Add to the weekly pattern&quot;. Create sessions only uses the saved pattern, so it would be left out.</p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button type="button" size="sm" className="gap-1" onClick={() => void createSessions("add")} disabled={busy}><Plus className="size-3.5" />Add it, then create</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void createSessions("without")} disabled={busy}>Create without it</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAskDraft(false)} disabled={busy}>Go back</Button>
          </div>
        </div>
      )}
    </details>
  )
}

/**
 * Typos like 500 instead of 50, or 8:00 AM–8:00 PM instead of 8:00–10:00, are asked about before
 * saving (a big limit lets that many buyers book at once). Returns false when the store goes back.
 */
export async function confirmUnusual(starts: string, ends: string, capacity: number): Promise<boolean> {
  const [sh, sm] = starts.split(":").map(Number), [eh, em] = ends.split(":").map(Number)
  const hours = (eh * 60 + em - (sh * 60 + sm)) / 60
  const notes = [
    capacity > 200 && `${capacity} people in one time slot is a lot.`,
    hours > 8 && `${show12(starts)}–${show12(ends)} is ${Math.round(hours * 10) / 10} hours long.`,
    // 1:00 AM instead of 1:00 PM: the AM / PM switch is easy to miss
    sh >= 1 && sh < 6 && `It starts at ${show12(starts)}, in the middle of the night. Did you mean ${show12(`${String(sh + 12).padStart(2, "0")}:${String(sm).padStart(2, "0")}`)}?`,
  ].filter(Boolean)
  if (!notes.length) return true
  return await confirmAction({ title: "Is this right?", message: `${notes.join(" ")} Buyers can book up to that many seats at once, so check for a typo before saving.`, confirmLabel: "Yes, it's right", cancelLabel: "Fix it" })
}

type ExtraChoice = "keep" | "move" | "ask"

/** The new limit is below the bookings: says what happens to the buyers over it, and asks first */
async function confirmExtra({ extra, over, cap, booked, targetLabel }: { extra: ExtraChoice; over: number; cap: number; booked: number; targetLabel: string | undefined }) {
  const messages = {
    keep: `${booked} buyers already booked and the new limit is ${cap}. They all keep their time; nobody new can book it.`,
    move: `The first ${cap} who booked keep their place. The last ${over} are moved to ${targetLabel ?? "the chosen session"} while it has seats (anyone left is asked to choose another time). They're told; no penalty.`,
    ask: `The first ${cap} who booked keep their place. The last ${over} are asked to choose another time on their order. They're told; no penalty.`,
  }
  return await confirmAction({
    title: extra === "keep" ? "Keep everyone already booked?" : `Move the last ${over} who booked?`,
    message: messages[extra],
    confirmLabel: extra === "keep" ? "Keep everyone" : "Move them", cancelLabel: "Go back",
  })
}

/** Buyers already booked are told the new time or place: asks first */
const confirmNewTime = (booked: number) => confirmAction({
  title: "Change the time or place?",
  message: `${booked} booked buyer${booked === 1 ? " is" : "s are"} told the new time and place. They keep their seat, or choose another session with no penalty.`,
  confirmLabel: "Change and tell them", cancelLabel: "Go back",
})

/** What happened to the buyers over the new limit, for the saved message */
const movedNote = (r: { moved: number; asked: number }) =>
  [r.moved && `${r.moved} moved to the other session`, r.asked && `${r.asked} asked to choose another time`].filter(Boolean).join(" · ")

/** What is wrong with the typed time and limit, if anything */
function sessionProblem(starts: string, ends: string, cap: number): string | null {
  if (!(ends > starts)) return "The time must end after it starts."
  return Number.isInteger(cap) && cap >= 1 && cap <= 5000 ? null : "How many people: 1 to 5000."
}

/**
 * Change one date's session: hours, place, limit. When the new limit is below the bookings, the store
 * chooses: keep everyone, move the latest bookers to another session, or ask them to choose again.
 * The first ones who booked always keep their place (scripts/97 move_extra_bookings).
 */
export function EditSession({ session, others, onDone }: { session: PickupSession; others: PickupSession[]; onDone: () => void }) {
  const [starts, setStarts] = useState(hm(session.starts))
  const [ends, setEnds] = useState(hm(session.ends))
  const [place, setPlace] = useState(session.location ?? "")
  const [capacity, setCapacity] = useState(String(session.capacity))
  const [extra, setExtra] = useState<ExtraChoice>("keep")
  const [target, setTarget] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cap = Number(capacity)
  const over = Number.isInteger(cap) && cap >= 1 ? Math.max(0, session.booked - cap) : 0
  const targets = others.filter((o) => o.id !== session.id && o.seats_left > 0)

  async function save() {
    const problem = sessionProblem(starts, ends, cap)
    if (problem) { setError(problem); return }
    if (extra === "move" && over > 0 && !target) { setError("Choose the session to move them to."); return }
    if (!(await confirmUnusual(starts, ends, cap))) return
    if (over > 0 && !(await confirmExtra({ extra, over, cap, booked: session.booked, targetLabel: others.find((o) => o.id === target)?.label }))) return
    const timeChanged = starts !== hm(session.starts) || ends !== hm(session.ends) || place.trim() !== (session.location ?? "")
    if (timeChanged && session.booked > 0 && !(await confirmNewTime(session.booked))) return
    setBusy(true); setError(null)
    const supabase = createClient()
    const { error: err } = await supabase.rpc("update_pickup_session", { p_session: session.id, p_starts: starts, p_ends: ends, p_location: place, p_capacity: cap })
    if (err) { setBusy(false); setError(err.message); return }
    let note: string | undefined
    if (over > 0 && extra !== "keep") {
      const { data, error: moveErr } = await supabase.rpc("move_extra_bookings", { p_session: session.id, p_keep: cap, p_to: extra === "move" ? target : null })
      if (moveErr) { setBusy(false); setError(`The session was changed, but moving buyers failed: ${moveErr.message}`); return }
      note = movedNote(data as { moved: number; asked: number })
    }
    setBusy(false)
    toast({ title: "Session changed", description: note, variant: "success" })
    onDone()
  }

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="text-xs font-medium">From<Input type="time" value={starts} onChange={(e) => setStarts(e.target.value)} className="mt-1 h-9" /></label>
        <label className="text-xs font-medium">Until<Input type="time" value={ends} onChange={(e) => setEnds(e.target.value)} className="mt-1 h-9" /></label>
        <label className="text-xs font-medium">How many people<Input type="number" min={1} max={5000} inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} className="mt-1 h-9" /></label>
        <label className="text-xs font-medium">Place<Input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={160} className="mt-1 h-9" /></label>
      </div>
      {over > 0 && (
        <fieldset className="space-y-1.5 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
          <legend className="px-1 font-semibold">{session.booked} already booked, {over} more than the new limit. The first {cap} who booked always keep their place. The last {over}:</legend>
          <label className="flex items-center gap-2"><input type="radio" name={`extra-${session.id}`} checked={extra === "keep"} onChange={() => setExtra("keep")} />Keep them too (nobody new can book)</label>
          <label className="flex flex-wrap items-center gap-2">
            <input type="radio" name={`extra-${session.id}`} checked={extra === "move"} onChange={() => setExtra("move")} disabled={!targets.length} />
            Move them to
            <select value={target} onChange={(e) => { setTarget(e.target.value); setExtra("move") }} disabled={!targets.length} aria-label="Session to move them to"
              className="h-8 max-w-full rounded-md border border-input bg-background px-2 text-xs">
              <option value="">{targets.length ? "choose a session…" : "no other session with seats"}</option>
              {targets.map((t) => <option key={t.id} value={t.id}>{t.label} ({t.seats_left} seats left)</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2"><input type="radio" name={`extra-${session.id}`} checked={extra === "ask"} onChange={() => setExtra("ask")} />Ask them to choose another time (no penalty)</label>
        </fieldset>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="button" size="sm" className="gap-1" onClick={() => { void save() }} disabled={busy}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Close</Button>
      </div>
    </div>
  )
}
