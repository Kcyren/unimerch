"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Image from "@/components/ui/smart-image"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { confirmAction } from "@/components/ui/confirm"
import { normalizeNumber } from "@/lib/gcash-statement"
import { AlertCircle, Check, Info, Loader2, Plus, QrCode, Trash2, Upload } from "lucide-react"
import { must } from "@/lib/must"
import { firstFilled } from "@/lib/first-filled"
import type { Fn } from "@/lib/types"

type Account = {
  id?: string
  account_name: string
  number: string
  qr_url: string | null
  monthly_limit: string
  position: number
  is_active: boolean
}

/** How GCash shows a name on the sender's receipt: CY•••E JA•E T. */
export function gcashMask(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z\s]/g, " ").split(/\s+/).filter(Boolean)
  if (words.length < 2) return ""
  const last = words.pop() ?? ""
  const first = words.map((w) => (w.length <= 3 ? w.slice(0, 2) + "•".repeat(Math.max(0, w.length - 2)) : w.slice(0, 2) + "•".repeat(w.length - 3) + w.slice(-1)))
  return `${first.join(" ")} ${last[0]}.`
}

/**
 * Up to 3 GCash accounts (scripts/96). Buyers pay into the first account; when it reaches 90% of
 * its monthly limit, checkout moves to the next one and the store is told.
 * `onAvailable(false)` means scripts/96 hasn't been run: the old single GCash field is shown instead.
 */
export function GcashAccounts({ storeId, onAvailable }: { storeId: string; onAvailable: Fn<[ok: boolean]> }) {
  const [rows, setRows] = useState<Account[] | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [msg, setMsg] = useState<{ i: number; ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await createClient().from("store_gcash_accounts")
      .select("id, account_name, number, qr_url, monthly_limit, position, is_active").eq("store_id", storeId).order("position")
    if (error) { onAvailable(false); setRows([]); return }
    onAvailable(true)
    setRows(data.map((a) => ({ ...a, account_name: a.account_name ?? "", monthly_limit: a.monthly_limit != null ? String(a.monthly_limit) : "" })))
  }, [storeId, onAvailable])
  useEffect(() => { void Promise.resolve().then(load) }, [load])

  if (rows === null) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading GCash accounts…</p>

  const update = (i: number, patch: Partial<Account>) => setRows((r) => (r ?? []).map((a, k) => (k === i ? { ...a, ...patch } : a)))

  async function save(i: number) {
    const a = must(rows)[i]
    const number = normalizeNumber(a.number)
    if (!number) { setMsg({ i, ok: false, text: "Enter the GCash number, e.g. 09171234567." }); return }
    if (a.account_name.trim().split(/\s+/).length < 2) { setMsg({ i, ok: false, text: "Enter the full name exactly as registered in GCash (first and last name)." }); return }
    if (!a.qr_url) { setMsg({ i, ok: false, text: "Upload the QR code of this GCash account." }); return }
    const limit = a.monthly_limit.trim() === "" ? null : Number(a.monthly_limit.replace(/,/g, ""))
    if (limit != null && (!Number.isFinite(limit) || limit <= 0)) { setMsg({ i, ok: false, text: "Enter the monthly limit in pesos, or leave it empty." }); return }
    setBusy(i)
    const payload = { store_id: storeId, account_name: a.account_name.trim(), number, qr_url: a.qr_url, monthly_limit: limit, position: a.position, is_active: a.is_active }
    const supabase = createClient()
    const { error } = a.id
      ? await supabase.from("store_gcash_accounts").update(payload).eq("id", a.id)
      : await supabase.from("store_gcash_accounts").insert(payload)
    setBusy(null)
    if (error) { setMsg({ i, ok: false, text: error.message.includes("duplicate") ? "This number is already added." : error.message }); return }
    setMsg({ i, ok: true, text: "Saved." })
    void load()
  }

  async function remove(i: number) {
    const a = must(rows)[i]
    if (a.id && !(await confirmAction(`Remove GCash ${a.number}? Buyers won't be asked to pay into it any more.`))) return
    if (a.id) {
      setBusy(i)
      const { error } = await createClient().from("store_gcash_accounts").delete().eq("id", a.id)
      setBusy(null)
      if (error) { setMsg({ i, ok: false, text: error.message }); return }
    }
    void load()
  }

  function add() {
    const current = must(rows)
    const used = new Set(current.map((a) => a.position))
    const position = [1, 2, 3].find((p) => !used.has(p)) ?? current.length + 1
    setRows([...current, { account_name: "", number: "", qr_url: null, monthly_limit: "", position, is_active: true }])
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-100">
        <p className="flex items-center gap-2 font-semibold"><Info className="size-4" />Why up to 3 GCash accounts?</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed">
          <li>Every GCash account has a <strong>monthly limit</strong> on money it can receive. During a big sale or pre-order, one account can fill up.</li>
          <li>Check each account’s monthly limit <strong>in your GCash app</strong> (it depends on how far the account is verified) and type it below.</li>
          <li>Buyers pay into account 1. When it reaches <strong>90% of its limit</strong>, checkout shows account 2 (then 3) instead, and you get a notification.</li>
          <li>Type the name <strong>exactly as registered in GCash</strong>: buyers’ receipts show it masked (for example <span className="font-mono">CY•••E JA•E T.</span>), and UniMerch checks it.</li>
        </ul>
      </div>

      {rows.some((a) => a.id && !a.account_name.trim()) && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertCircle className="mt-px size-4 shrink-0" />
          <span><strong>Add the registered GCash name</strong> to every account below and save it. Until then, payments to that account can’t be checked automatically (Import GCash history leaves them for you to check).</span>
        </p>
      )}

      {rows.map((a, i) => (
        <AccountCard key={a.id ?? `new-${i}`} a={a} storeId={storeId} busy={busy === i} msg={msg?.i === i ? msg : null}
          onChange={(p) => update(i, p)} onSave={() => { void save(i) }} onRemove={() => { void remove(i) }} />
      ))}

      {rows.length < 3 ? (
        <Button type="button" variant="outline" className="gap-2" onClick={add}><Plus className="size-4" />Add a GCash account ({rows.length}/3)</Button>
      ) : (
        <p className="text-xs text-muted-foreground">A store can have up to 3 GCash accounts.</p>
      )}
    </div>
  )
}

