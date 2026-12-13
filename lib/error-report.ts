/**
 * Sends an error to Sentry (https://sentry.io) using its plain HTTP endpoint, so no SDK is needed.
 * Off until SENTRY_DSN is set in the server environment. Server-only. Never throws.
 * Used by instrumentation.ts (server errors) and app/api/report-error (errors in the browser).
 */
type Report = {
  message: string
  type?: string
  stack?: string
  where: "server" | "browser"
  url?: string
  method?: string
  digest?: string
  tags?: Record<string, string>
}

function parseDsn(dsn: string) {
  try {
    const u = new URL(dsn)
    const project = u.pathname.replace(/^\//, "")
    if (!u.username || !project) return null
    return { key: u.username, store: `${u.protocol}//${u.host}/api/${project}/store/` }
  } catch {
    return null
  }
}

/** Stack text → Sentry frames (oldest call first) */
function frames(stack?: string) {
  if (!stack) return undefined
  const list = stack.split("\n").slice(1, 40).map((line) => {
    const m = /at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line.trim().slice(0, 500))
    return m ? { function: m.at(1) ?? "?", filename: m[2], lineno: Number(m[3]), colno: Number(m[4]) } : null
  }).filter((f): f is NonNullable<typeof f> => !!f)
  return list.length ? { frames: list.reverse() } : undefined
}

export async function reportError(r: Report) {
  const dsn = process.env.SENTRY_DSN
  const target = dsn ? parseDsn(dsn) : null
  if (!target) return
  const event = {
    event_id: crypto.randomUUID().replace(/-/g, ""),
    timestamp: new Date().toISOString(),
    platform: "javascript",
    level: "error",
    environment: process.env.NODE_ENV,
    message: r.message.slice(0, 1000),
    exception: { values: [{ type: (r.type ?? "Error").slice(0, 100), value: r.message.slice(0, 1000), stacktrace: frames(r.stack) }] },
    tags: { where: r.where, ...(r.digest ? { digest: r.digest } : {}), ...r.tags },
    request: r.url ? { url: r.url.slice(0, 500), method: r.method } : undefined,
  }
  try {
    await fetch(target.store, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${target.key}, sentry_client=unimerch/1.0`,
      },
      body: JSON.stringify(event),
    })
  } catch {
    // Reporting must never cause another error
  }
}
