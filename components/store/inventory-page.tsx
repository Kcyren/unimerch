import { PagedRows } from "@/components/ui/paged-rows"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { Callout, PageHeading, StatGrid, TabLinks, type Stat } from "@/components/management/dashboard-ui"
import { AlertTriangle, Boxes, Handshake, PackageX, Search, Truck, TrendingDown } from "lucide-react"
import { StockControl } from "@/components/store/stock-control"
import { BranchRequestsList, BranchStockActions, type BranchRequest } from "@/components/store/branch-requests"
import { LOW_STOCK, StockList, stockAlert, type StockItem } from "@/components/store/stock-list"
import { LowStockLevel } from "@/components/store/low-stock-level"
import { ProductThumb } from "@/components/ui/product-thumb"
import { formatDateTime } from "@/lib/admin"
import { MODULES, type DashboardCtx } from "@/lib/modules"
import { cn } from "@/lib/utils"
import { loadVariants } from "@/lib/variants"
import { SellerStockList } from "@/components/store/seller-stock-list"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Variant } from "@/lib/variants"
import type { Fn } from "@/lib/types"

const REASON_LABELS: Record<string, string> = {
  sale: "Sale", restock: "Restock", cancellation: "Cancelled order", adjustment: "Adjustment", initial: "Initial",
}

const clockNow = () => Date.now()

type ProductRow = { id: string; name: string; category: string; stock: number; status: string; badge: string; image_url: string | null; supply_office_collab?: boolean; sell_until?: string | null }
type Movement = { product_id: string | null; product_name: string | null; change: number; reason: string; note: string | null; created_at: string }

function LowStockNote({ filter, out, low, filterHref }: { filter: string | undefined; out: number; low: number; filterHref: Fn<[f?: string], string> }) {
  return (
    !filter && (out > 0 || low > 0) && (
      <div role="status" className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2 text-sm",
        out > 0 ? "border-destructive/40 bg-destructive/5" : "border-amber-400/50 bg-amber-50 dark:bg-amber-500/10")}>
        <AlertTriangle className={cn("size-4 shrink-0", out > 0 ? "text-destructive" : "text-amber-600")} aria-hidden />
        <span className="font-medium">
          {out > 0 && <span className="text-destructive">{out} out of stock</span>}{out > 0 && low > 0 && " · "}
          {low > 0 && <span className="text-amber-700 dark:text-amber-400">{low} almost out</span>}
          <span className="font-normal text-muted-foreground"> — shown first, marked on the photo</span>
        </span>
        <span className="ml-auto flex gap-3 text-xs font-semibold">
          {out > 0 && <Link href={filterHref("out")} className="text-primary hover:underline">Show out</Link>}
          {low > 0 && <Link href={filterHref("low")} className="text-primary hover:underline">Show low</Link>}
        </span>
      </div>
    )
  )
}

async function loadInventory(ctx: DashboardCtx, view: string | undefined, supabase: SupabaseClient) {
  const branch = ctx.module === "cashier"
  const base = `${MODULES[ctx.module].basePath}/inventory`
  const tab = view === "history" ? "history" : view === "requests" && branch ? "requests" : "stock"
  const [productsRes, movementsRes, requestsRes] = await Promise.all([
    // "*": supply_office_collab arrives with scripts/32
    supabase.from("products").select("*").eq("seller_id", ctx.storeId ?? "").order("name"),
    supabase.from("inventory_movements").select("product_id, product_name, change, reason, note, created_at").eq("store_id", ctx.storeId ?? "").order("created_at", { ascending: false }).limit(tab === "history" ? 200 : 50),
    branch
      ? supabase.from("branch_stock_requests")
          .select("*").eq("branch_store_id", ctx.storeId ?? "").order("created_at", { ascending: false }).limit(100)
      : Promise.resolve({ data: null, error: null }),
  ])
  if (productsRes.error) throw new Error(`Could not load inventory products: ${productsRes.error.message}`)
  const requests = (requestsRes.data ?? []) as BranchRequest[]
  return { branch, base, tab, productsRes, movementsRes, requestsRes, requests }
}

async function loadLowStockLevel(supabase: SupabaseClient, ctx: DashboardCtx) {
  const { data: levelRow, error: levelError } = await supabase.from("seller_profiles").select("low_stock_at").eq("id", ctx.storeId ?? "").maybeSingle()
  const lowAt = levelError ? LOW_STOCK : Number((levelRow as { low_stock_at?: number } | null)?.low_stock_at ?? LOW_STOCK)
  return { levelError, lowAt }
}

