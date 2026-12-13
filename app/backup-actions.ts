"use server"

import { createClient as createServiceClient } from "@supabase/supabase-js"
import { attempt } from "@/lib/action-result"
import { assertDashboard } from "@/lib/dashboards"
import type { Fn } from "@/lib/types"
import { isDay } from "@/lib/matches"

const MAX = 20000

export type BackupData = Record<string, Record<string, unknown>[]>

/**
 * End-of-semester backup for BAO: stores, products, orders, items, refunds, remittances and reviews
 * for a date range, as plain rows (the browser turns them into one Excel file with a sheet each).
 * Buyers appear by name only (no I.D. numbers, contacts or documents).
 */
async function getBackupImpl(from: string, to: string): Promise<BackupData> {
  await assertDashboard("bao", "reports")
  if (!isDay(from) || !isDay(to) || from > to) throw new Error("Choose a valid date range.")
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Missing service role configuration.")
  const db = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  const start = `${from}T00:00:00+08:00`, end = `${to}T23:59:59.999+08:00`
  const rows = async <T,>(p: PromiseLike<{ data: T[] | null; error: { message: string } | null }>) => {
    const { data, error } = await p
    return error ? [] : (data ?? [])
  }

  type Store = { id: string; org_name: string; campus: string | null; category: string | null; rating: number | null; rating_count: number | null; created_at: string }
  type Order = { id: string; seller_id: string; buyer_id: string; status: string; total: number; amount_paid: number | null; refunded_amount?: number | null; payment_method: string; created_at: string; picked_up_at: string | null }
  const [stores, products, orders] = await Promise.all([
    rows<Store>(db.from("seller_profiles").select("id, org_name, campus, category, rating, rating_count, created_at").order("org_name").limit(MAX)),
    rows<{ id: string; seller_id: string; name: string; category: string; price: number; stock: number; status: string; badge: string; created_at: string }>(
      db.from("products").select("id, seller_id, name, category, price, stock, status, badge, created_at").order("created_at").limit(MAX)),
    rows<Order>(db.from("orders").select("id, seller_id, buyer_id, status, total, amount_paid, refunded_amount, payment_method, created_at, picked_up_at")
      .gte("created_at", start).lte("created_at", end).order("created_at").limit(MAX)),
  ])
  const orderIds = orders.map((o) => o.id)
  const inChunks = async <T,>(ids: string[], make: Fn<[chunk: string[]], PromiseLike<{ data: T[] | null; error: { message: string } | null }>>) => {
    const out: T[] = []
    for (let i = 0; i < ids.length; i += 300) out.push(...(await rows<T>(make(ids.slice(i, i + 300)))))
    return out
  }
  const [items, refunds, remittances, reviews, people] = await Promise.all([
    inChunks<{ order_id: string; product_name: string; variant: string | null; quantity: number; unit_price: number; royalty_amount: number | null }>(orderIds,
      (c) => db.from("order_items").select("order_id, product_name, variant, quantity, unit_price, royalty_amount").in("order_id", c)),
    rows<{ order_id: string; store_id: string | null; amount: number; method: string; reason: string; reference: string | null; created_at: string }>(
      db.from("order_refunds").select("order_id, store_id, amount, method, reason, reference, created_at").gte("created_at", start).lte("created_at", end).order("created_at").limit(MAX)),
    rows<{ store_id: string; amount: number; status: string; method: string; created_at: string }>(
      db.from("royalty_remittances").select("store_id, amount, status, method, created_at").gte("created_at", start).lte("created_at", end).order("created_at").limit(MAX)),
    rows<{ product_id: string; seller_id: string; rating: number; comment: string | null; created_at: string; hidden_at?: string | null }>(
      db.from("product_reviews").select("product_id, seller_id, rating, comment, created_at").gte("created_at", start).lte("created_at", end).order("created_at").limit(MAX)),
    inChunks<{ id: string; full_name: string | null }>([...new Set(orders.map((o) => o.buyer_id))], (c) => db.from("profiles").select("id, full_name").in("id", c)),
  ])

  const store = new Map(stores.map((s) => [s.id, s.org_name]))
  const product = new Map(products.map((p) => [p.id, p.name]))
  const buyer = new Map(people.map((p) => [p.id, p.full_name ?? ""]))
  const code = (id: string) => `#${id.slice(0, 8).toUpperCase()}`
  return {
    Stores: stores.map((s) => ({ Store: s.org_name, Campus: s.campus ?? "", Category: s.category ?? "", Rating: Number(s.rating ?? 0), Reviews: s.rating_count ?? 0, Joined: s.created_at.slice(0, 10) })),
    Products: products.map((p) => ({ Product: p.name, Store: store.get(p.seller_id) ?? "", Category: p.category, Price: Number(p.price), Stock: p.stock, Status: p.status, Type: p.badge, Added: p.created_at.slice(0, 10) })),
    Orders: orders.map((o) => ({ Order: code(o.id), Date: o.created_at.slice(0, 10), Store: store.get(o.seller_id) ?? "", Buyer: buyer.get(o.buyer_id) ?? "", Status: o.status,
      Total: Number(o.total), Paid: Number(o.amount_paid ?? 0), Refunded: Number(o.refunded_amount ?? 0), Payment: o.payment_method, "Picked up": o.picked_up_at?.slice(0, 10) ?? "" })),
    "Order items": items.map((i) => ({ Order: code(i.order_id), Product: i.product_name, Variant: i.variant ?? "", Qty: i.quantity, "Unit price": Number(i.unit_price), "Royalty per unit": Number(i.royalty_amount ?? 0) })),
    Refunds: refunds.map((r) => ({ Date: r.created_at.slice(0, 10), Order: code(r.order_id), Store: r.store_id ? store.get(r.store_id) ?? "" : "", Amount: Number(r.amount), Method: r.method, Reference: r.reference ?? "", Reason: r.reason })),
    Remittances: remittances.map((r) => ({ Date: r.created_at.slice(0, 10), Store: store.get(r.store_id) ?? "", Amount: Number(r.amount), Method: r.method, Status: r.status })),
    Reviews: reviews.map((r) => ({ Date: r.created_at.slice(0, 10), Store: store.get(r.seller_id) ?? "", Product: product.get(r.product_id) ?? "", Stars: r.rating, Comment: r.comment ?? "" })),
  }
}

export async function getBackup(...args: Parameters<typeof getBackupImpl>) {
  return await attempt(() => getBackupImpl(...args))
}
