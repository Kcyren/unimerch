"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Check, EyeOff, Loader2, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"

/** Hide or keep a reported review (scripts/83). The note goes to the buyer (hide) or the store (keep). */
export function ReviewReportActions({ reportId }: { reportId: string }) {
  const router = useRouter()
  const [note, setNote] = useState("")
  const [pending, startTransition] = useTransition()
  const decide = (hide: boolean) => startTransition(async () => {
    const { error } = await createClient().rpc("decide_review_report", { p_report: reportId, p_hide: hide, p_note: note.trim() || null })
    if (error) { toast({ title: "Not saved", description: error.message, variant: "error" }); return }
    toast({ title: hide ? "Review hidden. The buyer and the store were told." : "Review kept. The store was told.", variant: "success" })
    router.refresh()
  })
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} aria-label="Note"
        placeholder="Note (optional), e.g. contains a phone number" className="h-9 min-w-0 flex-1 text-xs" />
      <Button size="sm" disabled={pending} onClick={() => decide(true)} className="gap-1 bg-destructive text-white hover:bg-destructive/90">
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : <EyeOff className="size-3.5" />}Hide review
      </Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => decide(false)} className="gap-1">
        <Check className="size-3.5" />Keep
      </Button>
    </div>
  )
}

/** Put a hidden review back on the product page. */
export function RestoreReviewButton({ reviewId }: { reviewId: string }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  return (
    <Button size="sm" variant="outline" disabled={pending} className="mt-3 gap-1"
      onClick={() => startTransition(async () => {
        const { error } = await createClient().rpc("restore_review", { p_review: reviewId })
        if (error) { toast({ title: "Not restored", description: error.message, variant: "error" }); return }
        toast({ title: "Review is visible again.", variant: "success" })
        router.refresh()
      })}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}Restore
    </Button>
  )
}
