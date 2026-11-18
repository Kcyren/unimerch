"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Check, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"

/** A student asked to pick up someone's order (scripts/76) accepts or declines. */
export function PasaloAnswer({ orderId }: { orderId: string }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function answer(accept: boolean) {
    setError(null)
    startTransition(async () => {
      const { error: err } = await createClient().rpc("answer_pickup_proxy", { p_order: orderId, p_accept: accept })
      if (err) setError(err.message)
      else router.refresh()
    })
  }

  return (
    <div className="mt-3">
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={() => answer(true)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
          {pending ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Accept
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => answer(false)} className="gap-1"><X className="size-3" />Decline</Button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  )
}
