"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from "lucide-react"

export type ViewerPhoto = { src: string; alt: string }

function ViewerImage({ photo, zoomed }: { photo: ViewerPhoto; zoomed: boolean }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <p role="alert" className="p-6 text-center text-sm text-white">This photo could not be loaded.</p>
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={photo.src} alt={photo.alt} onError={() => setFailed(true)}
      className={zoomed ? "h-auto w-[150%] max-w-none object-contain drop-shadow-xl" : "max-h-full max-w-full rounded-lg object-contain drop-shadow-xl"} />
  )
}

export function PhotoViewer({ photos, initialIndex, onClose }: {
  photos: ViewerPhoto[]
  initialIndex: number
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useRef(onClose)
  const [index, setIndex] = useState(initialIndex)
  const [zoomed, setZoomed] = useState(false)
  const photo = index < 0 ? undefined : photos.at(index)
  useEffect(() => { close.current = onClose }, [onClose])

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    element.showModal()
    return () => { if (element.open) element.close(); document.body.style.overflow = previousOverflow; if (opener?.isConnected) opener.focus() }
  }, [])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        close.current()
        return
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
      event.preventDefault()
      const delta = event.key === "ArrowLeft" ? -1 : 1
      setIndex((current) => Math.max(0, Math.min(photos.length - 1, current + delta)))
      setZoomed(false)
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [photos.length])

  function move(delta: number) {
    setIndex((current) => Math.max(0, Math.min(photos.length - 1, current + delta)))
    setZoomed(false)
  }

  return (
    <dialog ref={dialog} aria-label="Photo viewer" onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
      className="fixed inset-0 m-auto aspect-square w-[min(80vw,70dvh,480px)] max-h-[70dvh] max-w-[80vw] overflow-hidden rounded-2xl border border-white/20 bg-neutral-700 p-0 text-white shadow-2xl backdrop:bg-black/30 backdrop:backdrop-blur-md">
      {/* Background: the same photo, blurred and enlarged, so the viewer takes on the photo's colours
          instead of a flat black box. A light tint keeps the white buttons readable. */}
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={`bg:${photo.src}`} src={photo.src} alt="" aria-hidden
          className="pointer-events-none absolute inset-0 size-full scale-125 object-cover opacity-90 blur-2xl saturate-150" />
      )}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-black/25" />
      <div className="relative flex h-full flex-col">
        <div className="flex shrink-0 items-center gap-2 bg-linear-to-b from-black/40 to-transparent p-3 [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">
          <p className="min-w-0 flex-1 truncate text-sm" aria-live="polite">{photo?.alt ?? "Photo"} · {index + 1} / {photos.length}</p>
          <button type="button" onClick={() => setZoomed((value) => !value)} aria-label={zoomed ? "Zoom out" : "Zoom in"} className="rounded-lg p-2 hover:bg-white/15">
            {zoomed ? <ZoomOut className="size-5" /> : <ZoomIn className="size-5" />}
          </button>
          <button type="button" onClick={onClose} aria-label="Close photo viewer" className="rounded-lg p-2 hover:bg-white/15"><X className="size-5" /></button>
        </div>
        <div className="relative flex min-h-0 flex-1 items-center justify-center">
          <div className={zoomed ? "h-full w-full overflow-auto px-12 pb-4" : "flex h-full w-full items-center justify-center overflow-auto px-12 pb-4"}>
            {photo && <ViewerImage key={`${index}:${photo.src}`} photo={photo} zoomed={zoomed} />}
          </div>
          {photos.length > 1 && <>
            <button type="button" onClick={() => move(-1)} disabled={index === 0} aria-label="Previous photo" className="absolute left-2 rounded-full bg-black/35 p-2 ring-1 ring-white/25 backdrop-blur-sm hover:bg-black/50 disabled:opacity-30"><ChevronLeft className="size-6" /></button>
            <button type="button" onClick={() => move(1)} disabled={index === photos.length - 1} aria-label="Next photo" className="absolute right-2 rounded-full bg-black/35 p-2 ring-1 ring-white/25 backdrop-blur-sm hover:bg-black/50 disabled:opacity-30"><ChevronRight className="size-6" /></button>
          </>}
        </div>
      </div>
    </dialog>
  )
}

export function PhotoPreviewGallery({ photos, size = "md" }: { photos: ViewerPhoto[]; size?: "md" | "lg" }) {
  const [selected, setSelected] = useState<number | null>(null)
  return <>
    <div className="flex flex-wrap gap-2">
      {photos.map((photo, index) => (
        <button key={`${photo.src}:${index}`} type="button" onClick={() => setSelected(index)} aria-label={`View ${photo.alt}`}
          className={`${size === "lg" ? "size-32" : "size-24"} shrink-0 overflow-hidden rounded-lg border border-border bg-muted`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.src} alt="" className="size-full object-contain" />
        </button>
      ))}
    </div>
    {selected !== null && <PhotoViewer photos={photos} initialIndex={selected} onClose={() => setSelected(null)} />}
  </>
}
