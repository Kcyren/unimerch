"use client"

import { useEffect, useState, useTransition } from "react"
import Link from "next/link"
import { Bell, BellRing, Heart, Ruler } from "lucide-react"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { kindLabel, readSizeGuide, shownColumns } from "@/lib/size-guide"
import { noop } from "@/lib/noop"

/** As stored (new or older shape); read it with readSizeGuide (lib/size-guide.ts) */
export type SizeGuide = unknown

/** Heart: save a product for later (scripts/84). Visitors are asked to sign in. */
export function SaveProductButton({ productId, signedIn, className }: { productId: string; signedIn: boolean; className?: string }) {
  const [saved, setSaved] = useState<boolean | null>(null)
  const [pending, startTransition] = useTransition()
  useEffect(() => {
    if (!signedIn) return
    createClient().from("saved_products").select("product_id").eq("product_id", productId).maybeSingle()
      .then(({ data, error }) => setSaved(error ? null : !!data), noop)
  }, [productId, signedIn])
  if (signedIn && saved === null) return null // before scripts/84, or still loading
  if (!signedIn) {
    return (
      <Button asChild size="sm" variant="outline" className={cn("gap-1.5", className)}>
        <Link href={`/auth/login?next=/marketplace/product/${productId}`}><Heart className="size-4" />Save</Link>
      </Button>
    )
  }
  return (
    <Button type="button" size="sm" variant="outline" aria-pressed={!!saved} disabled={pending} className={cn("gap-1.5", saved && "border-rose-300 text-rose-700 dark:text-rose-300", className)}
      onClick={() => startTransition(async () => {
        const supabase = createClient()
        const { error } = saved
          ? await supabase.from("saved_products").delete().eq("product_id", productId)
          : await supabase.from("saved_products").insert({ product_id: productId })
        if (error) { toast({ title: "Not saved", description: error.message, variant: "error" }); return }
        setSaved(!saved)
        toast({ title: saved ? "Removed from Saved items" : "Saved. Find it in Saved items.", variant: "success" })
      })}>
      <Heart className={cn("size-4", saved && "fill-rose-500 text-rose-500")} />{saved ? "Saved" : "Save"}
    </Button>
  )
}

/** Sold out: "Notify me when back in stock" (scripts/84). One notification, then the alert is removed. */
export function BackInStockButton({ productId, signedIn }: { productId: string; signedIn: boolean }) {
  const [on, setOn] = useState<boolean | null>(null)
  const [pending, startTransition] = useTransition()
  useEffect(() => {
    if (!signedIn) return
    createClient().from("stock_alerts").select("id").eq("product_id", productId).maybeSingle()
      .then(({ data, error }) => setOn(error ? null : !!data), noop)
  }, [productId, signedIn])
  if (!signedIn) {
    return (
      <Button asChild size="sm" variant="outline" className="w-full gap-1.5">
        <Link href={`/auth/login?next=/marketplace/product/${productId}`}><Bell className="size-4" />Sign in to get notified when it&apos;s back</Link>
      </Button>
    )
  }
  if (on === null) return null
  return (
    <Button type="button" size="sm" variant="outline" disabled={pending} aria-pressed={on}
      className={cn("w-full gap-1.5", on && "border-emerald-300 text-emerald-800 dark:text-emerald-300")}
      onClick={() => startTransition(async () => {
        const supabase = createClient()
        const { error } = on
          ? await supabase.from("stock_alerts").delete().eq("product_id", productId)
          : await supabase.from("stock_alerts").insert({ product_id: productId })
        if (error) { toast({ title: "Not saved", description: error.message, variant: "error" }); return }
        setOn(!on)
      })}>
      {on ? <><BellRing className="size-4" />We&apos;ll notify you when it&apos;s back · Cancel</> : <><Bell className="size-4" />Notify me when back in stock</>}
    </Button>
  )
}

/**
 * The store's size chart, folded under the description. Tops, bottoms, dresses and other items are
 * measured at different places (lib/size-guide.ts); only the measurements the store filled in show.
 */
export function SizeGuideBox({ guide: raw }: { guide: SizeGuide | null }) {
  const guide = readSizeGuide(raw)
  if (!guide) return null
  const cols = shownColumns(guide)
  if (!cols.length) return null
  return (
    <details className="group rounded-xl border border-border bg-card p-3 text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold [&::-webkit-details-marker]:hidden">
        <Ruler className="size-4 text-primary" aria-hidden />Size guide{guide.kind !== "other" ? ` · ${kindLabel(guide.kind)}` : ""}
        <span className="ml-auto text-xs font-normal text-muted-foreground group-open:hidden">Show</span>
      </summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead><tr className="border-b border-border text-muted-foreground">
            <th className="py-1.5 pr-3 font-medium">Size</th>
            {cols.map((c) => <th key={c.key} className="py-1.5 pr-3 font-medium">{c.label} ({guide.unit})</th>)}
          </tr></thead>
          <tbody>
            {guide.rows.map((r) => (
              <tr key={r.size} className="border-b border-border/50 last:border-0">
                <td className="py-1.5 pr-3 font-semibold">{r.size}</td>
                {cols.map((c) => <td key={c.key} className="py-1.5 pr-3 tabular-nums">{r.values[c.key] || "—"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {guide.note && <p className="mt-2 text-xs text-muted-foreground">{guide.note}</p>}
    </details>
  )
}