function AccountCard({ a, storeId, busy, msg, onChange, onSave, onRemove }: {
  a: Account; storeId: string; busy: boolean; msg: { ok: boolean; text: string } | null
  onChange: Fn<[p: Partial<Account>]>; onSave: () => void; onRemove: () => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [upErr, setUpErr] = useState<string | null>(null)
  const id = a.id ?? `new${a.position}`
  const mask = gcashMask(a.account_name)

  async function uploadQr(file: File) {
    if (!file.type.startsWith("image/")) { setUpErr("Choose an image of the QR code."); return }
    if (file.size > 5 * 1024 * 1024) { setUpErr("Images must be under 5 MB."); return }
    setUploading(true); setUpErr(null)
    const supabase = createClient()
    const ext = firstFilled(file.name.split(".").pop(), "png")
    const path = `${storeId}/gcash-qr-${Date.now()}.${ext}` // QR codes are never compressed, so they still scan
    const { error } = await supabase.storage.from("product-images").upload(path, file, { upsert: true })
    setUploading(false)
    if (error) { setUpErr(`The QR code couldn't be uploaded: ${error.message}`); return }
    onChange({ qr_url: supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl })
  }

  return (
    <div className="rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><QrCode className="size-4 text-gold" />GCash account {a.position}{a.position === 1 ? " (buyers pay here first)" : ""}</h3>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={a.is_active} onChange={(e) => onChange({ is_active: e.target.checked })} className="size-4 accent-primary" />
          In use
        </label>
      </div>
      <div className="mt-3 grid gap-4 md:grid-cols-[1fr_auto]">
        <div className="space-y-3">
          <div>
            <Label htmlFor={`${id}-name`}>Full name as registered in GCash</Label>
            <Input id={`${id}-name`} className="mt-1.5" placeholder="e.g. Maria Santos Dela Cruz" autoComplete="off"
              value={a.account_name} onChange={(e) => onChange({ account_name: e.target.value })} />
            {mask && <p className="mt-1 text-xs text-muted-foreground">Receipts show it like <span className="font-mono">{mask}</span></p>}
          </div>
          <div>
            <Label htmlFor={`${id}-number`}>GCash number</Label>
            <Input id={`${id}-number`} inputMode="numeric" className="mt-1.5" placeholder="09XXXXXXXXX"
              value={a.number} onChange={(e) => onChange({ number: e.target.value })} />
          </div>
          <div>
            <Label htmlFor={`${id}-limit`}>Monthly limit (₱)</Label>
            <Input id={`${id}-limit`} inputMode="decimal" className="mt-1.5" placeholder="e.g. 100000 (from your GCash app)"
              value={a.monthly_limit} onChange={(e) => onChange({ monthly_limit: e.target.value })} />
            <p className="mt-1 text-xs text-muted-foreground">Leave empty if you don’t want buyers moved to another account.</p>
          </div>
        </div>
        <div className="flex flex-col items-center gap-2">
          <div className="relative flex size-40 items-center justify-center overflow-hidden rounded-xl border border-dashed border-border bg-muted/30">
            {a.qr_url ? <Image src={a.qr_url} alt={`QR code of GCash ${a.number}`} fill className="object-contain" sizes="160px" />
              : <QrCode className="size-10 text-muted-foreground" aria-hidden />}
          </div>
          <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadQr(f); e.target.value = "" }} />
          <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}{a.qr_url ? "Replace QR" : "Upload QR"}
          </Button>
          {upErr && <p className="max-w-40 text-center text-xs text-destructive">{upErr}</p>}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <p role="status" className={msg ? (msg.ok ? "flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400" : "flex items-center gap-1.5 text-xs text-destructive") : "text-xs"}>
          {msg && (msg.ok ? <Check className="size-3.5" /> : <AlertCircle className="size-3.5" />)}{msg?.text}
        </p>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="ghost" className="gap-1.5 text-destructive" disabled={busy} onClick={onRemove}><Trash2 className="size-3.5" />Remove</Button>
          <Button type="button" size="sm" className="gap-1.5" disabled={busy || uploading} onClick={onSave}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}Save account
          </Button>
        </div>
      </div>
    </div>
  )
}
