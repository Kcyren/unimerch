"use server"

import { revalidatePath } from "next/cache"
import { attempt } from "@/lib/action-result"
import { createClient } from "@/lib/supabase/server"
import { getMemberships } from "@/lib/dashboards"

/**
 * Rename a dashboard account (My Account). These are often office accounts ("Cashier — Bulan
 * Campus"), so the name only has to be readable, not a person's first + last name. Verified
 * students and employees change their name from marketplace Settings instead, which re-verifies them.
 */
async function changeDisplayNameImpl(formData: FormData) {
  const name = String(formData.get("full_name") ?? "").trim().replace(/\s+/g, " ")
  if (name.length < 2 || name.length > 80) throw new Error("Enter a name between 2 and 80 characters.")
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .,'&()/—–-]*$/u.test(name)) throw new Error("Use letters, numbers, spaces and simple punctuation ( . , ' & - / ).")

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("Please sign in again.")
  const memberships = await getMemberships(supabase, user.id)
  if (memberships.length === 0) throw new Error("Change your name from Settings in the marketplace.")

  const { data: profile } = await supabase.from("profiles").select("full_name, is_identity_verified, account_status").eq("id", user.id).maybeSingle()
  if (profile?.account_status === "banned" || profile?.account_status === "suspended") throw new Error("Your account is restricted. Contact the Verification Admin.")
  if (profile?.is_identity_verified) throw new Error("Your account is verified. Change your name from Settings in the marketplace; it needs re-verification.")
  if (profile?.full_name === name) return name

  const { error } = await supabase.from("profiles").update({ full_name: name }).eq("id", user.id)
  if (error) throw new Error(error.message)
  // Keep the sign-in record's name in step (shown in Supabase and some emails)
  await supabase.auth.updateUser({ data: { full_name: name } })
  revalidatePath("/", "layout")
  return name
}

export async function changeDisplayName(formData: FormData) {
  return await attempt(() => changeDisplayNameImpl(formData))
}
