import Link from "next/link"
import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { Stars } from "@/components/reviews/stars"
import { ReviewPhotos } from "@/components/reviews/review-photos"
import { ReviewReportActions, RestoreReviewButton } from "@/components/admin/review-report-actions"
import { formatDateTime, profilesById } from "@/lib/admin"
import { cn } from "@/lib/utils"

const TABS = [
  { key: "open", label: "To decide" },
  { key: "hidden", label: "Hidden" },
  { key: "kept", label: "Kept" },
] as const
const REASONS: Record<string, string> = {
  abusive: "Abusive or offensive", fake: "Fake (not a real buyer experience)", not_about_item: "Not about the item",
  personal_info: "Shares personal information", other: "Other",
}

type Report = {
  id: string; review_id: string; store_id: string; reason: string; details: string | null; status: string
  admin_note: string | null; decided_at: string | null; created_at: string
}
type Review = {
  id: string; product_id: string; buyer_id: string; rating: number; comment: string | null; images: string[] | null
  created_at: string; hidden_at: string | null; hidden_reason: string | null
}

/**
 * Reviews a store reported (scripts/83). Stores can't hide reviews themselves, so honest bad reviews
 * stay up; the Verification Admin hides only those that break the rules, and can restore them.
 */
export default async function ReviewReportsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireDashboard("verification", "reports")
  const { tab = "open" } = await searchParams
  const active = TABS.find((t) => t.key === tab) ?? TABS[0]
  const supabase = await createClient()

  const { data, error } = await supabase.from("review_reports")
    .select("id, review_id, store_id, reason, details, status, admin_note, decided_at, created_at")
    .eq("status", active.key).order("created_at", { ascending: active.key === "open" }).limit(200)
  const reports = (data ?? []) as Report[]
  const reviewIds = [...new Set(reports.map((r) => r.review_id))]
  const { data: rv } = reviewIds.length
    ? await supabase.from("product_reviews").select("id, product_id, buyer_id, rating, comment, images, created_at, hidden_at, hidden_reason").in("id", reviewIds)
    : { data: [] }
  const reviews = new Map(((rv ?? []) as Review[]).map((r) => [r.id, r]))
  const productIds = [...new Set([...reviews.values()].map((r) => r.product_id))]
  const storeIds = [...new Set(reports.map((r) => r.store_id))]
  const [{ data: ps }, { data: ss }, people] = await Promise.all([
    productIds.length ? supabase.from("products").select("id, name").in("id", productIds) : Promise.resolve({ data: [] }),
    storeIds.length ? supabase.from("seller_profiles").select("id, org_name").in("id", storeIds) : Promise.resolve({ data: [] }),
    profilesById(supabase, [...reviews.values()].map((r) => r.buyer_id)),
  ])
  const productName = new Map(((ps ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]))
  const storeName = new Map(((ss ?? []) as { id: string; org_name: string }[]).map((s) => [s.id, s.org_name]))

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Reported Reviews"
        description="Reviews a store says break the rules. Hide only abusive, fake or off-topic reviews, or ones with personal information. Honest bad reviews stay up." />

      <div className="mt-5 flex gap-1 rounded-xl border border-border bg-muted/40 p-1">
        {TABS.map((t) => (
          <Link key={t.key} href={`/admin/review-reports?tab=${t.key}`} aria-current={active.key === t.key ? "page" : undefined}
            className={cn("flex-1 rounded-lg py-1.5 text-center text-sm font-medium", active.key === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {t.label}
          </Link>
        ))}
      </div>

      {error ? (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
          Reported reviews aren&apos;t set up yet. Run <code>scripts/83_moderation_reminders_report.sql</code> in Supabase.
        </p>
      ) : reports.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {active.key === "open" ? "No reported reviews to decide." : "Nothing here yet."}
        </p>
      ) : (
        <ul className="mt-4 max-w-3xl space-y-3">
          {reports.map((rep) => {
            const r = reviews.get(rep.review_id)
            const buyer = r ? people.get(r.buyer_id) : null
            return (
              <li key={rep.id} className="rounded-2xl border border-border bg-card p-4 text-sm">
                <p className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{storeName.get(rep.store_id) ?? "A store"}</span> reported this review · {formatDateTime(rep.created_at)}
                </p>
                <p className="mt-1 font-medium text-destructive">{REASONS[rep.reason] ?? rep.reason}{rep.details ? <span className="font-normal text-muted-foreground"> · &ldquo;{rep.details}&rdquo;</span> : null}</p>

                {r ? (
                  <div className="mt-3 rounded-xl bg-muted/40 p-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Stars value={r.rating} size="xs" />
                      <span className="font-medium">{buyer?.full_name ?? "Buyer"}</span>
                      <span className="text-xs text-muted-foreground">· {productName.get(r.product_id) ?? "Product"} · {formatDateTime(r.created_at)}</span>
                    </div>
                    {r.comment ? <p className="mt-1.5 whitespace-pre-line">{r.comment}</p> : <p className="mt-1.5 text-xs italic text-muted-foreground">No comment, stars only.</p>}
                    <ReviewPhotos urls={r.images ?? []} alt="Review photo" className="mt-2" />
                  </div>
                ) : <p className="mt-3 text-xs text-muted-foreground">The buyer deleted this review.</p>}

                {rep.status === "open" && r && <ReviewReportActions reportId={rep.id} />}
                {rep.status !== "open" && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {rep.status === "hidden" ? "Hidden" : "Kept"}{rep.decided_at ? ` ${formatDateTime(rep.decided_at)}` : ""}{rep.admin_note ? ` · ${rep.admin_note}` : ""}
                  </p>
                )}
                {rep.status === "hidden" && r?.hidden_at && <RestoreReviewButton reviewId={r.id} />}
              </li>
            )
          })}
        </ul>
      )}
    </ManagementShell>
  )
}
