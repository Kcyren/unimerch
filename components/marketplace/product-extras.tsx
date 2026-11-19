"use client"

import { useEffect, useState, useTransition } from "react"
import Link from "next/link"
import { Bell, BellRing, Heart, Ruler } from "lucide-react"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"

export type SizeGuide = { unit?: "in" | "cm"; note?: string | null; rows: { size: string; chest?: string; length?: string }[] }

/** Heart: save a product for later (scripts/84). Visitors are asked to sign in. */
export function SaveProductButton({ productId, signedIn, className }: { productId: string; signedIn: boolean; className?: string }) {
  const [saved, setSaved] = useState<boolean | null>(null)
  const [pending, startTransition] = useTransition()
  useEffect(() => {
    if (!signedIn) return
    createClient().from("saved_products").select("product_id").eq("product_id", productId).maybeSingle()
      .then(({ data, error }) => setSaved(error ? null : !!data), () => {})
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
      .then(({ data, error }) => setOn(error ? null : !!data), () => {})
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

/** The store's size chart, folded under the description. */
export function SizeGuideBox({ guide }: { guide: SizeGuide | null }) {
  if (!guide?.rows?.length) return null
  const unit = guide.unit === "cm" ? "cm" : "in"
  return (
    <details className="group rounded-xl border border-border bg-card p-3 text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold [&::-webkit-details-marker]:hidden">
        <Ruler className="size-4 text-primary" aria-hidden />Size guide
        <span className="ml-auto text-xs font-normal text-muted-foreground group-open:hidden">Show</span>
      </summary>
      <table className="mt-3 w-full text-left text-xs">
        <thead><tr className="border-b border-border text-muted-foreground">
          <th className="py-1.5 pr-3 font-medium">Size</th><th className="py-1.5 pr-3 font-medium">Chest ({unit})</th><th className="py-1.5 font-medium">Length ({unit})</th>
        </tr></thead>
        <tbody>
          {guide.rows.map((r) => (
            <tr key={r.size} className="border-b border-border/50 last:border-0">
              <td className="py-1.5 pr-3 font-semibold">{r.size}</td><td className="py-1.5 pr-3 tabular-nums">{r.chest || "—"}</td><td className="py-1.5 tabular-nums">{r.length || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {guide.note && <p className="mt-2 text-xs text-muted-foreground">{guide.note}</p>}
    </details>
  )
}
