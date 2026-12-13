"use client"

import { useEffect, useRef, useState } from "react"
import { Check, ImagePlus, Loader2, Wallet, X } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { confirmAction } from "@/components/ui/confirm"
import { firstFilled } from "@/lib/first-filled"

export type BaoPaymentOptions = {
  gcash_enabled: boolean; gcash_number: string | null; gcash_account_name: string | null; gcash_qr_url: string | null
  manual_enabled: boolean; manual_location: string | null; manual_instructions: string | null
}

export const EMPTY_BAO_OPTIONS: BaoPaymentOptions = {
  gcash_enabled: false, gcash_number: null, gcash_account_name: null, gcash_qr_url: null,
  manual_enabled: true, manual_location: null, manual_instructions: null,
}

export async function loadBaoPaymentOptions(): Promise<BaoPaymentOptions | null> {
  const { data, error } = await createClient().from("bao_payment_options").select("*").eq("id", 1).maybeSingle()
  if (error) return null
  return (data as BaoPaymentOptions | null) ?? EMPTY_BAO_OPTIONS
}

/** BAO chooses how sellers pay the royalty: GCash (BAO's QR) and/or manual payment at a location. */
export function BaoPaymentOptionsCard() {
  const [opts, setOpts] = useState<BaoPaymentOptions | null>(null)
  const [missing, setMissing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void loadBaoPaymentOptions().then((o) => { if (o) setOpts(o); else setMissing(true) })
  }, [])

  if (missing) return <Card><CardContent className="p-4 text-sm text-muted-foreground">Run scripts/37_bao_payment_options.sql in Supabase to set up seller payment options.</CardContent></Card>
  if (!opts) return <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-primary" /></div>

  const set = (patch: Partial<BaoPaymentOptions>) => setOpts({ ...opts, ...patch })

  async function uploadQr(file: File) {
    if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) { setMessage({ ok: false, text: "Choose an image under 5 MB." }); return }
    setUploading(true)
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    const path = `${user?.id}/bao-gcash-qr-${Date.now()}.${firstFilled(file.name.split(".").pop(), "png")}`
    const { error } = await supabase.storage.from("product-images").upload(path, file, { upsert: true })
    setUploading(false)
    if (error) { setMessage({ ok: false, text: `The QR couldn't be uploaded: ${error.message}` }); return }
    set({ gcash_qr_url: supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl })
  }

  async function save() {
    if (!opts) return
    if (!opts.gcash_enabled && !opts.manual_enabled) { setMessage({ ok: false, text: "Turn on at least one way for sellers to pay." }); return }
    if (opts.gcash_enabled && !opts.gcash_qr_url) { setMessage({ ok: false, text: "Upload BAO's GCash QR code first." }); return }
    if (opts.manual_enabled && !opts.manual_location?.trim()) { setMessage({ ok: false, text: "Enter where sellers pay manually." }); return }
    setSaving(true)
    const { error } = await createClient().from("bao_payment_options").upsert({ id: 1, ...opts, updated_at: new Date().toISOString() })
    setSaving(false)
    setMessage(error ? { ok: false, text: error.message } : { ok: true, text: "Payment options saved." })
  }

  return (
    <Card className="border-primary/10">
      <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 font-serif text-base"><Wallet className="size-4 text-gold" />How sellers pay BAO</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">Sellers use these when they remit royalty. Turn on one or both.</p>

        <div className="space-y-3 rounded-xl border border-border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={opts.gcash_enabled} onChange={(e) => set({ gcash_enabled: e.target.checked })} />GCash
          </label>
          {opts.gcash_enabled && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5"><Label>GCash number</Label><Input inputMode="numeric" placeholder="09XXXXXXXXX" value={opts.gcash_number ?? ""} onChange={(e) => set({ gcash_number: e.target.value })} /></div>
                <div className="flex flex-col gap-1.5"><Label>Account name</Label><Input value={opts.gcash_account_name ?? ""} onChange={(e) => set({ gcash_account_name: e.target.value })} /></div>
              </div>
              <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadQr(f) }} />
              {opts.gcash_qr_url ? (
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={opts.gcash_qr_url} alt="BAO GCash QR" className="size-28 rounded-lg border border-border object-contain" />
                  <div className="flex flex-col gap-1 text-xs">
                    <button type="button" onClick={() => fileRef.current?.click()} className="font-medium text-primary hover:underline">Replace</button>
                    <button type="button" onClick={() => { void (async () => { if (await confirmAction("Remove the GCash QR code?")) set({ gcash_qr_url: null }) })() }} className="flex items-center gap-1 text-destructive hover:underline"><X className="size-3" />Remove</button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-gold/40 py-4 text-sm font-medium hover:border-gold/70">
                  {uploading ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4 text-gold/70" />}Upload GCash QR code
                </button>
              )}
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-xl border border-border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={opts.manual_enabled} onChange={(e) => set({ manual_enabled: e.target.checked })} />Manual payment
          </label>
          {opts.manual_enabled && (
            <div className="space-y-3">
              <div className="flex flex-col gap-1.5"><Label>Where to pay</Label><Input placeholder="e.g. BAO Office, Sorsogon State University – Main Campus" value={opts.manual_location ?? ""} onChange={(e) => set({ manual_location: e.target.value })} /></div>
              <div className="flex flex-col gap-1.5">
                <Label>Instructions (optional)</Label>
                <textarea rows={2} value={opts.manual_instructions ?? ""} onChange={(e) => set({ manual_instructions: e.target.value })} placeholder="Office hours, who to look for, what to bring"
                  className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm" />
              </div>
            </div>
          )}
        </div>

        {message && <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-xs text-emerald-700 dark:text-emerald-400" : "text-xs text-destructive"}>{message.text}</p>}
        <Button onClick={() => { void save() }} disabled={saving || uploading} className="gap-2">
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}Save payment options
        </Button>
      </CardContent>
    </Card>
  )
}
