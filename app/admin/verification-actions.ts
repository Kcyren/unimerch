"use server"

import { attempt } from "@/lib/action-result"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { requireAdminActor, logAudit } from "@/lib/admin"
import { noop } from "@/lib/noop"
import { firstFilled } from "@/lib/first-filled"
import { maybe } from "@/lib/maybe"

/**
 * Changes someone's profile and confirms it really changed. The database answers "OK, 0 rows" (no
 * error) when the admin isn't allowed to change it, which used to leave approved people as "Guest".
 */
async function updateProfileOrFail(supabase: Awaited<ReturnType<typeof requireAdminActor>>["supabase"], userId: string, change: Record<string, unknown>) {
  const { data, error } = await supabase.from("profiles").update(change).eq("id", userId).select("id")
  if (error) throw new Error(error.message)
  if (!data.length) {
    throw new Error("The account couldn't be updated: the database didn't allow it. Run scripts/65_admin_reads_profiles.sql in Supabase, then try again.")
  }
}

async function loadRequestToDecide(formData: FormData, requestId: string, decision: string) {
  const reason = (formData.get("reason") as string) || null
  const returnTo = (formData.get("return_to") as string) || null
  if (!requestId || !["approved", "rejected", "needs_resubmission", "under_review"].includes(decision)) {
    throw new Error("Invalid decision")
  }
  // The user sees this on their Verify page, so they know what to fix (e.g. "Wrong COR: upload this semester's")
  if ((decision === "rejected" || decision === "needs_resubmission") && !reason?.trim()) {
    throw new Error("Write a reason so the user knows what to fix, e.g. \"The COR is from last semester.\"")
  }

  const { supabase, actorId } = await requireAdminActor("queue")

  const { data: request, error: fetchError } = await supabase
    .from("verification_requests")
    .select("user_id, claimed_affiliation, student_employee_id")
    .eq("id", requestId)
    .maybeSingle()
  if (fetchError || !request) throw new Error(fetchError?.message ?? "Request not found")
  return { reason, returnTo, supabase, actorId, request }
}

async function decideVerificationImpl(formData: FormData) {
  const requestId = formData.get("request_id") as string
  const decision = formData.get("decision") as string
  const { reason, returnTo, supabase, actorId, request } = await loadRequestToDecide(formData, requestId, decision)

  // One account per I.D. number — refuse to verify a second account with the same number.
  if (decision === "approved") {
    const { data: holder } = await supabase
      .from("profiles")
      .select("id")
      .eq("student_employee_id", request.student_employee_id)
      .eq("is_identity_verified", true)
      .neq("id", request.user_id)
      .limit(1)
      .maybeSingle()
    if (holder) {
      throw new Error(`I.D. number ${request.student_employee_id} already belongs to another verified account. See Duplicate Detection.`)
    }
  }

  // What the user must fix (scripts/49): only these parts must be re-sent; the rest can be kept
  const fixItems = (decision === "rejected" || decision === "needs_resubmission")
    ? formData.getAll("fix_items").map(String).filter((v) => ["id", "cor", "details"].includes(v))
    : []
  // 1. The account itself first, and make sure it really changed: before scripts/65 the database
  //    silently refused this, leaving approved people shown as "Guest".
  const profileChange = decision === "approved"
    ? { verification_status: "approved", is_identity_verified: true, affiliation: request.claimed_affiliation, student_employee_id: request.student_employee_id }
    // Declined users remain guests: unverified, no access to restricted products.
    : decision === "rejected"
      ? { verification_status: "rejected", is_identity_verified: false, affiliation: "external" }
      : { verification_status: "pending" }
  // An already-verified person sending newer documents stays verified when the update isn't
  // approved: their current documents stay, only the update is declined.
  const { data: current } = await supabase.from("profiles").select("is_identity_verified").eq("id", request.user_id).maybeSingle()
  const declinedUpdate = !!current?.is_identity_verified && decision !== "approved"
  if (!declinedUpdate) await updateProfileOrFail(supabase, request.user_id, profileChange)

  // 2. Then the request
  const update = { status: decision, reviewed_by: actorId, review_reason: reason, updated_at: new Date().toISOString() }
  let { error } = await supabase.from("verification_requests").update({ ...update, fix_items: fixItems }).eq("id", requestId)
  if (error && /fix_items/.test(error.message)) {
    ({ error } = await supabase.from("verification_requests").update(update).eq("id", requestId)) // before scripts/49
  }
  if (error) throw new Error(error.message)

  await logAudit(supabase, actorId, { requestId, userId: request.user_id, action: `verification_${decision}`, reason })

  revalidatePath("/admin", "layout")
  if (returnTo) redirect(returnTo)
}

