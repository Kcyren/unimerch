import { requireDashboard } from "@/lib/dashboards"
import { ProductsNeedFixing } from "@/components/seller/products-need-fixing"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading, TabLinks } from "@/components/management/dashboard-ui"
import { PRODUCT_TAB_LABELS, canSellAgain, parseProductTab, parseProductType, productTab, productTabLinks, productType, productTypeLinks } from "@/lib/product-status"
import { SellAgainButton } from "@/components/seller/sell-again-button"
import { AddProductModal } from "@/components/seller/add-product-modal"
import { cn } from "@/lib/utils"
import { Package, Clock, CheckCircle2, XCircle, AlertTriangle, FilePenLine } from "lucide-react"
import { deleteProduct, publishDraft } from "@/app/seller/products/actions"
import { ActionForm } from "@/components/ui/action-form"
import { EditVariantsButton } from "@/components/seller/edit-variants-button"
import { SizeGuideButton } from "@/components/seller/size-guide-button"
import { EditProductButton } from "@/components/seller/edit-product-button"
import { draftPriceSummary, loadVariants, priceRangeLabel } from "@/lib/variants"
import { ProductCardImages } from "@/components/seller/product-card-images"
import Link from "next/link"
import { loadProductDemand } from "@/lib/product-demand"
import { ProductDemandSummary } from "@/components/seller/product-demand"
import { loadPendingEdits } from "@/lib/product-edits"
import { lookUp } from "@/lib/look-up"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { PostgrestError } from "@supabase/supabase-js"
import type { ProductType, ProductTab } from "@/lib/product-status"
import type { DashboardCtx } from "@/lib/modules"
import type { ForwardRefExoticComponent } from "react"
import type { LucideProps } from "lucide-react"
import type { RefAttributes } from "react"
import type { StoreProduct } from "@/lib/table-rows"
import type { Nullable, With } from "@/lib/types"

