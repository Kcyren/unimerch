"use client"

import { useEffect } from "react"
import { captureInstallPrompt } from "@/lib/pwa"
import { noop } from "@/lib/noop"

/**
 * Registers the service worker (public/sw.js) in production and remembers the browser's install
 * prompt so "Install app" buttons can use it later. In development any old worker is removed so
 * it never serves stale files while you code.
 */
export function PwaRegister() {
  useEffect(() => {
    const stop = captureInstallPrompt()
    if (!("serviceWorker" in navigator)) return stop

    if (process.env.NODE_ENV === "production") {
      void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(noop)
    } else {
      void navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => { void r.unregister() }))
    }
    return stop
  }, [])

  return null
}
