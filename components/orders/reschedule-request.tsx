"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { CalendarClock, Loader2, Paperclip } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { InfoTip } from "@/components/ui/info-tip"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { SessionPicker } from "@/components/orders/session-picker"
import { loadSessions, sessionText, type PickupSession } from "@/lib/pickup-sessions"
import { noop } from "@/lib/noop"
import { must } from "@/lib/must"

type Req = { id: string; requested_date: string; status: "pending" | "approved" | "declined"; seller_note: string | null; created_at: string }
const REASONS = ["Sick", "Class / exam", "Travelling / out of town", "Family emergency"]
const manilaDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })
const addDays = (ymd: string, n: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const pretty = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })

export const RESCHEDULE_HELP = "Can't come on your pick-up day (sick, class, travel)? Ask the shop for a new day, even after the day has passed. Your pick-up QR keeps working."

function RescheduleAnswer({ latest }: { latest: Req | undefined }) {
  return (
    latest && (
      <p role="status" className={cn("rounded-lg p-2.5 text-xs",
        latest.status === "declined" ? "bg-destructive/5 text-destructive" : latest.status === "approved" ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" : "bg-sky-50 text-sky-800 dark:bg-sky-500/10 dark:text-sky-300")}>
        {latest.status === "pending" && <>You asked for <b>{pretty(latest.requested_date)}</b>. Waiting for the shop to answer.</>}
        {latest.status === "approved" && <>New day approved: <b>{pretty(latest.requested_date)}</b>.{latest.seller_note && <> Shop: {latest.seller_note}</>}</>}
        {latest.status === "declined" && <>Your request for {pretty(latest.requested_date)} wasn&apos;t approved{latest.seller_note ? `: ${latest.seller_note}` : "."}</>}
      </p>
    )
  )
}

function rescheduleStatusLabel(waiting: boolean, latest: Req | undefined) {
  const chip = waiting ? "Waiting" : latest?.status === "approved" ? "Approved" : latest?.status === "declined" ? "Declined" : null
  return chip
}

function StatusChip({ chip }: { chip: "Waiting" | "Approved" | "Declined" | null }) {
  return (
    chip && (
      <span className={cn("shrink-0 rounded-full px-1.5 text-[10px] font-bold",
        chip === "Waiting" ? "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300"
          : chip === "Approved" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
          : "bg-destructive/10 text-destructive")}>{chip}</span>
    )
  )
}

/**
 * "Request reschedule" (scripts/75): a button in the order's action row. It opens a small window to
 * ask the shop for a new pick-up day, with a reason and an optional photo (e.g. a medical note). The
 * button shows the answer (waiting / approved / declined). Hidden before scripts/75 is run.
 */
export function RescheduleRequest({ orderId, storeId, userId, canAsk }: { orderId: string; storeId: string; userId: string; canAsk: boolean }) {
  const router = useRouter()
  const [reqs, setReqs] = useState<Req[] | null>(null)
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState("")
  const [reason, setReason] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  // Shops with pick-up sessions (scripts/80): ask for a session, not a day
  const [sessions, setSessions] = useState<PickupSession[] | null>(null)
  const [sessionId, setSessionId] = useState("")
  useEffect(() => { loadSessions(storeId).then(setSessions, noop) }, [storeId])
  const useSessions = !!sessions && sessions.length > 0

  useEffect(() => {
    createClient().from("pickup_reschedules").select("id, requested_date, status, seller_note, created_at")
      .eq("order_id", orderId).order("created_at", { ascending: false })
      .then(({ data, error: err }) => setReqs(err ? null : (data as Req[])))
  }, [orderId])

  if (reqs === null) return null // scripts/75 not run yet
  const latest = reqs.at(0)
  const waiting = latest?.status === "pending"
  const approvedCount = reqs.filter((r) => r.status === "approved").length
  const canSend = canAsk && !waiting && approvedCount < 2
  if (!latest && !canSend) return null
  const today = manilaDay()

  function submit() {
    setError(null)
    if (useSessions ? !sessionId : !date) { setError(useSessions ? "Choose the new session." : "Choose the new day."); return }
    if (reason.trim().length < 3) { setError("Say briefly why you can't come."); return }
    startTransition(async () => {
      const supabase = createClient()
      let proof: string | null = null
      if (file) {
        if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { setError("The photo must be a JPG, PNG or WebP image."); return }
        if (file.size > 5 * 1024 * 1024) { setError("The photo must be 5 MB or smaller."); return }
        const ext = file.type.split("/")[1].replace("jpeg", "jpg")
        const path = `${storeId}/${userId}/reschedule-${orderId}-${Date.now()}.${ext}`
        const { error: upErr } = await supabase.storage.from("preorder-ids").upload(path, file, { contentType: file.type })
        if (upErr) { setError(`Photo not uploaded: ${upErr.message}`); return }
        proof = path
      }
      const { error: err } = useSessions
        ? await supabase.rpc("request_reschedule_session", { p_order: orderId, p_session: sessionId, p_reason: reason.trim(), p_proof: proof })
        : await supabase.rpc("request_reschedule", { p_order: orderId, p_date: date, p_reason: reason.trim(), p_proof: proof })
      if (err) { setError(err.message); return }
      setReqs([{ id: "new", requested_date: useSessions ? must(sessions.find((x) => x.id === sessionId)).day : date, status: "pending", seller_note: null, created_at: new Date().toISOString() }, ...(reqs ?? [])])
      setDate(""); setReason(""); setFile(null)
      setOpen(false)
      router.refresh()
    })
  }

  const chip = rescheduleStatusLabel(waiting, latest)

  return (
    <span className="relative flex">
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} className="h-10 w-full min-w-0 justify-center gap-1.5 pr-8 text-xs sm:text-sm border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100 hover:text-violet-900 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-200 dark:hover:bg-violet-500/20">
        <CalendarClock className="size-3.5 shrink-0" /><span className="truncate">Request reschedule</span>
        <StatusChip chip={chip} />
      </Button>
      <InfoTip text={RESCHEDULE_HELP} label="What is Request reschedule?" className="absolute right-1 top-1/2 -translate-y-1/2" />

      <Dialog open={open} onClose={() => setOpen(false)} title="Request reschedule" description={RESCHEDULE_HELP} size={useSessions ? "md" : "sm"}
        footer={canSend ? (
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Close</Button>
            <Button type="button" onClick={submit} disabled={pending} className="gap-1">{pending && <Loader2 className="size-3.5 animate-spin" />}Send request</Button>
          </div>
        ) : undefined}>
        <div className="space-y-3 text-sm">
          <RescheduleAnswer latest={latest} />
          {!canSend && !waiting && approvedCount >= 2 && <p className="text-xs text-muted-foreground">This order was already moved twice. Message the shop for anything else.</p>}
          {canSend && (
            <>
              <div>
                <p className="mb-1.5 text-xs font-medium">Reason</p>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick reasons">
                  {REASONS.map((r) => (
                    <button key={r} type="button" onClick={() => setReason(r)} aria-pressed={reason === r}
                      className={cn("rounded-full border px-2.5 py-1 text-xs", reason === r ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>{r}</button>
                  ))}
                </div>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Or type your reason" aria-label="Reason" maxLength={500} className="mt-2 h-9 text-sm" />
              </div>
              {useSessions ? (
                <div role="group" aria-label="New pick-up session">
                  <p className="mb-1.5 text-xs font-medium">New pick-up session</p>
                  {sessions.every((x) => x.seats_left === 0)
                    ? <p role="status" className="text-xs text-amber-800 dark:text-amber-300">No seats left in any session right now. Message the shop.</p>
                    : <SessionPicker sessions={sessions} selectedId={sessionId} onSelect={setSessionId} disabled={pending} />}
                  {sessionId && (() => { const x = sessions.find((y) => y.id === sessionId); return x ? <p className="mt-2 rounded-lg bg-emerald-50 p-2 text-xs text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">Chosen: <b>{sessionText(x)}</b></p> : null })()}
                </div>
              ) : (
                <label className="block text-xs font-medium">New pick-up day
                  <Input type="date" min={today} max={addDays(today, 14)} value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 h-9 w-44 text-sm" />
                </label>
              )}
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                <Paperclip className="size-3.5" />
                <span className="underline underline-offset-2">{file ? file.name : "Add a photo (optional, e.g. medical note)"}</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
            </>
          )}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
      </Dialog>
    </span>
  )
}
