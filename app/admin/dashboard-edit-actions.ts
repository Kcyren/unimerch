"use server"

import { createClient as createServiceClient } from "@supabase/supabase-js"
import { revalidatePath } from "next/cache"
import { attempt } from "@/lib/action-result"
import { assertDashboard } from "@/lib/dashboards"
import { logAudit } from "@/lib/admin"
import { CAMPUS_LABELS, type Campus } from "@/lib/roles"

function serviceClient() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  return url && key ? createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }) : null
}

async function readDashboardChanges({ id, name, storeName, campus }: { id: string; name: string; storeName: string; campus: string }) {
  const { supabase, userId } = await assertDashboard("verification")
  const db = serviceClient() ?? supabase
  const { data: d, error } = await db.from("dashboards").select("id, module, name, store_id, campus").eq("id", id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!d) throw new Error("That dashboard no longer exists.")
  await assertDashboard("verification", d.module === "cashier" ? "cashiers" : d.module === "seller" ? "organizations" : "dashboards")

  if (name.length < 3 || name.length > 80) throw new Error("The dashboard name must be 3 to 80 characters.")
  if (d.store_id && storeName && (storeName.length < 3 || storeName.length > 80)) throw new Error("The store name must be 3 to 80 characters.")
  if (campus && !(campus in CAMPUS_LABELS)) throw new Error("Choose a campus from the list.")

  const { data: clash } = await db.from("dashboards").select("id").eq("module", d.module).eq("name", name).neq("id", id).maybeSingle()
  if (clash) throw new Error(`Another dashboard is already named "${name}".`)

  const changes: Record<string, string> = { name }
  if (d.module === "cashier" && campus) changes.campus = campus
  return { supabase, userId, db, d, changes }
}

/**
 * Verification Admin fixes a dashboard's details: its name (e.g. "Sorsogon State University – Bulan
 * Campus"), the store name buyers see, and a branch's campus. For when a name was typed wrong.
 */
async function updateDashboardDetailsImpl(formData: FormData) {
  const id = String(formData.get("dashboard_id") ?? "")
  const name = String(formData.get("name") ?? "").trim().replace(/\s+/g, " ")
  const storeName = String(formData.get("store_name") ?? "").trim().replace(/\s+/g, " ")
  const campus = String(formData.get("campus") ?? "")

  // Branches are managed under "cashiers"; the other dashboards under "dashboards"
  const { supabase, userId, db, d, changes } = await readDashboardChanges({ id, name, storeName, campus })
  const { error: e1 } = await db.from("dashboards").update(changes).eq("id", id)
  if (e1) throw new Error(e1.message)

  if (d.store_id && (storeName || (d.module === "cashier" && campus))) {
    const store: Record<string, string> = {}
    if (storeName) store.org_name = storeName
    if (d.module === "cashier" && campus) store.campus = campus
    const { error: e2 } = await db.from("seller_profiles").update(store).eq("id", d.store_id)
    if (e2) throw new Error(e2.message)
  }

  const what = [d.name !== name ? `name "${d.name}" → "${name}"` : null, storeName ? `store name → "${storeName}"` : null,
    d.module === "cashier" && campus && campus !== d.campus ? `campus → ${CAMPUS_LABELS[campus as Campus]}` : null].filter(Boolean).join(", ")
  if (what) await logAudit(supabase, userId, { userId, action: "dashboard_details_updated", reason: what })
  revalidatePath("/admin/dashboards")
  revalidatePath("/admin/branches")
  revalidatePath("/", "layout")
}

export async function updateDashboardDetails(formData: FormData) {
  return await attempt(() => updateDashboardDetailsImpl(formData))
}
