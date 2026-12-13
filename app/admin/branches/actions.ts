"use server"

import { attempt } from "@/lib/action-result"

import { createClient as createAdminClient } from "@supabase/supabase-js"
import { revalidatePath } from "next/cache"
import { assertDashboard } from "@/lib/dashboards"
import { logAudit } from "@/lib/admin"
import { notifyUserFromServer } from "@/lib/notify-server"
import { buyerAccessWanted, recordFirstBuyerAccess } from "@/lib/member-shopping-server"
import { CAMPUS_LABELS, type Campus } from "@/lib/roles"
import { cashierBranchName, type CashierScope } from "@/lib/branch-names"
import { STORE_CAMPUSES, getCollege } from "@/lib/campus-catalog"
import { firstFilled } from "@/lib/first-filled"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Nullable } from "@/lib/types"

function readBranchForm(formData: FormData) {
  const campus = formData.get("campus") as Campus
  const scope = firstFilled(formData.get("scope") as Nullable<CashierScope>, "campus")
  const department = ((formData.get("department") as string | null) ?? "").trim()
  const adminMode = formData.get("admin_mode") === "new" ? "new" : "existing"
  const email = ((formData.get("email") as string | null) ?? "").trim()
  const password = formData.get("password") as string
  const adminName = ((formData.get("admin_name") as string | null) ?? "").trim()

  if (!(campus in CAMPUS_LABELS)) throw new Error("Choose the campus this Supply Office branch belongs to.")
  if (!["campus", "department", "centralized"].includes(scope)) throw new Error("Choose what the branch serves.")
  if (scope === "department" && !getCollege(department)) throw new Error("Select the college this branch serves.")
  if (!STORE_CAMPUSES.includes(campus)) throw new Error("Choose the branch's campus.")
  if (!email) throw new Error("Enter the Main Admin's email.")
  return { campus, scope, department, adminMode, email, password, adminName }
}

async function findOrCreateMainAdmin({ adminMode, supabase, email, adminName, password, campus }: { adminMode: string; supabase: SupabaseClient; email: string; adminName: string; password: string; campus: Campus }) {
  let mainAdminId: string
  if (adminMode === "existing") {
    const { data: found } = await supabase.rpc("find_user_by_email", { p_email: email })
    const match = Array.isArray(found) ? found[0] : found
    if (!match?.id) throw new Error(`No UniMerch account uses ${email}. Ask them to sign up first, or create a new login.`)
    mainAdminId = match.id
  } else {
    if (!adminName) throw new Error("Enter the Main Admin's full name.")
    if (!password || password.length < 8) throw new Error("Password must be at least 8 characters.")
    const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) throw new Error("Missing service role configuration.")
    const admin = createAdminClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
    const { data: created, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name: adminName, affiliation: "staff", campus },
      // A store login: it runs the branch and can never shop (lib/member-shopping.ts)
      app_metadata: { store_login: true },
    })
    if (error) throw new Error(error.message)
    mainAdminId = created.user.id
    await admin.from("profiles").upsert({ id: mainAdminId, full_name: adminName, role: "buyer", affiliation: "staff", campus }, { onConflict: "id" })
  }
  return mainAdminId
}

/**
 * Verification Admin creates a Cashier branch: its dashboard + store (the store is created
 * automatically by the database) and appoints the branch's Main Admin.
 */
async function createCashierBranchImpl(formData: FormData) {
  const { supabase, userId: actorId } = await assertDashboard("verification", "cashiers")

  const { campus, scope, department, adminMode, email, password, adminName } = readBranchForm(formData)

  const name = cashierBranchName(campus, scope, department)
  const { data: existing } = await supabase.from("dashboards").select("id").eq("module", "cashier").eq("name", name).maybeSingle()
  if (existing) throw new Error(`"${name}" already exists.`)

  // Main Admin: an existing account, or a new login
  let mainAdminId = await findOrCreateMainAdmin({ adminMode, supabase, email, adminName, password, campus })

  const { data: dashboard, error: dashError } = await supabase
    .from("dashboards")
    .insert({ module: "cashier", name, campus, scope, department: scope === "department" ? department : null, created_by: actorId })
    .select("id")
    .single()
  if (dashError) {
    throw new Error(dashError.message.includes("scope") ? "Run scripts/19_cashier_branches.sql in Supabase first." : dashError.message)
  }

  // The store buyers see says it's the Supply Office, e.g. "SorSU Supply Office – Bulan Campus"
  {
    const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (url && key) {
      const svc = createAdminClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
      const { data: dash } = await svc.from("dashboards").select("store_id").eq("id", dashboard.id).maybeSingle()
      const storeName = `SorSU Supply Office – ${name.replace(/^Sorsogon State University – /, "")}`
      if (dash?.store_id) await svc.from("seller_profiles").update({ org_name: storeName }).eq("id", dash.store_id)
    }
  }

  const { error: memberError } = await supabase
    .from("dashboard_members")
    .insert({ dashboard_id: dashboard.id, user_id: mainAdminId, is_main: true, added_by: actorId })
  if (memberError) throw new Error(memberError.message)

  // "Buyer account" setting (scripts/72): a new login never buys; an existing account gets the box
  await recordFirstBuyerAccess(supabase, mainAdminId, adminMode === "existing" ? buyerAccessWanted(formData) : false)

  await notifyUserFromServer(mainAdminId, `You're now the Main Admin of ${name}`, "Your Supply Office branch dashboard is ready. Open it from your account menu.", `/dashboards/switch?id=${dashboard.id}`)
  await logAudit(supabase, actorId, { userId: mainAdminId, action: "cashier_branch_created", reason: `${name} — Main Admin ${email}` })
  revalidatePath("/admin/branches")
}

// ── Exported actions: return ActionResult (lib/action-result.ts) instead of throwing ──
export async function createCashierBranch(...args: Parameters<typeof createCashierBranchImpl>) {
  return await attempt(() => createCashierBranchImpl(...args))
}
