"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { ID_ACCEPT, copySavedIdForStore, idPhotoError, saveIdToProfile, uploadIdForStore } from "@/lib/preorder-id"
import { toast } from "@/components/ui/toaster"

/**
 * The shop couldn't accept the buyer's pre-order I.D. (scripts/50): show why and let the buyer
 * send a new one on the same order, from a new photo or their saved I.D.
 */
export function ReplacePreorderId({ orderId, storeId, userId, reason, savedIdPath }: {
  orderId: string; storeId: string; userId: string; reason: string | null; savedIdPath: string | null
}) {
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [saveForNext, setSaveForNext] = useState(true)
  const [error, setError] = useState<string | null>(null)

  async function send(source: { file: File } | { saved: string }) {
    setBusy(true)
    setError(null)
    try {
      const supabase = createClient()
      const path = "file" in source
        ? await uploadIdForStore(supabase, storeId, userId, source.file, source.file.name)
        : await copySavedIdForStore(supabase, source.saved, storeId, userId)
      const { error: err } = await supabase.rpc("replace_preorder_id", { p_order: orderId, p_path: path })
      if (err) throw new Error(err.message)
      if ("file" in source && saveForNext) await saveIdToProfile(supabase, userId, source.file, source.file.name, savedIdPath).catch(() => null)
      toast({ title: "New I.D. sent. The shop will check it again." })
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send your I.D.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-2xl border border-amber-300/60 bg-amber-50 p-5 text-sm shadow-sm dark:border-amber-500/30 dark:bg-amber-500/10">
      <h2 className="flex items-center gap-2 font-serif text-base font-semibold text-amber-900 dark:text-amber-200">
        <AlertTriangle className="size-4" />The shop needs your I.D. for this order
      </h2>
      {reason && <p className="mt-1 text-amber-900 dark:text-amber-200"><span className="font-semibold">From the shop:</span> {reason}</p>}
      <p className="mt-1 text-xs text-amber-900/80 dark:text-amber-200/80">Send a clear photo of a valid I.D. within 3 days to keep your order. You don&apos;t need to order again.</p>
      <input ref={fileRef} type="file" accept={ID_ACCEPT} className="hidden" onChange={(e) => {
        const f = e.target.files?.[0]
        e.target.value = ""
        if (!f) return
        const problem = idPhotoError(f)
        if (problem) { setError(problem); return }
        void send({ file: f })
      }} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={busy} className="gap-1.5" onClick={() => fileRef.current?.click()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}Upload a new I.D.
        </Button>
        {savedIdPath && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => send({ saved: savedIdPath })}>Use my saved I.D.</Button>}
      </div>
      <label className="mt-2 flex items-center gap-2 text-xs">
        <input type="checkbox" className="size-4 accent-primary" checked={saveForNext} onChange={(e) => setSaveForNext(e.target.checked)} />
        Also save the new photo as my I.D. for next time
      </label>
      <p className="mt-2 text-[11px] text-amber-900/80 dark:text-amber-200/80">
        Tip: <a href="/verify" className="font-semibold underline underline-offset-2">verify your account</a> once with your COR or school I.D. and shops won&apos;t need to ask again.
      </p>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </section>
  )
}
