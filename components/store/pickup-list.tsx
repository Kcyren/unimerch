"use client"

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertTriangle, BadgeCheck, BarChart3, CalendarDays, FileSpreadsheet, Loader2, Printer, QrCode, RefreshCw, Search, ShieldAlert, WifiOff, X } from "lucide-react"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { QrScanner } from "@/components/store/qr-scanner"
import { RescheduleRequests } from "@/components/store/reschedule-requests"
import { PickupReportPanel } from "@/components/store/pickup-report"
import { PickupSessions } from "@/components/store/pickup-sessions"
import { timeLabel } from "@/lib/busy-periods"
import { beep, unlockBeep } from "@/lib/beep"
import { PickupCard, dayLabel } from "@/components/store/pickup-card"
import { downloadPickupListExcel, surnameFirst } from "@/components/store/orders-export"
import { getPickupList, lookupPickup, type PickupRow } from "@/app/pickup-actions"
import { toast } from "@/components/ui/toaster"
import { unwrap } from "@/lib/action-result"
import { peso } from "@/lib/order-status"
import { cn } from "@/lib/utils"
import type { DashboardCtx } from "@/lib/modules"
import type { Nullable } from "@/lib/types"
import { findMatch, matches } from "@/lib/matches"

type Tab = "today" | "week" | "noday" | "missed" | "claimed"
const TAB_LABELS: Record<Tab, string> = { today: "Today", week: "This week", noday: "No day yet", missed: "Missed", claimed: "Claimed today" }

const manilaDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })
const addDays = (ymd: string, n: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

function filterPickups({ query, rows, groups, tab, batchId, today, weekEnd }: { query: string; rows: PickupRow[] | null; groups: Record<Tab, PickupRow[]>; tab: Tab; batchId: string; today: string; weekEnd: string }) {
  const q = query.trim().toLowerCase().replace(/^#/, "")
  const searching = q.length > 0
  const listed = searching
    ? (rows ?? []).filter((r) => (r.buyerName ?? "").toLowerCase().includes(q) || (r.idNumber ?? "").toLowerCase().includes(q) || r.code.toLowerCase().startsWith(q)
        || (r.proxy ? r.proxy.fullName.toLowerCase().includes(q) || r.proxy.idNumber.toLowerCase().includes(q) : false))
    : groups[tab]
  // Pre-order deliveries (scripts/77): print and hand over one batch at a time
  const batchOptions = [...new Map((rows ?? []).flatMap((r) => (r.batch ? [[r.batch.id, r.batch.label] as const] : []))).entries()]
  const batch = batchOptions.find(([id]) => id === batchId)
  const shown = batch ? listed.filter((r) => r.batch?.id === batch[0]) : listed
  const view = (searching ? `Search "${query.trim()}"` : tab === "today" ? `Today (${dayLabel(today)})` : tab === "week" ? `${dayLabel(today)} – ${dayLabel(weekEnd)}` : TAB_LABELS[tab]) + (batch ? ` · ${batch[1]}` : "")
  return { searching, batchOptions, shown, view }
}

function PickupRowText({ r }: { r: PickupRow }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-1 truncate text-sm font-semibold">
        {surnameFirst(r.buyerName)}{r.verified && <BadgeCheck className="size-3.5 shrink-0 text-emerald-600" aria-label="Verified" />}
      </span>
      <span className="block truncate text-xs text-muted-foreground">
        <span className="font-mono">{r.idNumber ?? "no I.D. no."}</span> · #{r.code} · {r.items.reduce((n, i) => n + i.quantity, 0)} item{r.items.reduce((n, i) => n + i.quantity, 0) === 1 ? "" : "s"}
      </span>
      {r.proxy && r.proxy.status !== "used" && <span className="block truncate text-xs font-medium text-orange-700 dark:text-orange-300">Pasalo: {r.proxy.fullName}{r.proxy.status === "pending" ? " (not accepted yet)" : r.proxy.status === "locked" ? " (locked)" : ""}</span>}
    </span>
  )
}

function PickupCount({ rows, shown, searching, view }: { rows: PickupRow[] | null; shown: PickupRow[]; searching: boolean; view: string }) {
  return (
    <p className="mt-3 text-xs text-muted-foreground" aria-live="polite">
      {rows === null ? "Loading…" : `${shown.length} ${searching ? "found" : "order" + (shown.length === 1 ? "" : "s")} · ${view}`}
    </p>
  )
}

/**
 * Pick-ups (scripts/74): who comes today / this week, a search that copes with hundreds of
 * buyers, the QR scanner, and an Excel / printable list for working offline.
 */
export function PickupList({ ctx }: { ctx: DashboardCtx }) {
  const router = useRouter()
  const params = useSearchParams()
  const [rows, setRows] = useState<PickupRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>("today")
  const [query, setQuery] = useState("")
  const [limit, setLimit] = useState(100)
  const [batchId, setBatchId] = useState("")
  // fromScan: after "Mark as claimed" the scanner opens again for the next person in line
  const [open, setOpen] = useState<{ row: PickupRow; warning?: string | null; fromScan?: boolean } | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [looking, setLooking] = useState(false)
  const [printing, setPrinting] = useState<{ rows: PickupRow[]; view: string } | null>(null)
  const [showReport, setShowReport] = useState(false)

  // Weak signal at the counter: the last list is kept on this phone (for the same day) and shown when
  // the server can't be reached. Only staff of this store see it; it is replaced on every load.
  const [offlineAt, setOfflineAt] = useState<number | null>(null)
  const cacheKey = `unimerch-pickups-${ctx.storeId ?? ctx.dashboardId}`

  const load = useCallback(async () => {
    let res: Nullable<Awaited<ReturnType<typeof getPickupList>>> = null
    try { res = await getPickupList(ctx.module) } catch { res = null } // no connection: the action itself fails
    if (res?.ok) {
      setRows(res.data); setError(null); setOfflineAt(null)
      try { localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), day: manilaDay(), rows: res.data })) } catch { /* storage full or blocked */ }
      return
    }
    // Server unreachable (or refused): fall back to today's saved list, if there is one
    try {
      const saved = JSON.parse(localStorage.getItem(cacheKey) ?? "null") as { at: number; day: string; rows: PickupRow[] } | null
      if (!res && saved?.day === manilaDay()) { setRows(saved.rows); setOfflineAt(saved.at); setError(null); return }
      if (saved && saved.day !== manilaDay()) localStorage.removeItem(cacheKey) // yesterday's names don't stay on the phone
    } catch { /* no saved list */ }
    setError(res ? res.error : "No connection. The list couldn't load, and there is no list saved on this phone for today.")
    setRows((r) => r ?? [])
  }, [ctx.module, cacheKey])

  // Back online: load the live list again
  useEffect(() => {
    const again = () => startTransition(() => { void load() })
    window.addEventListener("online", again)
    return () => window.removeEventListener("online", again)
  }, [load])

  // The loaded list, read by the scanner without restarting the camera when the list changes
  const rowsRef = useRef<PickupRow[] | null>(null)
  useEffect(() => { rowsRef.current = rows }, [rows])

  const find = useCallback(async (text: string, fromScan = false) => {
    setScanning(false)
    setRefused(null)
    // Instant: a ready order of this store that is already on the list opens with no server wait
    const t = text.trim().toLowerCase()
    const token = findMatch(t, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)?.[0]
    const ready = (rowsRef.current ?? []).filter((r) => r.status === "ready_for_pickup")
    const local = token
      ? new Map(ready.map((r) => [r.token, r])).get(token)
      : matches(t, /^#?[0-9a-f]{6,8}$/) ? (() => { const hits = ready.filter((r) => r.code.toLowerCase().startsWith(t.replace(/^#/, ""))); return hits.length === 1 ? hits[0] : undefined })() : undefined
    if (local) { beep("ok"); setOpen({ row: local, fromScan }); return }
    // Anything else (another store, already claimed, unknown) is checked by the server, which also tells the buyer
    setLooking(true)
    try {
      const res = unwrap(await lookupPickup(ctx.module, text))
      if (res.ok) { beep("ok"); setOpen({ row: res.row, fromScan }) }
      else if (res.row) { beep("error"); setOpen({ row: res.row, warning: res.message }) }
      else { beep("error"); setRefused(res.message) }
    } catch (e) {
      beep("error")
      setRefused(!navigator.onLine ? "No connection, and this QR isn't on the list saved on this phone. Check the person's I.D. against the printed list." : (e as Error).message)
    } finally { setLooking(false) }
  }, [ctx.module])
  const closeScanner = useCallback(() => setScanning(false), [])
  const onScan = useCallback((text: string) => { void find(text, true) }, [find])

  useEffect(() => { startTransition(() => { void load() }) }, [load])
  // Opened from a QR scanned with the phone's own camera (/pickup/<token>)
  useEffect(() => {
    const t = params.get("scan")
    if (!t) return
    startTransition(() => { void find(t) })
    router.replace(window.location.pathname, { scroll: false })
  }, [params, find, router])

  useEffect(() => {
    if (!printing) return
    const done = () => setPrinting(null)
    window.addEventListener("afterprint", done)
    const t = setTimeout(() => window.print(), 150)
    return () => { clearTimeout(t); window.removeEventListener("afterprint", done) }
  }, [printing])

  const today = manilaDay()
  const weekEnd = addDays(today, 6)
  const groups = useMemo(() => {
    const g: Record<Tab, PickupRow[]> = { today: [], week: [], noday: [], missed: [], claimed: [] }
    for (const r of rows ?? []) {
      if (r.status === "completed") { g.claimed.push(r); continue }
      if (!r.pickupDate) g.noday.push(r)
      else if (r.pickupDate < today) g.missed.push(r)
      else {
        if (r.pickupDate === today) g.today.push(r)
        if (r.pickupDate <= weekEnd) g.week.push(r)
      }
    }
    const byName = (a: PickupRow, b: PickupRow) => surnameFirst(a.buyerName).localeCompare(surnameFirst(b.buyerName))
    // Today: by session time (first session first), then by name; orders without a session last
    g.today.sort((a, b) => (a.session?.starts ?? "99").localeCompare(b.session?.starts ?? "99") || (a.session?.id ?? "").localeCompare(b.session?.id ?? "") || byName(a, b))
    g.week.sort((a, b) => (a.pickupDate ?? "").localeCompare(b.pickupDate ?? "") || byName(a, b))
    g.noday.sort(byName); g.missed.sort(byName)
    g.claimed.sort((a, b) => (b.pickedUpAt ?? "").localeCompare(a.pickedUpAt ?? ""))
    return g
  }, [rows, today, weekEnd])

  // Searching looks through every order on the page, not only the open tab
  const { searching, batchOptions, shown, view } = filterPickups({ query, rows, groups, tab, batchId, today, weekEnd })
  const storeName = ctx.dashboardName

  function claimed() {
    const next = open?.fromScan
    setOpen(null)
    void load()
    if (next) setScanning(true) // next person in line
  }

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Pick-ups" description="Find, scan and hand over orders. Download the list to work offline." />

      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => { unlockBeep(); setScanning(true) }} className="h-11 flex-1 gap-2 text-base sm:flex-none">
          {looking ? <Loader2 className="size-5 animate-spin" /> : <QrCode className="size-5" />}Scan QR
        </Button>
        <Button variant="outline" className="h-11 gap-1.5" disabled={!shown.length}
          onClick={() => { void downloadPickupListExcel(shown, { store: storeName, view }).catch((e) => toast({ title: "Download failed", description: (e as Error).message, variant: "error" })) }}>
          <FileSpreadsheet className="size-4" />Excel
        </Button>
        <Button variant="outline" className="h-11 gap-1.5" disabled={!shown.length} onClick={() => setPrinting({ rows: shown, view })}>
          <Printer className="size-4" />Print / PDF
        </Button>
        <Button variant="outline" className="h-11 gap-1.5" aria-expanded={showReport} onClick={() => setShowReport((s) => !s)}>
          <BarChart3 className="size-4" />Report
        </Button>
        <Button variant="ghost" className="h-11" onClick={() => { void load() }} aria-label="Refresh list"><RefreshCw className="size-4" /></Button>
      </div>

      {offlineAt && (
        <p role="status" className="mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
          <WifiOff className="mt-0.5 size-4 shrink-0" />
          <span><b>Offline.</b> Showing the list saved on this phone at {new Date(offlineAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}. Search and scanning still work; check the I.D., tick the printed list, and mark orders claimed once you&apos;re back online.</span>
        </p>
      )}
      {showReport && <PickupReportPanel module={ctx.module} />}
      {ctx.storeId && <PickupSessions storeId={ctx.storeId} onChanged={() => { void load() }} />}

      {refused && (
        <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" />
          <span className="flex-1 font-medium">{refused}</span>
          <button type="button" onClick={() => setRefused(null)} aria-label="Dismiss" className="rounded p-0.5 hover:bg-destructive/10"><X className="size-4" /></button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
          <AlertTriangle className="size-4 shrink-0" />{error}
        </p>
      )}

      <RescheduleRequests module={ctx.module} onChanged={() => { void load() }} />

      <div className="relative mt-4">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input value={query} onChange={(e) => { setQuery(e.target.value); setLimit(100) }} placeholder="Search name, I.D. no. or order no."
          aria-label="Search pick-ups" className="h-11 pl-9 text-base" type="search" />
      </div>

      {!searching && (
        <div role="tablist" aria-label="Pick-up day" className="mt-3 flex flex-wrap gap-1.5">
          {(Object.keys(TAB_LABELS) as Tab[]).filter((t) => t !== "missed" || groups.missed.length > 0).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setLimit(100) }}
              className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                tab === t ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted",
                t === "missed" && tab !== t && "border-destructive/40 text-destructive")}>
              {TAB_LABELS[t]} <span className="opacity-80">({groups[t].length})</span>
            </button>
          ))}
        </div>
      )}
      {batchOptions.length > 0 && (
        <label className="mt-3 flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Delivery batch</span>
          <select value={batchId} onChange={(e) => { setBatchId(e.target.value); setLimit(100) }}
            className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs sm:flex-none">
            <option value="">All</option>
            {batchOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      )}

      <PickupCount rows={rows} shown={shown} searching={searching} view={view} />

      {rows === null ? (
        <div className="flex justify-center py-12"><Loader2 className="size-6 animate-spin text-primary" /></div>
      ) : shown.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {searching ? "No one matches. Try the surname, the I.D. number or the first characters of the order number." : "No pick-ups here."}
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {shown.slice(0, limit).map((r, i, list) => (
            <li key={r.orderId}>
              {/* Today: one header per pick-up session, with its head count */}
              {!searching && tab === "today" && (i === 0 || list[i - 1].session?.id !== r.session?.id) && (
                <p className="bg-muted/60 px-4 py-1.5 text-xs font-semibold text-foreground">
                  {r.session ? `${timeLabel(r.session.starts)} – ${timeLabel(r.session.ends)}${r.session.location ? ` · ${r.session.location}` : ""}` : "No session (any time today)"}
                  <span className="font-normal text-muted-foreground"> · {list.filter((x) => (x.session?.id ?? null) === (r.session?.id ?? null)).length} coming</span>
                </p>
              )}
              <button type="button" onClick={() => setOpen({ row: r })} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50">
                <PickupRowText r={r} />
                <span className="shrink-0 text-right text-xs">
                  {r.status === "completed"
                    ? <span className="font-semibold text-emerald-700 dark:text-emerald-400">Claimed</span>
                    : r.pickupDate
                      ? <span className={cn("inline-flex items-center gap-1", r.pickupDate < today ? "text-destructive" : "text-muted-foreground")}><CalendarDays className="size-3" />{r.pickupDate === today ? "Today" : dayLabel(r.pickupDate)}{r.session && ` · ${timeLabel(r.session.starts)}`}</span>
                      : <span className="text-amber-700 dark:text-amber-300">No day</span>}
                  {r.balance > 0 && r.status !== "completed" && <span className="block font-semibold text-amber-700 dark:text-amber-300">{peso(r.balance)} due</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {shown.length > limit && (
        <div className="mt-3 flex justify-center">
          <Button variant="outline" onClick={() => setLimit((l) => l + 100)}>Show more ({shown.length - limit} left)</Button>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={() => setOpen(null)}>
          <div role="dialog" aria-modal="true" aria-label="Pick-up" className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
            <PickupCard key={open.row.orderId} row={open.row} module={ctx.module} warning={open.warning} onClose={() => setOpen(null)} onClaimed={claimed} />
          </div>
        </div>
      )}
      {scanning && <QrScanner onResult={onScan} onClose={closeScanner} />}
      {printing && typeof document !== "undefined" && createPortal(<PrintablePickups rows={printing.rows} store={storeName} view={printing.view} />, document.body)}
    </ManagementShell>
  )
}

/** The paper list: check the person's school I.D. against the name and I.D. no., tick, sign. */
function PrintablePickups({ rows, store, view }: { rows: PickupRow[]; store: string; view: string }) {
  const sorted = [...rows].sort((a, b) => surnameFirst(a.buyerName).localeCompare(surnameFirst(b.buyerName)))
  return (
    <div id="report-print" className="hidden bg-white p-6 text-[10px] text-black print:block">
      <h1 className="text-base font-bold">{store} · Pick-up list</h1>
      <p className="mb-3">{view} · {sorted.length} order{sorted.length === 1 ? "" : "s"} · printed {new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" })} · check each person&apos;s school I.D. against the name and I.D. no.</p>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {["#", "Name (surname first)", "I.D. no.", "Order #", "Items", "Day", "Balance", "Session", "Pasalo (name · I.D.)", "Claimed", "Signature"].map((h) => (
              <th key={h} className="border border-black px-1 py-0.5 text-left">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r, i) => (
            <tr key={r.orderId} className="break-inside-avoid">
              <td className="border border-black px-1 py-0.5">{i + 1}</td>
              <td className="border border-black px-1 py-0.5 font-semibold">{surnameFirst(r.buyerName)}</td>
              <td className="border border-black px-1 py-0.5 font-mono">{r.idNumber ?? ""}</td>
              <td className="border border-black px-1 py-0.5 font-mono">#{r.code}</td>
              <td className="border border-black px-1 py-0.5">{r.items.map((l) => `${l.quantity}× ${l.name}${l.variant ? ` (${l.variant})` : ""}`).join("; ")}</td>
              <td className="border border-black px-1 py-0.5">{r.pickupDate ?? "—"}</td>
              <td className="border border-black px-1 py-0.5">{r.balance > 0 && r.status !== "completed" ? peso(r.balance) : ""}</td>
              <td className="border border-black px-1 py-0.5">{r.session ? `${timeLabel(r.session.starts)}–${timeLabel(r.session.ends)}` : ""}</td>
              <td className="border border-black px-1 py-0.5">{r.proxy && r.proxy.status === "active" ? `${r.proxy.fullName} · ${r.proxy.idNumber}` : ""}</td>
              <td className="border border-black px-1 py-0.5 text-center">{r.status === "completed" ? "✓" : "☐"}</td>
              <td className="w-28 border border-black px-1 py-0.5" />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
