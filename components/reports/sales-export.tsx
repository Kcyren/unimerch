"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Download, FileSpreadsheet, Loader2, Printer } from "lucide-react"
import { getExportStores, getSalesExport, type ExportLine, type SalesExport } from "@/app/sales-export-actions"
import { quickRanges } from "@/lib/date-ranges"
import { CAMPUS_LABELS } from "@/lib/roles"
import { statusDef } from "@/lib/order-status"
import type { ModuleKey } from "@/lib/modules"
import { cn } from "@/lib/utils"
import { lookUp } from "@/lib/look-up"
import type { Fn, Nullable, OneOf } from "@/lib/types"

const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const day = (iso: string) => new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
const CAMPUSES = ["sorsogon_city_main", "bulan", "castilla", "magallanes"] as const

/**
 * "Download sales" for a period: Excel (one row per item sold, with design / color / size) or a
 * printable page to save as PDF. Stores get their own sales; BAO can pick a store and campus.
 */
export function SalesExportPanel({ module, from: initialFrom, to: initialTo, bao = false }: {
  module: ModuleKey
  from: string
  to: string
  /** BAO: date fields, quick periods, store and campus pickers, royalty columns */
  bao?: boolean
}) {
  const [from, setFrom] = useState(initialFrom)
  const [to, setTo] = useState(initialTo)
  const [storeId, setStoreId] = useState("")
  const [campus, setCampus] = useState("")
  const [stores, setStores] = useState<{ id: string; name: string; campus: string | null }[]>([])
  const [busy, setBusy] = useState<"excel" | "pdf" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [printing, setPrinting] = useState<Nullable<SalesExport>>(null)
  // Stores follow the page's period; BAO picks its own here
  const period = bao ? { from, to } : { from: initialFrom, to: initialTo }

  useEffect(() => {
    if (!bao) return
    let off = false
    void getExportStores().then((r) => { if (!off && r.ok) setStores(r.data) })
    return () => { off = true }
  }, [bao])

  useEffect(() => {
    if (!printing) return
    const done = () => setPrinting(null)
    window.addEventListener("afterprint", done)
    const t = setTimeout(() => window.print(), 150)
    return () => { clearTimeout(t); window.removeEventListener("afterprint", done) }
  }, [printing])

  async function load() {
    setError(null); setNotice(null)
    const res = await getSalesExport({ module, from: period.from, to: period.to, storeId: bao ? storeId || null : null, campus: bao ? campus || null : null })
    if (!res.ok) { setError(res.error); return null }
    if (res.data.lines.length === 0) { setNotice("No sales in this period."); return null }
    if (res.data.capped) setNotice("Only the first 20,000 items are included. Choose a shorter period for the rest.")
    return res.data
  }

  async function excel() {
    setBusy("excel")
    try {
      const data = await load()
      if (data) await downloadExcel(data, { bao, scope: scopeLabel(data) })
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not make the Excel file.")
    } finally { setBusy(null) }
  }

  async function pdf() {
    setBusy("pdf")
    try {
      const data = await load()
      if (data) setPrinting(data)
    } finally { setBusy(null) }
  }

  const scopeLabel = (d: SalesExport) => d.storeName ?? (bao ? (campus ? `All stores · ${lookUp(CAMPUS_LABELS, campus) ?? campus}` : "All stores") : "My store")
  const field = "h-9 rounded-lg border border-input bg-background px-2 text-sm"

  return (
    <section aria-labelledby="sales-export" className="rounded-2xl border border-border bg-card p-4 print:hidden">
      <h2 id="sales-export" className="flex items-center gap-2 font-serif text-base font-semibold"><Download className="size-4 text-primary" />Download sales</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        One row per item sold: date, order, product, design, color, size, quantity and price{bao ? ", with royalty" : ""}.
        {!bao && <> Uses the period above ({period.from} to {period.to}).</>}
      </p>

      {bao && (
        <div className="mt-3 space-y-3">
          <QuickRangeButtons from={from} to={to} onPick={(f, t) => { setFrom(f); setTo(t) }} />
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm"><span className="mb-1 block text-xs text-muted-foreground">From</span>
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} aria-label="From" /></label>
            <label className="text-sm"><span className="mb-1 block text-xs text-muted-foreground">To</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} aria-label="To" /></label>
            <label className="min-w-0 text-sm"><span className="mb-1 block text-xs text-muted-foreground">Store</span>
              <select value={storeId} onChange={(e) => setStoreId(e.target.value)} className={cn(field, "max-w-64")} aria-label="Store">
                <option value="">All stores</option>
                {stores.filter((s) => !campus || s.campus === campus || (campus === "sorsogon_city_main" && s.campus === "sorsogon_city_baribag"))
                  .map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></label>
            <label className="text-sm"><span className="mb-1 block text-xs text-muted-foreground">Campus</span>
              <select value={campus} onChange={(e) => { setCampus(e.target.value); setStoreId("") }} className={field} aria-label="Campus">
                <option value="">All campuses</option>
                {CAMPUSES.map((c) => <option key={c} value={c}>{CAMPUS_LABELS[c]}</option>)}
              </select></label>
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => { void excel() }} disabled={!!busy}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">
          {busy === "excel" ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />}Download Excel
        </button>
        <button type="button" onClick={() => { void pdf() }} disabled={!!busy}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-semibold hover:bg-muted disabled:opacity-60">
          {busy === "pdf" ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}Print / Save as PDF
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
      {notice && <p role="status" className="mt-2 text-xs text-muted-foreground">{notice}</p>}

      {printing && typeof document !== "undefined" && createPortal(<PrintableReport data={printing} bao={bao} scope={scopeLabel(printing)} />, document.body)}
    </section>
  )
}

