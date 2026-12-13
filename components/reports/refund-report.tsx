"use client"

import { startTransition, useCallback, useEffect, useMemo, useState } from "react"
import { FileSpreadsheet, Loader2, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { quickRanges } from "@/lib/date-ranges"
import { CAMPUS_LABELS } from "@/lib/roles"
import { cn } from "@/lib/utils"
import { must } from "@/lib/must"
import { lookUp } from "@/lib/look-up"

type Row = { month: string; store_id: string; refunds: number; amount: number; royalty_credit: number }
type Store = { id: string; org_name: string; campus: string | null }

const peso = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const monthLabel = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-PH", { month: "long", year: "numeric", timeZone: "UTC" })

/**
 * BAO: refunds stores gave back, per store per month (scripts/83), with the royalty credited back to
 * them for already-remitted sales. Filter by campus or store; download as Excel.
 */
export function RefundReportPanel() {
  const ranges = useMemo(() => {
    const q = quickRanges()
    const today = q[0].to
    const yearAgo = new Date(`${today}T00:00:00Z`); yearAgo.setUTCMonth(yearAgo.getUTCMonth() - 11); yearAgo.setUTCDate(1)
    return [...q.slice(2), { key: "year", label: "Last 12 months", from: yearAgo.toISOString().slice(0, 10), to: today }]
  }, [])
  const [range, setRange] = useState("year")
  const [campus, setCampus] = useState("")
  const [store, setStore] = useState("")
  const [rows, setRows] = useState<Row[] | null>(null)
  const [stores, setStores] = useState<Store[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = ranges.find((x) => x.key === range) ?? ranges[ranges.length - 1]
    const supabase = createClient()
    setRows(null); setError(null)
    const [{ data, error: err }, { data: s }] = await Promise.all([
      supabase.rpc("bao_refund_summary", { p_from: r.from, p_to: r.to }),
      supabase.from("seller_profiles").select("id, org_name, campus").order("org_name"),
    ])
    setStores((s ?? []))
    if (err) { setError(/bao_refund_summary/.test(err.message) ? "Run scripts/83_moderation_reminders_report.sql in Supabase to turn on the refund report." : err.message); setRows([]); return }
    setRows(((data ?? []) as Row[]).map((x) => ({ ...x, amount: Number(x.amount), royalty_credit: Number(x.royalty_credit) })))
  }, [range, ranges])
  useEffect(() => { startTransition(() => { void load() }) }, [load])

  const storeById = useMemo(() => new Map(stores.map((s) => [s.id, s])), [stores])
  const inCampus = campus ? stores.filter((s) => (campus === "none" ? !s.campus : s.campus === campus)) : stores
  const shown = (rows ?? []).filter((r) => {
    if (store) return r.store_id === store
    if (!campus) return true
    const c = storeById.get(r.store_id)?.campus ?? null
    return campus === "none" ? !c : c === campus
  })
  const total = shown.reduce((t, r) => ({ n: t.n + r.refunds, amount: t.amount + r.amount, credit: t.credit + r.royalty_credit }), { n: 0, amount: 0, credit: 0 })

  async function excel() {
    const ExcelJS = (await import("exceljs")).default
    const wb = new ExcelJS.Workbook()
    wb.creator = "UniMerch"
    const ws = wb.addWorksheet("Refunds", { views: [{ state: "frozen", ySplit: 4 }] })
    const r = must(ranges.find((x) => x.key === range))
    ws.addRow([`Refunds by store · ${r.label} (${r.from} to ${r.to})`]).font = { bold: true, size: 14 }
    ws.addRow([`${total.n} refunds · ${peso(total.amount)} refunded · ${peso(total.credit)} royalty credited back`])
    ws.addRow([])
    const head = ws.addRow(["Month", "Store", "Campus", "Refunds", "Amount refunded", "Royalty credited"])
    head.font = { bold: true, color: { argb: "FFFFFFFF" } }
    head.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7A1F2B" } } })
    ;[18, 34, 20, 10, 16, 16].forEach((w, i) => { ws.getColumn(i + 1).width = w })
    ws.getColumn(5).numFmt = '"₱"#,##0.00'; ws.getColumn(6).numFmt = '"₱"#,##0.00'
    for (const x of shown) {
      const s = storeById.get(x.store_id)
      ws.addRow([monthLabel(x.month), s?.org_name ?? "Store", s?.campus ? lookUp(CAMPUS_LABELS, s.campus) ?? s.campus : "", x.refunds, x.amount, x.royalty_credit])
    }
    ws.addRow(["Total", "", "", total.n, total.amount, total.credit]).font = { bold: true }
    const buf = await wb.xlsx.writeBuffer()
    const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
    const a = document.createElement("a")
    a.href = url; a.download = `UniMerch - Refunds by store - ${r.from} to ${r.to}.xlsx`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }

  const select = "h-9 rounded-xl border border-input bg-background px-3 text-sm"
  return (
    <section aria-label="Refunds by store" className="rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-serif text-base font-semibold"><RotateCcw className="size-4 text-orange-700 dark:text-orange-300" />Refunds by store</h2>
          <p className="text-xs text-muted-foreground">Money stores gave back to buyers. Royalty already remitted on those sales is credited on the store&apos;s next remittance.</p>
        </div>
        <Button size="sm" variant="outline" disabled={!shown.length} onClick={() => { void excel() }} className="gap-1.5"><FileSpreadsheet className="size-4" />Excel</Button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select value={range} onChange={(e) => setRange(e.target.value)} aria-label="Period" className={select}>
          {ranges.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        <select value={campus} onChange={(e) => { setCampus(e.target.value); setStore("") }} aria-label="Campus" className={select}>
          <option value="">All campuses</option>
          {Object.entries(CAMPUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          <option value="none">No campus set</option>
        </select>
        <select value={store} onChange={(e) => setStore(e.target.value)} aria-label="Store" className={cn(select, "max-w-64")}>
          <option value="">{campus ? "All stores in this campus" : "All stores"}</option>
          {inCampus.map((s) => <option key={s.id} value={s.id}>{s.org_name}</option>)}
        </select>
      </div>

      {rows === null ? (
        <div className="flex justify-center py-8"><Loader2 className="size-5 animate-spin text-primary" /></div>
      ) : error ? (
        <p className="mt-3 rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">{error}</p>
      ) : shown.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">No refunds in this period.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Month</th><th className="py-2 pr-3 font-medium">Store</th>
                <th className="py-2 pr-3 text-right font-medium">Refunds</th><th className="py-2 pr-3 text-right font-medium">Amount</th>
                <th className="py-2 text-right font-medium">Royalty credited</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={`${r.month}-${r.store_id}`} className="border-b border-border/60">
                  <td className="py-2 pr-3 whitespace-nowrap">{monthLabel(r.month)}</td>
                  <td className="py-2 pr-3">{storeById.get(r.store_id)?.org_name ?? "Store"}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{r.refunds}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{peso(r.amount)}</td>
                  <td className="py-2 text-right tabular-nums">{r.royalty_credit > 0 ? peso(r.royalty_credit) : "—"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="py-2 pr-3" colSpan={2}>Total</td>
                <td className="py-2 pr-3 text-right tabular-nums">{total.n}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{peso(total.amount)}</td>
                <td className="py-2 text-right tabular-nums">{peso(total.credit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  )
}
