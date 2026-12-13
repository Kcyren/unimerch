import { noop } from "@/lib/noop"
import { maybe } from "@/lib/maybe"

/**
 * Short sounds for a noisy counter: one high beep when a scan is accepted, two low beeps when it is
 * turned down. Browsers only allow sound after a tap, so `unlockBeep()` is called from the "Scan QR"
 * tap; before that, beeps are silent. Never throws.
 */
let ctx: AudioContext | null = null

export function unlockBeep() {
  try {
    const AC = maybe(window.AudioContext) ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return
    ctx ??= new AC()
    if (ctx.state === "suspended") ctx.resume().catch(noop)
  } catch { /* no sound on this device */ }
}

function tone(freq: number, start: number, ms: number) {
  if (!ctx) return
  const osc = ctx.createOscillator(), gain = ctx.createGain()
  osc.type = "sine"
  osc.frequency.value = freq
  const t = ctx.currentTime + start
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.25, t + 0.01)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000)
  osc.connect(gain).connect(ctx.destination)
  osc.start(t)
  osc.stop(t + ms / 1000 + 0.02)
}

export function beep(kind: "ok" | "error") {
  try {
    if (!ctx || ctx.state !== "running") return
    if (kind === "ok") { tone(1046, 0, 140); if ("vibrate" in navigator) navigator.vibrate(60) }
    else { tone(262, 0, 160); tone(220, 0.2, 200); if ("vibrate" in navigator) navigator.vibrate([80, 60, 80]) }
  } catch { /* no sound */ }
}
