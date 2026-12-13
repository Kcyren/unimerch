"use client"

import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"
import { createPortal } from "react-dom"
import { FileDown } from "lucide-react"
import type { BuyerOrder } from "@/lib/orders"
import { statusDef } from "@/lib/order-status"
import { Button } from "@/components/ui/button"
import { lookUp } from "@/lib/look-up"

const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const when = (iso: string) => new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })
const PAYMENT: Record<string, string> = { gcash: "GCash", cash: "Cash (walk-in)", bank: "Bank transfer" }

/** Buyer's receipt for one order: opens the print dialog, where "Save as PDF" downloads it. */
export function ReceiptButton({ order, buyerName , className }: { order: BuyerOrder; buyerName: string | null ; className?: string }) {
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    if (!printing) return
    const done = () => setPrinting(false)
    window.addEventListener("afterprint", done)
    const t = setTimeout(() => window.print(), 150)
    return () => { clearTimeout(t); window.removeEventListener("afterprint", done) }
  }, [printing])

  const subtotal = order.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0)
  const original = order.items.reduce((s, i) => s + i.originalPrice * i.quantity, 0)
  const discount = Math.max(0, original - subtotal)

  return (
    <>
      <Button type="button" size="sm" variant="outline" className={cn("gap-1.5", className)} onClick={() => setPrinting(true)}>
        <FileDown className="size-3.5" />Receipt (PDF)
      </Button>
      {printing && typeof document !== "undefined" && createPortal(
        <div id="report-print" className="hidden bg-white p-8 text-xs text-black print:block">
          <div className="flex items-start justify-between border-b-2 border-black pb-3">
            <div>
              <p className="text-lg font-bold">UniMerch · Sorsogon State University</p>
              <p>Order receipt</p>
            </div>
            <div className="text-right">
              <p className="font-bold">Order #{order.id.slice(0, 8)}</p>
              <p>{when(order.createdAt)}</p>
              <p>Status: {statusDef(order.status).label}</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-4">
            <div><p className="font-semibold">Store</p><p>{order.store?.name ?? "Campus seller"}</p>
              {order.pickupLocation && <p>Pick-up: {order.pickupLocation}</p>}{order.pickupNotes && <p>{order.pickupNotes}</p>}</div>
            <div><p className="font-semibold">Buyer</p><p>{buyerName ?? "—"}</p>
              <p>Payment: {lookUp(PAYMENT, order.paymentMethod) ?? order.paymentMethod}{order.referenceNumber ? ` · Ref ${order.referenceNumber}` : ""}</p>
              {order.pickupDate && <p>Pick-up date: {order.pickupDate}</p>}</div>
          </div>
          <table className="mt-4 w-full border-collapse">
            <thead><tr className="border-b border-black text-left"><th className="py-1">Item</th><th>Design / color / size</th><th className="text-right">Qty</th><th className="text-right">Price</th><th className="text-right">Amount</th></tr></thead>
            <tbody>
              {order.items.map((i) => (
                <tr key={i.id} className="border-b border-gray-300">
                  <td className="py-1 pr-2">{i.name}{i.preOrder ? " (pre-order)" : ""}</td><td className="pr-2">{i.variant ?? "—"}</td>
                  <td className="text-right">{i.quantity}</td><td className="text-right">{peso(i.unitPrice)}</td><td className="text-right">{peso(i.unitPrice * i.quantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="ml-auto mt-3 w-64 space-y-0.5">
            {discount > 0 && <p className="flex justify-between"><span>Sale discount</span><span>−{peso(discount)}</span></p>}
            <p className="flex justify-between text-sm font-bold"><span>Total</span><span>{peso(order.total)}</span></p>
            {order.amountPaid != null && <p className="flex justify-between"><span>Paid so far</span><span>{peso(order.amountPaid)}</span></p>}
            {order.amountPaid != null && order.total - order.amountPaid > 0 && <p className="flex justify-between font-semibold"><span>Balance at pick-up</span><span>{peso(order.total - order.amountPaid)}</span></p>}
          </div>
          <p className="mt-6 border-t border-gray-300 pt-2 text-[10px] text-gray-600">Show this receipt and your I.D. when claiming. Printed {when(new Date().toISOString())} from UniMerch.</p>
        </div>,
        document.body,
      )}
    </>
  )
}
