import { requireDashboard } from "@/lib/dashboards"
import { ProductsNeedFixing } from "@/components/seller/products-need-fixing"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading, TabLinks } from "@/components/management/dashboard-ui"
import { PRODUCT_TAB_LABELS, canSellAgain, parseProductTab, parseProductType, productTab, productTabLinks, productType, productTypeLinks } from "@/lib/product-status"
import { SellAgainButton } from "@/components/seller/sell-again-button"
import { AddProductModal } from "@/components/seller/add-product-modal"
import Image from "@/components/ui/smart-image"
import { cn } from "@/lib/utils"
import { Package, Clock, CheckCircle2, XCircle, AlertTriangle, FilePenLine, Lock, Award } from "lucide-react"
import { deleteProduct, publishDraft } from "./actions"
import { ActionForm } from "@/components/ui/action-form"
import { EditVariantsButton } from "@/components/seller/edit-variants-button"
import { SizeGuideButton } from "@/components/seller/size-guide-button"
import { EditProductButton } from "@/components/seller/edit-product-button"
import { RequestDeleteButton } from "@/components/seller/request-delete-button"
import { draftPriceSummary, loadVariants, priceRangeLabel } from "@/lib/variants"
import { loadProductDemand } from "@/lib/product-demand"
import { ProductDemandSummary } from "@/components/seller/product-demand"
import { loadPendingEdits } from "@/lib/product-edits"
import { lookUp } from "@/lib/look-up"
import type { ForwardRefExoticComponent } from "react"
import type { LucideProps } from "lucide-react"
import type { RefAttributes } from "react"
import type { StoreProduct } from "@/lib/table-rows"
import type { With } from "@/lib/types"

