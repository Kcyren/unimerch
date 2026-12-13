"use server"

import { attempt } from "@/lib/action-result"

import { assertDashboard } from "@/lib/dashboards"
import { revalidatePath } from "next/cache"
import { maybe } from "@/lib/maybe"

async function approveProductImpl(productId: string) {
  const { supabase } = await assertDashboard("bao", "approvals")
  const { data, error } = await supabase
    .from("products")
    .update({ status: "approved", bao_comment: null, updated_at: new Date().toISOString() })
    .eq("id", productId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error("This product is no longer awaiting review.")
  revalidatePath("/bao/approvals")
}

async function rejectProductImpl(formData: FormData) {
  const productId = formData.get("product_id") as string
  const comment = formData.get("comment") as string
  if (!maybe(comment)?.trim()) throw new Error("Please provide a reason for rejection.")
  const { supabase } = await assertDashboard("bao", "approvals")
  const { data, error } = await supabase
    .from("products")
    .update({ status: "rejected", bao_comment: comment.trim(), updated_at: new Date().toISOString() })
    .eq("id", productId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error("This product is no longer awaiting review.")
  revalidatePath("/bao/approvals")
}

async function sendBaoMessageImpl(formData: FormData) {
  const productId = formData.get("product_id") as string
  const message = formData.get("message") as string
  if (!maybe(message)?.trim()) return
  const { supabase } = await assertDashboard("bao", "approvals")
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")
  const { error } = await supabase.from("product_messages").insert({ product_id: productId, sender_id: user.id, message: message.trim() })
  if (error) throw new Error(error.message)
  revalidatePath("/bao/approvals")
}

async function confirmProductDeletionImpl(productId: string) {
  const { supabase } = await assertDashboard("bao", "approvals")
  const { data, error } = await supabase.from("products").delete().eq("id", productId).not("delete_requested_at", "is", null).select("id").maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error("The deletion request is no longer available.")
  revalidatePath("/bao/approvals")
  revalidatePath("/marketplace", "layout")
}

async function declineProductDeletionImpl(productId: string) {
  const { supabase } = await assertDashboard("bao", "approvals")
  const { data, error } = await supabase.from("products").update({ delete_requested_at: null }).eq("id", productId).not("delete_requested_at", "is", null).select("id").maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error("The deletion request is no longer available.")
  revalidatePath("/bao/approvals")
}

/** Applies a live product's edit request (scripts/47): the changes go live, stock is never touched */
async function approveProductEditImpl(requestId: string) {
  const { supabase } = await assertDashboard("bao", "approvals")
  const { data: req } = await supabase.from("product_change_requests").select("product_id").eq("id", requestId).maybeSingle()
  const { error } = await supabase.rpc("approve_product_change", { p_request: requestId })
  if (error) throw new Error(error.message)
  revalidatePath("/bao/approvals")
  revalidatePath("/marketplace", "layout")
  if (req?.product_id) revalidatePath(`/marketplace/product/${req.product_id}`)
}

async function declineProductEditImpl(requestId: string, comment: string) {
  if (!maybe(comment)?.trim()) throw new Error("Tell the store why the edit was declined.")
  const { supabase } = await assertDashboard("bao", "approvals")
  const { error } = await supabase.rpc("decline_product_change", { p_request: requestId, p_comment: comment.trim() })
  if (error) throw new Error(error.message)
  revalidatePath("/bao/approvals")
}

// ── Exported actions: return ActionResult (lib/action-result.ts) instead of throwing ──
export async function approveProductEdit(...args: Parameters<typeof approveProductEditImpl>) {
  return await attempt(() => approveProductEditImpl(...args))
}
export async function declineProductEdit(...args: Parameters<typeof declineProductEditImpl>) {
  return await attempt(() => declineProductEditImpl(...args))
}
export async function confirmProductDeletion(...args: Parameters<typeof confirmProductDeletionImpl>) {
  return await attempt(() => confirmProductDeletionImpl(...args))
}
export async function declineProductDeletion(...args: Parameters<typeof declineProductDeletionImpl>) {
  return await attempt(() => declineProductDeletionImpl(...args))
}
export async function approveProduct(...args: Parameters<typeof approveProductImpl>) {
  return await attempt(() => approveProductImpl(...args))
}
export async function rejectProduct(...args: Parameters<typeof rejectProductImpl>) {
  return await attempt(() => rejectProductImpl(...args))
}
export async function sendBaoMessage(...args: Parameters<typeof sendBaoMessageImpl>) {
  return await attempt(() => sendBaoMessageImpl(...args))
}
