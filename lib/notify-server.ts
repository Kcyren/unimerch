import { createClient as createServiceClient } from "@supabase/supabase-js"
import { after } from "next/server"
import { sendEmail } from "@/lib/email"

/**
 * In-app notification to one person, sent from server actions after their own permission checks
 * (e.g. "You're now the Main Admin of …"). notify_user() is locked to database functions, so this
 * writes with the server key. These are important account changes, so a copy also goes to the
 * person's email when email is set up (lib/email.ts). Never throws: a missed notice must not undo
 * the action.
 */
export async function notifyUserFromServer(userId: string, title: string, body: string, href: string | null = "/", { email = true } = {}) {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return
  try {
    const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
    const { error } = await service.from("notifications").insert({ user_id: userId, kind: "account", title, body, href })
    if (error) console.error("notifyUserFromServer:", error.message)
    if (email && process.env.RESEND_API_KEY) {
      // The email goes out after the response: looking up the address and calling the mail service
      // took seconds, and the person who clicked waited for it (the page updated ~9 s later).
      const send = async () => {
        try {
          const { data } = await service.auth.admin.getUserById(userId)
          if (data.user?.email) await sendEmail({ to: data.user.email, subject: title, text: body, href })
        } catch (err) { console.error("notifyUserFromServer email:", err) }
      }
      try { after(send) } catch { await send() } // outside a request (scripts), send it now
    }
  } catch (err) {
    console.error("notifyUserFromServer:", err)
  }
}
