"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Image from "@/components/ui/smart-image"
import { BadgePercent, CalendarClock, Check, Loader2, Package, Plus, Search, StopCircle, Trash2, Users, X } from "lucide-react"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PhotoViewer } from "@/components/ui/photo-viewer"
import { createClient } from "@/lib/supabase/client"
import type { DashboardCtx } from "@/lib/modules"
import { cn } from "@/lib/utils"
import { CAMPUS_LABELS } from "@/lib/roles"
import { STORE_CAMPUSES, collegesFor } from "@/lib/campus-catalog"
import { SALE_BUYER_TYPES, salePrice, saleStatus, type StoreSale } from "@/lib/sales"
import { saleAudience, saleUnitsUsed } from "@/lib/sales-data"
import { confirmAction } from "@/components/ui/confirm"
import { noop } from "@/lib/noop"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Fn, With } from "@/lib/types"

type Product = { id: string; name: string; image_url: string | null; price: number; price_max: number | null; badge: string }
type Sale = With<StoreSale, { product_ids: string[]; used?: number }>
/** What a sale did (scripts/58): orders, pieces, money taken and discount given (cancelled orders excluded) */
type SaleResult = { orders: number; pieces: number; revenue: number; discount: number }
type Draft = {
  id?: string
  started: boolean
  name: string
  percent: string
  starts_at: string
  ends_at: string
  products: string[]
  buyer_types: string[]
  campuses: string[]
  colleges: string[]
  max_per_buyer: string
  max_units: string
}

const MAX_DAYS = 60
/** Ended sales shown before "Show older" */
const ENDED_SHOWN = 3
const SALE_COLUMNS = "id, store_id, name, percent_off, starts_at, ends_at, buyer_types, campuses, colleges, max_per_buyer, max_units, ended_early_at, ended_reason, store_sale_products(product_id)"