const STATUS_STYLES = {
  draft:    { label: "Draft",              icon: FilePenLine,   color: "bg-muted text-muted-foreground" },
  pending:  { label: "Pending BAO Review",  icon: Clock,         color: "bg-amber-100/90 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" },
  approved: { label: "Live on Marketplace", icon: CheckCircle2, color: "bg-emerald-100/90 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  rejected: { label: "Rejected",            icon: XCircle,      color: "bg-destructive/10 text-destructive" },
  pulled:   { label: "Pulled out by BAO",   icon: XCircle,      color: "bg-destructive/90 text-destructive-foreground" },
}

function BaoComment({ product }: { product: StoreProduct }) {
  return (
    (product.status === "rejected" || product.status === "pulled") && product.bao_comment && (
      <p className="mt-1 rounded-md bg-destructive/10 p-1.5 text-[10px] text-destructive">
        BAO: {product.bao_comment}
      </p>
    )
  )
}

function SizeGuideOrNote({ product }: { product: StoreProduct }) {
  return (
    "size_guide" in product && (product.badge !== "Interest Check" ? <SizeGuideButton productId={product.id} productName={product.name} guide={product.size_guide ?? null} />
      // Interest checks have no size guide: keep the space so the buttons line up across the row
      : <span aria-hidden className="invisible mt-1.5 block rounded-lg border py-1 text-[10px]">&nbsp;</span>)
  )
}

function ProductPrice({ product, draftPrice }: { product: StoreProduct; draftPrice: { label: string; incomplete: boolean } | null }) {
  return <p className="pt-1 text-sm font-bold text-gold">{product.status === "draft" ? draftPrice?.label ?? "Price unavailable" : priceRangeLabel(Number(product.price), undefined, product.price_max)}</p>
}

function ProductPhoto({ product, s, Icon }: { product: StoreProduct; s: { label: string; icon: ForwardRefExoticComponent<With<Omit<LucideProps, "ref">, RefAttributes<SVGSVGElement>>>; color: string; }; Icon: ForwardRefExoticComponent<With<Omit<LucideProps, "ref">, RefAttributes<SVGSVGElement>>> }) {
  return (
    <div className="relative aspect-square w-full overflow-hidden bg-muted">
      {product.image_url ? (
        <Image src={product.image_url} alt={product.name} fill className="object-cover" sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 240px" />
      ) : (
        <div className="flex h-full items-center justify-center">
          <Package className="size-10 text-muted-foreground/30" />
        </div>
      )}
      <div className={cn("absolute inset-x-0 bottom-0 flex items-center gap-1 px-2 py-1 text-[10px] font-bold backdrop-blur-sm", s.color)}>
        <Icon className="size-3 shrink-0" />
        <span className="truncate">{product.status === "approved" && product.sell_until && new Date(product.sell_until) <= new Date() ? "Sale ended" : s.label}</span>
      </div>
      {product.is_restricted && (
        <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">
          <Lock className="size-2.5" /> Restricted
        </span>
      )}
      {product.is_royalty_product && (
        <span className="absolute right-1.5 top-1.5 flex items-center gap-1 rounded-full bg-gold px-1.5 py-0.5 text-[10px] font-semibold text-primary">
          <Award className="size-2.5" /> {product.royalty_percentage}% royalty
        </span>
      )}
    </div>
  )
}

export default async function SellerProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; tab?: string; type?: string }> }) {
  // Dashboard header search (?q=) filters products by name; ?tab= picks the status tab
  const params = await searchParams
  const term = (params.q ?? "").trim().replace(/[%,()]/g, "")
  const tab = parseProductTab(params.tab)
  // ?type= Available / Pre-Order / Interest Check, on top of the status tabs
  const type = parseProductType(params.type)
  const ctx = await requireDashboard("seller", "products")
  const sellerId = ctx.storeId ?? ""
  const supabase = await createClient()
  await supabase.rpc("notify_ended_sales") // scripts/40; ignored until it is run

  const { data: products, error } = await supabase
    .from("products")
    .select("*")
    .eq("seller_id", sellerId)
    .ilike("name", `%${term}%`)
    .order("created_at", { ascending: false })

  const items = products ?? []
  const draftVariants = await loadVariants(supabase, items.filter((product) => product.status === "draft").map((product) => product.id))
  const { demand, error: demandError } = await loadProductDemand(supabase, sellerId, items.map((p) => p.id))
  const pendingEdits = await loadPendingEdits(supabase, sellerId)
  const linkTo = (t: string, ty: string) => {
    const p = new URLSearchParams()
    if (term) p.set("q", term)
    if (ty !== "all") p.set("type", ty)
    if (t !== "all") p.set("tab", t)
    const qs = p.toString()
    return qs ? `/seller/products?${qs}` : "/seller/products"
  }
  const tabHref = (t: string) => linkTo(t, type)
  const now = new Date()
  const ofType = type === "all" ? items : items.filter((p) => productType(p) === type)
  const shown = tab === "all" ? ofType : ofType.filter((p) => productTab(p, now) === tab)

  return (
    <ManagementShell ctx={ctx}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <PageHeading title="My Products" description="BAO reviews your products before they go live on the marketplace. Interest Checks go live right away." />
        <AddProductModal sellerId={sellerId} royaltyEligible={ctx.royaltyOrganization !== false} />
      </div>
      <ProductsNeedFixing storeId={sellerId} base="/seller/products" />

      {/* Stats */}
      {/* One tab per state: live, waiting for BAO, draft, ended, refused */}
      <TabLinks className="mt-5" tabs={productTypeLinks(items, type, (ty) => linkTo("all", ty))} />
      <TabLinks className="mt-2" tabs={productTabLinks(ofType, tab, tabHref)} />

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          <AlertTriangle className="size-4 shrink-0" />
          Could not load products — run scripts/setup_all.sql in Supabase first.
        </div>
      )}

      <div className="mt-6">
        {!error && shown.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/30 py-16 text-center">
            <Package className="size-10 text-muted-foreground/40" />
            <p className="mt-3 text-sm font-medium text-muted-foreground">{items.length === 0 ? "No products yet" : `Nothing in ${PRODUCT_TAB_LABELS[tab]}`}</p>
            {items.length === 0 && <p className="text-xs text-muted-foreground/60">Click &ldquo;+ Add Product&rdquo; to submit your first listing.</p>}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {shown.map((product) => {
              const s = lookUp(STATUS_STYLES, product.status) ?? STATUS_STYLES.pending
              const Icon = s.icon
              const draftPrice = product.status === "draft" && draftVariants ? draftPriceSummary(Number(product.price), draftVariants.get(product.id) ?? []) : null
              return (
                <div key={product.id} className="flex flex-col overflow-hidden rounded-xl border border-primary/10 bg-card shadow-sm">
                  <ProductPhoto product={product} s={s} Icon={Icon} />
                  <div className="flex flex-1 flex-col gap-1 p-3">
                    <p className="line-clamp-2 text-xs font-medium leading-tight text-foreground">{product.name}</p>
                    <p className="text-[11px] text-muted-foreground">{product.category}</p>
                    <ProductPrice product={product} draftPrice={draftPrice} />
                    {draftPrice?.incomplete && <p className="text-[10px] text-destructive">{draftVariants?.get(product.id)?.length ? "Some prices are not set. Check Sizes & Prices" : "Set a price in Edit product"} before submitting.</p>}
                    {product.supply_office_collab ? (
                      <p className="text-[10px] text-muted-foreground">
                        <span className="font-semibold text-amber-800 dark:text-gold">Supply Office collab</span> — no royalty on new sales
                      </p>
                    ) : product.is_royalty_product && (
                      <p className="text-[10px] text-muted-foreground">You receive ₱{Number(product.final_price).toLocaleString()} per sale after the BAO royalty</p>
                    )}
                    <p className="text-[10px] text-muted-foreground">Stock: {product.stock}</p>
                    <ProductDemandSummary badge={product.badge} sellUntil={product.sell_until} demand={demand.get(product.id)} error={demandError} />
                    {product.stock > 0 && <p className="text-[10px] text-muted-foreground">Deletion is blocked while stock remains.</p>}
                    <BaoComment product={product} />
                    {/* Buttons stay together at the bottom so they line up across cards */}
                    <div className="mt-auto flex flex-col pt-1">
                      <EditProductButton product={product} pendingEdit={pendingEdits.get(product.id) ?? null} storeId={sellerId} module="seller" royaltyEligible={ctx.royaltyOrganization !== false} />
                      <EditVariantsButton productId={product.id} status={product.status} reviewed={ctx.royaltyOrganization !== false} productName={product.name} productImage={product.image_url} productImages={Array.isArray(product.images) ? product.images.filter((url: unknown): url is string => typeof url === "string" && !!url) : []} storeId={sellerId} module="seller" lockStock={!!product.supply_office_collab} preOrder={product.badge === "Pre-Order"}
                        basePrice={Number(product.price)} legacySizes={Array.isArray(product.variations) ? product.variations : []} />
                      <SizeGuideOrNote product={product} />
                      {canSellAgain(product) && <SellAgainButton productId={product.id} productName={product.name} module="seller" inventoryHref="/seller/inventory" royalty={ctx.royaltyOrganization !== false} />}
                      {product.status === "draft" && (
                        <div className="mt-1.5 flex gap-1.5">
                          <ActionForm action={publishDraft.bind(null, product.id, "seller")} className="flex-1">
                            <button type="submit" className="w-full rounded-lg border border-primary/20 bg-primary/8 py-2 text-xs sm:py-1 sm:text-[10px] font-semibold text-primary hover:bg-primary/15 transition-colors">
                              Publish
                            </button>
                          </ActionForm>
                          <ActionForm action={deleteProduct.bind(null, product.id, "seller")} className="flex-1" confirmMessage={`Permanently delete "${product.name}"? This cannot be undone. BAO will be notified.`}>
                            <button type="submit" disabled={product.stock > 0} className="w-full rounded-lg border border-destructive/20 py-2 text-xs sm:py-1 sm:text-[10px] font-semibold text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50">
                              Delete
                            </button>
                          </ActionForm>
                        </div>
                      )}
                      {["approved", "rejected", "pulled"].includes(product.status) && (
                        <RequestDeleteButton productId={product.id} name={product.name} module="seller" requested={!!product.delete_requested_at} blockedByStock={product.stock > 0} />
                      )}
                      {product.status === "pending" && (
                        <ActionForm action={deleteProduct.bind(null, product.id, "seller")} confirmMessage={`Permanently delete "${product.name}"? This cannot be undone. BAO will be notified.`}>
                          <button type="submit" disabled={product.stock > 0} className="mt-1.5 w-full rounded-lg border border-destructive/20 py-2 text-xs sm:py-1 sm:text-[10px] font-semibold text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50">
                            Delete
                          </button>
                        </ActionForm>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </ManagementShell>
  )
}
