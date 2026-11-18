"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { CalendarClock, Loader2, Paperclip } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createClient } from "@/lib/supabase/client"

type Req = { id: string; requested_date: string; status: "pending" | "approved" | "declined"; seller_note: string | null; created_at: string }
const REASONS = ["Sick", "Class / exam", "Travelling / out of town", "Family emergency"]
const manilaDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })
const addDays = (ymd: string, n: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const pretty = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })

/**
 * "Can't come on your day?" (scripts/75): the buyer asks the shop for a new pick-up day, even after
 * the day passed, with a reason and an optional photo (e.g. a medical note). The shop approves or
 * declines; the buyer is notified. Hidden before scripts/75 is run.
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

  useEffect(() => {
    createClient().from("pickup_reschedules").select("id, requested_date, status, seller_note, created_at")
      .eq("order_id", orderId).order("created_at", { ascending: false })
      .then(({ data, error: err }) => setReqs(err ? null : ((data ?? []) as Req[])))
  }, [orderId])

  if (reqs === null) return null // scripts/75 not run yet
  const latest = reqs[0]
  const waiting = latest?.status === "pending"
  const approvedCount = reqs.filter((r) => r.status === "approved").length
  const today = manilaDay()

  function submit() {
    setError(null)
    if (!date) { setError("Choose the new day."); return }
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
      const { error: err } = await supabase.rpc("request_reschedule", { p_order: orderId, p_date: date, p_reason: reason.trim(), p_proof: proof })
      if (err) { setError(err.message); return }
      setOpen(false)
      setReqs([{ id: "new", requested_date: date, status: "pending", seller_note: null, created_at: new Date().toISOString() }, ...reqs!])
      router.refresh()
    })
  }

  const canOpen = canAsk && !waiting && approvedCount < 2
  if (!latest && !canOpen) return null
  return (
    <div className="rounded-xl border border-border bg-card p-4 text-xs">
      {latest && (
        <p role="status" className={latest.status === "declined" ? "text-destructive" : latest.status === "approved" ? "text-emerald-800 dark:text-emerald-300" : "text-sky-800 dark:text-sky-300"}>
          <CalendarClock className="mr-1 inline size-3.5 align-[-2px]" />
          {latest.status === "pending" && <>You asked for <b>{pretty(latest.requested_date)}</b>. Waiting for the shop to answer.</>}
          {latest.status === "approved" && <>New day approved: <b>{pretty(latest.requested_date)}</b>.{latest.seller_note && <> Shop: {latest.seller_note}</>}</>}
          {latest.status === "declined" && <>Your request for {pretty(latest.requested_date)} wasn&apos;t approved{latest.seller_note ? `: ${latest.seller_note}` : "."}</>}
        </p>
      )}

      {canOpen && !open && (
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} className={latest ? "mt-2 gap-1" : "gap-1"}><CalendarClock className="size-3.5" />Can&apos;t come? Ask for a new day</Button>
      )}

      {open && (
        <div className="mt-2 space-y-2 rounded-lg border border-border bg-card p-3 text-foreground">
          <p className="font-semibold">Ask the shop for a new pick-up day</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Reason">
            {REASONS.map((r) => (
              <button key={r} type="button" onClick={() => setReason(r)} aria-pressed={reason === r}
                className={`rounded-full border px-2.5 py-1 ${reason === r ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}>{r}</button>
            ))}
          </div>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (you can add details)" aria-label="Reason" maxLength={500} className="h-9 text-xs" />
          <label className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">New day</span>
            <Input type="date" min={today} max={addDays(today, 14)} value={date} onChange={(e) => setDate(e.target.value)} className="h-9 w-40 text-xs" />
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
            <Paperclip className="size-3.5" />
            <span>{file ? file.name : "Add a photo (optional, e.g. medical note)"}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={submit} disabled={pending} className="gap-1">{pending && <Loader2 className="size-3 animate-spin" />}Send request</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
          <p className="text-muted-foreground">Your QR keeps working. If the shop approves, it&apos;s valid on the new day.</p>
        </div>
      )}
    </div>
  )
}
