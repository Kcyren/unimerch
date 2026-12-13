"use client"

import { startTransition, useCallback, useEffect, useState } from "react"
import { CalendarPlus, ChevronLeft, ChevronRight, Loader2, MapPin, Pencil, X } from "lucide-react"
import { EditSession, WeeklyPattern, confirmUnusual } from "@/components/store/pickup-schedule"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { InfoTip } from "@/components/ui/info-tip"
import { confirmAction } from "@/components/ui/confirm"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import { loadSessions, sessionWhen, type PickupSession } from "@/lib/pickup-sessions"
import { timeLabel } from "@/lib/busy-periods"
import { cn } from "@/lib/utils"
import { noop } from "@/lib/noop"
import type { Fn } from "@/lib/types"

const utc = (d: string) => new Date(`${d}T00:00:00Z`)
const plusDays = (d: string, n: number) => new Date(utc(d).getTime() + n * 86_400_000).toISOString().slice(0, 10)
const monday = (d: string) => plusDays(d, -((utc(d).getUTCDay() + 6) % 7))
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => utc(d).toLocaleDateString(undefined, { ...o, timeZone: "UTC" })
const manilaDay = (offset = 0) => new Date(Date.now() + 8 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10)
export const SESSIONS_HELP = "A session is a time and place you can serve buyers, and how many people fit, e.g. Thu 1:00–4:00 PM at the Supply Office lobby, 100 people. Buyers book a seat; whoever lines up first in the session is served first. Busy or closed times can't have sessions."

/**
 * The form for one session (or the same on the next days). Used on Pick-ups and inside
 * "Orders by product" so a session can be made right where it is needed.
 */
export function NewSessionForm({ storeId, defaultPlace, defaultCapacity = 50, onSaved, onCancel }: {
  storeId: string; defaultPlace?: string | null; defaultCapacity?: number; onSaved: Fn<[day: string]>; onCancel?: () => void
}) {
  const [day, setDay] = useState(manilaDay())
  const [starts, setStarts] = useState("13:00")
  const [ends, setEnds] = useState("16:00")
  const [place, setPlace] = useState(defaultPlace ?? "")
  const [capacity, setCapacity] = useState(String(defaultCapacity))
  const [repeat, setRepeat] = useState("0")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    if (!(await confirmUnusual(starts, ends, Number(capacity) || 0))) return
    setBusy(true); setError(null)
    const { data, error: err } = await createClient().rpc("save_pickup_session", {
      p_store: storeId, p_day: day, p_starts: starts, p_ends: ends, p_location: place, p_capacity: Number(capacity) || 0,
      p_repeat: Number(repeat) || 0, p_note: null,
    })
    setBusy(false)
    if (err) { setError(err.message); return }
    toast({ title: data === 1 ? "Session added" : `${data} sessions added`, description: "Buyers can book a seat now.", variant: "success" })
    onSaved(day)
  }

  return (
    <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="text-xs font-medium sm:col-span-2">Day
          <Input type="date" min={manilaDay()} value={day} onChange={(e) => setDay(e.target.value)} className="mt-1 h-9" />
        </label>
        <label className="text-xs font-medium">From
          <Input type="time" value={starts} onChange={(e) => setStarts(e.target.value)} className="mt-1 h-9" />
        </label>
        <label className="text-xs font-medium">Until
          <Input type="time" value={ends} onChange={(e) => setEnds(e.target.value)} className="mt-1 h-9" />
        </label>
        <label className="text-xs font-medium sm:col-span-2">Place
          <Input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={160} placeholder="e.g. Supply Office lobby" className="mt-1 h-9" />
        </label>
        <label className="text-xs font-medium">How many people
          <Input type="number" min={1} max={5000} inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} className="mt-1 h-9" />
        </label>
        <label className="text-xs font-medium">Also on the next
          <span className="mt-1 flex items-center gap-1.5">
            <Input type="number" min={0} max={30} inputMode="numeric" value={repeat} onChange={(e) => setRepeat(e.target.value)} className="h-9 w-16" aria-label="Also on the next days" />
            <span className="text-xs text-muted-foreground">days</span>
          </span>
        </label>
      </div>
      <p className="text-[11px] text-muted-foreground">Days when the shop is busy at that time are skipped.</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="button" size="sm" onClick={() => { void save() }} disabled={busy || !day || !starts || !ends || !(Number(capacity) > 0)} className="gap-1">
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <CalendarPlus className="size-3.5" />}Save session
        </Button>
        {onCancel && <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  )
}