async function updateAccountStatusImpl(formData: FormData) {
  const userId = formData.get("user_id") as string
  const status = formData.get("status") as string
  const reason = (formData.get("reason") as string) || null
  if (!userId || !["active", "suspended", "flagged", "banned"].includes(status)) {
    throw new Error("Invalid account status")
  }

  const { supabase, actorId } = await requireAdminActor("users")

  await updateProfileOrFail(supabase, userId, { account_status: status })

  await logAudit(supabase, actorId, { userId, action: `account_${status}`, reason })

  revalidatePath("/admin", "layout")
}

/** Permanently deletes an account and everything it owns (see scripts/21_delete_user.sql). */
async function deleteUserImpl(formData: FormData) {
  const userId = formData.get("user_id") as string
  const reason = (formData.get("reason") as string) || null
  if (!userId) throw new Error("Missing user")

  const { supabase, actorId } = await requireAdminActor("users")
  if (userId === actorId) throw new Error("You cannot delete your own account.")

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Missing service role configuration.")
  const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

  const { data: target } = await service.from("profiles").select("full_name, student_employee_id").eq("id", userId).maybeSingle()

  // Uploaded I.D. documents live under verification-docs/<userId>/.
  const { data: docs } = await service.storage.from("verification-docs").list(userId, { limit: 1000 })
  if (docs?.length) await service.storage.from("verification-docs").remove(docs.map((f) => `${userId}/${f.name}`))

  const { error } = await service.auth.admin.deleteUser(userId)
  if (error) {
    throw new Error(/foreign key|violates/i.test(error.message)
      ? `This account is still referenced by other records. Run scripts/21_delete_user.sql in Supabase, then try again. (${error.message})`
      : error.message)
  }

  // The user row is gone, so the log names them in the reason instead of linking to them.
  const who = `${firstFilled(target?.full_name, "Unnamed user")}${target?.student_employee_id ? ` (${target.student_employee_id})` : ""}`
  await logAudit(supabase, actorId, { action: "account_deleted", reason: reason ? `${who} — ${reason}` : who })

  revalidatePath("/admin", "layout")
  redirect("/admin/users")
}

async function updateSellerStatusImpl(formData: FormData) {
  const sellerId = formData.get("seller_id") as string
  const status = formData.get("status") as string
  if (!sellerId || !["active", "suspended"].includes(status)) throw new Error("Invalid storefront status")

  const { supabase, actorId } = await requireAdminActor("organizations")

  const { error } = await supabase.from("seller_profiles").update({ status }).eq("id", sellerId)
  if (error) throw new Error(error.message)

  await logAudit(supabase, actorId, { userId: sellerId, action: `seller_${status}` })

  revalidatePath("/admin", "layout")
}

