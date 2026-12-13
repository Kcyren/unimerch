"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Copy, Eye, EyeOff, Loader2, Share2, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { InfoTip } from "@/components/ui/info-tip"
import { createClient } from "@/lib/supabase/client"
import { confirmAction } from "@/components/ui/confirm"
import { cn } from "@/lib/utils"
import { getCollege } from "@/lib/campus-catalog"
import { noop } from "@/lib/noop"
import type { Dispatch } from "react"
import type { SetStateAction } from "react"

type Proxy = { kind: "student" | "guest"; full_name: string; id_number: string; relation: string | null; status: string }
const STATUS: Record<string, string> = {
  pending: "Waiting for them to accept", active: "Can pick up with the PIN", locked: "Locked after 5 wrong PINs. Name the person again.",
  used: "Picked it up", declined: "Declined", revoked: "Cancelled",
}
export const PASALO_HELP = "Can't pick up yourself? Name one friend (a verified student or a guest). They bring your pick-up QR, their own I.D. and a 6-digit PIN. You're told who picked it up."

function PinRow({ showPin, pin, reveal }: { showPin: boolean; pin: string | null; reveal: () => Promise<void> }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold">PIN</span>
      <span className="font-mono text-xl font-bold tracking-[0.3em]" aria-live="polite">{showPin && pin ? pin : "••••••"}</span>
      <Button type="button" size="sm" variant="ghost" onClick={() => { void reveal() }} className="ml-auto gap-1">
        {showPin ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}{showPin ? "Hide" : "Show PIN"}
      </Button>
    </div>
  )
}

function SaveProxyButton({ save, pending, idNumber, kind, name }: { save: () => void; pending: boolean; idNumber: string; kind: "student" | "guest"; name: string }) {
  return (
    <Button type="button" size="sm" onClick={save} disabled={pending || idNumber.trim().length < 3 || (kind === "guest" && name.trim().length < 5)} className="gap-1">
      {pending && <Loader2 className="size-3 animate-spin" />}{kind === "student" ? "Next" : "Save and get PIN"}
    </Button>
  )
}

function proxyMessage(pin: string | null, proxy: Proxy | null, code: string) {
  const message = pin && proxy
    ? `UniMerch pasalo for order #${code}: show the pick-up QR I sent you and your I.D. (${proxy.full_name}, ${proxy.id_number}) at the counter. PIN: ${pin}`
    : ""
  const firstName = proxy?.full_name.split(" ")[0]
  return { message, firstName }
}

function ProxyPerson({ proxy, showPin, pin, reveal, pinMissing, message, setCopied, copied, editing, setEditing, pending, revoke }: { proxy: Proxy; showPin: boolean; pin: string | null; reveal: () => Promise<void>; pinMissing: boolean; message: string; setCopied: Dispatch<SetStateAction<boolean>>; copied: boolean; editing: boolean; setEditing: Dispatch<SetStateAction<boolean>>; pending: boolean; revoke: () => Promise<void> }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="font-semibold">{proxy.full_name}</p>
      <p className="text-xs text-muted-foreground">{proxy.kind === "student" ? "Verified student" : "Guest"} · I.D. {proxy.id_number}{proxy.relation ? ` · ${proxy.relation}` : ""}</p>
      <p className={cn("mt-1 text-xs font-medium", proxy.status === "locked" ? "text-destructive" : "text-foreground")}>{STATUS[proxy.status]}</p>

      {proxy.status !== "locked" && (
        <div className="mt-3 rounded-lg bg-muted/60 p-2.5">
          <PinRow showPin={showPin} pin={pin} reveal={reveal} />
          {pinMissing && <p className="mt-1 text-xs text-muted-foreground">This PIN can&apos;t be shown again. Tap Change person to make a new one.</p>}
          {showPin && pin && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => { if ("clipboard" in navigator) void navigator.clipboard.writeText(message); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
                <Copy className="size-3.5" />{copied ? "Copied" : "Copy message"}
              </Button>
              {"share" in navigator && (
                <Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => { void navigator.share({ text: message }).catch(noop) }}><Share2 className="size-3.5" />Share</Button>
              )}
            </div>
          )}
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            {proxy.kind === "student" ? "Once they accept, the QR and this PIN show in their account (Pasalo for friends), and they get the pick-up notices. No need to send them." : "Also send them your pick-up QR (Save image)."}
          </p>
        </div>
      )}

      {!editing && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>Change person</Button>
          <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => { void revoke() }} className="text-destructive">Cancel pasalo</Button>
        </div>
      )}
    </div>
  )
}

