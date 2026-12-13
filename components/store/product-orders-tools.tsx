"use client"

import { BellRing, Download, Loader2 } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toaster"
import { cn } from "@/lib/utils"
import { firstFilled } from "@/lib/first-filled"

/** One size of a product (scripts/104 product_order_sizes) */
export type SizeRow = { variant: string; not_paid: number; waiting: number; ready: number; picked_up: number; in_stock: number }
/** One order line of a product (scripts/104 product_buyer_list) */
export type BuyerLine = {
  order_id: string; buyer_id: string; ordered_at: string; buyer_name: string | null; id_number: string | null; contact: string | null
  variant: string; quantity: number; status: string; is_preorder: boolean; total: number; amount_paid: number | null
  pickup_day: string | null; pickup_session: string | null
}
export type Audience = "all" | "ready" | "waiting" | "unpaid"

export const AUDIENCE: Record<Audience, { label: string; statuses: string[]; hint: string }> = {
  all: { label: "Everyone", statuses: ["pending", "paid", "partially_paid", "ready_for_pickup"], hint: "every buyer with an open order of this product" },
  ready: { label: "Ready for pick-up", statuses: ["ready_for_pickup"], hint: "buyers whose order is ready but not picked up yet" },
  waiting: { label: "Paid, waiting", statuses: ["paid", "partially_paid"], hint: "buyers who paid (in full or 50%) but whose order is not ready yet" },
  unpaid: { label: "Not paid yet", statuses: ["pending"], hint: "buyers who have not paid yet" },
}

/** Buyers in each group (one message per buyer, however many orders they have) */
export function audienceCounts(lines: BuyerLine[]): Record<Audience, number> {
  const out = { all: 0, ready: 0, waiting: 0, unpaid: 0 } as Record<Audience, number>
  for (const a of Object.keys(AUDIENCE) as Audience[]) {
    out[a] = new Set(lines.filter((l) => AUDIENCE[a].statuses.includes(l.status)).map((l) => l.buyer_id)).size
  }
  return out
}

/** Orders in each group (a buyer can have several) */
export function audienceOrders(lines: BuyerLine[]): Record<Audience, number> {
  const out = { all: 0, ready: 0, waiting: 0, unpaid: 0 } as Record<Audience, number>
  for (const a of Object.keys(AUDIENCE) as Audience[]) {
    out[a] = new Set(lines.filter((l) => AUDIENCE[a].statuses.includes(l.status)).map((l) => l.order_id)).size
  }
  return out
}

/** "1 buyer · 4 orders", or "3 buyers" when each has one order */
export function whoText(buyers: number, orders: number) {
  const b = `${buyers} buyer${buyers === 1 ? "" : "s"}`
  return orders > buyers ? `${b} · ${orders} orders` : b
}

/** Ready-made messages; some also pick the group they're for */
export function templates(product: string, place: string | null): { label: string; text: string; audience?: Audience }[] {
  return [
    { label: "Pick-up place changed", text: `Pick-up place for ${product} is now ${firstFilled(place, "[write the new place]")}. Your pick-up day and time stay the same.` },
    { label: "Delayed", text: `Sorry, ${product} is delayed. We will tell you as soon as it is ready. Your place in line is kept.` },
    { label: "Bring your I.D.", text: `When you pick up ${product}, please bring your school I.D. (or COR) and your pick-up QR.` },
    { label: "Please pick up", audience: "ready", text: `Your ${product} is ready. Please pick it up on your chosen day and bring your pick-up QR.` },
    { label: "Book a pick-up time", audience: "ready", text: `Pick-up times for ${product} are open. Open your order and book a time. Seats are first come, first served.` },
    { label: "Pay to keep your slot", audience: "unpaid", text: `Please pay for your ${product} order soon to keep your slot. Open your order to pay.` },
  ]
}

const n = (v: number) => (v ? String(v) : "–")

/**
 * The line per size: not paid, paid and waiting, ready (not picked up), picked up, in stock, and for a
 * pre-order how many more to order from the supplier. A table on wider screens, one card per size on phones.
 */
