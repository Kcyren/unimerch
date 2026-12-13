"use server"

import { createClient as createAdminClient } from "@supabase/supabase-js"
import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { assertDashboard } from "@/lib/dashboards"
import { attempt } from "@/lib/action-result"
import { logAudit } from "@/lib/admin"
import { notifyUserFromServer } from "@/lib/notify-server"
import { buyerAccessWanted, recordFirstBuyerAccess } from "@/lib/member-shopping-server"
import { STORE_CAMPUSES, effectiveCampus, getCollege } from "@/lib/campus-catalog"
import type { Campus } from "@/lib/roles"

/**
 * Creates a seller ORGANIZATION: its store (storefront), its Seller Dashboard, and appoints the
 * dashboard's Main Admin — either an existing user or a newly created login.
 *
 * Problems are RETURNED, not thrown: production builds replace a thrown Server Action message with
 * "Minified React error #441", so the admin would never see why it failed.
 */
export async function createOrganization(formData: FormData): Promise<{ error: string } | undefined> {
  try {
    await insertOrganization(formData)
  } catch (err) {
    console.error("createOrganization failed:", err)
    return { error: err instanceof Error ? err.message : "Something went wrong while creating the organization." }
  }
  redirect("/admin/sellers?created=1")
}

function readOrganizationForm({ formData, orgName, category, campus }: { formData: FormData; orgName: string | undefined; category: string; campus: string }) {
  const department = ((formData.get("department") as string | null) ?? "").trim() || null
  const adminMode = formData.get("admin_mode") === "new" ? "new" : "existing"
  const email = (formData.get("email") as string | null)?.trim()
  const password = formData.get("password") as string
  const adminName = (formData.get("admin_name") as string | null)?.trim()
  const sellerType = formData.get("seller_type")

  if (!orgName || !category || !campus || !email) throw new Error("Please fill in every required field.")
  if (sellerType !== "organization" && sellerType !== "other") throw new Error("Choose whether this seller is a campus organization.")
  if (!STORE_CAMPUSES.includes(campus as Campus)) throw new Error("Select the organization's campus.")
  const college = department ? getCollege(department) : null
  if (department && !college) throw new Error("Select the college from the list.")
  if (college && effectiveCampus(college.campus) !== campus) throw new Error("That college isn't on the selected campus.")
  return { department, adminMode, email, password, adminName, sellerType }
}

function checkNewAdmin(adminName: string | undefined, password: string) {
  if (!adminName) throw new Error("Enter the Main Admin's full name.")
  if (!password || password.length < 8) throw new Error("Password must be at least 8 characters.")
  const serviceUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceUrl || !serviceKey) throw new Error("Missing service role configuration.")
  return { serviceUrl, serviceKey }
}

async function insertOrganization(formData: FormData) {
  const { supabase, userId: actorId } = await assertDashboard("verification", "organizations")

  const orgName = (formData.get("org_name") as string | null)?.trim()
  const description = (formData.get("description") as string) || null
  const category = formData.get("category") as string
  const campus = effectiveCampus(formData.get("campus") as string) ?? ""
  const { department, adminMode, email, password, adminName, sellerType } = readOrganizationForm({ formData, orgName, category, campus })
  const { error: classificationError } = await supabase.from("seller_royalty_classifications").select("store_id").limit(1)
  if (classificationError) throw new Error(`Seller classification is unavailable. Run scripts/44_organization_royalty.sql first. ${classificationError.message}`)

  // ── Resolve the Main Admin account ───────────────────────────────────────
  let mainAdminId: string
  // Set only when we created a new login, so a later failure can remove it (otherwise a retry
  // fails with "email already registered")
  let removeNewLogin: (() => Promise<{ error: { message: string } | null }>) | null = null
  if (adminMode === "existing") {
    const { data: found } = await supabase.rpc("find_user_by_email", { p_email: email })
    const match = Array.isArray(found) ? found[0] : found
    if (!match?.id) throw new Error(`No UniMerch account uses ${email}. Ask them to sign up first, or create a new login.`)
    mainAdminId = match.id
  } else {
    const { serviceUrl, serviceKey } = checkNewAdmin(adminName, password)
    const admin = createAdminClient(serviceUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: adminName, affiliation: "external", campus },
      // A store login: it runs the organization and can never shop (lib/member-shopping.ts)
      app_metadata: { store_login: true },
    })
    if (createError) throw new Error(createError.message)
    mainAdminId = created.user.id
    const newId = mainAdminId
    removeNewLogin = () => admin.auth.admin.deleteUser(newId)
    const { error: profileError } = await admin.from("profiles").upsert(
      { id: mainAdminId, full_name: adminName, role: "buyer", affiliation: "external", campus },
      { onConflict: "id" },
    )
    if (profileError) {
      const { error: cleanupError } = await removeNewLogin()
      if (cleanupError) throw new Error(`Could not create the profile (${profileError.message}) or remove the new login (${cleanupError.message}).`)
      throw new Error(profileError.message)
    }
  }

  // ── Store (organization) + its Seller Dashboard + Main Admin ─────────────
  try {
    const { error } = await supabase.rpc("create_classified_seller", {
      p_name: orgName, p_description: description, p_category: category, p_campus: campus,
      p_department: department, p_main_admin: mainAdminId, p_is_organization: sellerType === "organization",
    })
    if (error) throw new Error(error.message)
  } catch (err) {
    if (removeNewLogin) {
      const { error: cleanupError } = await removeNewLogin()
      if (cleanupError) throw new Error(`Seller creation failed; the new login could not be removed: ${cleanupError.message}. Original error: ${err instanceof Error ? err.message : String(err)}`)
    }
    throw err
  }

  // "Buyer account" setting (scripts/72): a new login never buys; an existing account gets the box,
  // unless it already has a setting from another dashboard
  await recordFirstBuyerAccess(supabase, mainAdminId, adminMode === "existing" ? buyerAccessWanted(formData) : false)

  await notifyUserFromServer(mainAdminId, `You're now the Main Admin of ${orgName}`,
    "Your Seller Dashboard is ready. Open it from your account menu to set up your storefront and add products.", "/")
  await logAudit(supabase, actorId, {
    userId: mainAdminId,
    action: "seller_created",
    reason: `${orgName} — Main Admin ${email}${adminMode === "new" ? " (new login)" : ""}`,
  })
}

export async function updateSellerClassification(formData: FormData) {
  return await attempt(async () => {
    const { supabase, userId } = await assertDashboard("verification", "organizations")
    const storeId = String(formData.get("store_id") ?? "")
    const campus = String(formData.get("campus") ?? "")
    const sellerType = formData.get("seller_type")
    if (!storeId || !STORE_CAMPUSES.includes(campus as Campus) || (sellerType !== "organization" && sellerType !== "other")) {
      throw new Error("Select a valid seller type and campus.")
    }
    const { error } = await supabase.rpc("set_seller_royalty_classification", {
      p_store: storeId, p_is_organization: sellerType === "organization", p_campus: campus,
    })
    if (error) throw new Error(error.message)
    await logAudit(supabase, userId, { action: "seller_classification_updated", reason: `${storeId}: ${sellerType}, ${campus}` })
    revalidatePath("/admin/sellers")
    revalidatePath("/seller", "layout")
    revalidatePath("/marketplace", "layout")
  })
}
