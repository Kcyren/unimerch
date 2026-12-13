"use client"

import { useEffect, useRef, useState } from "react"
import { IdCard, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { ID_ACCEPT, idPhotoError, idPhotoUrl, removeSavedId, saveIdToProfile } from "@/lib/preorder-id"
import { toast } from "@/components/ui/toaster"
import { confirmAction } from "@/components/ui/confirm"

/**
 * Settings → My I.D. (guests): one I.D. photo kept on the profile and attached to pre-orders
 * automatically, so it isn't uploaded every time. Verified accounts use their approved I.D. instead.
 */
export function SavedId({ userId, initialPath }: { userId: string; initialPath: string | null }) {
  const [path, setPath] = useState(initialPath)
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    void idPhotoUrl(createClient(), path).then((url) => { if (active) setPreview(url) })
    return () => { active = false }
  }, [path])

  async function pick(file: File) {
    const problem = idPhotoError(file)
    if (problem) { toast({ title: problem, variant: "error" }); return }
    setBusy(true)
    try {
      setPath(await saveIdToProfile(createClient(), userId, file, file.name, path))
      toast({ title: "I.D. saved. It'll be used for your pre-orders." })
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "Couldn't save your I.D.", variant: "error" })
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!(await confirmAction("Remove your saved I.D.? You'll upload one at checkout instead."))) return
    setBusy(true)
    try {
      await removeSavedId(createClient(), userId, path)
      setPath(null)
      setPreview(null)
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : "Couldn't remove it.", variant: "error" })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="flex min-w-0 items-center gap-3">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="Your saved I.D." className="h-12 w-20 shrink-0 rounded-lg border border-border object-cover" />
        ) : (
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/8"><IdCard className="size-4 text-primary" /></div>
        )}
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{path ? "I.D. saved" : "No I.D. saved"}</p>
          <p className="text-xs text-muted-foreground">Used automatically for pre-orders. Only shops you pre-order from can see it.</p>
        </div>
      </div>
      <div className="flex gap-2">
        <input ref={fileRef} type="file" accept={ID_ACCEPT} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pick(f) }} />
        <Button type="button" size="sm" variant={path ? "outline" : "default"} disabled={busy} className="gap-1.5" onClick={() => fileRef.current?.click()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}{path ? "Replace" : "Upload I.D."}
        </Button>
        {path && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => { void remove() }}>Remove</Button>}
      </div>
    </div>
  )
}