/** One-tap periods; the current one is highlighted */
export function QuickRangeButtons({ from, to, onPick, hrefFor }: { from: string; to: string; onPick?: Fn<[from: string, to: string]>; hrefFor?: Fn<[from: string, to: string], string> }) {
  const ranges = quickRanges()
  const chip = (on: boolean) => cn("inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors",
    on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:border-primary/40 hover:bg-primary/5")
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick periods">
      {ranges.map((r) => {
        const on = r.from === from && r.to === to
        return hrefFor
          ? <a key={r.key} href={hrefFor(r.from, r.to)} className={chip(on)} aria-current={on ? "true" : undefined}>{r.label}</a>
          : <button key={r.key} type="button" onClick={() => onPick?.(r.from, r.to)} className={chip(on)} aria-pressed={on}>{r.label}</button>
      })}
    </div>
  )
}

function sums(lines: ExportLine[]) {
  return lines.reduce((a, l) => ({ qty: a.qty + l.qty, total: a.total + l.total, royalty: a.royalty + l.royalty }), { qty: 0, total: 0, royalty: 0 })
}

function PrintableReport({ data, bao, scope }: { data: SalesExport; bao: boolean; scope: string }) {
  const t = sums(data.lines)
  const royalty = data.lines.some((l) => l.royalty > 0)
  return (
    <div id="report-print" className="hidden bg-white p-6 text-[10px] text-black print:block">
      <h1 className="text-base font-bold">UniMerch sales report</h1>
      <p>{scope} · {data.from} to {data.to} · printed {day(new Date().toISOString())}</p>
      <p className="mt-1 font-semibold">{data.lines.length} lines · {t.qty} items · {peso(t.total)}{royalty ? ` · royalty ${peso(t.royalty)}` : ""}</p>
      <table className="mt-3 w-full border-collapse">
        <thead><tr className="border-b border-black text-left">
          <th className="py-1 pr-2">Date</th><th className="pr-2">Order</th>{bao && <th className="pr-2">Store</th>}<th className="pr-2">Product</th>
          <th className="pr-2">Design</th><th className="pr-2">Color</th><th className="pr-2">Size</th><th className="pr-2 text-right">Qty</th>
          <th className="pr-2 text-right">Price</th><th className="pr-2 text-right">Total</th><th className="pr-2">Payment</th><th className="pr-2">Status</th>
          {royalty && <th className="text-right">Royalty</th>}
        </tr></thead>
        <tbody>
          {data.lines.map((l, i) => (
            <tr key={i} className="border-b border-gray-300 align-top">
              <td className="py-0.5 pr-2 whitespace-nowrap">{day(l.date)}</td><td className="pr-2">{l.orderNo}</td>{bao && <td className="pr-2">{l.store}</td>}
              <td className="pr-2">{l.product}</td><td className="pr-2">{l.design}</td><td className="pr-2">{l.color}</td><td className="pr-2">{l.size}</td>
              <td className="pr-2 text-right">{l.qty}</td><td className="pr-2 text-right">{peso(l.unitPrice)}</td><td className="pr-2 text-right">{peso(l.total)}</td>
              <td className="pr-2">{l.payment}</td><td className="pr-2">{statusDef(l.status).label}{l.partlyRefunded ? " · partly refunded" : ""}</td>{royalty && <td className="text-right">{peso(l.royalty)}</td>}
            </tr>
          ))}
          <tr className="border-t-2 border-black font-bold">
            <td className="py-1" colSpan={bao ? 7 : 6}>Total</td><td className="pr-2 text-right">{t.qty}</td><td />
            <td className="pr-2 text-right">{peso(t.total)}</td><td /><td />{royalty && <td className="text-right">{peso(t.royalty)}</td>}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

async function downloadExcel(data: SalesExport, { bao, scope }: { bao: boolean; scope: string }) {
  const ExcelJS = (await import("exceljs")).default
  const wb = new ExcelJS.Workbook()
  wb.creator = "UniMerch"
  const royalty = data.lines.some((l) => l.royalty > 0 || l.royaltyRate != null)
  const money = '"₱"#,##0.00'

  const ws = wb.addWorksheet("Sales", { views: [{ state: "frozen", ySplit: 4 }] })
  ws.addRow([`UniMerch sales report · ${scope}`]).font = { bold: true, size: 14 }
  ws.addRow([`${data.from} to ${data.to} · downloaded ${day(new Date().toISOString())}`])
  ws.addRow([])
  const cols: { header: string; key: OneOf<[keyof ExportLine, "statusLabel"]>; width: number; money?: boolean }[] = [
    { header: "Date", key: "date", width: 20 }, { header: "Order #", key: "orderNo", width: 11 },
    ...(bao ? [{ header: "Store", key: "store" as const, width: 28 }, { header: "Campus", key: "campus" as const, width: 16 }] : []),
    { header: "Product", key: "product", width: 32 }, { header: "Design", key: "design", width: 14 }, { header: "Color", key: "color", width: 12 },
    { header: "Size", key: "size", width: 10 }, { header: "Qty", key: "qty", width: 7 }, { header: "Unit price", key: "unitPrice", width: 12, money: true },
    { header: "Total", key: "total", width: 13, money: true }, { header: "Payment", key: "payment", width: 15 }, { header: "Status", key: "statusLabel", width: 16 },
    ...(royalty ? [{ header: "Royalty rate %", key: "royaltyRate" as const, width: 13 }, { header: "Royalty", key: "royalty" as const, width: 12, money: true }] : []),
  ]
  const head = ws.addRow(cols.map((c) => c.header))
  head.font = { bold: true, color: { argb: "FFFFFFFF" } }
  head.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7A1F2B" } } })
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.width; if (c.money) ws.getColumn(i + 1).numFmt = money })
  for (const l of data.lines) {
    ws.addRow(cols.map((c) => c.key === "date" ? day(l.date) : c.key === "statusLabel" ? statusDef(l.status).label + (l.partlyRefunded ? " · partly refunded" : "") : (l[c.key] ?? "")))
  }
  const t = sums(data.lines)
  const totalRow = ws.addRow(cols.map((c, i) => i === 0 ? "Total" : c.key === "qty" ? t.qty : c.key === "total" ? t.total : c.key === "royalty" ? t.royalty : ""))
  totalRow.font = { bold: true }
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: cols.length } }

  // BAO: totals per store
  if (bao) {
    const per = new Map<string, { store: string; campus: string; qty: number; total: number; royalty: number }>()
    for (const l of data.lines) {
      const s = per.get(l.storeId) ?? { store: l.store, campus: l.campus, qty: 0, total: 0, royalty: 0 }
      s.qty += l.qty; s.total += l.total; s.royalty += l.royalty
      per.set(l.storeId, s)
    }
    const st = wb.addWorksheet("By store")
    const h = st.addRow(["Store", "Campus", "Items sold", "Sales", ...(royalty ? ["Royalty"] : [])])
    h.font = { bold: true }
    for (const s of [...per.values()].sort((a, b) => b.total - a.total)) st.addRow([s.store, s.campus, s.qty, s.total, ...(royalty ? [s.royalty] : [])])
    st.addRow(["Total", "", t.qty, t.total, ...(royalty ? [t.royalty] : [])]).font = { bold: true }
    ;[30, 16, 11, 14, 14].forEach((w, i) => { st.getColumn(i + 1).width = w })
    st.getColumn(4).numFmt = money; st.getColumn(5).numFmt = money
  }

  const buf = await wb.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
  const a = document.createElement("a")
  a.href = url
  a.download = `UniMerch sales - ${scope} - ${data.from} to ${data.to}.xlsx`.replace(/[\\/:*?"<>|]/g, "-")
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
