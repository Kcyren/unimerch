"use server"

import { attempt } from "@/lib/action-result"

import { createClient as createServiceClient } from "@supabase/supabase-js"
import { assertDashboard } from "@/lib/dashboards"
import { AFFILIATION_LABELS } from "@/lib/roles"
import type { ModuleKey } from "@/lib/modules"
import { lookUp } from "@/lib/look-up"
import type { Fn } from "@/lib/types"

export type BuyerIdentity = {
  buyerName: string | null
  verified: boolean
  /** First-year student verified with the COR only (no I.D. yet): the COR is their proof until they add one */
  corOnly: boolean
  affiliation: string | null
  idNumber: string | null
  department: string | null
  restrictedItems: string[]
  idUrl: string | null
  idPath: string | null
  corUrl: string | null
  corPath: string | null
  /** An I.D. the buyer sent with this order (pre-orders, or when the shop asked for one) */
  orderIdUrl: string | null
  orderIdPath: string | null
  /** The I.D. the buyer saved in their account (My Account → Saved I.D.) */
  savedIdUrl: string | null
  savedIdPath: string | null
  /** "rejected" = the shop asked for an I.D. and is waiting for it */
  idStatus: string | null
  idReason: string | null
  /** What the shop asked for (scripts/70): "id" | "cor" | "both"; null before it was asked */
  docRequest: string | null
  /** When the shop asked (the buyer has 3 days); null when not waiting, or the time ran out on a paid order */
  idRequestedAt: string | null
  /** A COR the buyer sent for this order */
  orderCorUrl: string | null
  orderCorPath: string | null
}

const STORE_MODULES: ModuleKey[] = ["seller", "cashier", "supply_office"]

/** Service-role client — used only AFTER the caller's store membership has been checked. */
function serviceClient() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Missing service role configuration.")
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

async function loadOrderDocuments(module: ModuleKey, orderId: string) {
  if (!STORE_MODULES.includes(module)) throw new Error("Invalid dashboard")
  const { supabase, storeId } = await assertDashboard(module, "orders")
  if (!storeId) throw new Error("This dashboard has no store.")

  // Must be this store's order, and must include a restricted product from this store.
  const { data: items } = await supabase
    .from("order_items")
    .select("product_name, products(is_restricted)")
    .eq("order_id", orderId)
    .eq("seller_id", storeId)
  const restrictedItems = ((items ?? []) as unknown as { product_name: string; products: { is_restricted: boolean } | { is_restricted: boolean }[] | null }[])
    .filter((i) => {
      const p = Array.isArray(i.products) ? i.products[0] : i.products
      return !!p?.is_restricted
    })
    .map((i) => i.product_name)
  // Restricted items, or a pre-order from a verified buyer (who didn't upload an I.D. at checkout)
  const { data: order } = await supabase.from("orders").select("buyer_id, is_preorder").eq("id", orderId).eq("seller_id", storeId).maybeSingle()
  // The I.D. sent with this order and whether the shop is waiting for one (scripts/29, 50, 67)
  const { data: idRow } = await supabase.from("orders").select("buyer_id_path, id_status, id_reject_reason, id_rejected_at").eq("id", orderId).maybeSingle()
  // What was asked for and the COR sent (scripts/70; empty before it is run)
  const { data: docRow } = await supabase.from("orders").select("doc_request, buyer_cor_path").eq("id", orderId).maybeSingle()
  if (!order?.buyer_id) throw new Error("Order not found")
  return { restrictedItems, order, idRow, docRow }
}

function isVerifiedByCorOnly(profile: { full_name: string | null; affiliation: string | null; is_identity_verified: boolean; student_employee_id: string | null; department: string | null; saved_id_path: string | null } | null, request: { document_url: string | null; cor_url: string | null } | null) {
  return !!profile?.is_identity_verified && !request?.document_url && !!request?.cor_url
}

function verifiedAs(profile: { full_name: string | null; affiliation: string | null; is_identity_verified: boolean; student_employee_id: string | null; department: string | null; saved_id_path: string | null } | null) {
  return profile?.is_identity_verified ? lookUp(AFFILIATION_LABELS, profile.affiliation) ?? profile.affiliation : null
}

/**
 * For orders containing RESTRICTED items: lets the store's staff (members with the Orders
 * permission of the store that sold the item) see the buyer's verified I.D. before confirming.
 * Verification documents are private, so after authorization the lookup uses the service role.
 */
