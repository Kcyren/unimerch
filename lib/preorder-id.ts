import type { SupabaseClient } from "@supabase/supabase-js"
import { noop } from "@/lib/noop"
import { firstFilled } from "@/lib/first-filled"

/**
 * Pre-order I.D. photos (private "preorder-ids" bucket, scripts/29 + 50).
 *   saved/{userId}/…        a guest's saved I.D. (only they can open it)
 *   {storeId}/{userId}/…    the copy a shop sees on a pre-order
 */
const BUCKET = "preorder-ids"
const TYPES = ["image/jpeg", "image/png", "image/webp"]
export const ID_MAX_BYTES = 5 * 1024 * 1024
export const ID_ACCEPT = TYPES.join(",")

export function idPhotoError(file: File): string | null {
  if (!TYPES.includes(file.type)) return "Use a JPG, PNG or WEBP photo of your I.D."
  if (file.size > ID_MAX_BYTES) return "Your I.D. photo must be under 5 MB."
  return null
}

const extOf = (file: Blob, name?: string) =>
  firstFilled(name?.split(".").pop(), file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg").toLowerCase()

/** Uploads the I.D. for one shop's pre-order; returns its storage path */
export async function uploadIdForStore(supabase: SupabaseClient, storeId: string, userId: string, file: Blob, name?: string) {
  const path = `${storeId}/${userId}/${crypto.randomUUID()}.${extOf(file, name)}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || "image/jpeg" })
  if (error) throw new Error("Your I.D. couldn't be uploaded. Please try again with a JPG or PNG under 5 MB.")
  return path
}

/** Saves the I.D. on the profile (replacing any older one); returns its path */
export async function saveIdToProfile(supabase: SupabaseClient, userId: string, file: Blob, name?: string, oldPath?: string | null) {
  const path = `saved/${userId}/id-${Date.now()}.${extOf(file, name)}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || "image/jpeg" })
  if (error) throw new Error("Your I.D. couldn't be saved. Please try again.")
  const { error: profileError } = await supabase.from("profiles").update({ saved_id_path: path }).eq("id", userId)
  if (profileError) {
    throw new Error(/saved_id_path/.test(profileError.message) ? "Saving an I.D. needs scripts/50_saved_id_and_id_fixes.sql. Ask the admin to run it." : profileError.message)
  }
  if (oldPath && oldPath !== path) await supabase.storage.from(BUCKET).remove([oldPath]).then(noop, noop)
  return path
}

export async function removeSavedId(supabase: SupabaseClient, userId: string, path: string | null) {
  const { error } = await supabase.from("profiles").update({ saved_id_path: null }).eq("id", userId)
  if (error) throw new Error(error.message)
  if (path) await supabase.storage.from(BUCKET).remove([path]).then(noop, noop)
}

/** Copies the saved I.D. into a shop's folder (the shop can't open saved/…) */
export async function copySavedIdForStore(supabase: SupabaseClient, savedPath: string, storeId: string, userId: string) {
  const { data, error } = await supabase.storage.from(BUCKET).download(savedPath)
  if (error) throw new Error("Your saved I.D. couldn't be opened. Upload a photo instead.")
  return uploadIdForStore(supabase, storeId, userId, data, savedPath)
}

/** A short-lived link to view one of the buyer's own I.D. photos */
export async function idPhotoUrl(supabase: SupabaseClient, path: string | null) {
  if (!path) return null
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 10)
  return data?.signedUrl ?? null
}
