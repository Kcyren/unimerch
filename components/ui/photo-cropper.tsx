"use client"

import { useEffect, useRef, useState } from "react"
import { Loader2, Minus, Move, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { must } from "@/lib/must"
import { lookUp } from "@/lib/look-up"
import type { Fn } from "@/lib/types"

const OUT = 1200 // the saved photo is OUT × OUT pixels

/**
 * Square crop: drag the photo to move it, zoom with the slider (or + / −, or arrow keys).
 * Product photos show as squares, so what's inside the frame is exactly what buyers see.
 * Resolves with a new JPEG file of the chosen square.
 */
export function PhotoCropper({ src, name = "photo", onCancel, onDone }: {
  src: string
  name?: string
  onCancel: () => void
  onDone: Fn<[file: File]>
}) {
  const frame = useRef<HTMLDivElement>(null)
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  // Offset of the photo's centre from the frame's centre, in frame pixels
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [busy, setBusy] = useState(false)
  const drag = useRef<{ x: number; y: number; px: number; py: number; id: number } | null>(null)
  const [box, setBox] = useState(320)

  useEffect(() => {
    const image = new Image()
    image.crossOrigin = "anonymous" // saved photos come from Storage; needed to export the crop
    image.onload = () => setImg(image)
    image.onerror = () => setError("This photo couldn't be opened for cropping.")
    image.src = src
  }, [src])

  useEffect(() => {
    const measure = () => setBox(frame.current?.getBoundingClientRect().width ?? 320)
    measure()
    window.addEventListener("resize", measure)
    return () => window.removeEventListener("resize", measure)
  }, [img])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel() }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [onCancel])

  // At zoom 1 the photo just covers the square frame
  const base = img ? box / Math.min(img.naturalWidth, img.naturalHeight) : 1
  const w = img ? img.naturalWidth * base * zoom : box
  const h = img ? img.naturalHeight * base * zoom : box
  // Keep the frame covered: the photo can't be dragged past its edges
  const clamp = (p: { x: number; y: number }, z = zoom) => {
    const ww = img ? img.naturalWidth * base * z : box, hh = img ? img.naturalHeight * base * z : box
    const mx = Math.max(0, (ww - box) / 2), my = Math.max(0, (hh - box) / 2)
    return { x: Math.min(mx, Math.max(-mx, p.x)), y: Math.min(my, Math.max(-my, p.y)) }
  }
  const setZoomTo = (z: number) => { const next = Math.min(4, Math.max(1, z)); setZoom(next); setPos((p) => clamp(p, next)) }

  async function save() {
    if (!img) return
    setBusy(true)
    try {
      const canvas = document.createElement("canvas")
      canvas.width = OUT
      canvas.height = OUT
      const ctx = must(canvas.getContext("2d"))
      // Frame pixels → photo pixels
      const scale = 1 / (base * zoom)
      const size = box * scale
      const sx = img.naturalWidth / 2 - pos.x * scale - size / 2
      const sy = img.naturalHeight / 2 - pos.y * scale - size / 2
      ctx.fillStyle = "#ffffff"
      ctx.fillRect(0, 0, OUT, OUT)
      ctx.drawImage(img, sx, sy, size, size, 0, 0, OUT, OUT)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9))
      if (!blob) throw new Error("no image")
      onDone(new File([blob], `${name.replace(/\.[^.]+$/, "") || "photo"}-cropped.jpg`, { type: "image/jpeg" }))
    } catch {
      setError("Couldn't save the crop. Try uploading the photo again, then crop it.")
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Adjust photo">
      <div className="w-full max-w-md rounded-2xl bg-card p-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <p className="font-serif text-base font-semibold">Adjust photo</p>
          <button type="button" onClick={onCancel} aria-label="Close" className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"><X className="size-5" /></button>
        </div>
        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><Move className="size-3.5" />Drag to move · zoom to crop. Buyers see what&apos;s inside the square.</p>

        <div ref={frame} tabIndex={0} aria-label="Photo position. Arrow keys move it, plus and minus zoom."
          onKeyDown={(e) => {
            const step = e.shiftKey ? 20 : 6
            const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
            if (lookUp(moves, e.key)) { e.preventDefault(); setPos((p) => clamp({ x: p.x + moves[e.key][0], y: p.y + moves[e.key][1] })) }
            if (e.key === "+" || e.key === "=") setZoomTo(zoom + 0.1)
            if (e.key === "-") setZoomTo(zoom - 0.1)
          }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y, id: e.pointerId } }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d || d.id !== e.pointerId) return
            setPos(clamp({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y }))
          }}
          onPointerUp={() => { drag.current = null }}
          onPointerCancel={() => { drag.current = null }}
          onWheel={(e) => setZoomTo(zoom - e.deltaY * 0.001)}
          className="relative mt-3 aspect-square w-full cursor-grab touch-none select-none overflow-hidden rounded-xl bg-muted outline-none ring-primary focus-visible:ring-2 active:cursor-grabbing">
          {!img && !error && <Loader2 className="absolute left-1/2 top-1/2 size-6 -translate-x-1/2 -translate-y-1/2 animate-spin text-muted-foreground" />}
          {error && <p role="alert" className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-destructive">{error}</p>}
          {img && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt="" draggable={false} className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
              style={{ width: w, height: h, transform: `translate(calc(-50% + ${pos.x}px), calc(-50% + ${pos.y}px))` }} />
          )}
          {/* Thirds guide */}
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,transparent_33%,rgba(255,255,255,.35)_33%,rgba(255,255,255,.35)_33.4%,transparent_33.4%,transparent_66.6%,rgba(255,255,255,.35)_66.6%,rgba(255,255,255,.35)_67%,transparent_67%),linear-gradient(to_bottom,transparent_33%,rgba(255,255,255,.35)_33%,rgba(255,255,255,.35)_33.4%,transparent_33.4%,transparent_66.6%,rgba(255,255,255,.35)_66.6%,rgba(255,255,255,.35)_67%,transparent_67%)]" />
        </div>

        <div className="mt-3 flex items-center gap-2">
          <button type="button" onClick={() => setZoomTo(zoom - 0.2)} aria-label="Zoom out" className="rounded-lg border border-border p-2 hover:bg-muted"><Minus className="size-4" /></button>
          <input type="range" min={1} max={4} step={0.01} value={zoom} onChange={(e) => setZoomTo(Number(e.target.value))} aria-label="Zoom" className="flex-1 accent-primary" />
          <button type="button" onClick={() => setZoomTo(zoom + 0.2)} aria-label="Zoom in" className="rounded-lg border border-border p-2 hover:bg-muted"><Plus className="size-4" /></button>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => { setZoom(1); setPos({ x: 0, y: 0 }) }}>Reset</Button>
          <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
          <Button type="button" onClick={() => { void save() }} disabled={!img || busy} className="gap-1.5">{busy && <Loader2 className="size-4 animate-spin" />}Use this crop</Button>
        </div>
      </div>
    </div>
  )
}
