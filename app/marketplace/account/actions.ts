"use server"

import { revalidatePath } from "next/cache"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase/server"
import { CAMPUS_LABELS } from "@/lib/roles"
import { isCollegeCode, isProgramCode, validateIdentity } from "@/lib/campus-catalog"
import {
  STRICT_FIELD_LABELS, changedStrictFields, normalizeName, validateFullName,
  type ProfileInput, type StrictField,
} from "@/lib/profile-rules"
import { maybe } from "@/lib/maybe"
import { firstFilled } from "@/lib/first-filled"
import { matches } from "@/lib/matches"

export type SaveProfileResult =
  | { ok: true; reverification: boolean }
  | { ok: false; error: string }
  | { ok: false; needsConfirmation: true; fields: string[] }

const PROFILE_COLUMNS = "full_name, student_employee_id, course, department, campus, contact, birthday, affiliation, is_identity_verified, verification_status, account_status"
type SavedProfile = {
  full_name: string | null; student_employee_id: string | null; course: string | null; department: string | null; campus: string | null
  contact: string | null; birthday: string | null; affiliation: string | null
  is_identity_verified: boolean | null; verification_status: string | null; account_status: string | null
}

/** What the person typed, tidied up */
function tidyProfile(input: ProfileInput, contact: string): ProfileInput {
  return {
    full_name: normalizeName(maybe(input.full_name) ?? ""),
    student_employee_id: (maybe(input.student_employee_id) ?? "").trim(),
    course: normalizeName(maybe(input.course) ?? ""),
    department: normalizeName(maybe(input.department) ?? ""),
    campus: (maybe(input.campus) ?? "").trim(),
    // The number only changes through SMS verification (components/account/phone-verification.tsx)
    contact,
    birthday: (maybe(input.birthday) ?? "").trim(),
  }
}

/** What is wrong with the profile, if anything */
function profileProblem(next: ProfileInput, affiliation: string): string | null {
  const nameError = validateFullName(next.full_name)
  if (nameError) return nameError
  if (next.campus && !(next.campus in CAMPUS_LABELS)) return "Select your campus from the list."
  // Campus, college and program come from the official catalog (lib/campus-catalog.ts)
  if (next.campus || next.department || next.course) {
    const placeError = next.campus ? validateIdentity(affiliation, next.campus, next.department, next.course) : "Select your campus."
    if (placeError) return placeError
  }
  if (next.student_employee_id && !matches(next.student_employee_id, /^[0-9][0-9-]{3,19}$/)) return "Your I.D. number may only contain digits and hyphens."
  return next.birthday && Number.isNaN(Date.parse(next.birthday)) ? "Enter a valid birthday." : null
}

/** The identity fields that really changed. Replacing old typed-in text with the matching catalog entry
 *  isn't a change of identity, so a verified person keeps their status (the change is still recorded in
 *  the profile history). */
function identityChanges(current: SavedProfile | null, next: ProfileInput): StrictField[] {
  const before = {
    full_name: current?.full_name ?? "", student_employee_id: current?.student_employee_id ?? "",
    course: current?.course ?? "", department: current?.department ?? "",
  }
  const normalizing = (f: StrictField) =>
    (f === "course" && !isProgramCode(before.course) && isProgramCode(next.course)) ||
    (f === "department" && !isCollegeCode(before.department) && isCollegeCode(next.department))
  return changedStrictFields(before, next).filter((f) => !normalizing(f))
}

const toProfileRow = (next: ProfileInput) => ({
  full_name: next.full_name,
  student_employee_id: firstFilled(next.student_employee_id, null),
  course: firstFilled(next.course, null),
  department: firstFilled(next.department, null),
  campus: firstFilled(next.campus, null),
  contact: firstFilled(next.contact, null),
  birthday: firstFilled(next.birthday, null),
})

/** A verified person changed who they are: they lose the verified status, and the Verification Admin gets a new request */
async function saveAndAskReview({ userId, row, affiliation, labels }: { userId: string; row: ReturnType<typeof toProfileRow>; affiliation: string | null; labels: string[] }): Promise<SaveProfileResult> {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return { ok: false, error: "Server is missing its service configuration." }
  const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

  const { data: approved } = await service
    .from("verification_requests")
    .select("document_url, cor_url")
    .eq("user_id", userId)
    .eq("status", "approved")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  const documents = { document_url: (approved?.document_url ?? null) as string | null, cor_url: (approved?.cor_url ?? null) as string | null }

  const { error: updateError } = await service
    .from("profiles")
    .update({ ...row, is_identity_verified: false, verification_status: "pending" })
    .eq("id", userId)
  if (updateError) return { ok: false, error: updateError.message }

  const { error: requestError } = await service.from("verification_requests").insert({
    user_id: userId,
    full_name: row.full_name,
    student_employee_id: row.student_employee_id ?? "",
    department: row.department,
    course: row.course,
    claimed_affiliation: affiliation && affiliation !== "external" ? affiliation : "student",
    // "cor": a first-year verified with the COR only (no I.D. yet)
    document_type: !documents.document_url && documents.cor_url ? "cor" : "school_id",
    ...documents,
    status: "pending",
    note: `Re-verification: changed ${labels.join(", ")}`,
  })
  if (requestError) return { ok: false, error: requestError.message }

  revalidatePath("/marketplace/account")
  return { ok: true, reverification: true }
}

/** True when another account already uses this I.D. number (a blank one is never taken) */
async function isIdNumberTaken(supabase: Awaited<ReturnType<typeof createClient>>, idNumber: string | null) {
  if (!idNumber) return false
  const { data: taken } = await supabase.rpc("id_number_taken", { p_id: idNumber })
  return taken === true
}

/**
 * Saves the signed-in user's profile.
 *  • Everyone: real full name (no dummy names), valid campus / contact / I.D. number.
 *  • Verified users: changing full name, I.D. number, course or department removes the verified
 *    status and sends a re-verification request to the Verification Admin (after confirmation).
 */
export async function saveMyProfile(input: ProfileInput, confirmReverification = false): Promise<SaveProfileResult> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: "Please sign in again." }

  const { data } = await supabase.from("profiles").select(PROFILE_COLUMNS).eq("id", user.id).maybeSingle()
  const current: SavedProfile | null = data
  if (["banned", "suspended"].includes(current?.account_status ?? "")) {
    return { ok: false, error: "Your account is restricted. Contact the Verification Admin." }
  }

  const next = tidyProfile(input, current?.contact ?? "")
  const problem = profileProblem(next, current?.affiliation ?? "student")
  if (problem) return { ok: false, error: problem }

  if (next.student_employee_id !== (current?.student_employee_id ?? "") && await isIdNumberTaken(supabase, next.student_employee_id)) {
    return { ok: false, error: "This I.D. number is already used by another account. Each person may only have one account." }
  }

  const row = toProfileRow(next)

  // ── Verified user changing identity fields → re-verification ─────────────
  const labels = identityChanges(current, next).map((f) => STRICT_FIELD_LABELS[f])
  if (current?.is_identity_verified && labels.length > 0) {
    if (!confirmReverification) return { ok: false, needsConfirmation: true, fields: labels }
    return await saveAndAskReview({ userId: user.id, row, affiliation: current.affiliation, labels })
  }

  const { error } = await supabase.from("profiles").update(row).eq("id", user.id)
  if (error) return { ok: false, error: error.message }

  revalidatePath("/marketplace/account")
  revalidatePath("/marketplace/checkout")
  return { ok: true, reverification: false }
}
