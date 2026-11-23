"use client"

import { useEffect, useState } from "react"
import { MonitorSmartphone, X } from "lucide-react"

const KEY = "unimerch-desktop-mode-hint"

/**
 * Chrome on tablets (e.g. Redmi Pad) opens sites in "Desktop site" mode by default: it lays the page out
 * as a wide computer screen and zooms it out, so everything is tiny and the phone layout never shows
 * when the tablet is held upright. A site can't switch that off, so the buyer is told how. Shown only
 * on a touch screen whose page is laid out much wider than the screen itself; hidden once closed.
 */
export function DesktopModeHint() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    const check = () => {
      try { if (localStorage.getItem(KEY)) return } catch { /* private mode: still show */ }
      const touch = navigator.maxTouchPoints > 0
      const zoomedOut = window.innerWidth > window.screen.width * 1.15
      setShow(touch && zoomedOut)
    }
    check()
    window.addEventListener("resize", check)
    return () => window.removeEventListener("resize", check)
  }, [])
  if (!show) return null
  const close = () => { setShow(false); try { localStorage.setItem(KEY, "1") } catch { /* ignore */ } }
  return (
    <div role="status" className="fixed inset-x-0 bottom-0 z-[90] flex items-start gap-3 border-t border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 shadow-lg print:hidden"
      style={{ fontSize: "max(16px, 1.6vw)" }}>
      <MonitorSmartphone className="mt-0.5 size-[1.4em] shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 leading-snug">
        <strong>Everything looks small?</strong> Your browser is showing the computer version. In Chrome, tap <strong>⋮</strong> (top right) and turn off <strong>Desktop site</strong>.
      </p>
      <button type="button" onClick={close} aria-label="Close" className="shrink-0 rounded-full p-[0.4em] hover:bg-amber-100"><X className="size-[1.2em]" /></button>
    </div>
  )
}