export function SizeLine({ sizes, preorder, onRemindReady, onRemindUnpaid }: {
  sizes: SizeRow[]; preorder: boolean; onRemindReady: () => void; onRemindUnpaid: () => void
}) {
  const sum = (k: keyof Omit<SizeRow, "variant">) => sizes.reduce((t, s) => t + s[k], 0)
  // Pre-orders take their stock only when released, so what is waiting minus what is here is what to order
  const need = (s: SizeRow) => Math.max(s.waiting - s.in_stock, 0)
  const total = { not_paid: sum("not_paid"), waiting: sum("waiting"), ready: sum("ready"), picked_up: sum("picked_up"), in_stock: sum("in_stock") }
  const totalNeed = sizes.reduce((t, s) => t + need(s), 0)
  const cols = ["Size", "Not paid", "Paid, waiting", "Ready, not picked up", "Picked up", "In stock", ...(preorder ? ["To order"] : [])]

  return (
    <section aria-label="Orders per size" className="rounded-xl border border-border p-3">
      <p className="font-semibold">Orders per size</p>
      <p className="mt-0.5 text-xs text-muted-foreground">Pieces, not orders.{preorder ? " To order = paid and waiting minus what is in stock: what to ask from the supplier." : ""}</p>

      {/* Wider screens: one table */}
      <div className="mt-2 hidden overflow-x-auto sm:block">
        <table className="w-full text-xs tabular-nums" data-size-table>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              {cols.map((c, i) => <th key={c} scope="col" className={cn("px-2 py-1.5 font-medium", i > 0 && "text-right")}>{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {sizes.map((s) => (
              <tr key={s.variant} className="border-b border-border/60">
                <th scope="row" className="px-2 py-1.5 text-left font-semibold">{s.variant}</th>
                <td className="px-2 py-1.5 text-right">{n(s.not_paid)}</td>
                <td className="px-2 py-1.5 text-right">{n(s.waiting)}</td>
                <td className={cn("px-2 py-1.5 text-right", s.ready > 0 && "font-semibold text-amber-700 dark:text-amber-400")}>{n(s.ready)}</td>
                <td className="px-2 py-1.5 text-right text-emerald-700 dark:text-emerald-400">{n(s.picked_up)}</td>
                <td className="px-2 py-1.5 text-right">{s.in_stock}</td>
                {preorder && <td className={cn("px-2 py-1.5 text-right", need(s) > 0 && "font-semibold text-destructive")}>{n(need(s))}</td>}
              </tr>
            ))}
          </tbody>
          {sizes.length > 1 && (
            <tfoot>
              <tr className="font-semibold">
                <th scope="row" className="px-2 py-1.5 text-left">Total</th>
                <td className="px-2 py-1.5 text-right">{n(total.not_paid)}</td>
                <td className="px-2 py-1.5 text-right">{n(total.waiting)}</td>
                <td className="px-2 py-1.5 text-right">{n(total.ready)}</td>
                <td className="px-2 py-1.5 text-right">{n(total.picked_up)}</td>
                <td className="px-2 py-1.5 text-right">{total.in_stock}</td>
                {preorder && <td className="px-2 py-1.5 text-right">{n(totalNeed)}</td>}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Phones: one card per size */}
      <ul className="mt-2 space-y-1.5 sm:hidden" data-size-cards>
        {sizes.map((s) => (
          <li key={s.variant} className="rounded-lg bg-muted/40 px-3 py-2 text-xs">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold">{s.variant}</span>
              <span className="text-muted-foreground">{s.in_stock} in stock</span>
            </div>
            <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 tabular-nums">
              <div className="flex justify-between"><dt className="text-muted-foreground">Not paid</dt><dd>{n(s.not_paid)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Paid, waiting</dt><dd>{n(s.waiting)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Ready</dt><dd className={cn(s.ready > 0 && "font-semibold text-amber-700 dark:text-amber-400")}>{n(s.ready)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Picked up</dt><dd className="text-emerald-700 dark:text-emerald-400">{n(s.picked_up)}</dd></div>
              {preorder && <div className="col-span-2 flex justify-between"><dt className="text-muted-foreground">To order from supplier</dt><dd className={cn(need(s) > 0 && "font-semibold text-destructive")}>{n(need(s))}</dd></div>}
            </dl>
          </li>
        ))}
      </ul>

      {/* Picked up vs not yet, and quick reminders */}
      {(total.ready > 0 || total.picked_up > 0 || total.not_paid > 0) && (
        <div className="mt-3 flex flex-col gap-2 border-t border-dashed border-border pt-3 sm:flex-row sm:flex-wrap sm:items-center">
          {(total.ready > 0 || total.picked_up > 0) && (
            <p className="text-xs sm:mr-auto">
              <b className="text-emerald-700 dark:text-emerald-400">{total.picked_up} picked up</b> · <b className="text-amber-700 dark:text-amber-400">{total.ready} ready, not picked up yet</b>
            </p>
          )}
          {total.ready > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={onRemindReady} className="gap-1.5"><BellRing className="size-3.5" />Remind who hasn&apos;t picked up</Button>
          )}
          {total.not_paid > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={onRemindUnpaid} className="gap-1.5"><BellRing className="size-3.5" />Remind who hasn&apos;t paid</Button>
          )}
        </div>
      )}
    </section>
  )
}

const STATUS: Record<string, string> = {
  pending: "Not paid", paid: "Paid, waiting", partially_paid: "50% paid, waiting", ready_for_pickup: "Ready, not picked up", completed: "Picked up",
}
const when = (iso: string) => new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })

/** The buyer list of one product as Excel: one row per order line, and the sizes on a second sheet */
export function DownloadProductList({ product, store, lines, sizes }: { product: string; store: string; lines: BuyerLine[]; sizes: SizeRow[] }) {
  const [busy, setBusy] = useState(false)
  async function download() {
    setBusy(true)
    try {
      const ExcelJS = (await import("exceljs")).default
      const wb = new ExcelJS.Workbook()
      wb.creator = "UniMerch"
      const money = '"₱"#,##0.00'
      const ws = wb.addWorksheet("Buyers", { views: [{ state: "frozen", ySplit: 4 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } })
      ws.addRow([`${store} · ${product}`]).font = { bold: true, size: 14 }
      ws.addRow([`${new Set(lines.map((l) => l.order_id)).size} orders · downloaded ${when(new Date().toISOString())}`])
      ws.addRow([])
      const head = ws.addRow(["#", "Order", "Ordered", "Buyer", "I.D. no.", "Contact", "Size", "Qty", "Status", "Paid", "Balance", "Pick-up", "Claimed ✓"])
      head.font = { bold: true, color: { argb: "FFFFFFFF" } }
      head.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7A1F2B" } } })
      ;[5, 11, 19, 24, 14, 15, 14, 6, 19, 11, 11, 30, 10].forEach((w, i) => { ws.getColumn(i + 1).width = w })
      ;[10, 11].forEach((c) => { ws.getColumn(c).numFmt = money })
      lines.forEach((l, i) => {
        const paid = Number(l.amount_paid ?? (["paid", "ready_for_pickup", "completed"].includes(l.status) ? l.total : 0))
        const pickup = [l.pickup_day, l.pickup_session].filter(Boolean).join(" · ") || (l.status === "ready_for_pickup" ? "Day not chosen yet" : "")
        ws.addRow([i + 1, `#${l.order_id.slice(0, 8).toUpperCase()}`, when(l.ordered_at), l.buyer_name ?? "", l.id_number ?? "", l.contact ?? "",
          l.variant, l.quantity, STATUS[l.status] ?? l.status, paid, Math.max(0, Number(l.total) - paid), pickup, l.status === "completed" ? "✓" : ""])
      })
      ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: 13 } }

      const ss = wb.addWorksheet("Sizes")
      const sh = ss.addRow(["Size", "Not paid", "Paid, waiting", "Ready, not picked up", "Picked up", "In stock"])
      sh.font = { bold: true }
      ;[16, 10, 14, 20, 11, 10].forEach((w, i) => { ss.getColumn(i + 1).width = w })
      for (const s of sizes) ss.addRow([s.variant, s.not_paid, s.waiting, s.ready, s.picked_up, s.in_stock])

      const buf = await wb.xlsx.writeBuffer()
      const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
      const a = document.createElement("a")
      a.href = url
      a.download = `${product.replace(/[^\w-]+/g, "_").slice(0, 40)}_buyers.xlsx`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch (e) {
      toast({ title: "Couldn't make the file", description: e instanceof Error ? e.message : String(e), variant: "error" })
    } finally { setBusy(false) }
  }
  return (
    <Button type="button" size="sm" variant="outline" onClick={() => { void download() }} disabled={busy || lines.length === 0} className="gap-1.5">
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}Download buyer list (Excel)
    </Button>
  )
}