function StockRows({ ctx, lowAt, items, variantsByProduct, products, collabById, supplyHref, branch }: { ctx: DashboardCtx; lowAt: number; items: StockItem[]; variantsByProduct: Map<string, Variant[]>; products: ProductRow[]; collabById: Map<string, boolean>; supplyHref: string; branch: boolean }) {
  return (
    ctx.module === "seller" ? <SellerStockList lowAt={lowAt}
      items={items.map((p) => ({ id: p.id, name: p.name, image: p.image, stock: p.stock, subtitle: p.subtitle, noStockLabel: p.noStockLabel, watch: p.watch, variants: variantsByProduct.get(p.id) ?? [] }))}
      empty={products.length === 0 ? "No products yet. Add one in Products." : "No products match."}
      action={(p, v) => collabById.get(p.id)
        ? <Link href={supplyHref} className="text-xs font-semibold text-primary hover:underline">Order stock from Main →</Link>
        : <StockControl module={ctx.module} productId={p.id} variantId={v?.id} current={v?.stock ?? p.stock}
            product={{ name: p.name, image: v?.imageUrl ?? p.image, size: v?.name ?? null }} />}
    /> : <StockList items={items} lowAt={lowAt}
      empty={products.length === 0 ? "No products yet. Add one in Products." : "No products match."}
      action={(p, s) => {
        const product = { name: p.name, image: p.image, size: s?.name ?? null }
        const current = s ? s.stock : p.stock
        if (branch) return <BranchStockActions productId={p.id} variantId={s?.id} stock={current} product={product} />
        if (collabById.get(p.id)) return <Link href={supplyHref} className="text-xs font-semibold text-primary hover:underline">Order stock from Main →</Link>
        return <StockControl module={ctx.module} productId={p.id} variantId={s?.id} current={current} product={product} />
      }} />
  )
}

/**
 * Inventory for a store, in three views: Stock (each product and size with its stock and action),
 * Requests (branches: what they asked the Main Supply Office for) and History (every stock change).
 * Sales take stock automatically and cancellations return it. Supply Office branches and
 * organizations' collaboration products are stocked by the Main Supply Office (scripts/31).
 */
