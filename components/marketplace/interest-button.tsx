"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { setProductInterest } from "@/app/marketplace/product/interest-actions"

export function InterestButton({ productId, signedIn, initialInterest }: { productId: string; signedIn: boolean; initialInterest: boolean }) {
  const [interested, setInterested] = useState(initialInterest)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  if (!signedIn) return <Link href="/auth/login" className="rounded-xl bg-primary px-4 py-3 text-center text-sm font-semibold text-primary-foreground">Sign in to express interest</Link>
  return (
    <div>
      <button type="button" aria-pressed={interested} disabled={pending} onClick={() => {
        setError(null)
        start(async () => {
          const result = await setProductInterest(productId, !interested)
          if (!result.ok) setError(result.error)
          else setInterested(!interested)
        })
      }} className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-60">
        {pending ? "Saving…" : interested ? "Interested ✓ · Tap to undo" : "I'm interested"}
      </button>
      {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
    </div>
  )
}
