"use client"

import { useEffect, useState } from "react"
import { BellRing, Loader2 } from "lucide-react"
import { createClient } from "@/lib/supabase/client"

const KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""

function keyBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

type State = "loading" | "unsupported" | "blocked" | "off" | "on"

/**
 * "Phone notifications": new orders, messages and order updates arrive on this phone or computer
 * even when UniMerch is closed (scripts/58 + app/api/push). Each device is turned on separately.
 */
export function PushToggle() {
  const [state, setState] = useState<State>("loading")
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const isCancelled = () => cancelled
    ;(async () => {
      if (!KEY || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { if (!isCancelled()) setState("unsupported"); return }
      if (Notification.permission === "denied") { if (!isCancelled()) setState("blocked"); return }
      const reg = await navigator.serviceWorker.getRegistration()
      const sub = await reg?.pushManager.getSubscription()
      if (!isCancelled()) setState(sub ? "on" : "off")
    })().catch(() => { if (!isCancelled()) setState("unsupported") })
    return () => { cancelled = true }
  }, [])

  async function turnOn() {
    setBusy(true); setMsg(null)
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      if (!reg) { setMsg("Open UniMerch from the installed app (or the live site) to turn this on."); return }
      if ((await Notification.requestPermission()) !== "granted") { setState("blocked"); return }
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(KEY) })
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } }
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setMsg("Sign in again."); return }
      const { error } = await supabase.from("push_subscriptions").upsert(
        { user_id: user.id, endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth, user_agent: navigator.userAgent.slice(0, 200) },
        { onConflict: "endpoint" })
      if (error) { await sub.unsubscribe(); setMsg(/push_subscriptions/.test(error.message) ? "Phone notifications need scripts/58 in Supabase." : error.message); return }
      setState("on")
      setMsg("On for this device.")
    } catch {
      setMsg("This browser couldn't turn on notifications.")
    } finally {
      setBusy(false)
    }
  }

  async function turnOff() {
    setBusy(true); setMsg(null)
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      const sub = await reg?.pushManager.getSubscription()
      if (sub) {
        await createClient().from("push_subscriptions").delete().eq("endpoint", sub.endpoint)
        await sub.unsubscribe()
      }
      setState("off")
      setMsg("Off for this device.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm font-medium text-foreground"><BellRing className="size-4 text-primary" />Phone notifications</p>
        <p className="text-xs text-muted-foreground">
          {state === "unsupported" ? "Not available in this browser. Install UniMerch on your phone, then turn this on there."
            : state === "blocked" ? "Notifications are blocked for UniMerch. Allow them in your browser or phone settings, then come back."
            : "Get new orders, messages and order updates on this device, even when UniMerch is closed."}
        </p>
        {msg && <p className="mt-0.5 text-xs text-muted-foreground" role="status">{msg}</p>}
      </div>
      {state === "on" || state === "off" ? (
        <label className="relative shrink-0 cursor-pointer">
          <input type="checkbox" className="peer sr-only" checked={state === "on"} disabled={busy} aria-label="Phone notifications"
            onChange={(e) => { void (e.target.checked ? turnOn() : turnOff()) }} />
          <div className="h-6 w-11 rounded-full bg-muted transition-colors peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary/30" />
          <div className="absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
        </label>
      ) : state === "loading" || busy ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null}
    </div>
  )
}