export async function InventoryPage({ ctx, view, filter, q }: { ctx: DashboardCtx; view?: string; filter?: string; q?: string }) {
  const supabase = await createClient()
  const { branch, base, tab, productsRes, movementsRes, requestsRes, requests } = await loadInventory(ctx, view, supabase)
  const waiting = requests.filter((r) => r.status === "pending").length
  const supplyHref = `${MODULES[ctx.module].basePath}/supply-requests/new`
  const products = productsRes.data as ProductRow[]
  const imageOf = new Map(products.map((p) => [p.id, p.image_url]))
  // Products with sizes keep stock per size (scripts/28); changes go to that size
  const variantsByProduct = await loadVariants(supabase, products.map((p) => p.id))
  if (!variantsByProduct) throw new Error("Could not load product variants for inventory.")
  const movements = (movementsRes.data ?? []) as Movement[]
  const totalUnits = products.reduce((n, p) => n + p.stock, 0)
  // The store's own low-stock level (scripts/84); the old fixed level before it is run
  const { levelError, lowAt } = await loadLowStockLevel(supabase, ctx)
  // Pre-orders and interest checks have no stock by design: never counted as out
  const noStockLabel = (p: ProductRow) => p.stock > 0 ? null
    : p.badge === "Pre-Order" ? "Pre-order · no stock yet" : p.badge === "Interest Check" ? "Interest check · no stock" : null
  // One rule for the cards, the filters, the sign on each photo and the Inventory menu number (nav_badges,
  // scripts/63): a product buyers can buy now (approved, Available, still on sale) that is out or low,
  // overall or in some of its sizes. Drafts, ones in review, ended ones and ones marked Sold Out aren't urgent.
  const now = clockNow()
  const forSale = (p: ProductRow) => p.status === "approved" && p.badge === "Available" && (!p.sell_until || new Date(p.sell_until).getTime() > now)
  const alertOf = new Map(products.map((p) => [p.id, forSale(p) ? stockAlert({ stock: p.stock, sizes: variantsByProduct.get(p.id) ?? [], noStockLabel: noStockLabel(p) }, lowAt) : null]))
  const out = products.filter((p) => alertOf.get(p.id)?.level === "out").length
  const low = products.filter((p) => alertOf.get(p.id)?.level === "low").length
  const soldRecently = movements.filter((m) => m.reason === "sale").reduce((n, m) => n - m.change, 0)

  const stats: Stat[] = [
    { label: "Units in stock", value: totalUnits, icon: Boxes, hint: `${products.length} products`, accent: "primary" },
    { label: "Low stock", value: low, icon: AlertTriangle, hint: `${lowAt} or fewer left (product or a size)`, accent: "gold" },
    { label: "Out of stock", value: out, icon: PackageX, hint: "Product or a size buyers can't order", accent: "red" },
    { label: "Recently sold", value: soldRecently, icon: TrendingDown, hint: "Units in latest changes", accent: "green" },
  ]

  // Stock view: filter (all / low / out) and search
  const query = (q ?? "").trim().toLowerCase()
  // Out first, then low, then the rest (each by name), so nothing needing stock is below the fold
  const rank = (id: string) => { const level = alertOf.get(id)?.level; return level === "out" ? 0 : level === "low" ? 1 : 2 }
  const items: StockItem[] = products
    .filter((p) => (filter === "low" || filter === "out" ? alertOf.get(p.id)?.level === filter : true))
    .filter((p) => !query || p.name.toLowerCase().includes(query))
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((p) => ({
      id: p.id, name: p.name, image: p.image_url, stock: p.stock, noStockLabel: noStockLabel(p), watch: forSale(p), royalty: (p as { royalty_percentage?: number | null }).royalty_percentage ?? null,
      subtitle: <><span>{p.category}</span>{p.status !== "approved" && <span className="capitalize">· {p.status}</span>}
        {p.supply_office_collab && <span className="inline-flex items-center gap-1 text-amber-800 dark:text-gold"><Handshake className="size-3" />Collaboration</span>}</>,
      sizes: (variantsByProduct.get(p.id) ?? []).map((v: { id: string; name: string; stock: number; sku: string | null; options?: Record<string, string> | null; imageUrl?: string | null; price?: number | null }) => ({ id: v.id, name: v.name, stock: v.stock, sku: v.sku, options: v.options ?? null, image: v.imageUrl ?? null, price: v.price ?? null })),
    }))
  const collabById = new Map(products.map((p) => [p.id, !!p.supply_office_collab]))
  const filterHref = (f?: string) => `${base}?${new URLSearchParams({ ...(f ? { filter: f } : {}), ...(q ? { q } : {}) }).toString()}`

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Inventory" description={branch
        ? "Your branch's stock comes from the Main Supply Office. Sales take units out automatically."
        : "Stock levels for your products. Sales take units out automatically; cancelled orders put them back."} />

      <div className="mt-5 space-y-4">
        {branch && (
          <Callout icon={Truck} action={waiting > 0 ? <Link href={`/${base.slice(1)}?view=requests`} className="text-sm font-semibold text-primary hover:underline">{waiting} waiting →</Link> : undefined}>
            Need more, or found damaged / defective items? Tap <strong>Request</strong> on the product to ask the Main Supply Office.
          </Callout>
        )}
        {ctx.module === "supply_office" && (
          <Callout icon={Boxes} action={<Link href="/supply-office/branch-inventory" className="text-sm font-semibold text-primary hover:underline">Open →</Link>}>
            Your branches&apos; and organizations&apos; collaboration stock is in <strong>Branch &amp; Collab Inventory</strong>.
          </Callout>
        )}
        <StatGrid stats={stats} />
        {!levelError && ctx.storeId && <LowStockLevel storeId={ctx.storeId} level={lowAt} />}

        <TabLinks tabs={[
          { href: base, label: "Stock", active: tab === "stock" },
          ...(branch ? [{ href: `${base}?view=requests`, label: "My requests", count: waiting, active: tab === "requests" }] : []),
          { href: `${base}?view=history`, label: "History", active: tab === "history" },
        ]} />

        {tab === "stock" && (
          <section className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <form action={base} className="relative min-w-0 flex-1">
                {filter && <input type="hidden" name="filter" value={filter} />}
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <input name="q" defaultValue={q ?? ""} type="search" placeholder="Search products" aria-label="Search products"
                  className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm" />
              </form>
              <nav aria-label="Show" className="flex gap-1.5">
                {([[undefined, `All (${products.length})`], ["low", `Low (${low})`], ["out", `Out (${out})`]] as const).map(([f, l]) => (
                  <Link key={l} href={filterHref(f)} aria-current={filter === f ? "page" : undefined}
                    className={cn("rounded-full border px-3 py-2 text-xs font-medium sm:py-1", (filter ?? undefined) === f ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>{l}</Link>
                ))}
              </nav>
            </div>
            <LowStockNote filter={filter} out={out} low={low} filterHref={filterHref} />
            <StockRows ctx={ctx} lowAt={lowAt} items={items} variantsByProduct={variantsByProduct} products={products} collabById={collabById} supplyHref={supplyHref} branch={branch} />
          </section>
        )}

        {tab === "requests" && (
          requestsRes.error
            ? <Callout tone="warn">Restock requests arrive with the latest <code>scripts/31_supply_office_branches.sql</code>. Ask the admin to run it in Supabase.</Callout>
            : <BranchRequestsList requests={requests} mode="branch" />
        )}

        {tab === "history" && (
          movementsRes.error ? (
            <Callout tone="warn">Stock history arrives with <code>scripts/15_bao_bi.sql</code>.</Callout>
          ) : movements.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No stock changes recorded yet.</p>
          ) : (
            <div className="rounded-xl border border-border bg-card px-0">
            <PagedRows variant="list" sizes pageSize={10} items={
              movements.map((m, i) => (
                <li key={m.created_at + i} className="flex items-center gap-3 px-3 py-2.5">
                  <ProductThumb src={m.product_id ? imageOf.get(m.product_id) : null} alt="" size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{m.product_name ?? "—"}</p>
                    <p className="truncate text-xs text-muted-foreground">{REASON_LABELS[m.reason] ?? m.reason} · {formatDateTime(m.created_at)}{m.note ? ` · ${m.note}` : ""}</p>
                  </div>
                  <span className={cn("shrink-0 font-serif text-base font-bold tabular-nums", m.change < 0 ? "text-destructive" : "text-emerald-700 dark:text-emerald-400")}>
                    {m.change > 0 ? `+${m.change}` : m.change}
                  </span>
                </li>
              ))
            } />
            </div>
          )
        )}
      </div>
    </ManagementShell>
  )
}
