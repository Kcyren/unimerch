"use client"

import { useEffect, useState } from "react"
import { Download, Eye, X } from "lucide-react"

/**
 * An I.D. / COR shown small on the page (so it doesn't take the whole screen), with a "View" button
 * that opens it large in a full-screen viewer. Close with ✕, Esc, or a click outside the document.
 */
export function DocumentViewer({ label, url, kind }: { label: string; url: string; kind: "image" | "pdf" }) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    const overflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    window.addEventListener("keydown", onKey)
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = overflow }
  }, [open])

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setOpen(true)} aria-label={`View ${label} larger`}
          className="group relative flex h-44 w-40 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40 transition hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-primary">
          {kind === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt="" className="h-full w-full object-contain" />
          ) : (
            <span className="flex flex-col items-center gap-1 text-xs font-semibold text-muted-foreground">
              <span className="rounded-md bg-primary/10 px-2 py-1 text-primary">PDF</span>
              Tap to view
            </span>
          )}
          <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-black/55 py-1 text-[11px] font-semibold text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
            <Eye className="size-3" aria-hidden />View
          </span>
        </button>
        <div className="flex flex-col gap-2">
          <button type="button" onClick={() => setOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90">
            <Eye className="size-3.5" aria-hidden />View
          </button>
          <a href={url} target="_blank" rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground hover:bg-muted">
            <Download className="size-3.5" aria-hidden />Open / download
          </a>
        </div>
      </div>

      {open && (
        <div role="dialog" aria-modal="true" aria-label={label} className="fixed inset-0 z-[70] flex flex-col bg-black/85 p-3 sm:p-6" onClick={() => setOpen(false)}>
          <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 pb-3 text-white" onClick={(e) => e.stopPropagation()}>
            <p className="truncate text-sm font-semibold">{label}</p>
            <div className="flex items-center gap-2">
              <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-xs font-semibold hover:bg-white/25">
                <Download className="size-3.5" aria-hidden />Open / download
              </a>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" autoFocus
                className="inline-flex size-9 items-center justify-center rounded-lg bg-white/15 hover:bg-white/25">
                <X className="size-5" />
              </button>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center">
            {kind === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={url} alt={label} onClick={(e) => e.stopPropagation()} className="max-h-full max-w-full rounded-lg bg-white object-contain shadow-2xl" />
            ) : (
              <iframe src={url} title={label} onClick={(e) => e.stopPropagation()} className="h-full w-full max-w-5xl rounded-lg bg-white" />
            )}
          </div>
        </div>
      )}
    </>
  )
}
