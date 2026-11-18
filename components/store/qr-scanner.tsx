"use client"

import { useEffect, useRef, useState } from "react"
import { Camera, Keyboard, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/** Minimal typing for the browser's built-in QR reader (Chrome on Android, Safari 17+) */
type Detector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> }
type DetectorCtor = new (opts: { formats: string[] }) => Detector

/**
 * Full-screen camera that reads a buyer's pick-up QR. Uses the phone's built-in reader when there
 * is one, otherwise jsQR on video frames. "Type order no." works without a camera.
 */
export function QrScanner({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState("")
  const done = useRef(false)

  useEffect(() => {
    let stream: MediaStream | null = null
    let frame = 0
    let stopped = false
    const canvas = document.createElement("canvas")
    const ctx = canvas.getContext("2d", { willReadFrequently: true })

    function finish(text: string) {
      if (done.current) return
      done.current = true
      navigator.vibrate?.(80)
      onResult(text)
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) { setError("This browser can't use the camera. Type the order number instead."); return }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false })
      } catch {
        setError("Camera blocked. Allow the camera for this site, or type the order number instead.")
        return
      }
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return }
      const v = video.current
      if (!v) return
      v.srcObject = stream
      await v.play().catch(() => {})

      const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector
      const native = Native ? new Native({ formats: ["qr_code"] }) : null
      const jsQR = native ? null : (await import("jsqr")).default
      let last = 0

      const tick = async (now: number) => {
        if (stopped || done.current) return
        frame = requestAnimationFrame(tick)
        if (now - last < 200 || v.readyState < 2) return // ~5 reads a second is plenty and saves battery
        last = now
        try {
          if (native) {
            const [hit] = await native.detect(v)
            if (hit?.rawValue) finish(hit.rawValue)
          } else if (jsQR && ctx) {
            const w = v.videoWidth, h = v.videoHeight
            if (!w || !h) return
            const scale = Math.min(1, 640 / Math.max(w, h))
            canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale)
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
            const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" })
            if (hit?.data) finish(hit.data)
          }
        } catch { /* a bad frame: try the next one */ }
      }
      frame = requestAnimationFrame(tick)
    }
    start()

    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => {
      stopped = true
      cancelAnimationFrame(frame)
      stream?.getTracks().forEach((t) => t.stop())
      window.removeEventListener("keydown", onKey)
    }
  }, [onResult, onClose])

  return (
    <div role="dialog" aria-modal="true" aria-label="Scan pick-up QR" className="fixed inset-0 z-[70] flex flex-col bg-black text-white">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className="flex items-center gap-2 text-sm font-semibold"><Camera className="size-4" aria-hidden />Scan the buyer&apos;s pick-up QR</p>
        <button type="button" onClick={onClose} aria-label="Close scanner" className="rounded-full p-2 hover:bg-white/15"><X className="size-5" /></button>
      </div>
      <div className="relative flex-1 overflow-hidden">
        <video ref={video} playsInline muted className="h-full w-full object-cover" />
        <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="size-64 max-w-[75vw] max-h-[75vw] rounded-3xl border-4 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
        </div>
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
