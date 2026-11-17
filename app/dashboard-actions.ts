"use server"

import { attempt } from "@/lib/action-result"

import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { getMemberships } from "@/lib/dashboards"
import { logAudit } from "@/lib/admin"
import { notifyUserFromServer } from "@/lib/notify-server"
import { MODULES, grantablePages, type ModuleKey } from "@/lib/modules"
import { buyerAccessWanted, recordFirstBuyerAccess } from "@/lib/member-shopping-server"

/**
 * Member management for any dashboard. Only that dashboard's Main Admin may manage its members.
 * The Verification Admin (with the "dashboards" permission) may appoint / replace Main Admins.
 */
async function authorize(dashboardId: string, scope: "main" | "appoint") {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")

  const memberships = await getMemberships(supabase, user.id)
  const own = memberships.find((m) => m.id === dashboardId)
  const verification = memberships.find((m) => m.module === "verification")
  const isVerificationAppointer = !!verification && (verification.isMain || verification.permissions.includes("dashboards") || verification.permissions.includes("organizations") || verification.permissions.includes("cashiers"))

  const allowed = scope === "main" ? own?.isMain || isVerificationAppointer : isVerificationAppointer
  if (!allowed) throw new Error("Only this dashboard's Main Admin can manage its members.")

  const { data: dashboard } = await supabase.from("dashboards").select("id, module, name").eq("id", dashboardId).maybeSingle()
  if (!dashboard) throw new Error("Dashboard not found")
  return { supabase, actorId: user.id, dashboard: dashboard as { id: string; module: ModuleKey; name: string } }
}

function cleanPermissions(module: ModuleKey, raw: FormDataEntryValue[]) {
  const valid = new Set(grantablePages(module).map((p) => p.perm))
  return raw.map(String).filter((p) => valid.has(p))
}

function revalidate(module: ModuleKey) {
  revalidatePath(`${MODULES[module].basePath}/members`)
  revalidatePath("/admin/dashboards")
  revalidatePath("/admin/sellers")
}

async function findUser(supabase: Awaited<ReturnType<typeof createClient>>, email: string) {
  const { data } = await supabase.rpc("find_user_by_email", { p_email: email.trim() })
  const match = Array.isArray(data) ? data[0] : data
  if (!match?.id) throw new Error(`No UniMerch account uses ${email}. They need to sign up first.`)
  return match as { id: string; full_name: string | null }
}

async function addMemberImpl(formData: FormData) {
  const dashboardId = formData.get("dashboard_id") as string
  const email = (formData.get("email") as string) ?? ""
  const { supabase, actorId, dashboard } = await authorize(dashboardId, "main")
  if (!email.trim()) throw new Error("Enter the member's email.")

  const target = await findUser(supabase, email)
  const permissions = cleanPermissions(dashboard.module, formData.getAll("permissions"))

  const { error } = await supabase.from("dashboard_members").insert({
    dashboard_id: dashboardId, user_id: target.id, is_main: false, permissions, added_by: actorId,
  })
  if (error) throw new Error(error.code === "23505" ? "That user is already a member of this dashboard." : error.message)

  const kept = await recordFirstBuyerAccess(supabase, target.id, buyerAccessWanted(formData), target.full_name)

  await logAudit(supabase, actorId, { userId: target.id, action: "member_added", reason: `${dashboard.name}: ${permissions.join(", ") || "no pages"}` })
  await notifyUserFromServer(target.id, `You were added to ${dashboard.name}`, "Open your dashboard from your account menu.", `/dashboards/switch?id=${dashboardId}`)
  revalidate(dashboard.module)
  return kept ? { message: `Member added. ${kept}` } : undefined
}

async function updateMemberPermissionsImpl(formData: FormData) {
  const dashboardId = formData.get("dashboard_id") as string
  const userId = formData.get("user_id") as string
  const { supabase, actorId, dashboard } = await authorize(dashboardId, "main")
  const permissions = cleanPermissions(dashboard.module, formData.getAll("permissions"))

  const { error } = await supabase
    .from("dashboard_members")
    .update({ permissions })
    .eq("dashboard_id", dashboardId)
    .eq("user_id", userId)
    .eq("is_main", false)
  if (error) throw new Error(error.message)

  await logAudit(supabase, actorId, { userId, action: "member_permissions", reason: `${dashboard.name}: ${permissions.join(", ") || "no pages"}` })
  revalidate(dashboard.module)
}

