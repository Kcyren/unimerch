import { createHash, timingSafeEqual } from "node:crypto"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { sendNotification, setVapidDetails } from "web-push"
import { firstFilled } from "@/lib/first-filled"

/** Same secret? Compared in constant time, so the time it takes tells an attacker nothing */
function sameSecret(given: string | null, expected: string) {
  const digest = (text: string) => createHash("sha256").update(text).digest()
  return given !== null && timingSafeEqual(digest(given), digest(expected))
}

/**
 * Called by the database when a notification is created (scripts/58 push_new_notification) and
 * sends it to every phone or computer where that person turned on phone notifications.
 * Only the database knows the shared secret (app_settings.push_secret = PUSH_WEBHOOK_SECRET).
 */
export async function POST(req: Request) {
  const secret = process.env.PUSH_WEBHOOK_SECRET
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret || !publicKey || !privateKey || !url || !key) return Response.json({ error: "Push isn't configured" }, { status: 503 })
  if (!sameSecret(req.headers.get("x-push-secret"), secret)) return Response.json({ error: "Not allowed" }, { status: 401 })

  const { notification_id: id } = (await req.json().catch(() => ({}))) as { notification_id?: string }
  if (!id) return Response.json({ error: "Missing notification" }, { status: 400 })

  const db = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data: n } = await db.from("notifications").select("user_id, title, body, href").eq("id", id).maybeSingle()
  if (!n) return Response.json({ sent: 0 })
  const { data: subs } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", n.user_id)

  setVapidDetails(firstFilled(process.env.VAPID_SUBJECT, "mailto:admin@unimerch.local"), publicKey, privateKey)
  const payload = JSON.stringify({ title: n.title, body: n.body ?? "", href: n.href ?? "/", tag: id })
  let sent = 0
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 24 })
      sent++
    } catch (err) {
      // The phone unsubscribed or the app was removed: forget it
      const status = (err as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) await db.from("push_subscriptions").delete().eq("id", s.id)
    }
  }))
  return Response.json({ sent })
}
