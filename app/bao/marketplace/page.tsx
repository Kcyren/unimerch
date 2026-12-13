import Link from "next/link"
import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading, StatGrid, type Stat } from "@/components/management/dashboard-ui"
import { ProductControl } from "@/components/bao/product-control"
import { CheckSquare, Clock, Search, ShieldAlert, Store } from "lucide-react"
import { peso, storeNames } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { CAMPUS_LABELS } from "@/lib/roles"
import { loadVariants, priceRangeLabel } from "@/lib/variants"
import { StockList, type StockItem } from "@/components/store/stock-list"
import { RunningSales } from "@/components/bao/running-sales"
import { must } from "@/lib/must"
import { lookUp } from "@/lib/look-up"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { DashboardCtx } from "@/lib/modules"

const FILTERS = [
  { key: "approved", label: "Live" },
  { key: "pending", label: "Pending" },
  { key: "ended", label: "Sale ended" },
  { key: "rejected", label: "Rejected" },
  { key: "pulled", label: "Pulled out" },
  { key: "all", label: "All" },
] as const

type Row = {
  id: string; name: string; category: string; price: number; stock: number; status: string; badge: string
  seller_id: string; image_url: string | null; is_restricted: boolean | null; has_logo: boolean | null; pulled_reason?: string | null; sell_until?: string | null
}

