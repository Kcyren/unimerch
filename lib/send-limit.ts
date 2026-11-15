const recent = new Map<string, number[]>()

/**
 * Client-side send throttle (first line of defence; scripts/39 enforces the same limits in the
 * database). Returns a message to show when the user must wait, otherwise records the send.
 */
export function checkSendLimit(key: string, opts = { gapMs: 1500, burst: 5, windowMs: 15000 }): string | null {
  const now = Date.now()
  const times = (recent.get(key) ?? []).filter((t) => now - t < opts.windowMs)
  if (times.length && now - times[times.length - 1] < opts.gapMs) return "You're sending too fast. Wait a moment."
  if (times.length >= opts.burst) {
    const wait = Math.ceil((opts.windowMs - (now - times[0])) / 1000)
    return `Too many messages. Please wait ${wait}s before sending again.`
  }
  recent.set(key, [...times, now])
  return null
}
