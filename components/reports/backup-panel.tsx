"use client"

import { useMemo, useState } from "react"
import { Archive, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { toast } from "@/components/ui/toaster"
import { getBackup } from "@/app/backup-actions"
import { unwrap } from "@/lib/action-result"
import { quickRanges } from "@/lib/date-ranges"
import { must } from "@/lib/must"

/** BAO: download everything for a period (default: this semester) as one Excel file, a sheet per table. */
export function BackupPanel() {
  const semester = useMemo(() => must(quickRanges().find((r) => r.key === "semester")), [])
  const [from, setFrom] = useState(semester.from)
  const [to, setTo] = useState(semester.to)
  const [busy, setBusy] = useState(false)

  async function download() {
    setBusy(true)
    try {
      const data = await getBackup(from, to).then(unwrap)
      const ExcelJS = (await import("exceljs")).default
      const wb = new ExcelJS.Workbook()
      wb.creator = "UniMerch"
      for (const [name, rows] of Object.entries(data)) {
        const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] })
        const cols = rows.length ? Object.keys(rows[0]) : ["(no rows in this period)"]
        ws.columns = cols.map((c) => ({ header: c, key: c, width: Math.min(40, Math.max(10, c.length + 4)) }))
        ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } }
        ws.getRow(1).eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7A1F2B" } } })
        for (const r of rows) ws.addRow(r)
      }
      const buf = await wb.xlsx.writeBuffer()
      const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
      const a = document.createElement("a")
      a.href = url; a.download = `UniMerch backup ${from} to ${to}.xlsx`; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
      const total = Object.values(data).reduce((n: number, r) => n + Number(r.length), 0)
      toast({ title: "Backup downloaded", description: `${total.toLocaleString()} rows in ${Object.keys(data).length} sheets.`, variant: "success" })
    } catch (e) {
      toast({ title: "Backup failed", description: e instanceof Error ? e.message : String(e), variant: "error" })
    } finally { setBusy(false) }
  }

  return (
    <section aria-label="Backup" className="rounded-2xl border border-border bg-card p-4">
      <h2 className="flex items-center gap-2 font-serif text-base font-semibold"><Archive className="size-4 text-primary" />Backup to Excel</h2>
      <p className="text-xs text-muted-foreground">Everything for a period in one file: stores, products, orders, items, refunds, remittances and reviews. Good to keep at the end of each semester.</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="text-xs font-medium text-muted-foreground">From<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 h-9" /></label>
        <label className="text-xs font-medium text-muted-foreground">To<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 h-9" /></label>
        <Button type="button" disabled={busy || !from || !to} onClick={() => { void download() }} className="h-9 gap-1.5">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Archive className="size-4" />}Download backup
        </Button>
      </div>
    </section>
  )
}