async function loadMonitoredProducts({ selectedStore, campus, storesInCampus, status, q, supabase, campusOf, ctx, stores }: { selectedStore: string; campus: string; storesInCampus: { id: string; org_name: string; campus: string | null }[]; status: string; q: string; supabase: SupabaseClient; campusOf: Map<string, string | null>; ctx: DashboardCtx; stores: { id: string; org_name: string; campus: string | null }[] }) {
  const scope: string[] | null = selectedStore ? [selectedStore] : campus ? storesInCampus.map((s) => s.id) : null
  const NONE = "00000000-0000-0000-0000-000000000000"
  const scopeIds = scope ? (scope.length ? scope : [NONE]) : null

  const params = (over: Record<string, string>) => {
    const qs = new URLSearchParams({ status, ...(q ? { q } : {}), ...(campus ? { campus } : {}), ...(selectedStore ? { store: selectedStore } : {}), ...over })
    for (const [k, v] of [...qs.entries()]) if (!v) qs.delete(k)
    return `/bao/marketplace?${qs.toString()}`
  }

  const cols = "id, name, category, price, stock, status, badge, seller_id, image_url, is_restricted, has_logo, sell_until"
  const build = (withPulled: boolean) => {
    let query = supabase.from("products").select(withPulled ? `${cols}, pulled_reason` : cols).order("created_at", { ascending: false }).limit(200)
    if (scopeIds) query = query.in("seller_id", scopeIds)
    if (status === "ended") query = query.eq("status", "approved").lte("sell_until", new Date().toISOString())
    else if (status !== "all") query = query.eq("status", status)
    const term = q.trim().replace(/[,()%]/g, "")
    if (term) query = query.ilike("name", `%${term}%`)
    return query
  }
  let { data, error } = await build(true)
  if (error) ({ data, error } = await build(false))
  const rows = (data ?? []) as unknown as Row[]
  const names = await storeNames(supabase, rows.map((r) => r.seller_id))
  // Supply Office products (main and branches) aren't reviewed by BAO: no Pull out for them (scripts/103)
  const sellerIds = [...new Set(rows.map((r) => r.seller_id))]
  const { data: supplyDash } = sellerIds.length
    ? await supabase.from("dashboards").select("store_id").in("module", ["supply_office", "cashier"]).in("store_id", sellerIds)
    : { data: [] }
  const supplyStores = new Set(((supplyDash ?? []) as { store_id: string | null }[]).map((d) => d.store_id))
  const variantsByProduct = await loadVariants(supabase, rows.map((row) => row.id))
  if (!variantsByProduct) throw new Error("Could not load product variants for Product Monitor.")

  // Each product as a stock card. Warnings only for products buyers can buy now; pre-orders and
  // interest checks have no stock by design.
  const now = Date.parse(new Date().toISOString())
  const byId = new Map(rows.map((r) => [r.id, r]))
  const items: StockItem[] = rows.map((p) => ({
    id: p.id, name: p.name, image: p.image_url, stock: p.stock, href: `/bao/browse/${p.id}`,
    watch: p.status === "approved" && p.badge === "Available" && !(p.sell_until && Date.parse(p.sell_until) <= now),
    noStockLabel: p.stock > 0 ? null : p.badge === "Pre-Order" ? "Pre-order · no stock yet" : p.badge === "Interest Check" ? "Interest check · no stock" : null,
    subtitle: <>
      <span>{p.category} · {p.badge}</span>
      <Link href={`/bao/sellers/${p.seller_id}`} className="text-foreground/80 hover:text-primary hover:underline">{names.get(p.seller_id) ?? "Unknown store"}</Link>
      <span>{lookUp(CAMPUS_LABELS, campusOf.get(p.seller_id)) ?? "No campus set"}</span>
      {p.has_logo && <span className="rounded bg-gold/20 px-1.5 py-0.5 text-[11px] font-medium text-foreground">Official logo</span>}
      {p.is_restricted && <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">Restricted</span>}
      {p.status === "pulled" && p.pulled_reason && <span className="text-destructive">Pulled: {p.pulled_reason}</span>}
    </>,
    sizes: (variantsByProduct.get(p.id) ?? []).map((v) => ({ id: v.id, name: v.name, stock: v.stock, sku: v.sku, options: v.options, image: v.imageUrl ?? null, price: v.price })),
  }))

  const count = async (s: string) => {
    let query = supabase.from("products").select("id", { count: "exact", head: true }).eq("status", s)
    if (scopeIds) query = query.in("seller_id", scopeIds)
    return (await query).count ?? 0
  }
  const [live, pulled, pending] = await Promise.all([count("approved"), count("pulled"), count("pending")])
  const stats: Stat[] = [
    { label: "Live listings", value: live, icon: CheckSquare, hint: "Visible to buyers", accent: "green" },
    { label: "Pulled out", value: pulled, icon: ShieldAlert, hint: "Hidden for violations", accent: "red" },
    { label: "Pending approval", value: pending, icon: Clock, hint: "See Product Approvals", accent: "gold" },
    { label: "Stores listed", value: names.size, icon: Store, hint: campus ? lookUp(CAMPUS_LABELS, campus) ?? "No campus set" : "In this view", accent: "primary" },
  ]

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Product Monitor" description="Every listing across all stores. Pull out products that violate marketplace rules — they disappear from the marketplace until restored." />
      <RunningSales />
      <div className="mt-6"><StatGrid stats={stats} /></div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <div className="scrollbar-none flex max-w-full gap-1 overflow-x-auto rounded-xl border border-border bg-muted/40 p-1">
          {FILTERS.map((f) => (
            <Link key={f.key} href={params({ status: f.key })}
              className={cn("min-w-max rounded-lg px-3 py-1 text-sm font-medium", status === f.key ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {f.label}
            </Link>
          ))}
        </div>
      </div>

      {/* Filters: search + campus + organization (organizations are grouped by campus) */}
      <form className="mt-3 flex flex-wrap items-center gap-2" aria-label="Filter products">
        <input type="hidden" name="status" value={status} />
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input name="q" defaultValue={q} placeholder="Search products" aria-label="Search products" className="h-9 w-full rounded-xl border border-input bg-background pl-9 pr-3 text-sm" />
        </div>
        <select name="campus" defaultValue={campus} aria-label="Campus" className="h-9 rounded-xl border border-input bg-background px-3 text-sm">
          <option value="">All campuses</option>
          {Object.entries(CAMPUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          <option value="none">No campus set</option>
        </select>
        <select name="store" defaultValue={selectedStore} aria-label="Organization" className="h-9 max-w-64 rounded-xl border border-input bg-background px-3 text-sm">
          <option value="">{campus ? "All organizations in this campus" : "All organizations"}</option>
          {campus ? (
            storesInCampus.map((s) => <option key={s.id} value={s.id}>{s.org_name}</option>)
          ) : (
            [...Object.entries(CAMPUS_LABELS), ["", "No campus set"] as const].map(([value, label]) => {
              const group = stores.filter((s) => (value ? s.campus === value : !s.campus))
              return group.length ? (
                <optgroup key={value || "none"} label={label}>
                  {group.map((s) => <option key={s.id} value={s.id}>{s.org_name}</option>)}
                </optgroup>
              ) : null
            })
          )}
        </select>
        <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">Apply</button>
        {(campus || selectedStore || q) && (
          <Link href={`/bao/marketplace?status=${status}`} className="text-sm font-medium text-muted-foreground hover:text-foreground">Clear</Link>
        )}
      </form>

      {error && <p className="mt-4 text-sm text-destructive">Could not load products: {error.message}</p>}

      {/* Like the stores' Inventory, without stock buttons: BAO watches and pulls out, stores update stock */}
      <div className="mt-4">
        <StockList items={items} empty="No products in this view."
          productAction={(item) => {
            const p = must(byId.get(item.id))
            const sizes = variantsByProduct.get(p.id) ?? []
            return (
              <div className="flex w-full flex-wrap items-center gap-x-5 gap-y-2 sm:w-auto">
                <dl className="flex gap-5 text-sm">
                  <div><dt className="text-[11px] text-muted-foreground">Price</dt><dd className="font-semibold tabular-nums">{sizes.length ? priceRangeLabel(Number(p.price), sizes) : peso(Number(p.price))}</dd></div>
                </dl>
                {supplyStores.has(p.seller_id)
                  ? <span className="text-[11px] text-muted-foreground">Supply Office: no BAO review</span>
                  : <ProductControl id={p.id} status={p.status} pulledReason={p.pulled_reason} />}
              </div>
            )
          }} />
      </div>
    </ManagementShell>
  )
}

/** Product Monitor — BAO watches every listing and pulls out products with violations. */
export default async function ProductMonitorPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; campus?: string; store?: string }> }) {
  const ctx = await requireDashboard("bao", "marketplace")
  const { status = "approved", q = "", campus = "", store = "" } = await searchParams
  const supabase = await createClient()

  // Stores (organizations + office stores) with their campus, for the campus / organization filters
  const { data: storeRows } = await supabase.from("seller_profiles").select("id, org_name, campus").order("org_name")
  const stores = (storeRows ?? []) as { id: string; org_name: string; campus: string | null }[]
  const campusOf = new Map(stores.map((s) => [s.id, s.campus]))
  const storesInCampus = campus ? stores.filter((s) => (campus === "none" ? !s.campus : s.campus === campus)) : stores
  const selectedStore = store && storesInCampus.some((s) => s.id === store) ? store : ""
  // null = no store restriction; [] = filter matches no store
  return await loadMonitoredProducts({ selectedStore, campus, storesInCampus, status, q, supabase, campusOf, ctx, stores })
}
