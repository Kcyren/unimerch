"use client"

import { useEffect, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Hourglass, Loader2, PackageCheck, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { takePreorderOffer } from "@/app/preorder-offer-actions"
import { unwrap } from "@/lib/action-result"
import { noop } from "@/lib/noop"

type Line = { name: string; take: number; ordered: number }
type Offer = { id: string; status: string; lines: Line[]; expires_at: string; new_order: string | null }
type Place = { item: string; queue_pos: number; ahead_qty: number }

const until = (iso: string) => new Date(iso).toLocaleString(undefined, { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

function countOffer(offer: Offer | null) {
  const take = offer?.lines.reduce((n, l) => n + l.take, 0) ?? 0
  const ordered = offer?.lines.reduce((n, l) => n + l.ordered, 0) ?? 0
  return { take, ordered }
}

function PlaceInLine({ waitingInLine, places, open, offer }: { waitingInLine: boolean; places: Place[]; open: boolean; offer: Offer | null }) {
  return (
    waitingInLine && places.length > 0 && (
      <div className={open || offer?.status === "take_now" ? "mt-3 border-t border-border pt-3" : ""}>
        <p className="flex items-center gap-2 text-xs font-semibold"><Users className="size-3.5" />Your place in line (first come, first served)</p>
        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
          {places.map((p) => <li key={p.item}>{p.item}: <b className="text-foreground">#{p.queue_pos}</b>{p.ahead_qty > 0 && ` · ${p.ahead_qty} piece${p.ahead_qty === 1 ? "" : "s"} ahead of you`}</li>)}
        </ul>
      </div>
    )
  )
}

/**
 * Pre-orders in line (scripts/77): the buyer's place per size, and — when only part arrived — the
 * choice to take those pieces now (the order is split; the rest keep their place) or wait for all.
 * Hidden before scripts/77 is run.
 */
export function PreorderOffer({ orderId, status }: { orderId: string; status: string }) {
  const router = useRouter()
  const [offer, setOffer] = useState<Offer | null>(null)
  const [places, setPlaces] = useState<Place[]>([])
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const waitingInLine = status === "paid" || status === "partially_paid"

  useEffect(() => {
    const supabase = createClient()
    supabase.rpc("expire_preorder_offers").then(() =>
      supabase.from("preorder_offers").select("id, status, lines, expires_at, new_order").eq("order_id", orderId)
        .order("created_at", { ascending: false }).limit(1).maybeSingle()
        .then(({ data }) => setOffer((data) ?? null)), noop)
    if (waitingInLine) {
      supabase.rpc("preorder_queue_position", { p_order: orderId }).then(({ data }) => setPlaces((data ?? []) as Place[]), noop)
    }
  }, [orderId, waitingInLine])

  const open = offer?.status === "pending" && waitingInLine
  const { take, ordered } = countOffer(offer)

  function takeNow() {
    if (!offer) return
    setError(null)
    startTransition(async () => {
      try {
        const newId = unwrap(await takePreorderOffer(offer.id))
        router.push(`/marketplace/orders/${newId}`)
      } catch (e) { setError((e as Error).message) }
    })
  }
  function waitForAll() {
    if (!offer) return
    setError(null)
    startTransition(async () => {
      const { error: err } = await createClient().rpc("wait_preorder_offer", { p_offer: offer.id })
      if (err) setError(err.message)
      else { setOffer({ ...offer, status: "wait" }); router.refresh() }
    })
  }

  if (!open && !(offer?.status === "take_now" && offer.new_order) && !(waitingInLine && places.length)) return null

  return (
    <div className="rounded-xl border border-gold/30 bg-gold/8 p-4 text-sm">
      {open && (
        <>
          <p className="flex items-center gap-2 font-semibold"><PackageCheck className="size-4 text-emerald-700 dark:text-emerald-400" />{take} of your {ordered} pieces arrived</p>
          <ul className="mt-1 text-xs text-muted-foreground">
            {offer.lines.map((l, i) => <li key={i}>{l.name}: {l.take} of {l.ordered}</li>)}
          </ul>
          <p className="mt-1 text-xs">Held for you until <b>{until(offer.expires_at)}</b>. If you don&apos;t choose, they go to the next buyer and you keep your place.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" disabled={pending} onClick={takeNow} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
              {pending ? <Loader2 className="size-3 animate-spin" /> : <PackageCheck className="size-3" />}Take {take} now
            </Button>
            <Button size="sm" variant="outline" disabled={pending} onClick={waitForAll} className="gap-1"><Hourglass className="size-3" />Wait for all {ordered}</Button>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">Taking them now makes a separate order you pick up with its own QR. The rest stay in line in the same place. What you paid covers the pieces you pick up first.</p>
        </>
      )}
      {offer?.status === "take_now" && offer.new_order && (
        <p className="text-xs">
          The pieces that arrived are in <Link href={`/marketplace/orders/${offer.new_order}`} className="font-semibold text-primary underline underline-offset-2">order #{offer.new_order.slice(0, 8).toUpperCase()}</Link>. This order keeps the rest in line.
        </p>
      )}
      <PlaceInLine waitingInLine={waitingInLine} places={places} open={open} offer={offer} />
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  )
}
