"use server"

import { revalidatePath } from "next/cache"
import { attempt } from "@/lib/action-result"
import { requireAdminActor, logAudit } from "@/lib/admin"
import { notifyUserFromServer } from "@/lib/notify-server"

/**
 * The Verification Admin asks a verified person for a newer I.D., COR, or both (scripts/73).
 * No deadline: the person stays verified, and their update goes to the Verification Queue.
 */
const NOT_SET_UP = "Asking for newer documents needs scripts/73_admin_document_requests.sql. Ask the database administrator to run it in Supabase."
const missingScript = (m: string) => /verification_doc_requests|schema cache/.test(m)
export const describeItems = async (items: string[]) =>
  items.includes("id") && items.includes("cor") ? "I.D. and COR" : items.includes("cor") ? "COR" : "I.D."

async function requestNewerDocumentsImpl(formData: FormData) {
  const { supabase, actorId } = await requireAdminActor("users")
  const userId = String(formData.get("user_id") ?? "")
  const items = formData.getAll("items").map(String).filter((v) => v === "id" || v === "cor")
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 500)
  if (!userId) throw new Error("Missing account.")
  if (items.length === 0) throw new Error("Tick what they should send: the I.D., the COR, or both.")
  if (!reason) throw new Error("Write a reason they will see, e.g. \"Please send this semester's COR.\"")

  const { data: person } = await supabase.from("profiles").select("is_identity_verified").eq("id", userId).maybeSingle()
  if (!person?.is_identity_verified) {
    throw new Error("This account isn't verified yet. Ask for documents from its request in the Verification Queue instead.")
  }

  const { error } = await supabase.from("verification_doc_requests").insert({ user_id: userId, items, reason, requested_by: actorId })
  if (error) {
    if (error.code === "23505") throw new Error("There's already an open request for this person. Cancel it first to ask for something else.")
    throw new Error(missingScript(error.message) ? NOT_SET_UP : error.message)
  }

  const what = await describeItems(items)
  await logAudit(supabase, actorId, { userId, action: "documents_requested", reason: `${what}: ${reason}` })
  await notifyUserFromServer(userId, `Please send a newer ${what}`,
    `The Verification Admin asks: ${reason} You stay verified meanwhile. Open your Verify page to send it.`,
    "/verify?update=1")
  revalidatePath(`/admin/users/${userId}`)
  revalidatePath("/verify")
}

async function cancelDocumentRequestImpl(formData: FormData) {
  const { supabase, actorId } = await requireAdminActor("users")
  const requestId = String(formData.get("request_id") ?? "")
  const { data, error } = await supabase.from("verification_doc_requests")
    .update({ status: "cancelled", closed_by: actorId })
    .eq("id", requestId).eq("status", "open")
    .select("user_id")
  if (error) throw new Error(missingScript(error.message) ? NOT_SET_UP : error.message)
  const row = data?.[0]
  if (!row) throw new Error("This request was already answered or cancelled.")
  await logAudit(supabase, actorId, { userId: row.user_id, action: "documents_request_cancelled" })
  await notifyUserFromServer(row.user_id, "Document request cancelled",
    "The Verification Admin no longer needs newer documents from you.", "/verify", { email: false })
  revalidatePath(`/admin/users/${row.user_id}`)
  revalidatePath("/verify")
}

export async function requestNewerDocuments(...args: Parameters<typeof requestNewerDocumentsImpl>) {
  return attempt(() => requestNewerDocumentsImpl(...args))
}
export async function cancelDocumentRequest(...args: Parameters<typeof cancelDocumentRequestImpl>) {
  return attempt(() => cancelDocumentRequestImpl(...args))
}
