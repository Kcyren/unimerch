/** Browser side: send an error to /api/report-error (forwarded to Sentry when it's set up). Never throws. */
export function reportClientError(error: Error & { digest?: string }) {
  try {
    const body = JSON.stringify({ message: error.message, type: error.name, stack: error.stack, digest: error.digest, url: location.href })
    if ("sendBeacon" in navigator) navigator.sendBeacon("/api/report-error", new Blob([body], { type: "application/json" }))
    else void fetch("/api/report-error", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true })
  } catch {
    // ignore
  }
}
