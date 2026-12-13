import Link from "next/link"
import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { Button } from "@/components/ui/button"
import { CheckCircle2, Crown, ExternalLink, Plus, Search, Store, Users } from "lucide-react"
import { updateSellerStatus } from "../verification-actions"
import { appointMainAdmin } from "@/app/dashboard-actions"
import { BuyerAccessChoice } from "@/components/management/buyer-access"
import { formatDateTime, profilesById } from "@/lib/admin"
import { CAMPUS_LABELS, type Campus } from "@/lib/roles"
import { cn } from "@/lib/utils"
import { storefrontHref } from "@/lib/storefront"
import { ActionForm } from "@/components/ui/action-form"
import { updateSellerClassification } from "./actions"
import { STORE_CAMPUSES, effectiveCampus } from "@/lib/campus-catalog"
import { ConfirmSubmit } from "@/components/ui/confirm"
import { lookUp } from "@/lib/look-up"
import type { DashboardCtx } from "@/lib/modules"

type OrgRow = {
  id: string
  name: string
  store_id: string
  created_at: string
  seller_profiles: { org_name: string; category: string | null; campus: string | null; status: string } | null
  dashboard_members: { user_id: string; is_main: boolean }[]
}

function OrganizationCardHeader({ shop, o, status }: { shop: { org_name: string; category: string | null; campus: string | null; status: string } | null; o: OrgRow; status: string }) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10"><Store className="size-5 text-primary" /></div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-foreground">{shop?.org_name ?? o.name}</p>
        <p className="text-xs text-muted-foreground">{shop?.category ?? "Organization"}</p>
        <p className="text-xs text-muted-foreground">{lookUp(CAMPUS_LABELS, shop?.campus) ?? "No campus"}</p>
      </div>
      <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize",
        status === "active" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-destructive/10 text-destructive")}>
        {status}
      </span>
    </div>
  )
}