async function removeMemberImpl(formData: FormData) {
  const dashboardId = formData.get("dashboard_id") as string
  const userId = formData.get("user_id") as string
  const { supabase, actorId, dashboard } = await authorize(dashboardId, "main")

  const { error } = await supabase
    .from("dashboard_members")
    .delete()
    .eq("dashboard_id", dashboardId)
    .eq("user_id", userId)
    .eq("is_main", false)
  if (error) throw new Error(error.message)

  await logAudit(supabase, actorId, { userId, action: "member_removed", reason: dashboard.name })
  revalidate(dashboard.module)
}

async function setMainAdmin(
  supabase: Awaited<ReturnType<typeof createClient>>,
  dashboardId: string,
  newMainId: string,
  module: ModuleKey,
) {
  // One step in the database (scripts/69): demoting first and then promoting failed, because the
  // old Main Admin lost the right to promote anyone, leaving the dashboard with no Main Admin.
  // The old Main Admin stays on as a member with every page of the dashboard.
  const { error } = await supabase.rpc("transfer_main_admin", {
    p_dashboard: dashboardId, p_user: newMainId, p_pages: grantablePages(module).map((p) => p.perm),
  })
  if (error) {
    if (error.code === "PGRST202" || /transfer_main_admin/.test(error.message)) {
      throw new Error("Changing the Main Admin needs scripts/69_transfer_main_admin.sql. Ask the database administrator to run it in Supabase.")
    }
    throw new Error(error.message)
  }
}

/** Main Admin hands full control to another member of the same dashboard. */
async function transferMainAdminImpl(formData: FormData) {
  const dashboardId = formData.get("dashboard_id") as string
  const userId = formData.get("user_id") as string
  const { supabase, actorId, dashboard } = await authorize(dashboardId, "main")

  const { data: member } = await supabase
    .from("dashboard_members").select("user_id").eq("dashboard_id", dashboardId).eq("user_id", userId).maybeSingle()
  if (!member) throw new Error("The new Main Admin must already be a member of this dashboard.")

  await setMainAdmin(supabase, dashboardId, userId, dashboard.module)
  await notifyUserFromServer(userId, `You're now the Main Admin of ${dashboard.name}`, "You can manage its members and settings. Open it from your account menu.", `/dashboards/switch?id=${dashboardId}`)
  await logAudit(supabase, actorId, { userId, action: "main_admin_changed", reason: dashboard.name })
  revalidate(dashboard.module)
}

/** Verification Admin appoints (or replaces) any dashboard's Main Admin by email. */
async function appointMainAdminImpl(formData: FormData) {
  const dashboardId = formData.get("dashboard_id") as string
  const email = (formData.get("email") as string) ?? ""
  const { supabase, actorId, dashboard } = await authorize(dashboardId, "appoint")
  if (!email.trim()) throw new Error("Enter the new Main Admin's email.")

  const target = await findUser(supabase, email)
  await setMainAdmin(supabase, dashboardId, target.id, dashboard.module)
  const kept = await recordFirstBuyerAccess(supabase, target.id, buyerAccessWanted(formData), target.full_name)
  await notifyUserFromServer(target.id, `You're now the Main Admin of ${dashboard.name}`, "You can manage its members and settings. Open it from your account menu.", `/dashboards/switch?id=${dashboardId}`)
  await logAudit(supabase, actorId, { userId: target.id, action: "main_admin_changed", reason: `${dashboard.name} → ${email}` })
  revalidate(dashboard.module)
  return kept ? { message: `Main Admin set. ${kept}` } : undefined
}

// ── Exported actions: return ActionResult (lib/action-result.ts) instead of throwing ──
export async function addMember(...args: Parameters<typeof addMemberImpl>) {
  return attempt(() => addMemberImpl(...args))
}
export async function updateMemberPermissions(...args: Parameters<typeof updateMemberPermissionsImpl>) {
  return attempt(() => updateMemberPermissionsImpl(...args))
}
export async function removeMember(...args: Parameters<typeof removeMemberImpl>) {
  return attempt(() => removeMemberImpl(...args))
}
export async function transferMainAdmin(...args: Parameters<typeof transferMainAdminImpl>) {
  return attempt(() => transferMainAdminImpl(...args))
}
export async function appointMainAdmin(...args: Parameters<typeof appointMainAdminImpl>) {
  return attempt(() => appointMainAdminImpl(...args))
}