const PAGE_SIZE = 10
const STATUS_STYLES = {
  draft:    { label: "Draft", icon: FilePenLine, color: "bg-muted text-muted-foreground" },
  pending:  { label: "Going live",  icon: Clock,        color: "bg-amber-100/90 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  approved: { label: "Live on Marketplace", icon: CheckCircle2, color: "bg-emerald-100/90 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  rejected: { label: "Hidden",              icon: XCircle,      color: "bg-destructive/10 text-destructive" },
  pulled:   { label: "Hidden", icon: XCircle, color: "bg-destructive/90 text-destructive-foreground" },
}

function SizeGuideOrNote({ product }: { product: StoreProduct }) {
  return (
    "size_guide" in product && (product.badge !== "Interest Check" ? <SizeGuideButton productId={product.id} productName={product.name} guide={product.size_guide ?? null} />
      // Interest checks have no size guide: keep the space so the buttons line up across the row
      : <span aria-hidden className="invisible mt-1.5 block rounded-lg border py-1 text-[10px]">&nbsp;</span>)
  )
}

function StatusLabel({ product, s }: { product: StoreProduct; s: { label: string; icon: ForwardRefExoticComponent<With<Omit<LucideProps, "ref">, RefAttributes<SVGSVGElement>>>; color: string; } }) {
  return <span className="truncate">{product.status === "approved" && product.sell_until && new Date(product.sell_until) <= new Date() ? "Sale ended" : s.label}</span>
}

async function loadProductDetails({ products, supabase, sellerId, liteError, productsError, type, term, tab, ctx, all, ofType, pages, page }: { products: StoreProduct[] | null; supabase: SupabaseClient; sellerId: string; liteError: Nullable<PostgrestError>; productsError: Nullable<PostgrestError>; type: ProductType; term: string; tab: ProductTab; ctx: DashboardCtx; all: { id: string; status: string; badge: string | null; sell_until: string | null }[]; ofType: { id: string; status: string; badge: string | null; sell_until: string | null }[]; pages: number; page: number }) {
  const items = products ?? []
  const draftVariants = await loadVariants(supabase, items.filter((product) => product.status === "draft").map((product) => product.id))
  const { demand, error: demandError } = await loadProductDemand(supabase, sellerId, items.map((p) => p.id))
  const pendingEdits = await loadPendingEdits(supabase, sellerId)
  const error = liteError ?? productsError
  const hrefFor = (t: string, nextPage?: number, ty: string = type) => {
    const params = new URLSearchParams()
    if (term) params.set("q", term)
    if (ty !== "all") params.set("type", ty)
    if (t !== "all") params.set("tab", t)
    if (nextPage && nextPage > 1) params.set("page", String(nextPage))
    const qs = params.toString()
    return qs ? `/supply-office/products?${qs}` : "/supply-office/products"
  }
  const pageHref = (nextPage: number) => hrefFor(tab, nextPage)

  return (
    <ManagementShell ctx={ctx}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <PageHeading title="My Products" description="Supply Office products go live as soon as you publish them. BAO reviews campus organizations' products." />
        <AddProductModal sellerId={sellerId} module="supply_office" />
      </div>
      <ProductsNeedFixing storeId={sellerId} base="/supply-office/products" />
      <form className="mt-5 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3" aria-label="Search and filter products">
        <label className="min-w-44 flex-1 text-xs font-medium text-muted-foreground">
          Search products
          <input type="search" name="q" defaultValue={term} placeholder="Search by product name"
            className="mt-1 block h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground" />
        </label>
        {tab !== "all" && <input type="hidden" name="tab" value={tab} />}
        {type !== "all" && <input type="hidden" name="type" value={type} />}
        <button type="submit" className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">Search</button>
        {term && <Link href={hrefFor(tab)} className="flex h-10 items-center rounded-lg border border-border px-4 text-sm hover:bg-muted">Clear</Link>}
      </form>
      {/* One tab per state: live, waiting for BAO, draft, ended, refused */}
      <TabLinks className="mt-3" tabs={productTypeLinks(all, type, (ty) => hrefFor("all", undefined, ty))} />
      <TabLinks className="mt-2" tabs={productTabLinks(ofType, tab, (t) => hrefFor(t))} />
      {error && <div role="alert" className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 p-3 text-sm text-amber-700 dark:text-amber-300"><AlertTriangle className="size-4 shrink-0" />Could not load products: {error.message}</div>}
      <div className="mt-6">
        {!error && items.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/30 py-16 text-center">
            <Package className="size-10 text-muted-foreground/40" />
            <p className="mt-3 text-sm font-medium text-muted-foreground">{term ? "No products match your search." : all.length === 0 ? "No products yet" : `Nothing in ${PRODUCT_TAB_LABELS[tab]}`}</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {items.map((product) => {
              const s = lookUp(STATUS_STYLES, product.status) ?? { label: product.status, icon: AlertTriangle, color: "bg-muted text-muted-foreground" }
              const Icon = s.icon
              const images = [...new Set([product.image_url, ...(Array.isArray(product.images) ? product.images : [])]
                .filter((image): image is string => typeof image === "string" && image.length > 0))]
              return (
                <div key={product.id} className="flex flex-col overflow-hidden rounded-xl border border-primary/10 bg-card shadow-sm">
                  <div className="relative aspect-square w-full overflow-hidden bg-muted">
                    <ProductCardImages name={product.name} images={images} />
                    <div className={cn("absolute inset-x-0 bottom-0 flex items-center gap-1 px-2 py-1 text-[10px] font-bold backdrop-blur-sm", s.color)}><Icon className="size-3 shrink-0" /><StatusLabel product={product} s={s} /></div>
                  </div>
                  <div className="flex flex-1 flex-col gap-1 p-3">
                    <p className="line-clamp-2 min-h-[2.5em] text-xs font-medium leading-tight text-foreground">{product.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{product.category}</p>
                    <p className="pt-1 text-sm font-bold text-gold">{product.status === "draft" ? draftVariants ? draftPriceSummary(Number(product.price), draftVariants.get(product.id) ?? []).label : "Price unavailable" : priceRangeLabel(Number(product.price), undefined, product.price_max)}</p>
                    {product.status === "draft" && draftVariants && draftPriceSummary(Number(product.price), draftVariants.get(product.id) ?? []).incomplete && <p className="text-[10px] text-destructive">{draftVariants.get(product.id)?.length ? "Some prices are not set. Check Sizes & Prices" : "Set a price in Edit product"} before submitting.</p>}
                    <p className="text-[10px] text-muted-foreground">Stock: {product.stock}</p>
                    <ProductDemandSummary badge={product.badge} sellUntil={product.sell_until ?? null} demand={demand.get(product.id)} error={demandError} />
                    {product.stock > 0 && <p className="text-[10px] text-muted-foreground">Deletion is blocked while stock remains.</p>}
                    {product.status === "rejected" && product.bao_comment && <p className="mt-1 rounded-md bg-destructive/10 p-1.5 text-[10px] text-destructive">BAO: {product.bao_comment}</p>}
                    {/* Buttons stay together at the bottom so they line up across cards */}
                    <div className="mt-auto flex flex-col pt-1">
                      <EditProductButton product={product} pendingEdit={pendingEdits.get(product.id) ?? null} storeId={sellerId} module="supply_office" />
                      <EditVariantsButton productId={product.id} status={product.status} reviewed={false} productName={product.name} productImage={product.image_url} productImages={images} storeId={sellerId} module="supply_office" preOrder={product.badge === "Pre-Order"}
                        basePrice={Number(product.price)} legacySizes={Array.isArray(product.variations) ? product.variations : []} />
                      <SizeGuideOrNote product={product} />
                      {canSellAgain(product) && <SellAgainButton productId={product.id} productName={product.name} module="supply_office" inventoryHref="/supply-office/inventory" royalty={false} />}
                      {product.status === "draft" && (
                        <ActionForm action={publishDraft.bind(null, product.id, "supply_office")}>
                          <button type="submit" className="mt-1.5 w-full rounded-lg border border-primary/20 bg-primary/8 py-2 text-xs sm:py-1 sm:text-[10px] font-semibold text-primary hover:bg-primary/15">Publish</button>
                        </ActionForm>
                      )}
                      {/* The Supply Office deletes its own products, live ones too: no BAO (scripts/103) */}
                      {(
                        <ActionForm action={deleteProduct.bind(null, product.id, "supply_office")} confirmMessage={`Permanently delete "${product.name}"? It is removed from the marketplace. This cannot be undone.`}>
                          <button type="submit" disabled={product.stock > 0} className="mt-1.5 w-full rounded-lg border border-destructive/20 py-2 text-xs sm:py-1 sm:text-[10px] font-semibold text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50">Delete</button>
                        </ActionForm>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {!error && pages > 1 && (
          <nav aria-label="Product pages" className="mt-5 flex items-center justify-center gap-3 text-sm">
            {page > 1 ? <Link href={pageHref(page - 1)} className="rounded-lg border border-border px-3 py-2 hover:bg-muted">Previous</Link> : <span aria-disabled="true" className="rounded-lg border border-border px-3 py-2 opacity-50">Previous</span>}
            <span className="text-muted-foreground">{page} / {pages}</span>
            {page < pages ? <Link href={pageHref(page + 1)} className="rounded-lg bg-primary px-3 py-2 text-primary-foreground hover:bg-primary/85">Next</Link> : <span aria-disabled="true" className="rounded-lg border border-border px-3 py-2 opacity-50">Next</span>}
          </nav>
        )}
      </div>
    </ManagementShell>
  )
}

export default async function SupplyOfficeProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; tab?: string; type?: string }> }) {
  // Dashboard header search (?q=) filters products by name; ?tab= picks the status tab
  const { q, page: pageRaw, tab: tabRaw, type: typeRaw } = await searchParams
  const term = (q ?? "").trim().replace(/[%,()]/g, "")
  const tab = parseProductTab(tabRaw)
  const type = parseProductType(typeRaw)
  const ctx = await requireDashboard("supply_office", "products")
  const sellerId = ctx.storeId ?? ""
  const supabase = await createClient()
  await supabase.rpc("notify_ended_sales") // scripts/40; ignored until it is run

  // Light list (state only) for the tab counts; full rows for the page being shown
  const { data: lite, error: liteError } = await supabase.from("products").select("id, status, badge, sell_until")
    .eq("seller_id", sellerId).ilike("name", `%${term}%`)
    .order("created_at", { ascending: false }).order("id", { ascending: false })
  const all = (lite ?? []) as { id: string; status: string; badge: string | null; sell_until: string | null }[]
  const now = new Date()
  const ofType = type === "all" ? all : all.filter((p) => productType(p) === type)
  const inTab = tab === "all" ? ofType : ofType.filter((p) => productTab(p, now) === tab)
  const requestedPage = Number(pageRaw)
  const pages = Math.max(1, Math.ceil(inTab.length / PAGE_SIZE))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, pages) : 1
  const pageIds = inTab.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((p) => p.id)
  const { data: products, error: productsError } = pageIds.length
    ? await supabase.from("products").select("*").in("id", pageIds)
      .order("created_at", { ascending: false }).order("id", { ascending: false })
    : { data: [], error: null }

  return await loadProductDetails({ products, supabase, sellerId, liteError, productsError, type, term, tab, ctx, all, ofType, pages, page })
}
