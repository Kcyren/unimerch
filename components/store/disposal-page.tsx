"use client"

import { startTransition, useCallback, useEffect, useMemo, useState } from "react"
import { Loader2, PackageX, Plus, Trash2, Undo2 } from "lucide-react"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import type { DashboardCtx } from "@/lib/modules"

/** How an item left the office */
const METHODS = [
  ["thrown_away", "Thrown Away"], ["recycled", "Recycled"], ["returned_to_supplier", "Returned to Supplier"],
  ["donated", "Donated"], ["repaired", "Repaired"], ["other", "Other"],
] as const
const METHOD_LABEL = Object.fromEntries(METHODS) as Record<string, string>
const SOURCE_LABEL = { branch_return: "Branch Return", refund: "Refund (came back damaged)", manual: "Added by Supply Office" } as const

type Source = keyof typeof SOURCE_LABEL
type Row = {
  key: string; source: Source; sourceId: string | null; recordId: string | null
  item: string; quantity: number; reason: string | null; from: string; reportedAt: string
  status: "waiting" | "disposed"; method: string | null; note: string | null; disposedAt: string | null
}
type DisposalRecord = {
  id: string; source: Source; source_id: string | null; item: string; quantity: number; reason: string | null
  status: "waiting" | "disposed"; method: string | null; note: string | null; created_at: string; disposed_at: string | null
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })

/**
 * Disposal Monitoring (scripts/90): every damaged item the Supply Office holds, until it's disposed
 * of. Branch returns and damaged refund returns appear by themselves; staff can add other items.
 */
