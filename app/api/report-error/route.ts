import { reportError } from "@/lib/error-report"

/** Errors from the browser (app/error.tsx, app/global-error.tsx) are forwarded to Sentry from here. */
export async function POST(req: Request) {
  if (!process.env.SENTRY_DSN) return new Response(null, { status: 204 })
  const text = await req.text().catch(() => "")
  if (text.length > 20_000) return new Response(null, { status: 413 })
  let body: { message?: unknown; stack?: unknown; type?: unknown; url?: unknown; digest?: unknown }
  try { body = JSON.parse(text) } catch { return new Response(null, { status: 400 }) }
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined)
  await reportError({
    message: str(body.message, 1000) ?? "Unknown browser error",
    type: str(body.type, 100),
    stack: str(body.stack, 8000),
    url: str(body.url, 500),
    digest: str(body.digest, 100),
    where: "browser",
  })
  return new Response(null, { status: 204 })
}
