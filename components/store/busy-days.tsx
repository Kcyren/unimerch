"use client"

import { useCallback, useEffect, useState } from "react"
import { CalendarOff, Clock, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { createClient } from "@/lib/supabase/client"
import { manilaToday, periodLabel, type BusyPeriod } from "@/lib/busy-periods"
import { cn } from "@/lib/utils"
import { confirmAction } from "@/components/ui/confirm"

/**
 * Times the shop is busy or closed (scripts/33; times from scripts/52). Whole days block pick-ups:
 * buyers can't choose them, and a pick-up that lands on one moves to the next free day with no
 * penalty. Part-day closures are shown to buyers so they don't visit then. Saved immediately, and
 * buyers with an open order are notified (scripts/52).
 *
 * `card`: standalone box (Orders page); otherwise a section inside Edit storefront.
 */
export function BusyDays({ storeId, card = false }: { storeId: string; card?: boolean }) {
  const [rows, setRows] = useState<BusyPeriod[]>([])
  const [available, setAvailable] = useState(true)
  const [withTimes, setWithTimes] = useState(true)
  const [start, setStart] = useState("")
  const [end, setEnd] = useState("")
  const [startTime, setStartTime] = useState("")
  const [endTime, setEndTime] = useState("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error: err } = await createClient().from("seller_busy_dates").select("*")
      .eq("store_id", storeId).gte("end_date", manilaToday()).order("start_date")
    if (err) { setAvailable(false); return }
    const list = (data ?? []) as BusyPeriod[]
    setRows(list)
    // Rows only carry start_time once scripts/52 has run; an empty list can't tell, so keep trying
    if (list.length > 0) setWithTimes(list.some((r) => "start_time" in r))
  }, [storeId])

  useEffect(() => { void Promise.resolve().then(load) }, [load])

  async function add() {
    if (!start) return
    const last = end || start
    if (last === start && startTime && endTime && endTime <= startTime) { setError("The end time must be after the start time."); return }
    setBusy(true); setError(null); setSaved(null)
    const row = {
      store_id: storeId, start_date: start, end_date: last, note: note.trim() || null,
      ...(startTime ? { start_time: startTime } : {}), ...(endTime ? { end_time: endTime } : {}),
    }
    const { error: err } = await createClient().from("seller_busy_dates").insert(row)
    setBusy(false)
    if (err) {
      if (/start_time|end_time/.test(err.message)) { setWithTimes(false); setError("Times need scripts/52_busy_times_notify.sql. Leave the times empty to block whole days."); return }
      setError(err.message); return
    }
    setSaved("Saved. Buyers with an open order at your shop were notified.")
    setStart(""); setEnd(""); setStartTime(""); setEndTime(""); setNote("")
    void load()
  }

  async function cancel(id: string) {
    if (!(await confirmAction("Remove this busy time? Buyers will be able to choose it again."))) return
    const { error: err } = await createClient().from("seller_busy_dates").delete().eq("id", id)
    if (err) { setError(err.message); return }
    setRows((r) => r.filter((x) => x.id !== id))
  }

  const field = "mt-1 h-9 text-xs"
  return (
    <section className={card ? "rounded-2xl border border-border bg-card p-4 shadow-sm" : "mt-5 border-t border-border pt-4"} aria-labelledby={`busy-${card ? "card" : "inline"}`}>
      <h4 id={`busy-${card ? "card" : "inline"}`} className={cn("flex items-center gap-2 font-semibold", card ? "font-serif text-base" : "text-sm")}>
        <CalendarOff className="size-4 text-gold" />Busy or closed
      </h4>
      <p className="mt-1 text-xs text-muted-foreground">
        Let buyers know when they can&apos;t pick up. Whole days can&apos;t be chosen as pick-up days, and a pick-up that lands on one moves to the next free day with no penalty.
        Add times to close only part of a day. Buyers with an open order are notified.
      </p>
      {!available ? (
        <p className="mt-2 text-xs text-muted-foreground">Run <code>scripts/33_busy_days_downpayment.sql</code> in Supabase to enable busy days.</p>
      ) : (
        <>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.5fr)_auto] xl:items-end">
            <div><Label htmlFor="busy_start" className="text-xs">From date</Label>
              <Input id="busy_start" type="date" min={manilaToday()} value={start} className={field}
                onChange={(e) => { setStart(e.target.value); if (end && e.target.value > end) setEnd("") }} /></div>
            <div><Label htmlFor="busy_start_time" className="text-xs">From time <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="busy_start_time" type="time" value={startTime} disabled={!withTimes} onChange={(e) => setStartTime(e.target.value)} className={field} /></div>
            <div><Label htmlFor="busy_end" className="text-xs">Until date <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="busy_end" type="date" min={start || manilaToday()} value={end} onChange={(e) => setEnd(e.target.value)} className={field} /></div>
            <div><Label htmlFor="busy_end_time" className="text-xs">Until time <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="busy_end_time" type="time" value={endTime} disabled={!withTimes} onChange={(e) => setEndTime(e.target.value)} className={field} /></div>
            <div className="sm:col-span-2 xl:col-span-1"><Label htmlFor="busy_note" className="text-xs">Reason <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="busy_note" value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Inventory, holiday, office closed" className={field} /></div>
            <Button type="button" size="sm" className="h-9 sm:col-span-2 sm:justify-self-end sm:px-8 xl:col-span-1 xl:px-3" disabled={busy || !start} onClick={() => { void add() }}>
              {busy && <Loader2 className="mr-1 size-3 animate-spin" />}Add
            </Button>
          </div>
          {!withTimes && <p className="mt-2 text-[11px] text-muted-foreground">Times turn on after <code>scripts/52_busy_times_notify.sql</code> runs. Whole days work now.</p>}
          {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
          {saved && <p role="status" className="mt-2 text-xs text-emerald-700 dark:text-emerald-400">{saved}</p>}
          {rows.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2">
              {rows.map((r) => (
                <li key={r.id} className="flex items-center gap-1.5 rounded-full border border-border bg-background py-1 pl-3 pr-1.5 text-xs">
                  {(r.start_time || r.end_time) && <Clock className="size-3 text-muted-foreground" />}
                  <span className="font-medium">{periodLabel(r)}</span>
                  {r.note && <span className="text-muted-foreground">· {r.note}</span>}
                  <button type="button" onClick={() => { void cancel(r.id) }} aria-label={`Remove busy time ${periodLabel(r)}`} className="rounded-full p-0.5 hover:bg-muted"><X className="size-3" /></button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
