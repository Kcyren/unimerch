import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { AddProductModal } from "@/components/seller/add-product-modal"
import { Card } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { Package, Clock, CheckCircle2, XCircle, AlertTriangle, FilePenLine } from "lucide-react"
import { deleteProduct, publishDraft } from "@/app/seller/products/actions"
import { ActionForm } from "@/components/ui/action-form"
import { EditVariantsButton } from "@/components/seller/edit-variants-button"
import { EditProductButton } from "@/components/seller/edit-product-button"
import { RequestDeleteButton } from "@/components/seller/request-delete-button"
import { draftPriceSummary, loadVariants, priceRangeLabel } from "@/lib/variants"
import { ProductCardImages } from "@/components/seller/product-card-images"
import Link from "next/link"
import { loadProductDemand } from "@/lib/product-demand"
import { ProductDemandSummary } from "@/components/seller/product-demand"
import { loadPendingEdits } from "@/lib/product-edits"

const PAGE_SIZE = 10
const STATUS_FILTERS = [
  { value: "all", label: "All statuses" },
  { value: "draft", label: "Draft" },
  { value: "pending", label: "Pending review" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "pulled", label: "Pulled out" },
] as const

const STATUS_STYLES = {
  draft:    { label: "Draft", icon: FilePenLine, color: "bg-muted text-muted-foreground" },
  pending:  { label: "Pending BAO Review",  icon: Clock,         color: "bg-amber-100/90 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  approved: { label: "Live on Marketplace", icon: CheckCircle2, color: "bg-emerald-100/90 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  rejected: { label: "Rejected",            icon: XCircle,      color: "bg-destructive/10 text-destructive" },
  pulled:   { label: "Pulled out by BAO", icon: XCircle, color: "bg-destructive/90 text-destructive-foreground" },
}

export default async function SupplyOfficeProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; status?: string }> }) {
  // Dashboard header search (?q=) filters products by name
  const { q, page: pageRaw, status: statusRaw } = await searchParams
  const term = (q ?? "").trim().replace(/[%,()]/g, "")
  const status = STATUS_FILTERS.find((filter) => filter.value === statusRaw)?.value ?? "all"
  const ctx = await requireDashboard("supply_office", "products")
  const sellerId = ctx.storeId ?? ""
  const supabase = await createClient()
  await supabase.rpc("notify_ended_sales") // scripts/40; ignored until it is run

  const countProducts = (status?: string) => {
    let query = supabase.from("products").select("id", { count: "exact", head: true })
      .eq("seller_id", sellerId).ilike("name", `%${term}%`)
    if (status) query = query.eq("status", status)
    return query
  }
  const [total, pending, approved, rejected, filtered] = await Promise.all([
    countProducts(), countProducts("pending"), countProducts("approved"), countProducts("rejected"),
    countProducts(status === "all" ? undefined : status),
  ])
  const requestedPage = Number(pageRaw)
  const pages = Math.max(1, Math.ceil((filtered.count ?? 0) / PAGE_SIZE))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, pages) : 1
  let productsQuery = supabase
    .from("products")
    .select("*")
    .eq("seller_id", sellerId)
    .ilike("name", `%${term}%`)
  if (status !== "all") productsQuery = productsQuery.eq("status", status)
  const { data: products, error: productsError } = await productsQuery
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)

  const items = products ?? []
  const draftVariants = await loadVariants(supabase, items.filter((product) => product.status === "draft").map((product) => product.id))
  const { demand, error: demandError } = await loadProductDemand(supabase, sellerId, items.map((p) => p.id))
  const pendingEdits = await loadPendingEdits(supabase, sellerId)
  const error = total.error ?? pending.error ?? approved.error ?? rejected.error ?? filtered.error ?? productsError
  const counts = { all: total.count ?? "—", pending: pending.count ?? "—", approved: approved.count ?? "—", rejected: rejected.count ?? "—" }
  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams()
    if (term) params.set("q", term)
    if (status !== "all") params.set("status", status)
    params.set("page", String(nextPage))
    return `?${params.toString()}`
  }

  return (
    <ManagementShell ctx={ctx}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <PageHeading title="My Products" description="Submit products for BAO approval. Approved products appear on the marketplace." />
        <AddProductModal sellerId={sellerId} module="supply_office" />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[{ label: "Total", value: counts.all, color: "text-foreground" }, { label: "Pending", value: counts.pending, color: "text-amber-600 dark:text-amber-400" }, { label: "Approved", value: counts.approved, color: "text-emerald-600 dark:text-emerald-400" }, { label: "Rejected", value: counts.rejected, color: "text-destructive" }].map((s) => (
          <Card key={s.label} className="border-primary/10 p-4">
            <p className="text-xs text-muted-foreground">{s.label}</p>
            <p className={cn("mt-1 font-serif text-2xl font-bold", s.color)}>{s.value}</p>
          </Card>
        ))}
      </div>
      <form className="mt-5 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3" aria-label="Search and filter products">
        <label className="min-w-44 flex-1 text-xs font-medium text-muted-foreground">
          Search products
          <input type="search" name="q" defaultValue={term} placeholder="Search by product name"
            className="mt-1 block h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground" />
        </label>
        <label className="min-w-36 flex-1 text-xs font-medium text-muted-foreground sm:flex-none">
          Status
          <select name="status" defaultValue={status} className="mt-1 block h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground">
            {STATUS_FILTERS.map((filter) => <option key={filter.value} value={filter.value}>{filter.label}</option>)}
          </select>
        </label>
        <button type="submit" className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">Apply</button>
        {(term || status !== "all") && <Link href="/supply-office/products" className="flex h-10 items-center rounded-lg border border-border px-4 text-sm hover:bg-muted">Clear</Link>}
      </form>
      {error && <div role="alert" className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 p-3 text-sm text-amber-700 dark:text-amber-300"><AlertTriangle className="size-4 shrink-0" />Could not load products: {error.message}</div>}
      <div className="mt-6">
        {!error && items.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/30 py-16 text-center">
            <Package className="size-10 text-muted-foreground/40" />
            <p className="mt-3 text-sm font-medium text-muted-foreground">{term || status !== "all" ? "No products match your filters." : "No products yet"}</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {items.map((product) => {
              const s = STATUS_STYLES[product.status as keyof typeof STATUS_STYLES] ?? { label: product.status, icon: AlertTriangle, color: "bg-muted text-muted-foreground" }
              const Icon = s.icon
              const images = [...new Set([product.image_url, ...(Array.isArray(product.images) ? product.images : [])]
                .filter((image): image is string => typeof image === "string" && image.length > 0))]
              return (
                <div key={product.id} className="flex flex-col overflow-hidden rounded-xl border border-primary/10 bg-card shadow-sm">
                  <div className="relative aspect-square w-full overflow-hidden bg-muted">
                    <ProductCardImages name={product.name} images={images} />
                    <div className={cn("absolute inset-x-0 bottom-0 flex items-center gap-1 px-2 py-1 text-[10px] font-bold backdrop-blur-sm", s.color)}><Icon className="size-3 shrink-0" /><span className="truncate">{product.status === "approved" && product.sell_until && new Date(product.sell_until) <= new Date() ? "Sale ended" : s.label}</span></div>
                  </div>
                  <div className="flex flex-1 flex-col gap-1 p-3">
                    <p className="line-clamp-2 min-h-[2.5em] text-xs font-medium leading-tight text-foreground">{product.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{product.category}</p>
                    <p className="pt-1 text-sm font-bold text-gold">{product.status === "draft" ? draftVariants ? draftPriceSummary(Number(product.price), draftVariants.get(product.id) ?? []).label : "Price unavailable" : priceRangeLabel(Number(product.price), undefined, product.price_max)}</p>
                    {product.status === "draft" && draftVariants && draftPriceSummary(Number(product.price), draftVariants.get(product.id) ?? []).incomplete && <p className="text-[10px] text-destructive">{draftVariants.get(product.id)?.length ? "Some prices are not set. Check Sizes & Prices" : "Set a price in Edit product"} before submitting.</p>}
                    <p className="text-[10px] text-muted-foreground">Stock: {product.stock}</p>
                    <ProductDemandSummary badge={product.badge} sellUntil={product.sell_until} demand={demand.get(product.id)} error={demandError} />
                    {product.stock > 0 && <p className="text-[10px] text-muted-foreground">Deletion is blocked while stock remains.</p>}
                    {product.status === "rejected" && product.bao_comment && <p className="mt-1 rounded-md bg-destructive/10 p-1.5 text-[10px] text-destructive">BAO: {product.bao_comment}</p>}
                    {/* Buttons stay together at the bottom so they line up across cards */}
                    <div className="mt-auto flex flex-col pt-1">
                      <EditProductButton product={product} pendingEdit={pendingEdits.get(product.id) ?? null} storeId={sellerId} module="supply_office" />
                      <EditVariantsButton productId={product.id} status={product.status} productName={product.name} productImage={product.image_url} productImages={images} storeId={sellerId} module="supply_office" preOrder={product.badge === "Pre-Order"}
                        basePrice={Number(product.price)} legacySizes={Array.isArray(product.variations) ? product.variations : []} />
                      {product.status === "draft" && (
                        <ActionForm action={publishDraft.bind(null, product.id, "supply_office")}>
                          <button type="submit" className="mt-1.5 w-full rounded-lg border border-primary/20 bg-primary/8 py-1 text-[10px] font-semibold text-primary hover:bg-primary/15">Submit for review</button>
                        </ActionForm>
                      )}
                      {["approved", "rejected", "pulled"].includes(product.status) && (
                        <RequestDeleteButton productId={product.id} name={product.name} module="supply_office" requested={!!product.delete_requested_at} blockedByStock={product.stock > 0} />
                      )}
                      {["pending", "draft"].includes(product.status) && (
                        <ActionForm action={deleteProduct.bind(null, product.id, "supply_office")} confirmMessage={`Permanently delete "${product.name}"? This cannot be undone. BAO will be notified.`}>
                          <button type="submit" disabled={product.stock > 0} className="mt-1.5 w-full rounded-lg border border-destructive/20 py-1 text-[10px] font-semibold text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50">Delete</button>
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