async function getBuyerIdentityImpl(orderId: string, module: ModuleKey): Promise<BuyerIdentity> {
  const { restrictedItems, order, idRow, docRow } = await loadOrderDocuments(module, orderId)

  const service = serviceClient()

  const [{ data: profile }, { data: request }] = await Promise.all([
    service.from("profiles").select("full_name, affiliation, is_identity_verified, student_employee_id, department, saved_id_path").eq("id", order.buyer_id).maybeSingle(),
    service
      .from("verification_requests")
      .select("document_url, cor_url")
      .eq("user_id", order.buyer_id)
      .eq("status", "approved")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ])

  const text = (value: unknown) => (value ?? null) as string | null
  const sign = async (path: string | null, bucket: "verification-docs" | "preorder-ids") => {
    if (!path) return null
    const { data } = await service.storage.from(bucket).createSignedUrl(path, 60 * 5)
    return data?.signedUrl ?? null
  }

  return {
    buyerName: text(profile?.full_name),
    verified: !!profile?.is_identity_verified,
    corOnly: isVerifiedByCorOnly(profile, request),
    affiliation: verifiedAs(profile),
    idNumber: text(profile?.student_employee_id),
    department: text(profile?.department),
    restrictedItems,
    idUrl: await sign(text(request?.document_url), "verification-docs"),
    idPath: text(request?.document_url),
    corUrl: await sign(text(request?.cor_url), "verification-docs"),
    corPath: text(request?.cor_url),
    orderIdPath: text(idRow?.buyer_id_path),
    orderIdUrl: await sign(text(idRow?.buyer_id_path), "preorder-ids"),
    savedIdPath: text(profile?.saved_id_path),
    savedIdUrl: await sign(text(profile?.saved_id_path), "preorder-ids"),
    idStatus: text(idRow?.id_status),
    idReason: text(idRow?.id_reject_reason),
    idRequestedAt: text(idRow?.id_rejected_at),
    docRequest: text(docRow?.doc_request),
    orderCorPath: text(docRow?.buyer_cor_path),
    orderCorUrl: await sign(text(docRow?.buyer_cor_path), "preorder-ids"),
  }
}

/**
 * Runs a query per batch of ids, side by side: a store can have hundreds of orders, and all their
 * ids in one request make its address too long for the database API.
 */
async function inBatches<T>(ids: string[], query: Fn<[batch: string[]], PromiseLike<{ data: unknown }>>): Promise<T[]> {
  const batches: string[][] = []
  for (let i = 0; i < ids.length; i += 150) batches.push(ids.slice(i, i + 150))
  const results = await Promise.all(batches.map((batch) => query(batch)))
  return results.flatMap((r) => (r.data ?? []) as T[])
}

/** Which of these orders contain restricted items from the current store (for badges / gating). */
async function restrictedOrderIdsImpl(module: ModuleKey, orderIds: string[]): Promise<string[]> {
  if (!STORE_MODULES.includes(module) || orderIds.length === 0) return []
  const { supabase, storeId } = await assertDashboard(module, "orders")
  // The store's restricted products first (usually none, so nothing else to look up). Joining every
  // order line to products instead took ~14 s for a store with many orders, and held up the buyer names.
  const { data: restricted, error } = await supabase.from("products").select("id").eq("seller_id", storeId ?? "").eq("is_restricted", true)
  if (error) throw new Error(error.message)
  const restrictedIds = new Set(restricted.map((p) => p.id as string))
  if (restrictedIds.size === 0) return []
  // This store's lines of those orders, matched to the restricted products here. Putting every
  // restricted product id into each request made it huge and slow (~10 s with a few hundred products).
  // Staff access to this store is checked above and only its own lines are read.
  const rows = await inBatches<{ order_id: string; product_id: string | null }>(orderIds, (batch) => serviceClient()
    .from("order_items")
    .select("order_id, product_id")
    .eq("seller_id", storeId ?? "")
    .in("order_id", batch))
  return [...new Set(rows.filter((r) => r.product_id && restrictedIds.has(r.product_id)).map((r) => r.order_id))]
}

export type OrderBuyer = { name: string | null; contact: string | null; verified: boolean; accountStatus: string }

