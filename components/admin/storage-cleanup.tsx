"use client"

import { useState } from "react"
import { HardDrive, Loader2, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { deleteUnusedPhotos, previewUnusedPhotos } from "@/app/admin/storage-actions"
import { confirmAction } from "@/components/ui/confirm"

const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

/**
 * Admin home: find product / banner photos nothing uses any more (removed, replaced, cropped-over,
 * or uploads never saved), look at them, then delete them after confirming.
 */
export function StorageCleanup() {
  const [busy, setBusy] = useState<"check" | "delete" | null>(null)
  const [found, setFound] = useState<{ count: number; bytes: number; sample: { name: string; url: string }[] } | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function check() {
    setBusy("check"); setMsg(null)
    const r = await previewUnusedPhotos()
    setBusy(null)
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return }
    setFound(r.data)
    if (r.data.count === 0) setMsg({ ok: true, text: "Nothing to clean up. Every photo in storage is in use." })
  }

  async function remove() {
    if (!found || !(await confirmAction(`Delete ${found.count} unused photo${found.count === 1 ? "" : "s"} (${size(found.bytes)})? This can't be undone.`))) return
    setBusy("delete"); setMsg(null)
    const r = await deleteUnusedPhotos()
    setBusy(null)
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return }
    setFound(null)
    setMsg({ ok: true, text: `Deleted ${r.data.deleted} unused photo${r.data.deleted === 1 ? "" : "s"}.` })
  }

  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm" aria-labelledby="storage-cleanup">
      <h2 id="storage-cleanup" className="flex items-center gap-2 font-serif text-base font-semibold"><HardDrive className="size-4 text-primary" />Unused photos</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Product and banner photos that nothing uses any more (removed, replaced, cropped, or never saved), older than 7 days.
        I.D.s, receipts and verification documents are never touched.
      </p>
      {found && found.count > 0 && (
        <div className="mt-3 space-y-2">
          <p className="text-sm"><span className="font-semibold">{found.count}</span> unused photo{found.count === 1 ? "" : "s"} · {size(found.bytes)}</p>
          <div className="flex flex-wrap gap-1.5">
            {found.sample.map((f) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={f.name} src={f.url} alt="" title={f.name} className="size-12 rounded-md border border-border object-cover" />
            ))}
            {found.count > found.sample.length && <span className="flex size-12 items-center justify-center rounded-md bg-muted text-xs text-muted-foreground">+{found.count - found.sample.length}</span>}
          </div>
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "mt-2 text-xs text-emerald-700 dark:text-emerald-400" : "mt-2 text-xs text-destructive"}>{msg.text}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => { void check() }} disabled={busy !== null} className="gap-1.5">
          {busy === "check" && <Loader2 className="size-3.5 animate-spin" />}Check for unused photos
        </Button>
        {found && found.count > 0 && (
          <Button type="button" size="sm" onClick={() => { void remove() }} disabled={busy !== null} className="gap-1.5 bg-destructive text-white hover:bg-destructive/90">
            {busy === "delete" ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}Delete {found.count}
          </Button>
        )}
      </div>
    </section>
  )
}
