"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Copy, Loader2, Share2, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createClient } from "@/lib/supabase/client"
import { confirmAction } from "@/components/ui/confirm"

type Proxy = { kind: "student" | "guest"; full_name: string; id_number: string; relation: string | null; status: string }
const STATUS: Record<string, string> = {
  pending: "waiting for them to accept", active: "can pick up with the PIN", locked: "locked after 5 wrong PINs: name the person again",
  used: "picked it up", declined: "declined", revoked: "cancelled",
}

/**
 * Pasalo (scripts/76): the buyer names one person to pick up for them — a verified student (found
 * by I.D. number; they accept in their account and get the QR) or a guest (full name and I.D. number;
 * the buyer sends them the QR image). A 6-digit PIN is shown once; the store asks for it and checks
 * the person's I.D. The buyer is told who picked it up and when. Hidden before scripts/76 is run.
 */
export function PickupProxy({ orderId, code }: { orderId: string; code: string }) {
  const router = useRouter()
  const [proxy, setProxy] = useState<Proxy | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<"student" | "guest">("student")
  const [idNumber, setIdNumber] = useState("")
  const [name, setName] = useState("")
  const [relation, setRelation] = useState("")
  const [pin, setPin] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  async function load() {
    const { data, error: err } = await createClient().from("pickup_proxies")
      .select("kind, full_name, id_number, relation, status").eq("order_id", orderId).maybeSingle()
    setProxy(err ? undefined : ((data as Proxy | null) ?? null))
    return !err
  }
  useEffect(() => {
    createClient().from("pickup_proxies").select("kind, full_name, id_number, relation, status").eq("order_id", orderId).maybeSingle()
      .then(({ data, error: err }) => setProxy(err ? undefined : ((data as Proxy | null) ?? null)))
  }, [orderId])

  if (proxy === undefined) return null // scripts/76 not run yet
  const live = proxy && ["pending", "active", "locked"].includes(proxy.status)

  function save() {
    setError(null)
    startTransition(async () => {
      const { data, error: err } = await createClient().rpc("set_pickup_proxy", {
        p_order: orderId, p_kind: kind, p_id_number: idNumber.trim(), p_full_name: kind === "guest" ? name.trim() : null, p_relation: relation.trim() || null,
      })
      if (err) { setError(err.message); return }
      setPin(String(data))
      setOpen(false)
      await load()
      router.refresh() // a changed person gets a new QR
    })
  }

  async function revoke() {
    if (!(await confirmAction({ title: "Cancel the pasalo?", message: `${proxy?.full_name} won't be able to pick up this order.`, confirmLabel: "Cancel pasalo", cancelLabel: "Keep" }))) return
    startTransition(async () => {
      const { error: err } = await createClient().rpc("revoke_pickup_proxy", { p_order: orderId })
      if (err) setError(err.message)
      else { setPin(null); await load() }
    })
  }

  const shareText = pin && proxy
    ? `UniMerch pasalo for order #${code}: show the pick-up QR I sent you and your I.D. (${proxy.full_name}, ${proxy.id_number}) at the counter. PIN: ${pin}`
    : ""

  return (
    <div className="rounded-xl border border-border bg-card p-4 text-sm">
      <p className="flex items-center gap-2 font-semibold"><Users className="size-4 text-primary" />Pasalo: someone picks up for you</p>

      {live && proxy && (
        <p className="mt-1 text-xs">
          <b>{proxy.full_name}</b> <span className="text-muted-foreground">({proxy.kind === "student" ? "verified student" : "guest"}, I.D. {proxy.id_number}{proxy.relation ? `, ${proxy.relation}` : ""})</span>
          <span className={`block ${proxy.status === "locked" ? "text-destructive" : "text-muted-foreground"}`}>Status: {STATUS[proxy.status]}</span>
        </p>
      )}
      {proxy?.status === "used" && <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">{proxy.full_name} picked up this order.</p>}

      {pin && proxy && (
        <div role="status" className="mt-3 rounded-lg border border-orange-300 bg-orange-50 p-3 dark:border-orange-500/30 dark:bg-orange-500/10">
          <p className="text-xs font-semibold">PIN for {proxy.full_name} (shown only now)</p>
          <p className="mt-1 font-mono text-3xl font-bold tracking-[0.3em]">{pin}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {proxy.kind === "student"
              ? "Send them this PIN. Once they accept, the pick-up QR shows in their account."
              : "Send them this PIN and your pick-up QR (Save image above). They show both and their I.D. at the counter."}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => navigator.clipboard?.writeText(shareText)}><Copy className="size-3.5" />Copy message</Button>
            {typeof navigator !== "undefined" && "share" in navigator && (
              <Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => navigator.share({ text: shareText }).catch(() => {})}><Share2 className="size-3.5" />Share</Button>
            )}
          </div>
        </div>
      )}

      {!open && proxy?.status !== "used" && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => { setOpen(true); setPin(null) }}>{live ? "Change person" : "Name someone to pick up"}</Button>
          {live && <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={revoke} className="text-destructive">Cancel pasalo</Button>}
        </div>
      )}

      {open && (
        <div className="mt-3 space-y-2 text-xs">
          <div className="flex gap-1.5" role="radiogroup" aria-label="Who">
            {(["student", "guest"] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
                className={`rounded-full border px-3 py-1 font-semibold ${kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}>
                {k === "student" ? "Verified student" : "Guest (no account)"}
              </button>
            ))}
          </div>
          <p className="text-muted-foreground">
            {kind === "student" ? "Their UniMerch account must be verified. They accept, then get the QR." : "Type their name exactly as on their I.D. The store will check it."}
          </p>
          {kind === "guest" && <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name (first and last)" aria-label="Full name" maxLength={120} className="h-9 text-xs" />}
          <Input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} placeholder={kind === "student" ? "Their student I.D. number" : "I.D. number (school or government I.D.)"} aria-label="I.D. number" maxLength={40} className="h-9 text-xs" />
          <Input value={relation} onChange={(e) => setRelation(e.target.value)} placeholder="Relation (optional, e.g. classmate, sister)" aria-label="Relation" maxLength={60} className="h-9 text-xs" />
          <p className="text-muted-foreground">Only one person at a time. Naming someone new makes a new PIN and a new QR.</p>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={save} disabled={pending || idNumber.trim().length < 3 || (kind === "guest" && name.trim().length < 5)} className="gap-1">
              {pending && <Loader2 className="size-3 animate-spin" />}Save and get PIN
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      )}
      {error && !open && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  )
}