export function DisposalPage({ ctx }: { ctx: DashboardCtx }) {
  const storeId = ctx.storeId ?? ""
  const [rows, setRows] = useState<Row[] | null>(null)
  const [setupMissing, setSetupMissing] = useState(false)
  const [tab, setTab] = useState<"waiting" | "disposed">("waiting")
  const [source, setSource] = useState<"all" | Source>("all")
  const [query, setQuery] = useState("")
  const [disposing, setDisposing] = useState<Row | null>(null)
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    const supabase = createClient()
    const [recRes, returnsRes, refundsRes] = await Promise.all([
      supabase.from("disposal_records").select("id, source, source_id, item, quantity, reason, status, method, note, created_at, disposed_at").eq("store_id", storeId).order("created_at", { ascending: false }),
      supabase.from("branch_stock_requests").select("id, branch_store_id, product_name, quantity, fulfilled_quantity, reason, note, reviewed_at, created_at").eq("kind", "return").eq("status", "approved").order("created_at", { ascending: false }).limit(500),
      supabase.from("order_refunds").select("id, items, reason, created_at, order_id").eq("store_id", storeId).eq("return_condition", "damaged").order("created_at", { ascending: false }).limit(500),
    ])
    if (recRes.error && /disposal_records/.test(recRes.error.message)) { setSetupMissing(true); setRows([]); return }
    const records = (recRes.data ?? []) as DisposalRecord[]
    const bySource = new Map(records.filter((r) => r.source_id).map((r) => [`${r.source}:${r.source_id}`, r]))

    // Branch names, and the items of damaged refunds
    const returns = (returnsRes.data ?? []) as { id: string; branch_store_id: string; product_name: string; quantity: number; fulfilled_quantity: number | null; reason: string | null; note: string | null; reviewed_at: string | null; created_at: string }[]
    const refunds = (refundsRes.data ?? []) as { id: string; items: { order_item_id: string; qty: number }[] | null; reason: string; created_at: string; order_id: string }[]
    const branchIds = [...new Set(returns.map((r) => r.branch_store_id))]
    const lineIds = [...new Set(refunds.flatMap((r) => (r.items ?? []).map((i) => i.order_item_id)))]
    const [branchRes, lineRes] = await Promise.all([
      branchIds.length ? supabase.from("seller_profiles").select("id, org_name").in("id", branchIds) : Promise.resolve({ data: [] }),
      lineIds.length ? supabase.from("order_items").select("id, product_name, variant").in("id", lineIds) : Promise.resolve({ data: [] }),
    ])
    const branchName = new Map(((branchRes.data ?? []) as { id: string; org_name: string }[]).map((b) => [b.id, b.org_name]))
    const lineName = new Map(((lineRes.data ?? []) as { id: string; product_name: string; variant: string | null }[]).map((l) => [l.id, l.product_name + (l.variant ? ` (${l.variant})` : "")]))

    const withRecord = (base: Omit<Row, "recordId" | "status" | "method" | "note" | "disposedAt">): Row => {
      const r = base.sourceId ? bySource.get(`${base.source}:${base.sourceId}`) : undefined
      return { ...base, recordId: r?.id ?? null, status: r?.status ?? "waiting", method: r?.method ?? null, note: r?.note ?? null, disposedAt: r?.disposed_at ?? null }
    }
    const list: Row[] = [
      ...returns.map((r) => withRecord({
        key: `branch_return:${r.id}`, source: "branch_return", sourceId: r.id, item: r.product_name || "Item",
        quantity: r.fulfilled_quantity ?? r.quantity, reason: [r.reason, r.note].filter(Boolean).join(" · ") || null,
        from: branchName.get(r.branch_store_id) ?? "Branch", reportedAt: r.reviewed_at ?? r.created_at,
      })),
      ...refunds.map((r) => withRecord({
        key: `refund:${r.id}`, source: "refund", sourceId: r.id,
        item: (r.items ?? []).map((i) => `${lineName.get(i.order_item_id) ?? "Item"} × ${i.qty}`).join(", ") || "Refunded items",
        quantity: Math.max(1, (r.items ?? []).reduce((n, i) => n + (i.qty || 0), 0)), reason: r.reason,
        from: `Order #${r.order_id.slice(0, 8)}`, reportedAt: r.created_at,
      })),
      ...records.filter((r) => r.source === "manual").map((r): Row => ({
        key: `manual:${r.id}`, source: "manual", sourceId: null, recordId: r.id, item: r.item, quantity: r.quantity, reason: r.reason,
        from: "Supply Office", reportedAt: r.created_at, status: r.status, method: r.method, note: r.note, disposedAt: r.disposed_at,
      })),
    ].sort((a, b) => b.reportedAt.localeCompare(a.reportedAt))
    setRows(list)
  }, [storeId])

  useEffect(() => { startTransition(() => { void load() }) }, [load])

  const q = query.trim().toLowerCase()
  const inView = useMemo(() => (rows ?? []).filter((r) => (source === "all" || r.source === source)
    && (!q || r.item.toLowerCase().includes(q) || r.from.toLowerCase().includes(q))), [rows, source, q])
  const shown = inView.filter((r) => r.status === tab)
  const count = (s: Row["status"]) => inView.filter((r) => r.status === s).length
  const units = (s: Row["status"]) => inView.filter((r) => r.status === s).reduce((n, r) => n + r.quantity, 0)

  async function undo(r: Row) {
    if (!r.recordId) return
    const { error } = await createClient().from("disposal_records").update({ status: "waiting" }).eq("id", r.recordId)
    if (error) { toast({ title: "Not changed", description: error.message, variant: "error" }); return }
    toast({ title: "Back to For Disposal", variant: "success" })
    void load()
  }

  return (
    <ManagementShell ctx={ctx}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <PageHeading title="Disposal Monitoring" description="Damaged items that can't be sold, from branch returns, damaged refund returns and your own checks, until they're disposed of." />
        <Button onClick={() => setAdding(true)} className="shrink-0 gap-1.5" disabled={setupMissing}><Plus className="size-4" />Add Item</Button>
      </div>

      {setupMissing && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          Disposal Monitoring needs scripts/90_disposal_monitoring.sql. Ask the admin to run it in Supabase.
        </p>
      )}

      <div className="mt-5 grid grid-cols-2 gap-3 sm:max-w-md">
        {(["waiting", "disposed"] as const).map((s) => (
          <button key={s} type="button" onClick={() => setTab(s)} aria-pressed={tab === s}
            className={cn("rounded-2xl border p-4 text-left transition-colors", tab === s ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted/40")}>
            <p className="text-xs font-semibold text-muted-foreground">{s === "waiting" ? "For Disposal" : "Disposed"}</p>
            <p className={cn("mt-1 font-serif text-2xl font-bold", s === "waiting" && count(s) ? "text-amber-700 dark:text-amber-300" : "text-foreground")}>{count(s)}</p>
            <p className="text-[11px] text-muted-foreground">{units(s)} unit{units(s) === 1 ? "" : "s"}</p>
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search item, branch or order" aria-label="Search" className="h-9 sm:max-w-xs" />
        <select value={source} onChange={(e) => setSource(e.target.value as typeof source)} aria-label="Where it came from"
          className="h-9 rounded-md border border-input bg-background px-2 text-sm sm:w-64">
          <option value="all">All Sources</option>
          {(Object.keys(SOURCE_LABEL) as Source[]).map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
        </select>
      </div>

      <div className="mt-4 max-w-3xl space-y-2">
        {rows === null ? (
          <Loader2 className="mx-auto my-10 size-6 animate-spin text-primary" />
        ) : shown.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
            <PackageX className="mx-auto size-8 text-muted-foreground/40" />
            <p className="mt-3 text-sm text-muted-foreground">{tab === "waiting" ? "Nothing waiting to be disposed of." : "Nothing disposed of yet."}</p>
          </div>
        ) : shown.map((r) => (
          <div key={r.key} className="flex flex-wrap items-start gap-3 rounded-2xl border border-border bg-card p-4">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{r.item} <span className="text-muted-foreground">· {r.quantity} unit{r.quantity === 1 ? "" : "s"}</span></p>
              <p className="mt-0.5 text-xs text-muted-foreground">{SOURCE_LABEL[r.source]} · {r.from} · {day(r.reportedAt)}</p>
              {r.reason && <p className="mt-1 text-xs">Why: {r.reason.replace(/_/g, " ")}</p>}
              {r.status === "disposed" && (
                <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
                  {METHOD_LABEL[r.method ?? "other"]}{r.disposedAt ? ` on ${day(r.disposedAt)}` : ""}{r.note ? ` · ${r.note}` : ""}
                </p>
              )}
            </div>
            {r.status === "waiting"
              ? <Button size="sm" onClick={() => setDisposing(r)} className="gap-1.5"><Trash2 className="size-3.5" />Mark Disposed</Button>
              : <Button size="sm" variant="ghost" onClick={() => { void undo(r) }} className="gap-1.5 text-muted-foreground"><Undo2 className="size-3.5" />Undo</Button>}
          </div>
        ))}
      </div>

      {disposing && <DisposeDialog row={disposing} storeId={storeId} onClose={() => setDisposing(null)} onDone={() => { setDisposing(null); void load() }} />}
      {adding && <AddDialog storeId={storeId} onClose={() => setAdding(false)} onDone={() => { setAdding(false); setTab("waiting"); void load() }} />}
    </ManagementShell>
  )
}

function DisposeDialog({ row, storeId, onClose, onDone }: { row: Row; storeId: string; onClose: () => void; onDone: () => void }) {
  const [method, setMethod] = useState<string>("thrown_away")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setBusy(true); setError(null)
    const supabase = createClient()
    const patch = { status: "disposed", method, note: note.trim() || null }
    const { error: err } = row.recordId
      ? await supabase.from("disposal_records").update(patch).eq("id", row.recordId)
      : await supabase.from("disposal_records").insert({ store_id: storeId, source: row.source, source_id: row.sourceId, item: row.item.slice(0, 200), quantity: row.quantity, reason: row.reason?.slice(0, 300) ?? null, ...patch })
    setBusy(false)
    if (err) { setError(err.message); return }
    toast({ title: "Marked as disposed", description: row.item, variant: "success" })
    onDone()
  }
  return (
    <Dialog open onClose={onClose} title="Mark Disposed" size="sm" description={`${row.item} · ${row.quantity} unit${row.quantity === 1 ? "" : "s"}`}
      footer={<div className="flex w-full justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => { void save() }} className="gap-1.5">{busy && <Loader2 className="size-4 animate-spin" />}Mark Disposed</Button></div>}>
      <div className="space-y-3 text-sm">
        <fieldset>
          <legend className="text-xs font-medium">How was it disposed of?</legend>
          <div className="mt-1 grid grid-cols-2 gap-1.5">
            {METHODS.map(([v, l]) => (
              <label key={v} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-xs", method === v ? "border-primary bg-primary/5" : "border-border")}>
                <input type="radio" name="method" value={v} checked={method === v} onChange={() => setMethod(v)} className="accent-primary" />{l}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-xs font-medium">Note (optional)
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Picked up by the supplier, receipt #123" className="mt-1" />
        </label>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </Dialog>
  )
}

function AddDialog({ storeId, onClose, onDone }: { storeId: string; onClose: () => void; onDone: () => void }) {
  const [item, setItem] = useState("")
  const [quantity, setQuantity] = useState("1")
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    const qty = Number(quantity)
    if (!item.trim()) { setError("Name the item."); return }
    if (!Number.isInteger(qty) || qty < 1) { setError("Enter how many (a whole number)."); return }
    setBusy(true); setError(null)
    const { error: err } = await createClient().from("disposal_records").insert({ store_id: storeId, source: "manual", item: item.trim().slice(0, 200), quantity: qty, reason: reason.trim() || null, status: "waiting" })
    setBusy(false)
    if (err) { setError(err.message); return }
    toast({ title: "Added to For Disposal", description: item.trim(), variant: "success" })
    onDone()
  }
  return (
    <Dialog open onClose={onClose} title="Add Item for Disposal" size="sm" description="A damaged or unsellable item found in storage."
      footer={<div className="flex w-full justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => { void save() }} className="gap-1.5">{busy && <Loader2 className="size-4 animate-spin" />}Add</Button></div>}>
      <div className="space-y-3 text-sm">
        <label className="block text-xs font-medium">Item
          <Input value={item} onChange={(e) => setItem(e.target.value)} maxLength={200} placeholder="e.g. PE shirt, size M" className="mt-1" />
        </label>
        <label className="block text-xs font-medium">How many
          <Input type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="mt-1 w-28" />
        </label>
        <label className="block text-xs font-medium">Why (optional)
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Water damage in storage" className="mt-1" />
        </label>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </Dialog>
  )
}