/** Resolve a seller's report of a (dummy) buyer account: dismiss, suspend or ban. */
async function resolveAccountReportImpl(formData: FormData) {
  const reportId = formData.get("report_id") as string
  const decision = formData.get("decision") as string
  const note = (formData.get("note") as string) || null
  if (!reportId || !["dismiss", "suspend", "ban"].includes(decision)) throw new Error("Invalid decision")

  const { supabase, actorId } = await requireAdminActor("reports")
  const { data: report } = await supabase.from("account_reports").select("reported_user, reason").eq("id", reportId).maybeSingle()
  if (!report) throw new Error("Report not found")

  if (decision !== "dismiss") {
    const status = decision === "ban" ? "banned" : "suspended"
    const { error } = await updateProfileOrFail(supabase, report.reported_user, { account_status: status }).then(() => ({ error: null }), (e: Error) => ({ error: e }))
    if (error) throw new Error(error.message)
    await logAudit(supabase, actorId, { userId: report.reported_user, action: `account_${status}`, reason: note ?? `Report: ${report.reason.replace(/_/g, " ")}` })
  } else {
    // Dismissed: lift the automatic flag unless other reports are still open.
    const { count } = await supabase.from("account_reports").select("id", { count: "exact", head: true })
      .eq("reported_user", report.reported_user).eq("status", "open").neq("id", reportId)
    if (!count) await supabase.from("profiles").update({ account_status: "active" }).eq("id", report.reported_user).eq("account_status", "flagged")
    await logAudit(supabase, actorId, { userId: report.reported_user, action: "report_dismissed", reason: note })
  }

  const { error } = await supabase.from("account_reports")
    .update({ status: decision === "dismiss" ? "dismissed" : "actioned", resolved_by: actorId, resolved_at: new Date().toISOString() })
    .eq("id", reportId)
  if (error) throw new Error(error.message)

  revalidatePath("/admin", "layout")
}

// ── Exported actions: return ActionResult (lib/action-result.ts) instead of throwing ──
export async function decideVerification(...args: Parameters<typeof decideVerificationImpl>) {
  return await attempt(() => decideVerificationImpl(...args))
}
export async function updateAccountStatus(...args: Parameters<typeof updateAccountStatusImpl>) {
  return await attempt(() => updateAccountStatusImpl(...args))
}
export async function deleteUser(...args: Parameters<typeof deleteUserImpl>) {
  return await attempt(() => deleteUserImpl(...args))
}
export async function updateSellerStatus(...args: Parameters<typeof updateSellerStatusImpl>) {
  return await attempt(() => updateSellerStatusImpl(...args))
}
export async function resolveAccountReport(...args: Parameters<typeof resolveAccountReportImpl>) {
  return await attempt(() => resolveAccountReportImpl(...args))
}

/**
 * A login without a profile row (e.g. made before profiles were set up): the Verification Admin
 * creates a basic guest profile from the sign-up name so the account can be viewed and managed.
 */
async function createMissingProfileImpl(formData: FormData) {
  const userId = String(formData.get("user_id") ?? "")
  if (!userId) throw new Error("Missing user")
  const { actorId } = await requireAdminActor("users")
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Missing service role configuration.")
  const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data, error: userError } = await service.auth.admin.getUserById(userId)
  if (userError) throw new Error(userError.message)
  const meta = (maybe(data.user.user_metadata) ?? {}) as Record<string, unknown>
  const fullName = (typeof meta.full_name === "string" && meta.full_name.trim()) || (typeof meta.name === "string" && meta.name.trim()) || null
  const avatarUrl = (typeof meta.avatar_url === "string" && meta.avatar_url) || (typeof meta.picture === "string" && meta.picture) || null
  const { error } = await service.from("profiles").upsert({ id: userId, full_name: fullName, avatar_url: avatarUrl }, { onConflict: "id", ignoreDuplicates: true })
  if (error) throw new Error(error.message)
  await logAudit(service, actorId, { userId, action: "profile_created", reason: "Created a missing profile" }).catch(noop)
  revalidatePath(`/admin/users/${userId}`)
}

export async function createMissingProfile(...args: Parameters<typeof createMissingProfileImpl>) {
  return await attempt(() => createMissingProfileImpl(...args))
}
