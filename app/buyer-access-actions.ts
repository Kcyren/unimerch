"use server"

import { revalidatePath } from "next/cache"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { attempt } from "@/lib/action-result"
import { createClient } from "@/lib/supabase/server"
import { assertDashboard } from "@/lib/dashboards"
import { logAudit } from "@/lib/admin"
import { notifyUserFromServer } from "@/lib/notify-server"
import { firstFilled } from "@/lib/first-filled"
import { maybe } from "@/lib/maybe"

/**
 * The "Buyer account: Yes / No" setting of people on dashboards (scripts/72).
 *  • The Verification Admin turns it on or off, and decides people's requests.
 *  • The person asks for it to be turned on or off from My Account.
 */

function service() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  return url && key ? createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }) : null
}

const NOT_SET_UP = "Buyer account settings need scripts/72_buyer_access.sql. Ask the database administrator to run it in Supabase."
const missingScript = (message: string) => /buyer_access|decide_buyer_access_request|schema cache/.test(message)

async function isStoreLogin(userId: string) {
  const svc = service()
  if (!svc) return false
  const { data } = await svc.auth.admin.getUserById(userId)
  return (data.user ? maybe(data.user.app_metadata) : null)?.store_login === true
}

function revalidateAll(userId: string) {
  revalidatePath(`/admin/users/${userId}`)
  revalidatePath("/admin/users")
  revalidatePath("/account")
}

/** Verification Admin: turn someone's buyer account on or off */
async function setBuyerAccessImpl(formData: FormData) {
  const { supabase, userId: actorId } = await assertDashboard("verification", "users")
  const userId = String(formData.get("user_id") ?? "")
  const allowed = formData.get("allowed") === "yes"
  if (!userId) throw new Error("Missing account.")
  if (allowed && await isStoreLogin(userId)) {
    throw new Error("This is a store login made with \"Create new login\". It can never have a buyer account. The person can sign in with their own account to shop.")
  }

  const { error } = await supabase.from("buyer_access")
    .upsert({ user_id: userId, allowed, set_by: actorId, set_at: new Date().toISOString() }, { onConflict: "user_id" })
  if (error) throw new Error(missingScript(error.message) ? NOT_SET_UP : error.message)
  // An open request is answered by this change
  await supabase.from("buyer_access_requests")
    .update({ status: "approved", decided_by: actorId, decided_at: new Date().toISOString() })
    .eq("user_id", userId).eq("status", "pending").eq("want", allowed)

  await logAudit(supabase, actorId, { userId, action: "buyer_access_changed", reason: allowed ? "Buyer account: Yes" : "Buyer account: No (work only)" })
  await notifyUserFromServer(userId,
    allowed ? "You can shop with your account again" : "Your account is now for work only",
    allowed
      ? "The Verification Admin turned on your buyer account. Use \"My buyer account\" in the menu to shop."
      : "The Verification Admin turned off your buyer account. You can still use your dashboards. Ask for it back from My Account.",
    allowed ? "/marketplace" : "/account")
  revalidateAll(userId)
}

/** Verification Admin: approve or decline a request */
async function decideBuyerAccessRequestImpl(formData: FormData) {
  const { supabase, userId: actorId } = await assertDashboard("verification", "users")
  const requestId = String(formData.get("request_id") ?? "")
  const approve = formData.get("decision") === "approve"
  const { data: request } = await supabase.from("buyer_access_requests").select("user_id, want").eq("id", requestId).maybeSingle()
  if (!request) throw new Error("Request not found.")

  const { error } = await supabase.rpc("decide_buyer_access_request", { p_request: requestId, p_approve: approve })
  if (error) throw new Error(missingScript(error.message) ? NOT_SET_UP : error.message)

  const what = request.want ? "turn on your buyer account" : "make your account work only"
  await logAudit(supabase, actorId, { userId: request.user_id, action: "buyer_access_request_decided", reason: `${approve ? "Approved" : "Declined"}: ${request.want ? "turn on" : "turn off"}` })
  await notifyUserFromServer(request.user_id,
    approve ? "Your buyer account request was approved" : "Your buyer account request was declined",
    approve
      ? `The Verification Admin agreed to ${what}.${request.want ? " Use \"My buyer account\" in the menu to shop." : ""}`
      : `The Verification Admin didn't ${what} this time. You can contact them through Support Chat.`,
    request.want && approve ? "/marketplace" : "/account")
  revalidateAll(request.user_id)
}

/** The person: ask the Verification Admin to turn their buyer account on or off */
async function requestBuyerAccessChangeImpl(formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")
  const want = formData.get("want") === "yes"
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 500) || null
  if (want && maybe(user.app_metadata)?.store_login === true) {
    throw new Error("This is a store login. It can't have a buyer account: sign in with your own account to shop.")
  }

  const { error } = await supabase.from("buyer_access_requests").insert({ user_id: user.id, want, reason })
  if (error) {
    if (error.code === "23505") throw new Error("You already have a request waiting for the Verification Admin.")
    throw new Error(missingScript(error.message) ? NOT_SET_UP : error.message)
  }
  await logAudit(supabase, user.id, { userId: user.id, action: "buyer_access_requested", reason: `${want ? "Turn on" : "Turn off"}${reason ? `: ${reason}` : ""}` })

  // Tell the Verification Admin's members
  const svc = service()
  if (svc) {
    const { data: admins } = await svc.from("dashboard_members").select("user_id, dashboards!inner(module)").eq("dashboards.module", "verification")
    const { data: me } = await svc.from("profiles").select("full_name").eq("id", user.id).maybeSingle()
    const name = firstFilled(me?.full_name, user.email, "Someone")
    await Promise.all(((admins ?? []) as { user_id: string }[]).map((a) =>
      notifyUserFromServer(a.user_id, "Buyer account request",
        `${name} asks to ${want ? "turn on their buyer account" : "make their account work only"}.`,
        `/admin/users/${user.id}`, { email: false })))
  }
  revalidateAll(user.id)
}

export async function setBuyerAccess(...args: Parameters<typeof setBuyerAccessImpl>) {
  return await attempt(() => setBuyerAccessImpl(...args))
}
export async function decideBuyerAccessRequest(...args: Parameters<typeof decideBuyerAccessRequestImpl>) {
  return await attempt(() => decideBuyerAccessRequestImpl(...args))
}
export async function requestBuyerAccessChange(...args: Parameters<typeof requestBuyerAccessChangeImpl>) {
  return await attempt(() => requestBuyerAccessChangeImpl(...args))
}
