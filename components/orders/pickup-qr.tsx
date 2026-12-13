"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Download, Loader2, QrCode, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { confirmAction } from "@/components/ui/confirm"

/**
 * The buyer's pick-up QR (scripts/74). It holds a secret code, not the order number: the shop
 * scans it, sees the buyer, the items and the day, and hands the order over. "Make new QR" turns
 * the old one off (e.g. a screenshot was shared by mistake).
 */
export function PickupQr({ orderId, token, code, canRenew = true }: { orderId: string; token: string; code: string; canRenew?: boolean }) {
  const router = useRouter()
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const link = typeof window === "undefined" ? "" : `${window.location.origin}/pickup/${token}`

  useEffect(() => {
    let off = false
    import("qrcode").then((QR) => QR.toString(`${window.location.origin}/pickup/${token}`, { type: "svg", margin: 1, errorCorrectionLevel: "M" }))
      .then((s) => { if (!off) setSvg(s) })
      .catch(() => { if (!off) setError("The QR couldn't be drawn. Show your order number instead.") })
    return () => { off = true }
  }, [token])

  // At the counter: once the shop scans it and marks it claimed, the page updates by itself (the QR
  // goes away and the order shows as picked up). Checked every few seconds while the page is open.
  useEffect(() => {
    let off = false
    const isOff = () => off
    const check = async () => {
      if (off || document.visibilityState !== "visible") return
      const { data } = await createClient().from("orders").select("status").eq("id", orderId).maybeSingle()
      if (!isOff() && data && data.status !== "ready_for_pickup") { off = true; router.refresh() }
    }
    const onTick = () => { void check() }
    const timer = window.setInterval(onTick, 6000)
    document.addEventListener("visibilitychange", onTick)
    return () => { off = true; window.clearInterval(timer); document.removeEventListener("visibilitychange", onTick) }
  }, [orderId, router])

  async function save() {
    const QR = await import("qrcode")
    const url = await QR.toDataURL(link, { width: 720, margin: 2 })
    const a = document.createElement("a")
    a.href = url
    a.download = `UniMerch pick-up QR #${code}.png`
    a.click()
  }

  async function renew() {
    if (!(await confirmAction({ title: "Make a new QR?", message: "Your current QR (and any screenshot of it) stops working.", confirmLabel: "Make new QR", tone: "default" }))) return
    startTransition(async () => {
      const { error: err } = await createClient().rpc("rotate_pickup_token", { p_order: orderId })
      if (err) setError(err.message)
      else router.refresh()
    })
  }

  return (
    <div className="mt-3 rounded-xl border border-border bg-white p-3 text-center text-black dark:bg-white">
      <p className="flex items-center justify-center gap-1.5 text-sm font-semibold"><QrCode className="size-4" aria-hidden />Pick-up QR</p>
      {svg
        // eslint-disable-next-line @next/next/no-img-element -- drawn on this device, nothing to download or shrink
        ? <img src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`} alt={`Pick-up QR for order ${code}`} className="mx-auto mt-2 h-auto w-56 max-w-full" />
        : !error && <div className="mx-auto mt-2 flex size-56 items-center justify-center"><Loader2 className="size-6 animate-spin text-neutral-400" /></div>}
      <p className="mt-1 font-mono text-base font-bold tracking-widest">#{code}</p>
      <p className="text-xs text-neutral-600">Show this QR and your school I.D. at the counter. Turn up your screen brightness.</p>
      {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => { void save() }} className="gap-1 border-neutral-300 bg-white text-black hover:bg-neutral-100"><Download className="size-3.5" />Save image</Button>
        {canRenew && <Button type="button" size="sm" variant="outline" onClick={() => { void renew() }} disabled={pending} className="gap-1 border-neutral-300 bg-white text-black hover:bg-neutral-100">
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}Make new QR
        </Button>}
      </div>
    </div>
  )
}
