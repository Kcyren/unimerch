import { createClient as createServiceClient } from "@supabase/supabase-js"

/**
 * In-app notification to one person, sent from server actions after their own permission checks
 * (e.g. "You're now the Main Admin of …"). notify_user() is locked to database functions, so this
 * writes with the server key. Never throws: a missed notice must not undo the action.
 */
export async function notifyUserFromServer(userId: string, title: string, body: string, href: string | null = "/") {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return
  try {
    const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
    const { error } = await service.from("notifications").insert({ user_id: userId, kind: "account", title, body, href })
    if (error) console.error("notifyUserFromServer:", error.message)
  } catch (err) {
    console.error("notifyUserFromServer:", err)
  }
}
