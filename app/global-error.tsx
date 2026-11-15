"use client"

import { useEffect } from "react"
import { reportClientError } from "@/lib/report-client-error"

/** Last resort when even the app's layout breaks: plain page (no app styles available), reported to Sentry. */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => { reportClientError(error) }, [error])
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0, background: "#faf7f5", color: "#1f1f1f" }}>
        <div style={{ textAlign: "center", padding: 24, maxWidth: 420 }}>
          <p style={{ color: "#7a1f2b", fontWeight: 700, letterSpacing: ".05em", fontSize: 13 }}>UNIMERCH</p>
          <h1 style={{ fontSize: 22, margin: "8px 0" }}>Something went wrong</h1>
          <p style={{ fontSize: 14, color: "#666" }}>UniMerch couldn&apos;t load. Please try again in a moment.</p>
          {error.digest && <p style={{ fontSize: 11, color: "#888", fontFamily: "monospace" }}>Error code: {error.digest}</p>}
          <button type="button" onClick={() => retry()}
            style={{ marginTop: 16, background: "#7a1f2b", color: "#fff", border: 0, borderRadius: 10, padding: "10px 18px", fontWeight: 600, cursor: "pointer" }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  )
}
