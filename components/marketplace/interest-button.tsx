"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { Check, Lightbulb, Loader2 } from "lucide-react"
import { setProductInterest } from "@/app/marketplace/product/interest-actions"
import { cn } from "@/lib/utils"

/**
 * "I'm interested" for an Interest Check: the seller is asking whether people would buy it, so
 * there's nothing to add to the cart yet. Shows how many are interested when known.
 */
export function InterestButton({ productId, signedIn, initialInterest, count = null, compact = false }: {
  productId: string
  signedIn: boolean
  initialInterest: boolean
  /** People interested so far (null when unknown) */
  count?: number | null
  /** Smaller, for cards in a list */
  compact?: boolean
}) {
  const [interested, setInterested] = useState(initialInterest)
  const [total, setTotal] = useState(count)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const size = compact ? "h-9 rounded-lg px-3 text-xs" : "rounded-xl px-4 py-3 text-sm"
  const people = total == null ? null : total === 1 ? "1 person interested" : `${total} people interested`

  if (!signedIn) {
    return (
      <div className="space-y-1">
        <Link href="/auth/login" className={cn("flex w-full items-center justify-center gap-1.5 bg-primary font-semibold text-primary-foreground", size)}>
          <Lightbulb className="size-4" />Sign in to say you&apos;re interested
        </Link>
        {people && <p className="text-center text-xs text-muted-foreground">{people}</p>}
      </div>
    )
  }
  return (
    <div className="space-y-1">
      <button type="button" aria-pressed={interested} disabled={pending} onClick={() => {
        setError(null)
        const next = !interested
        start(async () => {
          const result = await setProductInterest(productId, next)
          if (!result.ok) { setError(result.error); return }
          setInterested(next)
          setTotal((t) => (t == null ? t : Math.max(0, t + (next ? 1 : -1))))
        })
      }} className={cn("flex w-full items-center justify-center gap-1.5 font-semibold transition-colors disabled:opacity-60", size,
        interested ? "border border-emerald-600/40 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-300"
          : "bg-primary text-primary-foreground hover:bg-primary/90")}>
        {pending ? <Loader2 className="size-4 animate-spin" /> : interested ? <Check className="size-4" /> : <Lightbulb className="size-4" />}
        {pending ? "Saving…" : interested ? "You're interested" : "I'm interested"}
      </button>
      <p className="text-center text-[11px] text-muted-foreground">
        {people ? `${people} · ` : ""}{interested ? "Tap again to undo" : "Not for sale yet. Let the seller know you'd buy it"}
      </p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