function ProxyForm({ formOpen, proxy, kind, setKind, setConfirmWho, name, setName, idNumber, setIdNumber, relation, setRelation, live, confirmWho, send, pending, save, editing, setEditing }: { formOpen: boolean; proxy: Proxy | null; kind: "student" | "guest"; setKind: Dispatch<SetStateAction<"student" | "guest">>; setConfirmWho: Dispatch<SetStateAction<{ name: string; college: string | null } | null>>; name: string; setName: Dispatch<SetStateAction<string>>; idNumber: string; setIdNumber: Dispatch<SetStateAction<string>>; relation: string; setRelation: Dispatch<SetStateAction<string>>; live: boolean; confirmWho: { name: string; college: string | null } | null; send: () => void; pending: boolean; save: () => void; editing: boolean; setEditing: Dispatch<SetStateAction<boolean>> }) {
  return (
    formOpen && proxy?.status !== "used" && (
      <div className="space-y-2">
        <div className="flex gap-1.5" role="radiogroup" aria-label="Who">
          {(["student", "guest"] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => { setKind(k); setConfirmWho(null) }}
              className={cn("rounded-full border px-3 py-1 text-xs font-semibold", kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
              {k === "student" ? "Verified student" : "Guest (no account)"}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {kind === "student" ? "Type their student I.D. number. You'll see whose account it is before the request is sent. They accept, then get the QR and the PIN." : "Type their first and last name as on their I.D. A middle name or initial is optional. The I.D. number must match their I.D. exactly: the store checks both."}
        </p>
        {kind === "guest" && <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name (first and last)" aria-label="Full name" maxLength={120} className="h-9 text-sm" />}
        <Input value={idNumber} onChange={(e) => { setIdNumber(e.target.value); setConfirmWho(null) }} placeholder={kind === "student" ? "Their student I.D. number" : "I.D. number (school or government I.D.)"} aria-label="I.D. number" maxLength={40} className="h-9 text-sm" />
        <Input value={relation} onChange={(e) => setRelation(e.target.value)} placeholder="Relation (optional, e.g. classmate, sister)" aria-label="Relation" maxLength={60} className="h-9 text-sm" />
        {live && <p className="text-xs text-muted-foreground">Naming someone new makes a new PIN and a new QR.</p>}
        {confirmWho ? (
          <div role="alertdialog" aria-label="Is this the right person?" className="rounded-lg border border-sky-300 bg-sky-50 p-3 dark:border-sky-500/40 dark:bg-sky-500/10">
            <p className="text-sm font-semibold">Send the pasalo request to {confirmWho.name}{confirmWho.college ? ` · ${confirmWho.college}` : ""}?</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Part of the name is hidden. If this isn&apos;t your friend, check the I.D. number.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={send} disabled={pending} className="gap-1">{pending && <Loader2 className="size-3 animate-spin" />}Yes, that&apos;s them</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setConfirmWho(null)} disabled={pending}>No, check the number</Button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            <SaveProxyButton save={save} pending={pending} idNumber={idNumber} kind={kind} name={name} />
            {editing && <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>}
          </div>
        )}
      </div>
    )
  )
}

/**
 * Pasalo (scripts/76, 78): a button in the order's action row. Its window names one person to pick up
 * for the buyer — a verified student (by I.D. number; they accept and get the QR) or a guest (full
 * name and I.D. number). The buyer can show the PIN again any time to send it. Hidden before scripts/76.
 */
export function PickupProxy({ orderId, code }: { orderId: string; code: string }) {
  const router = useRouter()
  const [proxy, setProxy] = useState<Proxy | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [kind, setKind] = useState<"student" | "guest">("student")
  const [idNumber, setIdNumber] = useState("")
  const [name, setName] = useState("")
  const [relation, setRelation] = useState("")
  const [pin, setPin] = useState<string | null>(null)
  const [showPin, setShowPin] = useState(false)
  const [pinMissing, setPinMissing] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  // Verified student: who that I.D. number belongs to, partly hidden, confirmed before the request (scripts/105)
  const [confirmWho, setConfirmWho] = useState<{ name: string; college: string | null } | null>(null)

  const fetchProxy = () => createClient().from("pickup_proxies")
    .select("kind, full_name, id_number, relation, status").eq("order_id", orderId).maybeSingle()
  useEffect(() => {
    fetchProxy().then(({ data, error: err }) => setProxy(err ? undefined : ((data) ?? null)))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per order
  }, [orderId])

  if (proxy === undefined) return null // scripts/76 not run yet
  const live = !!proxy && ["pending", "active", "locked"].includes(proxy.status)
  const formOpen = editing || !live

  async function reveal() {
    if (showPin) { setShowPin(false); return }
    if (!pin) {
      const { data, error: err } = await createClient().rpc("my_pickup_proxy_pin", { p_order: orderId })
      if (err || !data) { setPinMissing(true); return }
      setPin(String(data))
    }
    setShowPin(true)
  }

  function save() {
    setError(null)
    if (kind === "student" && !confirmWho) {
      startTransition(async () => {
        const { data, error: err } = await createClient().rpc("pasalo_student_preview", { p_id_number: idNumber.trim() })
        // Before scripts/105 there is no preview: send as before
        if (err && /pasalo_student_preview|PGRST202/.test(`${err.message} ${err.code}`)) { send(); return }
        if (err) { setError(err.message); return }
        const who = (data as { masked_name: string; college: string | null }[] | null)?.[0]
        if (!who) { setError("No verified UniMerch account has that I.D. number. Check the number, or add them as a guest."); return }
        const c = getCollege(who.college)
        setConfirmWho({ name: who.masked_name, college: c ? c.abbr || c.name : who.college })
      })
      return
    }
    send()
  }

  function send() {
    setError(null)
    startTransition(async () => {
      const { data, error: err } = await createClient().rpc("set_pickup_proxy", {
        p_order: orderId, p_kind: kind, p_id_number: idNumber.trim(), p_full_name: kind === "guest" ? name.trim() : null, p_relation: relation.trim() || null,
      })
      if (err) { setError(err.message); return }
      setPin(String(data)); setShowPin(true); setPinMissing(false); setEditing(false); setConfirmWho(null)
      const { data: p } = await fetchProxy()
      setProxy((p) ?? null)
      router.refresh() // a changed person gets a new QR
    })
  }

  async function revoke() {
    if (!(await confirmAction({ title: "Cancel the pasalo?", message: `${proxy?.full_name} won't be able to pick up this order.`, confirmLabel: "Cancel pasalo", cancelLabel: "Keep" }))) return
    startTransition(async () => {
      const { error: err } = await createClient().rpc("revoke_pickup_proxy", { p_order: orderId })
      if (err) { setError(err.message); return }
      setPin(null); setShowPin(false)
      const { data: p } = await fetchProxy()
      setProxy((p) ?? null)
    })
  }

  const { message, firstName } = proxyMessage(pin, proxy, code)

  return (
    <span className="relative flex">
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} className="h-10 w-full min-w-0 justify-center gap-1.5 pr-8 text-xs sm:text-sm border-orange-200 bg-orange-50 text-orange-800 hover:bg-orange-100 hover:text-orange-900 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-200 dark:hover:bg-orange-500/20">
        <Users className="size-3.5 shrink-0" />Pasalo
        {live && (
          <span className={cn("min-w-0 max-w-24 truncate rounded-full px-1.5 text-[10px] font-bold",
            proxy.status === "locked" ? "bg-destructive/10 text-destructive" : proxy.status === "pending" ? "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300" : "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300")}>
            {firstName}
          </span>
        )}
      </Button>
      <InfoTip text={PASALO_HELP} label="What is Pasalo?" align="right" className="absolute right-1 top-1/2 -translate-y-1/2" />

      <Dialog open={open} onClose={() => setOpen(false)} title="Pasalo: someone picks up for you" description={PASALO_HELP} size="sm">
        <div className="space-y-3 text-sm">
          {proxy?.status === "used" && <p className="rounded-lg bg-emerald-50 p-2.5 text-xs text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">{proxy.full_name} picked up this order.</p>}

          {live && (
            <ProxyPerson proxy={proxy} showPin={showPin} pin={pin} reveal={reveal} pinMissing={pinMissing} message={message} setCopied={setCopied} copied={copied} editing={editing} setEditing={setEditing} pending={pending} revoke={revoke} />
          )}

          <ProxyForm formOpen={formOpen} proxy={proxy} kind={kind} setKind={setKind} setConfirmWho={setConfirmWho} name={name} setName={setName} idNumber={idNumber} setIdNumber={setIdNumber} relation={relation} setRelation={setRelation} live={live} confirmWho={confirmWho} send={send} pending={pending} save={save} editing={editing} setEditing={setEditing} />
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
      </Dialog>
    </span>
  )
}
