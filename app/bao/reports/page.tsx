import Link from "next/link"
import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { CheckCircle2, FileText, Flag } from "lucide-react"
import { reviewSalesReport } from "../actions"
import { peso, ratesLabel, storeNames } from "@/lib/analytics"
import { formatDateTime, profilesById } from "@/lib/admin"
import { MODULES, type ModuleKey } from "@/lib/modules"
import { cn } from "@/lib/utils"
import { ActionForm } from "@/components/ui/action-form"
import { SalesExportPanel } from "@/components/reports/sales-export"
import { RefundReportPanel } from "@/components/reports/refund-report"
import { BackupPanel } from "@/components/reports/backup-panel"
import { quickRanges } from "@/lib/date-ranges"
import { lookUp } from "@/lib/look-up"

const TABS = [
  { key: "submitted", label: "To review" },
  { key: "acknowledged", label: "Acknowledged" },
  { key: "flagged", label: "Flagged" },
] as const

type Report = {
  id: string; store_id: string; module: ModuleKey; period_start: string; period_end: string
  orders_count: number; items_sold: number; gross_sales: number; royalty_due: number; net_sales: number
  // rates / collab: added with royalty remittance (older reports don't have them)
  breakdown: { product: string; items: number; gross: number; royalty: number; rates?: number[]; collab?: boolean }[] | null
  notes: string | null; submitted_by: string | null; status: string; bao_note: string | null; created_at: string
}

