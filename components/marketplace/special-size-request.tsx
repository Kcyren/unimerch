"use client"

import { useCallback, useEffect, useState, startTransition } from "react"
import Link from "next/link"
import { Loader2, Ruler } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { lookUp } from "@/lib/look-up"

type Req = { id: string; size: string; color: string | null; quantity: number; status: string; price: number | null; store_note: string | null; created_at: string }

const STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: "Waiting for the store", tone: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" },
  accepted: { label: "Accepted", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" },
  declined: { label: "Not available", tone: "bg-muted text-muted-foreground" },
  cancelled: { label: "Cancelled", tone: "bg-muted text-muted-foreground" },
}

/**
 * Pre-order products: a buyer who needs a size the product doesn't offer (8XL, a 40-inch waist…)
 * asks the store for it (scripts/92). When the store accepts, the size appears in the size choices
 * for this buyer only, at the store's price, and is pre-ordered like any size.
 */
export function SpecialSizeRequest({ productId, productName, signedIn, sizes }: { productId: string; productName: string; signedIn: boolean; sizes: string[] }) {
  const [mine, setMine] = useState<Req[] | null>(null)
  const [open, setOpen] = useState(false)
  const [base, setBase] = useState("")
  const [size, setSize] = useState("")
  const [color, setColor] = useState("")
  const [measurements, setMeasurements] = useState("")
  const [quantity, setQuantity] = useState("1")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!signedIn) return
    const { data, error: err } = await createClient().from("special_size_requests")
      .select("id, size, color, quantity, status, price, store_note, created_at").eq("product_id", productId).order("created_at", { ascending: false }).limit(5)
    setMine(err ? null : data)
  }, [productId, signedIn])
  useEffect(() => { startTransition(() => { void load() }) }, [load])

  async function send() {
    const qty = Number(quantity)
    if (!size.trim()) { setError("Type the size you need (e.g. 8XL, or waist 40)."); return }
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) { setError("How many: a whole number from 1 to 50."); return }
    setBusy(true); setError(null)
    const { error: err } = await createClient().from("special_size_requests").insert({
      product_id: productId, base_variant: base || null, size: size.trim().slice(0, 40), color: color.trim() || null,
      measurements: measurements.trim() || null, quantity: qty, note: note.trim() || null,
    })
    setBusy(false)
    if (err) { setError(/special_size_requests/.test(err.message) ? "Special sizes aren't set up yet. Ask the admin to run scripts/92_special_sizes.sql." : err.message); return }
    toast({ title: "Request sent to the store", description: "You'll be notified when they answer.", variant: "success" })
    setOpen(false); setSize(""); setColor(""); setMeasurements(""); setNote(""); setQuantity("1")
    void load()
  }

  async function cancel(id: string) {
    const { error: err } = await createClient().rpc("cancel_special_size", { p_request: id })
    if (err) { toast({ title: "Not cancelled", description: err.message, variant: "error" }); return }
    void load()
  }

  if (mine === null && signedIn) return null // not set up yet (scripts/92), or still loading
  return (
    <div className="mt-3 rounded-xl border border-dashed border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm"><span className="font-semibold">Need a different size?</span> <span className="text-muted-foreground">Ask the store for 8XL, longer pants and the like.</span></p>
        {signedIn
          ? <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => { setOpen(true); setError(null) }}><Ruler className="size-4" />Request a Size</Button>
          : <Button asChild size="sm" variant="outline"><Link href={`/auth/login?next=/marketplace/product/${productId}`}>Sign in to request a size</Link></Button>}
      </div>
      {mine && mine.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {mine.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium">{r.size}{r.color ? ` / ${r.color}` : ""} × {r.quantity}</span>
              <span className={cn("rounded-full px-2 py-0.5 font-semibold", lookUp(STATUS, r.status)?.tone)}>{lookUp(STATUS, r.status)?.label ?? r.status}</span>
              {r.status === "accepted" && r.price != null && <span className="text-emerald-800 dark:text-emerald-300">₱{Number(r.price).toLocaleString()} each · choose it above (marked &quot;special&quot;)</span>}
              {r.store_note && <span className="text-muted-foreground">“{r.store_note}”</span>}
              {r.status === "pending" && <button type="button" onClick={() => { void cancel(r.id) }} className="text-muted-foreground underline hover:text-foreground">Cancel</button>}
            </li>
          ))}
        </ul>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} title="Request a Size" size="sm" description={`${productName}: the store checks if it can be made and tells you the price.`}
        footer={<div className="flex w-full justify-end gap-2"><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={busy} onClick={() => { void send() }} className="gap-1.5">{busy && <Loader2 className="size-4 animate-spin" />}Send Request</Button></div>}>
        <div className="space-y-3 text-sm">
          {sizes.length > 0 && (
            <label className="block text-xs font-medium">Based on (optional)
              <select value={base} onChange={(e) => setBase(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                <option value="">Any</option>
                {sizes.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs font-medium">Size you need
              <Input value={size} onChange={(e) => setSize(e.target.value)} maxLength={40} placeholder="e.g. 8XL" className="mt-1" />
            </label>
            <label className="block text-xs font-medium">Color (optional)
              <Input value={color} onChange={(e) => setColor(e.target.value)} maxLength={40} placeholder="e.g. Maroon" className="mt-1" />
            </label>
          </div>
          <label className="block text-xs font-medium">Measurements (optional)
            <Input value={measurements} onChange={(e) => setMeasurements(e.target.value)} maxLength={300} placeholder="Pants: waist 40 in, length 42 in · Shirt: chest 52 in" className="mt-1" />
          </label>
          <div className="grid grid-cols-[6rem_1fr] gap-2">
            <label className="block text-xs font-medium">How many
              <Input type="number" min={1} max={50} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="mt-1" />
            </label>
            <label className="block text-xs font-medium">Note (optional)
              <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Anything the store should know" className="mt-1" />
            </label>
          </div>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
      </Dialog>
    </div>
  )
}
