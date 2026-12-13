import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import Link from "next/link"
import Image from "@/components/ui/smart-image"
import { DeletionRequestRow } from "@/components/bao/deletion-request-row"
import { EditRequestRow } from "@/components/bao/edit-request-row"
import { loadEditRequestsForBao } from "@/lib/product-edits"
import { Card, CardContent } from "@/components/ui/card"
import { AlertTriangle, CheckCircle2, XCircle, Clock, ChevronDown } from "lucide-react"
import { BaoApprovalCard } from "@/components/bao/approval-card"
import { loadVariants, type Variant } from "@/lib/variants"
import { describeAllowed } from "@/lib/campus-catalog"
import { storeNames } from "@/lib/analytics"
import { StoreScopeSelects, loadStoreScope } from "@/components/bao/store-scope"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { ScopeStore } from "@/components/bao/store-scope"
import type { PostgrestError } from "@supabase/supabase-js"
import type { Fn, Nullable } from "@/lib/types"

const PAGE_SIZE = 8

async function readApprovalFilters(searchParams: Promise<{ page?: string; campus?: string; store?: string }>, supabase: SupabaseClient) {
  const sp = await searchParams
  const campus = sp.campus ?? ""
  const { stores, storesInCampus, selectedStore, scopeIds } = await loadStoreScope(supabase, campus, sp.store ?? "")
  const pageHref = (n: number) => {
    const qs = new URLSearchParams({ ...(campus ? { campus } : {}), ...(selectedStore ? { store: selectedStore } : {}), ...(n > 1 ? { page: String(n) } : {}) })
    return qs.size ? `/bao/approvals?${qs.toString()}` : "/bao/approvals"
  }

  const rawPage = Number(sp.page)
  const requestedPage = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1
  return { campus, stores, storesInCampus, selectedStore, scopeIds, pageHref, requestedPage }
}

async function loadDeleteRequests(supabase: SupabaseClient) {
  const { data: deleteRequests, error: deletionError } = await supabase
    .from("products")
    .select("id, name, category, seller_id, stock")
    .not("delete_requested_at", "is", null)
    .order("delete_requested_at", { ascending: true })
  const deletionStores = await storeNames(supabase, (deleteRequests ?? []).map((p) => p.seller_id))
  // Reasons arrive with scripts/47; asked separately so the list still loads before it
  const { data: deleteReasons } = deleteRequests?.length
    ? await supabase.from("products").select("id, delete_reason").in("id", deleteRequests.map((p) => p.id))
    : { data: [] as { id: string; delete_reason: string | null }[] }
  const reasonOf = new Map((deleteReasons ?? []).map((r) => [r.id as string, (r.delete_reason as string | null) ?? null]))
  return { deleteRequests, deletionError, deletionStores, reasonOf }
}

async function loadPendingProducts({ supabase, scopeIds, page, stores }: { supabase: SupabaseClient; scopeIds: string[] | null; page: number; stores: ScopeStore[] }) {
  let pendingList = supabase.from("products")
    .select("id, name, description, category, price, image_url, images, stock, status, badge, created_at, seller_id, is_restricted, allowed_roles, has_logo")
    .eq("status", "pending")
  if (scopeIds) pendingList = pendingList.in("seller_id", scopeIds)
  const { data: pendingData, error: pendingError } = await pendingList
    .order("created_at", { ascending: true }).order("id")
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)
  const pending = pendingData ?? []
  // Sizes and photos of the products on this page, so each one opens right here
  const pendingVariants = pending.length ? await loadVariants(supabase, pending.map((p) => p.id)) : new Map()
  const pendingStores = new Map(stores.map((s) => [s.id, s.org_name]))
  // "Also show in" categories (scripts/95), so BAO sees everywhere the product will be listed
  const { data: extraRows } = pending.length ? await supabase.from("products").select("id, extra_categories").in("id", pending.map((p) => p.id)) : { data: [] }
  const extrasOf = new Map(((extraRows ?? []) as { id: string; extra_categories: string[] | null }[]).map((r) => [r.id, r.extra_categories ?? []]))
  return { pendingError, pending, pendingVariants, pendingStores, extrasOf }
}