/** Sales reports sent to BAO by sellers, Supply Office branches and the Main Supply Office. */
export default async function BaoReportsPage({ searchParams }: { searchParams: Promise<{ tab?: string; open?: string; page?: string }> }) {
  const ctx = await requireDashboard("bao", "reports")
  const { tab = "submitted", open, page: pageRaw } = await searchParams
  const active = TABS.find((t) => t.key === tab) ?? TABS[0]
  const supabase = await createClient()

  const PAGE_SIZE = 10
  let countQuery = supabase.from("sales_reports").select("id", { count: "exact", head: true })
  countQuery = open ? countQuery.eq("id", open) : countQuery.eq("status", active.key)
  const { count, error: countError } = await countQuery
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE))
  const requestedPage = Number(pageRaw)
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(pages, requestedPage) : 1
  let query = supabase.from("sales_reports").select("*").order("created_at", { ascending: false }).order("id", { ascending: false })
  query = open ? query.eq("id", open) : query.eq("status", active.key)
  const { data, error: reportError } = await query.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)
  const error = countError ?? reportError
  const reports = (data ?? []) as Report[]
  const pageHref = (p: number) => `/bao/reports?tab=${active.key}&page=${p}`
  const [names, people] = await Promise.all([
    storeNames(supabase, reports.map((r) => r.store_id)),
    profilesById(supabase, reports.map((r) => r.submitted_by)),
  ])

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Sales Reports" description="Reports submitted by stores (organizations, Supply Office and its branches). Figures are computed from recorded orders; acknowledge or flag each one." />
      {/* Any period, any store or campus, straight from recorded orders (not only submitted reports) */}
      <div className="mt-4"><SalesExportPanel module="bao" bao from={quickRanges()[2].from} to={quickRanges()[2].to} /></div>
      {/* Refunds per store per month, with the royalty credited back (scripts/83) */}
      <div className="mt-4"><RefundReportPanel /></div>
      <div className="mt-4"><BackupPanel /></div>

      <div className="mt-5 flex gap-1 rounded-xl border border-border bg-muted/40 p-1">
        {TABS.map((t) => (
          <Link key={t.key} href={`/bao/reports?tab=${t.key}`}
            className={cn("flex-1 rounded-lg py-1.5 text-center text-sm font-medium", !open && active.key === t.key ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {t.label}
          </Link>
        ))}
      </div>

      {error && <p className="mt-4 rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 p-3 text-sm text-amber-700 dark:text-amber-300">Reports aren&apos;t available ({error.message}). Ask the database administrator to check the setup; do not rerun old setup scripts on a live database.</p>}

      <div className="mt-4 space-y-3">
        {reports.length === 0 && !error && (
          <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
            <FileText className="mx-auto mb-2 size-8 text-muted-foreground/40" />No reports here.
          </div>
        )}
        {reports.map((r) => (
          <details key={r.id} open={!!open} className="rounded-2xl border border-border bg-card p-4 [&_summary]:list-none">
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold">
                  <Link href={`/bao/sellers/${r.store_id}`} className="hover:text-primary hover:underline">{names.get(r.store_id) ?? "Unknown store"}</Link>
                  <span className="ml-2 text-xs font-normal text-muted-foreground">{lookUp(MODULES, r.module)?.name}</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {r.period_start} → {r.period_end} · submitted {formatDateTime(r.created_at)} by {people.get(r.submitted_by ?? "")?.full_name ?? "store staff"}
                </p>
              </div>
              <div className="flex items-center gap-4 text-sm">
                <span>Sales <strong className="tabular-nums">{peso(Number(r.gross_sales))}</strong></span>
                <span>Royalty <strong className="tabular-nums text-amber-700 dark:text-gold">{peso(Number(r.royalty_due))}</strong></span>
                <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize",
                  r.status === "acknowledged" ? "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : r.status === "flagged" ? "bg-destructive/10 text-destructive" : "bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300")}>{r.status}</span>
              </div>
            </summary>

            <div className="mt-4 grid gap-4 border-t border-border pt-4 lg:grid-cols-[1.4fr_1fr]">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b border-border text-left text-xs uppercase text-muted-foreground">
                    <th className="py-1.5 pr-3 font-medium">Product</th><th className="py-1.5 pr-3 text-right font-medium">Sold</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Sales</th><th className="py-1.5 pr-3 text-right font-medium">Rate</th>
                    <th className="py-1.5 text-right font-medium">Royalty</th></tr></thead>
                  <tbody>
                    {(r.breakdown ?? []).map((b) => (
                      <tr key={b.product} className="border-b border-border/60 last:border-0">
                        <td className="py-1.5 pr-3">
                          {b.product}
                          {b.collab && <span className="ml-1.5 rounded-full bg-gold/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-gold">Supply Office collab</span>}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{b.items}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{peso(b.gross)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{ratesLabel(b.rates ?? [])}</td>
                        <td className="py-1.5 text-right tabular-nums">{b.collab ? <span className="text-xs text-muted-foreground">Paid by Supply Office</span> : peso(b.royalty)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="space-y-3 text-sm">
                <dl className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-muted/40 px-3 py-2"><dt className="text-xs text-muted-foreground">Orders</dt><dd className="font-semibold">{r.orders_count}</dd></div>
                  <div className="rounded-lg bg-muted/40 px-3 py-2"><dt className="text-xs text-muted-foreground">Items sold</dt><dd className="font-semibold">{r.items_sold}</dd></div>
                  <div className="rounded-lg bg-muted/40 px-3 py-2"><dt className="text-xs text-muted-foreground">Gross sales</dt><dd className="font-semibold">{peso(Number(r.gross_sales))}</dd></div>
                  <div className="rounded-lg bg-muted/40 px-3 py-2"><dt className="text-xs text-muted-foreground">Store net</dt><dd className="font-semibold">{peso(Number(r.net_sales))}</dd></div>
                </dl>
                {r.notes && <p className="rounded-lg bg-muted/40 p-3"><span className="text-xs text-muted-foreground">Store notes: </span>{r.notes}</p>}
                {r.bao_note && <p className="rounded-lg bg-primary/5 p-3"><span className="text-xs text-muted-foreground">BAO note: </span>{r.bao_note}</p>}
                {r.status === "submitted" && (
                  <ActionForm action={reviewSalesReport} className="space-y-2">
                    <input type="hidden" name="report_id" value={r.id} />
                    <input name="note" placeholder="Note to the store (optional)" className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" />
                    <div className="flex gap-2">
                      <button name="decision" value="acknowledged" className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700">
                        <CheckCircle2 className="size-4" />Acknowledge
                      </button>
                      <button name="decision" value="flagged" className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-lg border border-destructive/30 text-sm font-semibold text-destructive hover:bg-destructive/10">
                        <Flag className="size-4" />Flag
                      </button>
                    </div>
                  </ActionForm>
                )}
              </div>
            </div>
          </details>
        ))}
        {!open && (count ?? 0) > PAGE_SIZE && (
          <div className="flex items-center justify-between gap-3 pt-1 text-xs text-muted-foreground">
            <span>{(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, count ?? 0)} of {count}</span>
            <div className="flex items-center gap-1">
              {page > 1 ? <Link href={pageHref(page - 1)} className="rounded-lg border border-border px-3 py-1.5 hover:bg-muted">Previous</Link> : <span className="rounded-lg border border-border px-3 py-1.5 opacity-40">Previous</span>}
              <span className="px-2 tabular-nums">Page {page} of {pages}</span>
              {page < pages ? <Link href={pageHref(page + 1)} className="rounded-lg border border-primary bg-primary px-3 py-1.5 font-medium text-primary-foreground shadow-sm hover:bg-primary/85">Next</Link> : <span className="rounded-lg border border-border px-3 py-1.5 opacity-40">Next</span>}
            </div>
          </div>
        )}
      </div>
    </ManagementShell>
  )
}
