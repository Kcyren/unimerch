"use client"

import { useCallback, useEffect, useState, startTransition } from "react"
import { CalendarClock, Check, ImageIcon, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { decideReschedule, getRescheduleRequests, type RescheduleRequest } from "@/app/pickup-actions"
import { dayLabel } from "@/components/store/pickup-card"
import { toast } from "@/components/ui/toaster"
import { unwrap } from "@/lib/action-result"
import type { ModuleKey } from "@/lib/modules"
import { lookUp } from "@/lib/look-up"

/**
 * "Can't come?" requests waiting for the shop (scripts/75). Approving sets the new day (and reopens
 * a pre-order cancelled for a missed day); declining needs a short reason for the buyer.
 */
export function RescheduleRequests({ module, onChanged }: { module: ModuleKey; onChanged: () => void }) {
  const [items, setItems] = useState<RescheduleRequest[]>([])
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await getRescheduleRequests(module)
    if (res.ok) setItems(res.data)
  }, [module])
  useEffect(() => { startTransition(() => { void load() }) }, [load])

  const noteFor = (r: RescheduleRequest) => lookUp(notes, r.id) ?? ""

  async function decide(r: RescheduleRequest, approve: boolean) {
    setBusy(r.id)
    try {
      unwrap(await decideReschedule(module, r.id, approve, noteFor(r)))
      toast({ title: approve ? `Order #${r.code} moved to ${dayLabel(r.requestedDate)}` : "Request declined. The buyer was told why.", variant: "success" })
      await load()
      onChanged()
    } catch (e) {
      toast({ title: "Not saved", description: (e as Error).message, variant: "error" })
    } finally { setBusy(null) }
  }

  if (items.length === 0) return null
  return (
    <section aria-label="New pick-up day requests" className="mt-4 rounded-2xl border border-sky-300 bg-sky-50/60 p-3 dark:border-sky-500/30 dark:bg-sky-500/5 sm:p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-sky-900 dark:text-sky-200">
        <CalendarClock className="size-4" />New pick-up day requests ({items.length})
      </h2>
      <ul className="mt-2 space-y-2">
        {items.map((r) => (
          <li key={r.id} className="rounded-xl border border-border bg-card p-3 text-sm">
            <p className="font-semibold">{r.buyerName ?? "Buyer"} <span className="font-mono text-xs font-normal text-muted-foreground">{r.idNumber ?? ""} · #{r.code}</span></p>
            <p className="mt-0.5 text-xs">
              {r.previousDate ? <>From <span className="line-through">{dayLabel(r.previousDate)}</span> to </> : "New day: "}
              <span className="font-semibold text-sky-800 dark:text-sky-300">{dayLabel(r.requestedDate)}{r.requestedSession && `, ${r.requestedSession}`}</span>
              {r.orderStatus === "cancelled" && <span className="ml-1 font-medium text-destructive">· was cancelled for a missed day (approving reopens it)</span>}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">&ldquo;{r.reason}&rdquo;</p>
            {r.proofUrl && (
              <a href={r.proofUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary underline underline-offset-2">
                <ImageIcon className="size-3.5" />View photo proof
              </a>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Input value={noteFor(r)} onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                placeholder="Note to buyer (needed to decline)" aria-label={`Note to ${r.buyerName ?? "buyer"}`} className="h-9 min-w-0 flex-1 text-xs" maxLength={500} />
              <Button size="sm" disabled={busy === r.id} onClick={() => { void decide(r, true) }} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
                {busy === r.id ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Approve
              </Button>
              <Button size="sm" variant="outline" disabled={busy === r.id || noteFor(r).trim().length < 3} onClick={() => { void decide(r, false) }}
                className="gap-1 border-destructive/30 text-destructive hover:bg-destructive/5">
                <X className="size-3" />Decline
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
