"use client"

import { useEffect } from "react"
import { CartMark, Wordmark } from "@/components/brand/logo"

const KEY = "um-splash"
/**
 * Runs in <head> before the first paint: the splash shows once per tab (when the site opens), not on every page,
 * and not when the installed app's own launch screen (public/launch.html) just played.
 */
export const SPLASH_SCRIPT = `try{if(sessionStorage.getItem("${KEY}")||sessionStorage.getItem("unimerch-launch")||/[?&]nosplash=1/.test(location.search)){document.documentElement.classList.add("um-no-splash")}else{sessionStorage.setItem("${KEY}","1")}}catch(e){document.documentElement.classList.add("um-no-splash")}`

/** Full-screen splash while the site opens (brand sheet: "On open · full screen") */
export function SplashScreen() {
  return (
    <div id="um-splash" aria-hidden className="um-splash pointer-events-none fixed inset-0 z-[90] flex items-center justify-center p-6 print:hidden"
      style={{ background: "#7A1717" }}>
      {/* Primary lockup: cart on the left, the name on the right (wraps under it on very narrow screens) */}
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-3">
        <CartMark tone="cream" animated className="h-24 w-auto sm:h-32" />
        <Wordmark tone="cream" tagline size="xl" className="max-w-[17rem] sm:max-w-none" />
      </div>
      <SplashDismiss />
    </div>
  )
}

/** Fades the splash out once the page is ready (at least ~0.8 s so it doesn't just flash) */
function SplashDismiss() {
  useEffect(() => {
    const el = document.getElementById("um-splash")
    if (!el) return
    const shown = performance.now()
    const wait = Math.max(0, 800 - shown)
    const t = setTimeout(() => {
      // Faded and hidden, not removed: React owns this element
      el.dataset.leaving = "true"
    }, wait)
    return () => clearTimeout(t)
  }, [])
  return null
}