async function loadOrganizations({ q, campusFilter, typeFilter, ctx, created, filtering }: { q: string; campusFilter: string; typeFilter: string; ctx: DashboardCtx; created: string | undefined; filtering: boolean }) {
  const supabase = await createClient()

  const { data, error: joinedError } = await supabase
    .from("dashboards")
    .select("id, name, store_id, created_at, seller_profiles(org_name, category, campus, status), dashboard_members(user_id, is_main)")
    .eq("module", "seller")
    .order("created_at", { ascending: false })
  let orgs = (data ?? []) as unknown as OrgRow[]
  let loadError: string | null = null
  // The combined query can fail (e.g. an ambiguous table link after a setup script). Don't show
  // "No sellers yet" then: load the dashboards, stores and members separately instead.
  if (joinedError) {
    console.error("Sellers list (combined query) failed:", joinedError)
    const { data: dashboards, error } = await supabase.from("dashboards").select("id, name, store_id, created_at")
      .eq("module", "seller").order("created_at", { ascending: false })
    if (error) loadError = error.message
    const list = dashboards ?? []
    const storeIds = list.map((d) => d.store_id).filter(Boolean)
    const [{ data: shops }, { data: members }] = await Promise.all([
      storeIds.length ? supabase.from("seller_profiles").select("id, org_name, category, campus, status").in("id", storeIds) : Promise.resolve({ data: [] as { id: string; org_name: string; category: string | null; campus: string | null; status: string }[] }),
      list.length ? supabase.from("dashboard_members").select("dashboard_id, user_id, is_main").in("dashboard_id", list.map((d) => d.id)) : Promise.resolve({ data: [] as { dashboard_id: string; user_id: string; is_main: boolean }[] }),
    ])
    const shopById = new Map((shops ?? []).map((s) => [s.id as string, s]))
    orgs = list.map((d) => ({
      ...d,
      seller_profiles: shopById.get(d.store_id) ?? null,
      dashboard_members: (members ?? []).filter((m) => m.dashboard_id === d.id).map((m) => ({ user_id: m.user_id, is_main: m.is_main })),
    }))
  }
  const { data: classifications, error: classificationError } = await supabase.from("seller_royalty_classifications").select("store_id, is_organization")
  const types = new Map((classifications ?? []).map((r) => [r.store_id, r.is_organization]))
  const people = await profilesById(supabase, orgs.flatMap((o) => o.dashboard_members.filter((m) => m.is_main).map((m) => m.user_id)))

  const needle = q.toLowerCase()
  const shown = orgs.filter((o) => {
    const shop = o.seller_profiles
    if (campusFilter && effectiveCampus(shop?.campus ?? "") !== campusFilter) return false
    if (typeFilter === "unclassified" && types.has(o.store_id)) return false
    if (typeFilter === "organization" && types.get(o.store_id) !== true) return false
    if (typeFilter === "other" && types.get(o.store_id) !== false) return false
    if (!needle) return true
    const mainId = o.dashboard_members.find((m) => m.is_main)?.user_id
    return [shop?.org_name, o.name, shop?.category, mainId ? people.get(mainId)?.full_name : null]
      .some((s) => s?.toLowerCase().includes(needle))
  })

  return (
    <ManagementShell ctx={ctx}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeading
          title="Seller management"
          description="Manage seller storefronts, their campus, royalty classification and Main Admin."
        />
        <Button asChild className="gap-1.5">
          <Link href="/admin/sellers/new"><Plus className="size-4" />Create seller</Link>
        </Button>
      </div>

      {created && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300">
          <CheckCircle2 className="size-4" /> Seller created. Its Main Admin can now open the Seller Dashboard from their account.
        </div>
      )}
      {loadError && <p role="alert" className="mt-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">Could not load sellers: {loadError}</p>}
      {classificationError && <p role="alert" className="mt-4 text-sm text-destructive">Could not load seller classifications: {classificationError.message}. Run script 44 before managing classifications.</p>}
      <p className="mt-4 text-xs text-muted-foreground">Campus organizations pay royalty on eligible official-logo sales. Other sellers and Supply Office collaborations do not. Existing transactions keep their recorded amounts. Unclassified sellers retain their previous rules until classified.</p>

      <form method="get" action="/admin/sellers" className="mt-4 flex flex-wrap gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input name="q" defaultValue={q} type="search" placeholder="Search seller, category or Main Admin" aria-label="Search sellers"
            className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm" />
        </div>
        <select name="campus" defaultValue={campusFilter} aria-label="Campus" className="h-9 rounded-lg border border-input bg-background px-2 text-sm">
          <option value="">All campuses</option>
          {STORE_CAMPUSES.map((c) => <option key={c} value={c}>{CAMPUS_LABELS[c]}</option>)}
        </select>
        <select name="type" defaultValue={typeFilter} aria-label="Seller type" className="h-9 rounded-lg border border-input bg-background px-2 text-sm">
          <option value="">All types</option>
          <option value="organization">Campus organizations</option>
          <option value="other">Other sellers</option>
          <option value="unclassified">Unclassified</option>
        </select>
        <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">Search</button>
        {filtering && <Link href="/admin/sellers" className="flex h-9 items-center px-2 text-sm font-medium text-primary hover:underline">Clear</Link>}
      </form>
      {filtering && orgs.length > 0 && <p className="mt-2 text-xs text-muted-foreground">Showing {shown.length} of {orgs.length} sellers</p>}

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.length === 0 && (
          <p className="col-span-full rounded-2xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">{orgs.length === 0 ? "No sellers yet." : "No sellers match your search."}</p>
        )}
        {shown.map((o) => {
          const shop = o.seller_profiles
          const status = shop?.status ?? "active"
          const main = o.dashboard_members.find((m) => m.is_main)
          return (
            <div key={o.id} className="flex flex-col rounded-2xl border border-border bg-card p-4 shadow-sm">
              <OrganizationCardHeader shop={shop} o={o} status={status} />

              {!classificationError && <ActionForm action={updateSellerClassification} className="mt-3 flex flex-wrap gap-2"
                confirmMessage="Update this seller's classification and campus? This changes royalty for future sales only. Changing campus clears the current college.">
                <input type="hidden" name="store_id" value={o.store_id} />
                <label className="w-full text-xs font-medium">Seller type
                  <select name="seller_type" required defaultValue={types.has(o.store_id) ? (types.get(o.store_id) ? "organization" : "other") : ""}
                    className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-xs">
                    <option value="" disabled>Unclassified — choose a type</option>
                    <option value="organization">Campus organization</option>
                    <option value="other">Other seller (no new royalty)</option>
                  </select>
                </label>
                <label className="min-w-0 flex-1 text-xs font-medium">Campus
                  <select name="campus" required defaultValue={effectiveCampus(shop?.campus ?? "") ?? ""} className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-xs">
                    <option value="" disabled>Choose campus</option>
                    {STORE_CAMPUSES.map((campus) => <option key={campus} value={campus}>{CAMPUS_LABELS[campus]}</option>)}
                  </select>
                </label>
                <button type="submit" className="mt-auto h-9 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">Save</button>
              </ActionForm>}

              <div className="mt-3 space-y-1 text-xs">
                <p className="flex items-center gap-1.5">
                  <Crown className="size-3.5 text-gold" /> Main Admin:{" "}
                  {main ? (
                    <Link href={`/admin/users/${main.user_id}`} className="font-medium text-primary hover:underline">{people.get(main.user_id)?.full_name ?? "Unnamed user"}</Link>
                  ) : <span className="font-medium text-destructive">Not appointed</span>}
                </p>
                <p className="flex items-center gap-1.5 text-muted-foreground"><Users className="size-3.5" /> {o.dashboard_members.length} member{o.dashboard_members.length === 1 ? "" : "s"} · created {formatDateTime(o.created_at)}</p>
              </div>

              <ActionForm action={appointMainAdmin} successMessage="Main Admin saved." className="mt-3 flex flex-wrap gap-2">
                <input type="hidden" name="dashboard_id" value={o.id} />
                <input name="email" type="email" required placeholder={main ? "Replace Main Admin (email)" : "Appoint Main Admin (email)"}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2 text-xs" />
                <button type="submit" className="h-8 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">Save</button>
                <BuyerAccessChoice compact />
              </ActionForm>

              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                <Link href={storefrontHref(o.store_id)} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                  <ExternalLink className="size-3" /> Storefront
                </Link>
                <ActionForm action={updateSellerStatus} className="ml-auto">
                  <input type="hidden" name="seller_id" value={o.store_id} />
                  <input type="hidden" name="status" value={status === "active" ? "suspended" : "active"} />
                  <ConfirmSubmit confirm={status === "active"
                    ? { title: "Suspend this storefront?", message: "Its products are hidden from buyers until you activate it again.", confirmLabel: "Suspend" }
                    : { title: "Activate this storefront?", message: "Its approved products show to buyers again.", confirmLabel: "Activate", tone: "default" }}
                    className={cn("rounded-lg border px-3 py-1 text-xs font-semibold",
                    status === "active" ? "border-destructive/30 text-destructive hover:bg-destructive/10" : "border-emerald-300 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/15")}>
                    {status === "active" ? "Suspend storefront" : "Activate storefront"}
                  </ConfirmSubmit>
                </ActionForm>
              </div>
            </div>
          )
        })}
      </div>
    </ManagementShell>
  )
}

/** Seller organizations: each is a store + its own Seller Dashboard with a Main Admin and members. */
export default async function OrganizationsPage({ searchParams }: { searchParams: Promise<{ created?: string; q?: string; campus?: string; type?: string }> }) {
  const ctx = await requireDashboard("verification", "organizations")
  const { created, q: rawQ = "", campus: rawCampus = "", type: rawType = "" } = await searchParams
  // Search by seller name, category or Main Admin; filter by campus and seller type
  const q = rawQ.trim().slice(0, 60)
  const campusFilter = STORE_CAMPUSES.includes(rawCampus as Campus) ? rawCampus : ""
  const typeFilter = ["organization", "other", "unclassified"].includes(rawType) ? rawType : ""
  const filtering = Boolean(q || campusFilter || typeFilter)
  return await loadOrganizations({ q, campusFilter, typeFilter, ctx, created, filtering })
}
