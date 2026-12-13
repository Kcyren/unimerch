import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading, StatGrid, type Stat } from "@/components/management/dashboard-ui"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ColumnChart } from "@/components/analytics/charts"
import { Coins, Send, ShoppingCart, Store, Package } from "lucide-react"
import { SubmitReportForm } from "@/components/store/submit-report-form"
import { byMonth, groupBy, loadSales, parseDay, peso, ratesLabel, totals } from "@/lib/analytics"
import { formatDateTime } from "@/lib/admin"
import { canUse, type DashboardCtx } from "@/lib/modules"
import { cn } from "@/lib/utils"
import { PagedRows } from "@/components/ui/paged-rows"
import { SalesExportPanel } from "@/components/reports/sales-export"
import { quickRanges } from "@/lib/date-ranges"
import { must } from "@/lib/must"

function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function PeriodForm({ from, to }: { from: string; to: string }) {
  return (
    <form className="mt-5 flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4">
      <div className="flex w-full flex-wrap gap-1.5" role="group" aria-label="Quick periods">
        {quickRanges().map((r) => {
          const on = r.from === from && r.to === to
          return (
            <a key={r.key} href={`?from=${r.from}&to=${r.to}`} aria-current={on ? "true" : undefined}
              className={cn("inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors",
                on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:border-primary/40 hover:bg-primary/5")}>{r.label}</a>
          )
        })}
      </div>
      <label className="text-sm">
        <span className="mb-1 block text-xs text-muted-foreground">From</span>
        <input type="date" name="from" defaultValue={from} className="h-9 rounded-lg border border-input bg-background px-2 text-sm" />
      </label>
      <label className="text-sm">
        <span className="mb-1 block text-xs text-muted-foreground">To</span>
        <input type="date" name="to" defaultValue={to} className="h-9 rounded-lg border border-input bg-background px-2 text-sm" />
      </label>
      <button type="submit" className="h-9 rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted">Show period</button>
    </form>
  )
}

/**
 * Sales report for a store (organization, Supply Office branch or Main Supply Office): pick a period, review the
 * figures computed from recorded orders, and send the report to the Business Affairs Office.
 */
export async function SalesReportsPage({ ctx, from: fromRaw, to: toRaw }: { ctx: DashboardCtx; from?: string; to?: string }) {
  if (!canUse(ctx, "orders")) {
    return (
      <ManagementShell ctx={ctx}>
        <PageHeading title="Sales Reports" description="Review and submit sales reports to BAO." />
        <p role="alert" className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
          Ask your dashboard administrator for Orders access to view and submit accurate sales reports.
        </p>
      </ManagementShell>
    )
  }
  const supabase = await createClient()
  const now = new Date()
  const defaultFrom = new Date(now.getFullYear(), now.getMonth(), 1)
  const from = parseDay(fromRaw) ?? defaultFrom
  const to = parseDay(toRaw, true) ?? must(parseDay(isoDay(now), true))
  const fromValue = isoDay(from)
  const toValue = isoDay(to)

  if (from > to) {
    return (
      <ManagementShell ctx={ctx}>
        <PageHeading title="Sales Reports" description="Review and submit sales reports to BAO." />
        <PeriodForm from={fromValue} to={toValue} />
        <p role="alert" className="mt-4 text-sm text-destructive">The start date must be on or before the end date.</p>
      </ManagementShell>
    )
  }

  if (!ctx.storeId) throw new Error("This dashboard has no store.")
  const [salesResult, allLines, { data: past, error: pastError }] = await Promise.all([
    loadSales(supabase, { storeId: ctx.storeId, from, to, requireComplete: true }).then(
      (lines) => ({ lines, error: null }),
      (error: unknown) => ({ lines: null, error: error instanceof Error ? error.message : "Could not load sales." }),
    ),
    loadSales(supabase, { storeId: ctx.storeId, from: new Date(now.getFullYear(), now.getMonth() - 5, 1) }),
    supabase.from("sales_reports").select("id, period_start, period_end, gross_sales, royalty_due, status, bao_note, created_at").eq("store_id", ctx.storeId ?? "").order("created_at", { ascending: false }).limit(20),
  ])
  if (!salesResult.lines) {
    return (
      <ManagementShell ctx={ctx}>
        <PageHeading title="Sales Reports" description="Review and submit sales reports to BAO." />
        <PeriodForm from={fromValue} to={toValue} />
        <p role="alert" className="mt-4 text-sm text-destructive">{salesResult.error}</p>
      </ManagementShell>
    )
  }
  const lines = salesResult.lines
  const t = totals(lines)
  const products = groupBy(lines, (l) => l.productName)
  const months = byMonth(allLines, 6)
  const showRoyalty = ctx.module === "seller" && ctx.royaltyOrganization !== false

  const stats: Stat[] = [
    { label: "Gross sales", value: peso(t.gross), icon: ShoppingCart, hint: `${t.orders} orders`, accent: "primary" },
    { label: "Items sold", value: t.itemsSold, icon: Package, hint: "In this period", accent: "green" },
    ...(showRoyalty ? [
      { label: "Royalty to BAO", value: peso(t.royaltyEarned + t.royaltyPending), icon: Coins, hint: "Official-logo items", accent: "gold" as const },
      { label: "Your net", value: peso(t.net), icon: Store, hint: "Sales minus royalty", accent: "primary" as const },
    ] : []),
  ]

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Sales Reports" description="Review your sales for a period and send the report to the Business Affairs Office (BAO). Figures come straight from your recorded orders." />

      <PeriodForm from={fromValue} to={toValue} />
      <div className="mt-3"><SalesExportPanel module={ctx.module} from={fromValue} to={toValue} /></div>

      <div className="mt-5"><StatGrid stats={stats} /></div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardHeader><CardTitle className="font-serif text-base">Sales by product ({fromValue} → {toValue})</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <PagedRows
              pageSize={10}
              head={<thead><tr className="border-b border-border text-left text-xs uppercase text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Product</th><th className="py-2 pr-3 text-right font-medium">Sold</th>
                <th className="py-2 pr-3 text-right font-medium">Sales</th>{showRoyalty && <><th className="py-2 pr-3 text-right font-medium">Rate</th>
                <th className="py-2 text-right font-medium">Royalty</th></>}</tr></thead>}
              empty={<p className="py-6 text-center text-sm text-muted-foreground">No sales in this period.</p>}
              items={products.map((p) => (
                <tr key={p.key} className="border-b border-border/60 last:border-0">
                  <td className="py-2 pr-3">
                    {p.key}
                    {p.collab && <span className="ml-1.5 rounded-full bg-gold/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-gold">Supply Office collab</span>}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{p.items}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{peso(p.gross)}</td>
                  {showRoyalty && <><td className="py-2 pr-3 text-right tabular-nums">{ratesLabel(p.rates)}</td>
                  <td className="py-2 text-right tabular-nums">{p.collab ? <span className="text-xs text-muted-foreground">Previous Supply Office liability</span> : peso(p.royaltyEarned + p.royaltyPending)}</td></>}
                </tr>
              ))}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 font-serif text-base"><Send className="size-4 text-primary" />Send to BAO</CardTitle></CardHeader>
          <CardContent>
            <SubmitReportForm module={ctx.module} from={fromValue} to={toValue}
              summary={`${t.orders} orders, ${peso(t.gross)} sales${showRoyalty ? `, ${peso(t.royaltyEarned + t.royaltyPending)} royalty` : ""}.`} />
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader><CardTitle className="font-serif text-base">Sales per month (last 6 months)</CardTitle></CardHeader>
        <CardContent><ColumnChart ariaLabel="Sales per month" format="peso" data={months.map((m) => ({ label: m.label, value: m.gross }))} /></CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader><CardTitle className="font-serif text-base">Submitted reports (latest 20)</CardTitle></CardHeader>
        <CardContent className="text-sm">
          {pastError ? <p role="alert" className="text-destructive">Could not load submitted reports: {pastError.message}</p> : (past ?? []).length === 0 ? <p className="text-muted-foreground">No reports submitted yet.</p> : (
            <PagedRows variant="list" pageSize={5} items={(past ?? []).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {r.period_start} → {r.period_end} · {peso(Number(r.gross_sales))} · royalty {peso(Number(r.royalty_due))}
                  <span className="ml-2 text-xs text-muted-foreground">sent {formatDateTime(r.created_at)}</span>
                  {r.bao_note && <span className="block text-xs text-muted-foreground">BAO: {r.bao_note}</span>}
                </span>
                <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize",
                  r.status === "acknowledged" ? "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : r.status === "flagged" ? "bg-destructive/10 text-destructive" : "bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300")}>
                  {r.status === "submitted" ? "Waiting for BAO" : r.status}
                </span>
              </li>
            ))} />
          )}
        </CardContent>
      </Card>
    </ManagementShell>
  )
}
