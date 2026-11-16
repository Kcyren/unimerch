/**
 * Store Orders → Excel: the list on screen (current tab, filter and search) as a packing / claim
 * list. Sheet 1 has one row per item with the buyer and pick-up details; sheet 2 totals what to
 * prepare per product and size.
 */

type Line = { name: string; variant: string | null; quantity: number; unitPrice: number }
type ExportOrder = {
  id: string; status: string; total: number; payment_method: string; created_at: string
  amount_paid: number | null; is_preorder?: boolean; pickup_date?: string | null; items: Line[]
}
type Buyer = { name: string | null; contact: string | null } | undefined

const STATUS: Record<string, string> = {
  pending: "Pending", paid: "Payment received", partially_paid: "Partially paid", ready_for_pickup: "For pick-up",
  completed: "Completed", cancelled: "Cancelled", refunded: "Returned / refunded",
}
const PAYMENT: Record<string, string> = { cash: "Walk-in (cash)", gcash: "GCash", bank: "Bank transfer" }
const when = (iso: string) => new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })

export async function downloadOrdersExcel(orders: ExportOrder[], buyers: Record<string, Buyer>, { store, view }: { store: string; view: string }) {
  const ExcelJS = (await import("exceljs")).default
  const wb = new ExcelJS.Workbook()
  wb.creator = "UniMerch"
  const money = '"₱"#,##0.00'

  const ws = wb.addWorksheet("Orders", { views: [{ state: "frozen", ySplit: 4 }] })
  ws.addRow([`${store} · ${view}`]).font = { bold: true, size: 14 }
  ws.addRow([`${orders.length} order${orders.length === 1 ? "" : "s"} · downloaded ${when(new Date().toISOString())}`])
  ws.addRow([])
  const head = ws.addRow(["Order #", "Ordered", "Buyer", "Contact", "Product", "Design / color / size", "Qty", "Price", "Amount", "Order total", "Paid", "Balance", "Payment", "Status", "Pick-up day", "Claimed ✓"])
  head.font = { bold: true, color: { argb: "FFFFFFFF" } }
  head.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7A1F2B" } } })
  ;[11, 19, 24, 15, 30, 20, 6, 11, 12, 12, 11, 11, 15, 17, 13, 10].forEach((w, i) => { ws.getColumn(i + 1).width = w })
  ;[8, 9, 10, 11, 12].forEach((c) => { ws.getColumn(c).numFmt = money })

  for (const o of orders) {
    const b = buyers[o.id]
    const paid = o.amount_paid ?? (["paid", "ready_for_pickup", "completed"].includes(o.status) ? o.total : 0)
    o.items.forEach((l, i) => {
      const first = i === 0
      ws.addRow([
        `#${o.id.slice(0, 8)}`, first ? when(o.created_at) : "", first ? b?.name ?? "" : "", first ? b?.contact ?? "" : "",
        l.name, l.variant ?? "", l.quantity, l.unitPrice, l.unitPrice * l.quantity,
        first ? o.total : null, first ? paid : null, first ? Math.max(0, o.total - paid) : null,
        first ? PAYMENT[o.payment_method] ?? o.payment_method : "", first ? STATUS[o.status] ?? o.status : "",
        first ? (o.pickup_date ?? (o.is_preorder ? "Not chosen yet" : "")) : "", "",
      ])
    })
  }
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: 16 } }

  // What to prepare: totals per product and size across these orders
  const prep = new Map<string, { product: string; variant: string; qty: number; orders: Set<string> }>()
  for (const o of orders) for (const l of o.items) {
    const key = `${l.name}\u0000${l.variant ?? ""}`
    const row = prep.get(key) ?? { product: l.name, variant: l.variant ?? "", qty: 0, orders: new Set<string>() }
    row.qty += l.quantity
    row.orders.add(o.id)
    prep.set(key, row)
  }
  const ps = wb.addWorksheet("To prepare")
  ps.addRow(["Product", "Design / color / size", "Quantity", "Orders"]).font = { bold: true }
  for (const r of [...prep.values()].sort((a, b) => a.product.localeCompare(b.product) || b.qty - a.qty)) ps.addRow([r.product, r.variant, r.qty, r.orders.size])
  ;[34, 24, 10, 9].forEach((w, i) => { ps.getColumn(i + 1).width = w })

  const buf = await wb.xlsx.writeBuffer()
  const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
  const a = document.createElement("a")
  a.href = url
  a.download = `${store} - ${view} - ${new Date().toISOString().slice(0, 10)}.xlsx`.replace(/[\\/:*?"<>|]/g, "-")
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