function local(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
const fmt = (iso: string) => new Date(iso).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`
const STATUS_STYLE = {
  live: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  scheduled: "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300",
  ended: "bg-muted text-muted-foreground",
}

function errorText(err: unknown) {
  return err instanceof Error ? err.message : String((err as { message?: string } | null)?.message ?? err)
}

type SaleNumbers = { percent: number; starts: Date; ends: Date; perBuyer: number | null; total: number | null }

/** What is wrong with the sale, if anything */
function saleProblem(draft: Draft, { percent, starts, ends, perBuyer, total }: SaleNumbers): string | null {
  if (draft.name.trim().length < 2) return "Name the sale, e.g. Anniversary Sale."
  if (!(percent >= 1 && percent <= 90)) return "The discount must be from 1% to 90%."
  if (!(ends > starts)) return "The end must be after the start."
  if (ends.getTime() - starts.getTime() > MAX_DAYS * 86_400_000) return `A sale can run for at most ${MAX_DAYS} days.`
  if (ends.getTime() <= Date.now()) return "The end must be in the future."
  if (draft.products.length === 0) return "Choose at least one product."
  const badLimit = [perBuyer, total].some((limit) => limit !== null && !(limit >= 1))
  return badLimit ? "Limits must be at least 1, or left empty." : null
}

/** Products on a sale: adds the new ones, removes the dropped ones */
async function saveSaleProducts(supabase: SupabaseClient, { saleId, isNew, before, products }: { saleId: string; isNew: boolean; before: string[]; products: string[] }) {
  const add = products.filter((p) => !before.includes(p))
  const drop = before.filter((p) => !products.includes(p))
  if (add.length) {
    const { error: err } = await supabase.from("store_sale_products").insert(add.map((product_id) => ({ sale_id: saleId, product_id })))
    if (err) {
      if (isNew) await supabase.from("store_sales").delete().eq("id", saleId) // don't leave an empty new sale behind
      throw err
    }
  }
  if (drop.length) {
    const { error: err } = await supabase.from("store_sale_products").delete().eq("sale_id", saleId).in("product_id", drop)
    if (err) throw err
  }
}

/**
 * Store sales (scripts/53): pick products, set % off and dates, and optionally who can get it and how
 * many pieces. BAO is notified (no approval). Checkout applies the price; buyers see it everywhere.
 */
export function StoreSales({ ctx }: { ctx: DashboardCtx }) {
  const storeId = ctx.storeId ?? ""
  const [sales, setSales] = useState<Sale[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [now, setNow] = useState(0)
  const [viewing, setViewing] = useState<string | null>(null)
  const [results, setResults] = useState<Map<string, SaleResult>>(new Map())

  const load = useCallback(async () => {
    const supabase = createClient()
    const [{ data, error: err }, { data: prods }] = await Promise.all([
      supabase.from("store_sales").select(SALE_COLUMNS).eq("store_id", storeId).order("starts_at", { ascending: false }).limit(100),
      supabase.from("products").select("id, name, image_url, price, price_max, badge").eq("seller_id", storeId).eq("status", "approved").order("name"),
    ])
    setNow(Date.now())
    setLoading(false)
    if (err) { setUnavailable(true); return }
    const rows = (data as unknown as With<StoreSale, { store_sale_products: { product_id: string }[] | null }>[])
      .map(({ store_sale_products, ...s }) => ({ ...s, product_ids: (store_sale_products ?? []).map((p) => p.product_id) }))
    // Pieces sold at the sale price, for sales that are live or over
    const withUsed = await Promise.all(rows.map(async (s) => saleStatus(s) === "scheduled" ? s : { ...s, used: (await saleUnitsUsed(supabase, s.id)).total }))
    setSales(withUsed)
    // Results per sale; empty until scripts/58 runs
    const { data: res } = await supabase.rpc("sale_results", { p_store: storeId })
    setResults(new Map(((res ?? []) as { sale_id: string; orders: number; pieces: number; revenue: number; discount: number }[])
      .map((r) => [r.sale_id, { orders: Number(r.orders), pieces: Number(r.pieces), revenue: Number(r.revenue), discount: Number(r.discount) }])))
    setProducts(((prods ?? []) as Product[]).map((p) => ({ ...p, price: Number(p.price), price_max: p.price_max == null ? null : Number(p.price_max) })))
  }, [storeId])

  useEffect(() => { const t = setTimeout(() => { void load() }, 0); return () => clearTimeout(t) }, [load])

  function startNew() {
    const start = new Date()
    setError(null); setNotice(null)
    setDraft({ started: false, name: "", percent: "10", starts_at: local(start), ends_at: local(new Date(start.getTime() + 7 * 86_400_000)),
      products: [], buyer_types: [], campuses: [], colleges: [], max_per_buyer: "", max_units: "" })
  }

  function edit(s: Sale) {
    setError(null); setNotice(null)
    setDraft({ id: s.id, started: saleStatus(s) !== "scheduled", name: s.name, percent: String(s.percent_off),
      starts_at: local(new Date(s.starts_at)), ends_at: local(new Date(s.ends_at)), products: s.product_ids,
      buyer_types: s.buyer_types, campuses: s.campuses, colleges: s.colleges,
      max_per_buyer: s.max_per_buyer ? String(s.max_per_buyer) : "", max_units: s.max_units ? String(s.max_units) : "" })
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!draft) return
    const percent = Math.round(Number(draft.percent))
    const starts = new Date(draft.starts_at), ends = new Date(draft.ends_at)
    const limit = (v: string) => (v.trim() ? Math.round(Number(v)) : null)
    const perBuyer = limit(draft.max_per_buyer), total = limit(draft.max_units)
    const problem = saleProblem(draft, { percent, starts, ends, perBuyer, total })
    if (problem) { setError(problem); return }

    setBusy(true); setError(null)
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    const row = {
      name: draft.name.trim(), starts_at: starts.toISOString(), ends_at: ends.toISOString(),
      buyer_types: draft.buyer_types, campuses: draft.campuses, colleges: draft.colleges,
      max_per_buyer: perBuyer, max_units: total,
      ...(draft.started ? {} : { percent_off: percent }),
    }
    try {
      let id = draft.id
      if (id) {
        const { error: err } = await supabase.from("store_sales").update(row).eq("id", id)
        if (err) throw err
      } else {
        const { data, error: err } = await supabase.from("store_sales").insert({ ...row, percent_off: percent, store_id: storeId, created_by: user?.id }).select("id").single()
        if (err) throw err
        id = data.id as string
      }
      await saveSaleProducts(supabase, { saleId: id, isNew: !draft.id, before: sales.find((s) => s.id === id)?.product_ids ?? [], products: draft.products })
      await supabase.rpc("announce_store_sale", { p_sale: id, p_changed: !!draft.id })
      // A sale that starts now alerts the shop's followers straight away (scripts/54; ignored until it runs)
      await supabase.rpc("notify_sale_followers").then(noop, noop)
      setNotice(draft.id ? "Sale updated. BAO was notified." : "Sale saved. BAO was notified, and buyers see it once it starts.")
      setDraft(null)
      void load()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  async function endNow(s: Sale) {
    const scheduled = saleStatus(s) === "scheduled"
    if (!(await confirmAction(scheduled ? `Delete the scheduled sale "${s.name}"?` : `End "${s.name}" now? Prices go back to normal right away.`))) return
    const supabase = createClient()
    const { error: err } = scheduled
      ? await supabase.from("store_sales").delete().eq("id", s.id)
      : await supabase.rpc("end_store_sale", { p_sale: s.id, p_reason: null })
    if (err) { setError(err.message); return }
    void load()
  }

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const groups = (["live", "scheduled", "ended"] as const).map((g) => ({ g, rows: sales.filter((s) => saleStatus(s, now || undefined) === g) }))
  // Ended sales pile up over the semesters: the latest few show, the rest on request
  const [showAllEnded, setShowAllEnded] = useState(false)

  return (
    <ManagementShell ctx={ctx}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeading title="Sales & Discounts" description="Run a sale on chosen products, like an anniversary sale. BAO is notified; buyers see the sale price everywhere and pay it at checkout." />
        {!draft && !unavailable && <Button onClick={startNew} className="gap-1.5"><Plus className="size-4" />New sale</Button>}
      </div>

      {unavailable && <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">Sales need <code>scripts/53_store_sales.sql</code>. Ask the admin to run it in Supabase.</p>}
      {error && <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">{notice}</p>}

      {draft && (
        <SaleForm draft={draft} setDraft={setDraft} products={products} busy={busy} onSubmit={(e) => { void save(e) }} onCancel={() => setDraft(null)} onView={setViewing}
          takenBy={(productId) => sales.find((s) => s.id !== draft.id && s.product_ids.includes(productId) && saleStatus(s, now || undefined) !== "ended"
            && new Date(s.starts_at) < new Date(draft.ends_at) && new Date(draft.starts_at) < new Date(s.ends_at))?.name ?? null} />
      )}

      <div className="mt-6 space-y-6">
        {loading ? [1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-muted" />)
          : !unavailable && sales.length === 0 && !draft ? (
            <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
              <BadgePercent className="mx-auto size-8 text-muted-foreground/40" />
              <p className="mt-3 text-sm text-muted-foreground">No sales yet. Start one for an anniversary, a holiday, or to clear stock.</p>
            </div>
          ) : groups.filter((x) => x.rows.length).map(({ g, rows }) => (
            <section key={g}>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g === "live" ? "Live now" : g === "scheduled" ? "Scheduled" : `Ended (${rows.length})`}</h2>
              <div className="space-y-3">
                {(g === "ended" && !showAllEnded ? rows.slice(0, ENDED_SHOWN) : rows).map((s) => {
                  const audience = saleAudience(s)
                  return (
                    <div key={s.id} className="rounded-2xl border border-border bg-card p-4 shadow-sm">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 font-semibold">
                            {s.name}
                            <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">−{s.percent_off}%</span>
                            <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize", STATUS_STYLE[g])}>{g === "live" ? "Live" : g}</span>
                          </p>
                          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><CalendarClock className="size-3.5" />{fmt(s.starts_at)} → {s.ended_early_at ? `ended ${fmt(s.ended_early_at)}` : fmt(s.ends_at)}</p>
                          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><Users className="size-3.5" />{audience ? `For ${audience}` : "Everyone"}
                            {s.max_per_buyer && ` · max ${s.max_per_buyer} per buyer`}{s.max_units && ` · first ${s.max_units} pieces`}
                          </p>
                          {g !== "scheduled" && (() => {
                            const r = results.get(s.id) ?? { orders: 0, pieces: s.used ?? 0, revenue: 0, discount: 0 }
                            return (
                              <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                                {[["Orders", String(r.orders)], ["Pieces sold", String(r.pieces)], ["Revenue", peso(r.revenue)], ["Discount given", peso(r.discount)]].map(([k, v]) => (
                                  <div key={k} className="rounded-lg bg-muted/50 px-2.5 py-1.5">
                                    <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{k}</dt>
                                    <dd className="text-sm font-bold tabular-nums">{v}</dd>
                                  </div>
                                ))}
                              </dl>
                            )
                          })()}
                        </div>
                        {g !== "ended" && (
                          <div className="flex gap-1">
                            <Button size="sm" variant="outline" onClick={() => edit(s)}>Edit</Button>
                            <Button size="sm" variant="outline" onClick={() => { void endNow(s) }} className="gap-1 border-destructive/30 text-destructive hover:bg-destructive/5">
                              {g === "scheduled" ? <><Trash2 className="size-3.5" />Delete</> : <><StopCircle className="size-3.5" />End now</>}
                            </Button>
                          </div>
                        )}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {s.product_ids.map((id) => {
                          const p = productById.get(id)
                          return (
                            <span key={id} className="flex items-center gap-1.5 rounded-full border border-border bg-background py-0.5 pl-0.5 pr-2.5 text-xs">
                              <span className="relative size-6 overflow-hidden rounded-full bg-muted">{p?.image_url && <Image src={p.image_url} alt="" fill className="object-cover" sizes="24px" />}</span>
                              {p?.name ?? "Product no longer listed"}
                              {p && <span className="text-muted-foreground">{peso(salePrice(p.price, s.percent_off))}</span>}
                            </span>
                          )
                        })}
                      </div>
                      {s.ended_early_at && s.ended_reason && <p className="mt-2 text-xs text-muted-foreground">Ended early: {s.ended_reason}</p>}
                    </div>
                  )
                })}
              </div>
              {g === "ended" && rows.length > ENDED_SHOWN && (
                <button type="button" onClick={() => setShowAllEnded((v) => !v)}
                  className="mt-3 w-full rounded-xl border border-border bg-card py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
                  {showAllEnded ? "Show fewer" : `Show ${rows.length - ENDED_SHOWN} older ended ${rows.length - ENDED_SHOWN === 1 ? "sale" : "sales"}`}
                </button>
              )}
            </section>
          ))}
      </div>
      {viewing && <PhotoViewer photos={[{ src: viewing, alt: "Product photo" }]} initialIndex={0} onClose={() => setViewing(null)} />}
    </ManagementShell>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={cn("inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
      {on && <Check className="size-3" />}{children}
    </button>
  )
}

function SaleForm({ draft, setDraft, products, busy, onSubmit, onCancel, onView, takenBy }: {
  draft: Draft
  setDraft: Fn<[d: Draft]>
  products: Product[]
  busy: boolean
  onSubmit: Fn<[e: React.FormEvent]>
  onCancel: () => void
  onView: Fn<[src: string]>
  takenBy: Fn<[productId: string], string | null>
}) {
  const [kind, setKind] = useState<"all" | "stock" | "preorder">("all")
  const [query, setQuery] = useState("")
  const toggle = (key: "products" | "buyer_types" | "campuses" | "colleges", value: string) =>
    setDraft({ ...draft, [key]: draft[key].includes(value) ? draft[key].filter((v) => v !== value) : [...draft[key], value] })
  const percent = Math.round(Number(draft.percent)) || 0
  const q = query.trim().toLowerCase()
  const shown = products.filter((p) => (kind === "all" || (kind === "preorder") === (p.badge === "Pre-Order")) && (!q || p.name.toLowerCase().includes(q)))
  const colleges = draft.campuses.length ? draft.campuses.flatMap((c) => collegesFor(c, { forStores: true })) : STORE_CAMPUSES.flatMap((c) => collegesFor(c, { forStores: true }))
  const sample = products.find((p) => draft.products.includes(p.id))

  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-5 rounded-2xl border border-primary/15 bg-card p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-serif text-base font-semibold">{draft.id ? "Edit sale" : "New sale"}</h2>
        <button type="button" onClick={onCancel} className="rounded-lg p-1 text-muted-foreground hover:bg-muted" aria-label="Close"><X className="size-4" /></button>
      </div>

      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor="sale-name">Sale name</Label>
          <Input id="sale-name" maxLength={60} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. 10th Anniversary Sale" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sale-pct">Discount (%)</Label>
          <Input id="sale-pct" type="number" min={1} max={90} disabled={draft.started} value={draft.percent} onChange={(e) => setDraft({ ...draft, percent: e.target.value })} />
          <p className="text-xs text-muted-foreground">
            {draft.started ? "Fixed once the sale starts." : sample && percent >= 1 && percent <= 90 ? <>e.g. {sample.name}: {peso(sample.price)} → <span className="font-semibold text-rose-600 dark:text-rose-400">{peso(salePrice(sample.price, percent))}</span></> : "1% to 90%."}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sale-start">Starts</Label>
          <Input id="sale-start" type="datetime-local" disabled={draft.started} value={draft.starts_at} onChange={(e) => setDraft({ ...draft, starts_at: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sale-end">Ends</Label>
          <Input id="sale-end" type="datetime-local" value={draft.ends_at} onChange={(e) => setDraft({ ...draft, ends_at: e.target.value })} />
        </div>
      </div>

      {/* Products */}
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Products on sale <span className="font-normal text-muted-foreground">({draft.products.length} chosen)</span></legend>
        <div className="flex flex-wrap items-center gap-2">
          <Chip on={kind === "all"} onClick={() => setKind("all")}>All</Chip>
          <Chip on={kind === "stock"} onClick={() => setKind("stock")}>Available items</Chip>
          <Chip on={kind === "preorder"} onClick={() => setKind("preorder")}>Pre-orders</Chip>
          <div className="relative min-w-40 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search products" className="h-8 pl-8 text-xs" />
          </div>
          {shown.length > 0 && (
            <button type="button" className="text-xs font-medium text-primary hover:underline"
              onClick={() => setDraft({ ...draft, products: [...new Set([...draft.products, ...shown.filter((p) => !takenBy(p.id)).map((p) => p.id)])] })}>
              Select all shown
            </button>
          )}
        </div>
        {products.length === 0 ? <p className="text-xs text-muted-foreground">No live products yet. Products can go on sale once BAO approves them.</p> : (
          <div className="grid max-h-80 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {shown.map((p) => {
              const taken = takenBy(p.id)
              const on = draft.products.includes(p.id)
              return (
                <div key={p.id} className={cn("flex items-center gap-2 rounded-xl border p-2", on ? "border-primary bg-primary/5" : "border-border", taken && "opacity-50")}>
                  <button type="button" onClick={() => p.image_url && onView(p.image_url)} disabled={!p.image_url} aria-label={`View photo of ${p.name}`}
                    className="relative size-11 shrink-0 overflow-hidden rounded-lg bg-muted">
                    {p.image_url ? <Image src={p.image_url} alt="" fill className="object-cover" sizes="44px" /> : <Package className="m-auto mt-3 size-5 text-muted-foreground/40" />}
                  </button>
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{p.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {p.badge === "Pre-Order" ? "Pre-order · " : ""}{peso(p.price)}
                        {percent >= 1 && percent <= 90 && <> → <span className="font-semibold text-rose-600 dark:text-rose-400">{peso(salePrice(p.price, percent))}</span></>}
                        {taken && <> · in “{taken}”</>}
                      </span>
                    </span>
                    <input type="checkbox" className="size-4 accent-primary" checked={on} disabled={!!taken && !on} onChange={() => toggle("products", p.id)} />
                  </label>
                </div>
              )
            })}
          </div>
        )}
      </fieldset>

      {/* Who can get it */}
      <fieldset className="space-y-2 rounded-xl border border-border bg-muted/20 p-3">
        <legend className="px-1 text-sm font-semibold">Who can get the sale price <span className="font-normal text-muted-foreground">(optional, leave empty for everyone)</span></legend>
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Buyer type</p>
          <div className="flex flex-wrap gap-1.5">
            {SALE_BUYER_TYPES.map((t) => <Chip key={t.id} on={draft.buyer_types.includes(t.id)} onClick={() => toggle("buyer_types", t.id)}>{t.id === "guest" ? "Guests (not verified)" : `Verified ${t.plural}`}</Chip>)}
          </div>
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Campus</p>
          <div className="flex flex-wrap gap-1.5">
            {STORE_CAMPUSES.map((c) => <Chip key={c} on={draft.campuses.includes(c)} onClick={() => toggle("campuses", c)}>{CAMPUS_LABELS[c]}</Chip>)}
          </div>
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">College</p>
          <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
            {colleges.map((c) => <Chip key={c.code} on={draft.colleges.includes(c.code)} onClick={() => toggle("colleges", c.code)}>{c.abbr}</Chip>)}
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">Students, faculty and staff count only once verified. Campus and college come from the buyer&apos;s profile.</p>
      </fieldset>

      {/* Limits */}
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-semibold">Limits <span className="font-normal text-muted-foreground">(optional)</span></legend>
        <div className="space-y-1.5">
          <Label htmlFor="sale-per-buyer" className="text-xs">Max pieces per buyer at the sale price</Label>
          <Input id="sale-per-buyer" type="number" min={1} value={draft.max_per_buyer} onChange={(e) => setDraft({ ...draft, max_per_buyer: e.target.value })} placeholder="No limit" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sale-units" className="text-xs">Total sale pieces (first come, first served)</Label>
          <Input id="sale-units" type="number" min={1} value={draft.max_units} onChange={(e) => setDraft({ ...draft, max_units: e.target.value })} placeholder="No limit" />
        </div>
        <p className="text-[11px] text-muted-foreground sm:col-span-2">Pieces over a limit are charged the normal price.</p>
      </fieldset>

      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />}{draft.id ? "Save changes" : "Start sale"}</Button>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}
