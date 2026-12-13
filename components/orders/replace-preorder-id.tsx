"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, Check, Clock, Loader2, Send, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { ID_ACCEPT, copySavedIdForStore, idPhotoError, saveIdToProfile, uploadIdForStore } from "@/lib/preorder-id"
import { toast } from "@/components/ui/toaster"

type Docs = "id" | "cor" | "both"
const TITLE: Record<Docs, string> = { id: "your I.D.", cor: "your COR", both: "your I.D. and COR" }

/** "2 days 5 hrs left" until 3 days after the shop asked */
function timeLeft(askedAt: string | null) {
  if (!askedAt) return null
  const until = new Date(new Date(askedAt).getTime() + 3 * 86_400_000)
  const ms = until.getTime() - Date.now()
  if (ms <= 0) return { text: "Time is up. Send it now and message the shop.", until }
  const days = Math.floor(ms / 86_400_000), hours = Math.floor((ms % 86_400_000) / 3_600_000)
  return { text: `${days ? `${days} day${days === 1 ? "" : "s"} ` : ""}${hours} hr${hours === 1 ? "" : "s"} left`, until }
}

/**
 * The shop asked for documents on this order (scripts/50, 67, 70): the buyer's I.D., COR or both.
 * The buyer sends them here, from new photos or their saved I.D., on the same order.
 */
export function ReplacePreorderId({ orderId, storeId, userId, reason, savedIdPath, docs = "id", askedAt = null }: {
  orderId: string; storeId: string; userId: string; reason: string | null; savedIdPath: string | null
  docs?: Docs; askedAt?: string | null
}) {
  const router = useRouter()
  const idRef = useRef<HTMLInputElement>(null)
  const corRef = useRef<HTMLInputElement>(null)
  const [idFile, setIdFile] = useState<File | null>(null)
  const [useSaved, setUseSaved] = useState(false)
  const [corFile, setCorFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [saveForNext, setSaveForNext] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const needId = docs !== "cor", needCor = docs !== "id"
  const ready = (!needId || !!idFile || useSaved) && (!needCor || !!corFile)
  const left = timeLeft(askedAt)

  function pick(kind: "id" | "cor", f: File | undefined) {
    if (!f) return
    const problem = idPhotoError(f)
    if (problem) { setError(problem.replace("I.D.", kind === "cor" ? "COR" : "I.D.")); return }
    setError(null)
    if (kind === "id") { setIdFile(f); setUseSaved(false) } else setCorFile(f)
  }

  async function send() {
    setBusy(true)
    setError(null)
    try {
      const supabase = createClient()
      const idPath = !needId ? null
        : idFile ? await uploadIdForStore(supabase, storeId, userId, idFile, idFile.name)
        : useSaved && savedIdPath ? await copySavedIdForStore(supabase, savedIdPath, storeId, userId) : null
      const corPath = needCor && corFile ? await uploadIdForStore(supabase, storeId, userId, corFile, corFile.name) : null
      let { error: err } = await supabase.rpc("send_requested_documents", { p_order: orderId, p_id_path: idPath, p_cor_path: corPath })
      // Before scripts/70 only an I.D. can be asked for
      if (err && (err.code === "PGRST202" || /send_requested_documents/.test(err.message)) && idPath) {
        ;({ error: err } = await supabase.rpc("replace_preorder_id", { p_order: orderId, p_path: idPath }))
      }
      if (err) throw new Error(err.message)
      if (idFile && saveForNext) await saveIdToProfile(supabase, userId, idFile, idFile.name, savedIdPath).catch(() => null)
      toast({ title: "Sent. The shop will check it." })
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send your documents.")
    } finally {
      setBusy(false)
    }
  }

  function openPicker(kind: "id" | "cor") {
    if (kind === "id") idRef.current?.click()
    else corRef.current?.click()
  }

  const slot = (kind: "id" | "cor") => {
    const file = kind === "id" ? idFile : corFile
    const done = kind === "id" ? !!idFile || useSaved : !!corFile
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300/60 bg-card/70 p-2.5 dark:border-amber-500/30">
        <span className="min-w-0 flex-1 text-xs">
          <span className="block font-semibold text-foreground">{kind === "id" ? "School I.D." : "Certificate of Registration (COR)"}</span>
          <span className="block truncate text-muted-foreground">{file ? file.name : kind === "id" && useSaved ? "Your saved I.D." : "Not added yet"}</span>
        </span>
        {done && <Check className="size-4 text-emerald-600" aria-label="Added" />}
        <Button type="button" size="sm" variant={done ? "outline" : "default"} disabled={busy} className="gap-1.5" onClick={() => openPicker(kind)}>
          <Upload className="size-3.5" />{done ? "Change" : "Add photo"}
        </Button>
        {kind === "id" && savedIdPath && !useSaved && !idFile && (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setUseSaved(true)}>Use my saved I.D.</Button>
        )}
      </div>
    )
  }

  return (
    <section className="rounded-2xl border border-amber-300/60 bg-amber-50 p-5 text-sm shadow-sm dark:border-amber-500/30 dark:bg-amber-500/10">
      <h2 className="flex items-center gap-2 font-serif text-base font-semibold text-amber-900 dark:text-amber-200">
        <AlertTriangle className="size-4" />The shop needs {TITLE[docs]} for this order
      </h2>
      {reason && <p className="mt-1 text-amber-900 dark:text-amber-200"><span className="font-semibold">From the shop:</span> {reason}</p>}
      {left && (
        <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
          <Clock className="size-3.5" />{left.text}
          <span className="font-normal">(until {left.until.toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })})</span>
        </p>
      )}
      <p className="mt-1 text-xs text-amber-900/80 dark:text-amber-200/80">Send clear photos to keep your order. You don&apos;t need to order again.</p>

      <input ref={idRef} type="file" accept={ID_ACCEPT} className="hidden" aria-label="I.D. photo" onChange={(e) => { pick("id", e.target.files?.[0]); e.target.value = "" }} />
      <input ref={corRef} type="file" accept={ID_ACCEPT} className="hidden" aria-label="COR photo" onChange={(e) => { pick("cor", e.target.files?.[0]); e.target.value = "" }} />
      <div className="mt-3 space-y-2">
        {needId && slot("id")}
        {needCor && slot("cor")}
      </div>
      {needId && idFile && (
        <label className="mt-2 flex items-center gap-2 text-xs">
          <input type="checkbox" className="size-4 accent-primary" checked={saveForNext} onChange={(e) => setSaveForNext(e.target.checked)} />
          Also save this I.D. photo for next time
        </label>
      )}
      <Button type="button" disabled={busy || !ready} className="mt-3 w-full gap-1.5" onClick={() => { void send() }}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}Send to the shop
      </Button>
      <p className="mt-2 text-[11px] text-amber-900/80 dark:text-amber-200/80">
        Tip: keep your I.D. and COR up to date in <a href="/verify" className="font-semibold underline underline-offset-2">your verification</a> so shops rarely need to ask.
      </p>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </section>
  )
}
