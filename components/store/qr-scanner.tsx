"use client"

import { useEffect, useRef, useState } from "react"
import { Camera, Flashlight, Keyboard, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { noop } from "@/lib/noop"
import { maybe } from "@/lib/maybe"
import type { Fn, New, Nullable, With } from "@/lib/types"

/** Minimal typing for the browser's built-in QR reader (Chrome on Android, Samsung Internet, some others) */
type Detector = { detect: Fn<[source: CanvasImageSource], Promise<{ rawValue: string }[]>> }
type DetectorCtor = With<New<[opts: { formats: string[] }], Detector>, { getSupportedFormats?: () => Promise<string[]> }>
type JsQR = typeof import("jsqr").default

/**
 * Full-screen camera that reads a buyer's pick-up QR quickly on Android and iPhone:
 *   • the reader (built-in, or jsQR where there is none, e.g. iPhone) loads while the camera starts
 *   • only the square in the middle is read, at a small size, ~10 times a second, never two at once
 *   • the rear camera at 720p with continuous focus; a light button where the phone has a torch
 * "Type order no." works without a camera.
 */
export function QrScanner({ onResult, onClose }: { onResult: Fn<[text: string]>; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const track = useRef<MediaStreamTrack | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState("")
  const [torch, setTorch] = useState<boolean | null>(null) // null = this phone has no torch control
  const done = useRef(false)

  useEffect(() => {
    let stream: MediaStream | null = null
    let stopped = false
    let timer = 0
    const canvas = document.createElement("canvas")
    const ctx = canvas.getContext("2d", { willReadFrequently: true })

    function finish(text: string) {
      if (done.current || stopped) return
      done.current = true
      if ("vibrate" in navigator) navigator.vibrate(60)
      onResult(text)
    }

    // The reader: built-in when it can read QR codes, otherwise jsQR (loaded in parallel with the camera)
    async function getReader(): Promise<{ native: Detector | null; jsQR: Nullable<JsQR> }> {
      const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector
      try {
        if (Native && (!Native.getSupportedFormats || (await Native.getSupportedFormats()).includes("qr_code"))) {
          return { native: new Native({ formats: ["qr_code"] }), jsQR: null }
        }
      } catch { /* fall back to jsQR */ }
      return { native: null, jsQR: (await import("jsqr")).default }
    }

    async function start() {
      if (!maybe(navigator.mediaDevices)?.getUserMedia) { setError("This browser can't use the camera. Type the order number instead."); return }
      const camera = navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      let reader: Awaited<ReturnType<typeof getReader>>
      try {
        [stream, reader] = await Promise.all([camera, getReader()])
      } catch {
        setError("Camera blocked. Allow the camera for this site, or type the order number instead.")
        return
      }
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return }
      const v = video.current
      if (!v) return
      v.srcObject = stream
      await v.play().catch(noop)

      // Sharper reads: continuous focus where supported; show the light button if there is a torch
      const t = stream.getVideoTracks().at(0)
      track.current = t ?? null
      const caps = (t && "getCapabilities" in t ? t.getCapabilities() : {}) as { focusMode?: string[]; torch?: boolean }
      if (caps.focusMode?.includes("continuous")) void t?.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(noop)
      if (caps.torch) setTorch(false)

      const tick = async () => {
        if (stopped || done.current) return
        try {
          const w = v.videoWidth, h = v.videoHeight
          if (w && h && ctx) {
            // The middle square (where the frame is drawn), scaled down: much less to read per frame
            const side = Math.min(w, h) * 0.8
            const sx = (w - side) / 2, sy = (h - side) / 2
            const size = Math.min(480, Math.round(side))
            canvas.width = size; canvas.height = size
            ctx.drawImage(v, sx, sy, side, side, 0, 0, size, size)
            if (reader.native) {
              const hit = (await reader.native.detect(canvas)).at(0)
              if (hit?.rawValue) { finish(hit.rawValue); return }
            } else if (reader.jsQR) {
              const img = ctx.getImageData(0, 0, size, size)
              const hit = reader.jsQR(img.data, size, size, { inversionAttempts: "dontInvert" })
              if (hit?.data) { finish(hit.data); return }
            }
          }
        } catch { /* a bad frame: try the next one */ }
        timer = window.setTimeout(() => { void tick() }, 90) // ~10 reads a second, one at a time
      }
      void tick()
    }
    void start()

    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
      track.current = null
      window.removeEventListener("keydown", onKey)
    }
  }, [onResult, onClose])

  function toggleTorch() {
    const on = !torch
    track.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).then(() => setTorch(on), () => setTorch(null))
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Scan pick-up QR" className="fixed inset-0 z-[70] flex flex-col bg-black text-white">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className="flex items-center gap-2 text-sm font-semibold"><Camera className="size-4" aria-hidden />Scan the buyer&apos;s pick-up QR</p>
        <div className="flex items-center gap-1">
          {torch !== null && (
            <button type="button" onClick={toggleTorch} aria-pressed={torch} aria-label={torch ? "Turn light off" : "Turn light on"}
              className={`rounded-full p-2 ${torch ? "bg-white text-black" : "hover:bg-white/15"}`}><Flashlight className="size-5" /></button>
          )}
          <button type="button" onClick={onClose} aria-label="Close scanner" className="rounded-full p-2 hover:bg-white/15"><X className="size-5" /></button>
        </div>
      </div>
      <div className="relative flex-1 overflow-hidden">
        <video ref={video} playsInline muted autoPlay className="h-full w-full object-cover" />
        <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="aspect-square w-[min(72vw,60vh)] rounded-3xl border-4 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
        </div>
        <p className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-xs text-white/80">Hold the QR inside the square</p>
        {error && <p role="alert" className="absolute inset-x-4 top-4 rounded-lg bg-black/80 p-3 text-center text-sm">{error}</p>}
      </div>
      <form className="flex items-center gap-2 bg-black px-4 py-3" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) onResult(typed.trim()) }}>
        <Keyboard className="size-4 shrink-0 text-white/70" aria-hidden />
        <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type order no. (e.g. 3FA2B91C)" aria-label="Order number"
          className="h-10 border-white/30 bg-white/10 text-white placeholder:text-white/50" autoCapitalize="characters" />
        <Button type="submit" disabled={!typed.trim()} className="h-10">Find</Button>
      </form>
    </div>
  )
}
