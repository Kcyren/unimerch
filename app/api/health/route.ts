/**
 * Keep-alive and health check. A free Supabase project pauses after about a week without any
 * requests; Vercel calls this once a day (vercel.json "crons"), so the database never goes to sleep
 * before a demo. It runs one tiny public read and says whether the database answered.
 */
export const dynamic = "force-dynamic"

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return Response.json({ ok: false, database: "not configured" }, { status: 503 })
  const started = Date.now()
  try {
    const res = await fetch(`${url}/rest/v1/products?select=id&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(10_000),
    })
    const ok = res.ok
    return Response.json({ ok, database: ok ? "up" : `error ${res.status}`, ms: Date.now() - started }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } })
  } catch {
    return Response.json({ ok: false, database: "unreachable", ms: Date.now() - started }, { status: 503, headers: { "Cache-Control": "no-store" } })
  }
}