/**
 * Buyer details for this store's orders, so staff can recognise dummy accounts.
 * Only orders that contain this store's items are returned.
 */
async function getOrderBuyersImpl(module: ModuleKey, orderIds: string[]): Promise<Record<string, OrderBuyer>> {
  if (!STORE_MODULES.includes(module) || orderIds.length === 0) return {}
  const { storeId } = await assertDashboard(module, "orders")
  if (!storeId) return {}
  // This store's lines of those orders, with each order's buyer (one request per batch). Access to the
  // store is checked above and only its own lines are read, so the per-row order checks are skipped.
  type Line = { order_id: string; orders: { buyer_id: string } | { buyer_id: string }[] | null }
  const lines = await inBatches<Line>(orderIds, (batch) => serviceClient()
    .from("order_items").select("order_id, orders!inner(buyer_id)").eq("seller_id", storeId).in("order_id", batch))
  const buyerOf = new Map<string, string>()
  for (const l of lines) {
    const o = Array.isArray(l.orders) ? l.orders[0] : l.orders
    if (o?.buyer_id) buyerOf.set(l.order_id, o.buyer_id)
  }
  if (buyerOf.size === 0) return {}

  const service = serviceClient()
  type Person = { id: string; full_name: string | null; contact: string | null; is_identity_verified: boolean | null; account_status: string | null }
  const profiles = await inBatches<Person>([...new Set(buyerOf.values())], (batch) =>
    service.from("profiles").select("id, full_name, contact, is_identity_verified, account_status").in("id", batch))
  const byId = new Map(profiles.map((p) => [p.id, p]))

  const result: Record<string, OrderBuyer> = {}
  for (const [orderId, buyerId] of buyerOf) {
    const p = byId.get(buyerId)
    result[orderId] = {
      name: p?.full_name ?? null,
      contact: p?.contact ?? null,
      verified: !!p?.is_identity_verified,
      accountStatus: p?.account_status ?? "active",
    }
  }
  return result
}

export type ReportReason = "dummy_account" | "fake_identity" | "no_show" | "abusive" | "other"

/** Store staff report / flag a buyer (e.g. a dummy account). The account is flagged for the Verification Admin. */
async function reportBuyerImpl(input: { orderId: string; module: ModuleKey; reason: ReportReason; details: string }) {
  if (!STORE_MODULES.includes(input.module)) throw new Error("Invalid dashboard")
  if (!["dummy_account", "fake_identity", "no_show", "abusive", "other"].includes(input.reason)) throw new Error("Choose a reason.")
  const details = input.details.trim().slice(0, 1000)
  if (input.reason === "other" && details.length < 10) throw new Error("Describe the problem (at least 10 characters).")

  const { supabase, userId, storeId } = await assertDashboard(input.module, "orders")
  if (!storeId) throw new Error("This dashboard has no store.")

  const { data: own } = await supabase.from("order_items").select("order_id").eq("order_id", input.orderId).eq("seller_id", storeId).limit(1)
  if (!own?.length) throw new Error("You can only report buyers of your own store's orders.")
  const { data: order } = await supabase.from("orders").select("buyer_id").eq("id", input.orderId).maybeSingle()
  if (!order?.buyer_id) throw new Error("Order not found")

  const { error } = await supabase.from("account_reports").insert({
    reported_user: order.buyer_id,
    reporter_id: userId,
    store_id: storeId,
    order_id: input.orderId,
    reason: input.reason,
    details: details || null,
  })
  if (error) throw new Error(error.message.includes("account_reports") ? "Reporting isn't enabled yet — run scripts/12_profile_rules.sql." : error.message)
}

// ── Exported actions: return ActionResult (lib/action-result.ts) instead of throwing ──
export async function getBuyerIdentity(...args: Parameters<typeof getBuyerIdentityImpl>) {
  return await attempt(() => getBuyerIdentityImpl(...args))
}
export async function restrictedOrderIds(...args: Parameters<typeof restrictedOrderIdsImpl>) {
  return await attempt(() => restrictedOrderIdsImpl(...args))
}
export async function getOrderBuyers(...args: Parameters<typeof getOrderBuyersImpl>) {
  return await attempt(() => getOrderBuyersImpl(...args))
}
export async function reportBuyer(...args: Parameters<typeof reportBuyerImpl>) {
  return await attempt(() => reportBuyerImpl(...args))
}