function ApprovalPages({ pages, page, pageHref }: { pages: number; page: number; pageHref: Fn<[n: number], string> }) {
  return (
    pages > 1 && <nav aria-label="Approval pages" className="flex items-center justify-between gap-3 text-sm">
      <span>Page {page} of {pages}</span>
      <div className="flex gap-2">
        {page > 1 && <Link href={pageHref(page - 1)} className="rounded-lg border border-border px-3 py-2 hover:bg-muted">Previous</Link>}
        {page < pages && <Link href={pageHref(page + 1)} className="rounded-lg bg-primary px-3 py-2 text-primary-foreground hover:bg-primary/85">Next</Link>}
      </div>
    </nav>
  )
}

function PendingList({ pending, error, campus, selectedStore, pendingVariants, pendingStores, extrasOf }: { pending: { id: string; name: string; description: string | null; category: string; price: number; image_url: string | null; images: string[] | null; stock: number; status: string; badge: string; created_at: string; seller_id: string; is_restricted: boolean | null; allowed_roles: string[] | null; has_logo: boolean | null }[]; error: Nullable<PostgrestError>; campus: string; selectedStore: string; pendingVariants: Map<string, Variant[]> | null; pendingStores: Map<string, string>; extrasOf: Map<string, string[]> }) {
  return (
    pending.length === 0 && !error ? (
      <Card className="border-primary/10">
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          {campus || selectedStore ? "No pending submissions from this campus or store." : "No pending submissions right now."}
        </CardContent>
      </Card>
    ) : (
      pending.map((p) => {
        const rows = pendingVariants?.get(p.id) ?? []
        const photos = [...new Set([p.image_url, ...(Array.isArray(p.images) ? p.images : []), ...rows.map((v: { imageUrl: string | null }) => v.imageUrl)]
          .filter((url): url is string => typeof url === "string" && !!url))]
        return (
          // Compact row; tap to show the details and decide right here, tap again to hide
          <details key={p.id} data-approval className="group rounded-xl border border-border bg-card shadow-sm open:border-primary/40">
            <summary className="flex cursor-pointer list-none items-center gap-4 p-3 [&::-webkit-details-marker]:hidden">
              <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                {p.image_url ? <Image src={p.image_url} alt="" fill sizes="56px" className="object-cover" /> : <Clock className="m-4 size-6 text-muted-foreground" />}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{p.name}</p>
                <p className="text-xs text-muted-foreground">{pendingStores.get(p.seller_id) ?? "Store"} · {[p.category, ...(extrasOf.get(p.id) ?? [])].join(", ")} · ₱{Number(p.price).toLocaleString()} · {p.badge}{p.has_logo ? " · Official logo" : ""}</p>
              </div>
              <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
                <span className="group-open:hidden">Show</span><span className="hidden group-open:inline">Hide</span>
                <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
              </span>
            </summary>
            <div className="border-t border-border p-3">
              <p className="mb-3 text-xs text-muted-foreground">{p.is_restricted ? `Restricted: ${describeAllowed(p.allowed_roles ?? [])}` : "Available to all buyers"} · Submitted {new Date(p.created_at).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}</p>
              <BaoApprovalCard product={p} variants={rows} photos={photos} />
            </div>
          </details>
        )
      })
    )
  )
}

type DeletionRequestList = Awaited<ReturnType<typeof loadDeleteRequests>>
function DeletionRequests({ requests, stores, reasonOf }: { requests: NonNullable<DeletionRequestList["deleteRequests"]>; stores: DeletionRequestList["deletionStores"]; reasonOf: DeletionRequestList["reasonOf"] }) {
  return (
    <div className="mt-6 space-y-3">
      <h2 className="font-serif text-lg font-semibold text-foreground">Deletion Requests ({requests.length})</h2>
      {requests.map((p) => <DeletionRequestRow key={p.id} id={p.id} name={p.name} category={p.category} storeName={stores.get(p.seller_id) ?? "Unknown store"} stock={p.stock} reason={reasonOf.get(p.id) ?? null} />)}
    </div>
  )
}

