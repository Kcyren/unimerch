"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Loader2, RefreshCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { toast } from "@/components/ui/toaster"
import { sellAgain } from "@/app/seller/products/actions"
import { unwrap } from "@/lib/action-result"
import type { ModuleKey } from "@/lib/modules"
import { cn } from "@/lib/utils"

/**
 * Sell again: an ended, closed or sold-out product reopens on the same listing, so it keeps its
 * reviews and sales history. The store picks Available or Pre-Order and a closing date; stock is
 * added on Inventory. A campus organization's product goes back to BAO for review first.
 */
export function SellAgainButton({ productId, productName, module, inventoryHref, royalty }: {
  productId: string; productName: string; module: ModuleKey; inventoryHref: string; royalty: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [badge, setBadge] = useState<"Available" | "Pre-Order">("Available")
  const [until, setUntil] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function save() {
    setError(null)
    if (badge === "Pre-Order" && !until) { setError("Set until when pre-orders are taken (date and time)."); return }
    startTransition(async () => {
      try {
        const r = unwrap(await sellAgain(productId, module, badge, until))
        toast({
          title: r.toBao ? "Sent to BAO for review" : "On sale again",
          description: r.toBao ? "It's back on the marketplace once BAO approves it."
            : r.needsStock ? "Add stock on Inventory so buyers can order it." : undefined,
          variant: "success",
        })
        setOpen(false)
        router.refresh()
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't reopen the product.")
      }
    })
  }

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); setError(null) }}
        className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 py-2 text-xs sm:py-1 sm:text-[10px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
        <RefreshCcw className="size-3" />Sell Again
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Sell Again" size="sm"
        description={`${productName} reopens on the same listing. Its reviews and sales history stay.`}
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="button" disabled={pending} onClick={save} className="gap-1.5">{pending && <Loader2 className="size-4 animate-spin" />}{royalty ? "Send to BAO" : "Sell Again"}</Button>
          </div>
        }>
        <div className="space-y-3 text-sm">
          <div role="radiogroup" aria-label="How buyers get it" className="grid grid-cols-2 gap-2">
            {(["Available", "Pre-Order"] as const).map((b) => (
              <button key={b} type="button" role="radio" aria-checked={badge === b} onClick={() => setBadge(b)}
                className={cn("rounded-lg border p-2 text-left", badge === b ? "border-primary bg-primary/5" : "border-border hover:bg-muted")}>
                <span className="block font-semibold">{b === "Available" ? "Available Now" : "Pre-Order"}</span>
                <span className="block text-xs text-muted-foreground">{b === "Available" ? "Sold from stock" : "Buyers order first; stock comes later"}</span>
              </button>
            ))}
          </div>
          <label className="block text-xs font-medium">
            {badge === "Pre-Order" ? "Take pre-orders until" : "Stop selling on (optional)"}
            <Input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} className="mt-1" aria-label={badge === "Pre-Order" ? "Take pre-orders until" : "Stop selling on"} />
          </label>
          {badge === "Available" && (
            <p className="rounded-lg bg-muted/50 p-2 text-xs text-muted-foreground">
              Buyers can order once it has stock. Add stock on <Link href={inventoryHref} className="font-semibold text-primary underline">Inventory</Link>.
            </p>
          )}
          {royalty && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">Campus organization products are reviewed by BAO, so it goes back on the marketplace once BAO approves it.</p>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
      </Dialog>
    </>
  )
}