/** Pick-ups → "Pick-up sessions": upcoming sessions with their head count; add or cancel one. */
export function PickupSessions({ storeId, onChanged }: { storeId: string; onChanged?: () => void }) {
  const [sessions, setSessions] = useState<PickupSession[] | null | undefined>(undefined)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [place, setPlace] = useState<string | null>(null)
  const [week, setWeek] = useState("")

  const load = useCallback(async () => {
    setSessions(await loadSessions(storeId, 60))
  }, [storeId])
  useEffect(() => {
    startTransition(() => { void load() })
    createClient().from("seller_profiles").select("pickup_location").eq("id", storeId).maybeSingle()
      .then(({ data }) => setPlace((data?.pickup_location as string | null) ?? null), noop)
  }, [load, storeId])

  async function cancel(s: PickupSession) {
    if (!(await confirmAction({ title: "Cancel this session?", message: `${sessionWhen(s)}. ${s.booked ? `${s.booked} booked buyer${s.booked === 1 ? " is" : "s are"} asked to choose another session (no penalty).` : "Nobody has booked it yet."}`, confirmLabel: "Cancel session", cancelLabel: "Keep" }))) return
    const { data, error } = await createClient().rpc("cancel_pickup_session", { p_id: s.id })
    if (error) { toast({ title: "Not cancelled", description: error.message, variant: "error" }); return }
    toast({ title: "Session cancelled", description: data ? `${data} buyer${data === 1 ? " was" : "s were"} asked to choose again.` : undefined, variant: "success" })
    await load(); onChanged?.()
  }

  if (sessions === null) return null // scripts/80 not run yet
  return (
    <section aria-label="Pick-up sessions" className="mt-4 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1 font-serif text-base font-semibold">Pick-up sessions <InfoTip text={SESSIONS_HELP} label="What is a pick-up session?" /></h2>
        {!adding && <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)} className="gap-1"><CalendarPlus className="size-3.5" />Add session</Button>}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Each date can have its own hours, place and limit. Use the weekly pattern for your usual days, then change or add any date below.</p>
      <WeeklyPattern storeId={storeId} defaultPlace={place} onCreated={() => { void load(); onChanged?.() }} />
      {adding && <div className="mt-3"><NewSessionForm storeId={storeId} defaultPlace={place} onSaved={(d) => { setAdding(false); setWeek(monday(d)); void load(); onChanged?.() }} onCancel={() => setAdding(false)} /></div>}
      {sessions === undefined ? <div className="flex justify-center py-4"><Loader2 className="size-5 animate-spin text-primary" /></div>
        : sessions.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">No sessions yet. Without sessions, buyers choose any free day.</p>
        : (() => {
          // One week at a time, sessions under their day: short even with many sessions
          const weeks = [...new Set(sessions.map((x) => monday(x.day)))].sort()
          const cur = weeks.includes(week) ? week : weeks[0]
          const wi = weeks.indexOf(cur)
          const inWeek = sessions.filter((x) => monday(x.day) === cur).sort((x, y) => (x.day + x.starts).localeCompare(y.day + y.starts))
          const byDay = [...new Set(inWeek.map((x) => x.day))]
          const booked = inWeek.reduce((n, x) => n + x.booked, 0), seats = inWeek.reduce((n, x) => n + x.capacity, 0)
          return (
            <div className="mt-3">
              <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/40 p-2">
                <Button type="button" size="icon" variant="outline" className="size-8" disabled={wi <= 0} onClick={() => setWeek(weeks[wi - 1])} aria-label="Earlier week"><ChevronLeft className="size-4" /></Button>
                <p className="text-center text-xs">
                  <span className="font-semibold">{fmt(cur, { month: "short", day: "numeric" })} – {fmt(plusDays(cur, 6), { month: "short", day: "numeric" })}</span>
                  <span className="block text-muted-foreground">{inWeek.length} session{inWeek.length === 1 ? "" : "s"} · {booked} of {seats} seats booked{weeks.length > 1 ? ` · week ${wi + 1} of ${weeks.length}` : ""}</span>
                </p>
                <Button type="button" size="icon" variant="outline" className="size-8" disabled={wi >= weeks.length - 1} onClick={() => setWeek(weeks[wi + 1])} aria-label="Later week"><ChevronRight className="size-4" /></Button>
              </div>
              <div className="mt-2 space-y-3">
                {byDay.map((d) => (
                  <div key={d}>
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{fmt(d, { weekday: "long", month: "short", day: "numeric" })}</p>
                    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                      {inWeek.filter((x) => x.day === d).map((s) => {
                        const pct = Math.min(100, Math.round((s.booked / s.capacity) * 100))
                        return (
                          <li key={s.id} className="px-3 py-2">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                              <span className="w-40 shrink-0 font-semibold">{timeLabel(s.starts)} – {timeLabel(s.ends)}</span>
                              <span className="flex min-w-0 flex-1 items-center gap-1 truncate text-xs text-muted-foreground">{s.location && <><MapPin className="size-3 shrink-0" />{s.location}</>}</span>
                              <span className="flex items-center gap-2 text-xs">
                                <span className="h-2 w-20 overflow-hidden rounded-full bg-muted sm:w-28" role="progressbar" aria-valuenow={s.booked} aria-valuemin={0} aria-valuemax={s.capacity} aria-label="Booked seats">
                                  <span className={cn("block h-full rounded-full", pct >= 100 ? "bg-destructive" : pct >= 80 ? "bg-amber-500" : "bg-emerald-600")} style={{ width: `${pct}%` }} />
                                </span>
                                <span className="w-20 shrink-0 font-semibold">{s.booked} / {s.capacity} booked</span>
                              </span>
                              <span className="flex gap-0.5">
                                <button type="button" onClick={() => setEditing(editing === s.id ? null : s.id)} aria-label={`Change session ${sessionWhen(s)}`} aria-expanded={editing === s.id} className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-4" /></button>
                                <button type="button" onClick={() => { void cancel(s) }} aria-label={`Cancel session ${sessionWhen(s)}`} className="rounded-full p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><X className="size-4" /></button>
                              </span>
                            </div>
                            {s.booked > s.capacity && <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">Over the limit: booked buyers keep their time; nobody new can book.</p>}
                            {editing === s.id && <EditSession session={s} others={sessions} onDone={() => { setEditing(null); void load(); onChanged?.() }} />}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          )
        })()}
    </section>
  )
}