export default async function BaoApprovalsPage({ searchParams }: { searchParams: Promise<{ page?: string; campus?: string; store?: string }> }) {
  const ctx = await requireDashboard("bao", "approvals")
  const supabase = await createClient()
  const { campus, stores, storesInCampus, selectedStore, scopeIds, pageHref, requestedPage } = await readApprovalFilters(searchParams, supabase)
  const pendingQuery = supabase.from("products").select("id", { count: "exact", head: true }).eq("status", "pending")
  const [pendingCount, approvedCount, rejectedCount, recent] = await Promise.all([
    scopeIds ? pendingQuery.in("seller_id", scopeIds) : pendingQuery,
    supabase.from("products").select("id", { count: "exact", head: true }).eq("status", "approved"),
    supabase.from("products").select("id", { count: "exact", head: true }).eq("status", "rejected"),
    supabase.from("products").select("id, name, category, price, status, bao_comment, created_at")
      .in("status", ["approved", "rejected"]).order("updated_at", { ascending: false }).limit(10),
  ])
  const pages = Math.max(1, Math.ceil((pendingCount.count ?? 0) / PAGE_SIZE))
  const page = Math.min(requestedPage, pages)
  const { pendingError, pending, pendingVariants, pendingStores, extrasOf } = await loadPendingProducts({ supabase, scopeIds, page, stores })
  const reviewed = recent.data ?? []
  const error = pendingError ?? [pendingCount, approvedCount, rejectedCount, recent].find((r) => r.error)?.error ?? null
  // Separate query so this page still loads before scripts/42 is run
  const { deleteRequests, deletionError, deletionStores, reasonOf } = await loadDeleteRequests(supabase)
  const editRequests = await loadEditRequestsForBao(supabase)

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Product Approvals" description="Review seller-submitted products. Approved products go live on the marketplace." />

      <div className="mt-5 grid grid-cols-3 gap-3">
        {[
          { label: "Pending",  count: pendingCount.count ?? "—",  icon: Clock, color: "text-amber-600 dark:text-amber-400" },
          { label: "Approved", count: approvedCount.count ?? "—", icon: CheckCircle2, color: "text-emerald-700 dark:text-emerald-400" },
          { label: "Rejected", count: rejectedCount.count ?? "—", icon: XCircle, color: "text-destructive" },
        ].map((s) => (
          <Card key={s.label} className="border-primary/10 p-4">
            <s.icon className={`size-4 ${s.color}`} />
            <p className={`mt-1 font-serif text-2xl font-bold ${s.color}`}>{s.count}</p>
            <p className="text-xs text-muted-foreground">{s.label}</p>
          </Card>
        ))}
      </div>

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          <AlertTriangle className="size-4 shrink-0" />
          Could not load products: {error.message}
        </div>
      )}
      {deletionError && <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">Could not load deletion requests: {deletionError.message}</p>}

      {deleteRequests && deleteRequests.length > 0 && (
        <DeletionRequests requests={deleteRequests} stores={deletionStores} reasonOf={reasonOf} />
      )}

      {editRequests && editRequests.length > 0 && (
        <div className="mt-6 space-y-3">
          <div>
            <h2 className="font-serif text-lg font-semibold text-foreground">Edit Requests ({editRequests.length})</h2>
            <p className="text-xs text-muted-foreground">Changes stores want on live products. The listing stays as it is until you approve.</p>
          </div>
          {editRequests.map((r) => <EditRequestRow key={r.id} request={r} />)}
        </div>
      )}

      <div className="mt-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-lg font-semibold text-foreground">Pending Review ({pendingCount.count ?? "—"})</h2>
          {/* Narrow the queue to one campus or store */}
          <form className="flex flex-wrap items-center gap-2" aria-label="Filter pending products">
            <StoreScopeSelects stores={stores} storesInCampus={storesInCampus} campus={campus} selectedStore={selectedStore} />
            <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">Apply</button>
            {(campus || selectedStore) && <Link href="/bao/approvals" className="text-sm font-medium text-muted-foreground hover:text-foreground">Clear</Link>}
          </form>
        </div>
        <PendingList pending={pending} error={error} campus={campus} selectedStore={selectedStore} pendingVariants={pendingVariants} pendingStores={pendingStores} extrasOf={extrasOf} />
        <ApprovalPages pages={pages} page={page} pageHref={pageHref} />
      </div>

      {reviewed.length > 0 && (
        <div className="mt-8">
          <h2 className="font-serif text-lg font-semibold text-foreground">Recently Reviewed</h2>
          <div className="mt-3 space-y-3">
            {reviewed.map((p) => (
                <div key={p.id} className="flex items-center gap-4 rounded-xl border border-border bg-card p-4">
                  <div className="flex-1 min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{p.name}</p>
                    <p className="text-xs text-muted-foreground">{p.category} · ₱{Number(p.price).toLocaleString()}</p>
                    {p.bao_comment && <p className="mt-1 text-xs text-destructive">BAO: {p.bao_comment}</p>}
                  </div>
                  <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${p.status === "approved" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-destructive/10 text-destructive"}`}>
                    {p.status === "approved" ? "Approved" : "Rejected"}
                  </span>
                </div>
              ))}
          </div>
        </div>
      )}
    </ManagementShell>
  )
}
