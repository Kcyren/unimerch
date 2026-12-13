"use server"

import { createClient as createServiceClient } from "@supabase/supabase-js"
import { attempt } from "@/lib/action-result"
import { assertDashboard } from "@/lib/dashboards"
import { notifyUserFromServer } from "@/lib/notify-server"
import type { ModuleKey } from "@/lib/modules"
import { noop } from "@/lib/noop"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Fn } from "@/lib/types"
import { isDay } from "@/lib/matches"

/**
 * Walk-in pick-ups (scripts/74): the store's list of orders to hand over, the QR lookup and
 * "Mark as claimed". Every action checks the caller's Orders permission for this store first;
 * buyer details are private, so after that check they are read with the service role.
 */

const STORE_MODULES: ModuleKey[] = ["seller", "cashier", "supply_office"]
const MIGRATION = "Pick-ups aren't set up yet — run scripts/74_pickup_qr.sql in Supabase."
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

export type PickupItem = { name: string; variant: string | null; quantity: number; imageUrl: string | null }
export type PickupRow = {
  orderId: string
  code: string
  /** The pick-up QR secret: lets the Pick-ups page match a scanned QR on the phone itself, with no wait */
  token: string | null
  status: string
  isPreorder: boolean
  pickupDate: string | null
  pickupDeadline: string | null
  createdAt: string
  readyAt: string | null
  pickedUpAt: string | null
  total: number
  balance: number
  paymentMethod: string
  buyerName: string | null
  idNumber: string | null
  department: string | null
  course: string | null
  contact: string | null
  verified: boolean
  items: PickupItem[]
  /** Pasalo (scripts/76): someone else picks up for the buyer */
  proxy: PickupProxy | null
  /** The pre-order delivery this order came in (scripts/77), e.g. "Polo shirt · S ×40, M ×40 · Nov 18" */
  batch: { id: string; label: string } | null
  /** The pick-up session booked (scripts/80): when and where this buyer comes */
  session: { id: string; day: string; starts: string; ends: string; location: string | null } | null
}
export type PickupProxy = { kind: "student" | "guest"; fullName: string; idNumber: string; relation: string | null; status: string }

export type PickupLookup =
  | { ok: true; row: PickupRow }
  | { ok: false; reason: "invalid" | "other_store" | "not_ready" | "claimed" | "cancelled"; message: string; row?: PickupRow }

function serviceClient() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Missing service role configuration.")
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

async function storeFor(module: ModuleKey) {
  if (!STORE_MODULES.includes(module)) throw new Error("Invalid dashboard")
  const ctx = await assertDashboard(module, "orders")
  if (!ctx.storeId) throw new Error("This dashboard has no store.")
  return { ...ctx, storeId: ctx.storeId }
}

type OrderRow = {
  id: string; status: string; buyer_id: string; seller_id: string | null; total: number; amount_paid: number | null
  payment_method: string; is_preorder: boolean | null; pickup_date: string | null; pickup_deadline: string | null
  created_at: string; updated_at: string | null; picked_up_at: string | null; pickup_scan_alerted_at?: string | null; pickup_token?: string | null
}
const ORDER_COLUMNS = "id, status, buyer_id, seller_id, total, amount_paid, payment_method, is_preorder, pickup_date, pickup_deadline, created_at, updated_at, picked_up_at, pickup_token"

/** What is still to pay at the counter. Older paid online orders may have no amount recorded. */
function balanceOf(o: OrderRow) {
  const paid = o.amount_paid ?? (o.payment_method === "cash" && !o.is_preorder ? 0 : ["paid", "ready_for_pickup", "completed"].includes(o.status) ? o.total : 0)
  return Math.max(0, Number(o.total) - Number(paid))
}

async function inBatches<T>(ids: string[], query: Fn<[batch: string[]], PromiseLike<{ data: unknown; error?: unknown }>>): Promise<T[]> {
  const batches: string[][] = []
  for (let i = 0; i < ids.length; i += 150) batches.push(ids.slice(i, i + 150))
  const results = await Promise.all(batches.map((b) => query(b)))
  return results.flatMap((r) => (r.data ?? []) as T[])
}

/** Orders → rows with the buyer's name, I.D. number and this store's items. */
async function toRows(service: ReturnType<typeof serviceClient>, orders: OrderRow[], storeId: string | null): Promise<PickupRow[]> {
  if (orders.length === 0) return []
  const ids = orders.map((o) => o.id)
  type Line = { order_id: string; seller_id: string | null; product_name: string; variant: string | null; quantity: number; product_image_url: string | null }
  type Person = { id: string; full_name: string | null; student_employee_id: string | null; department: string | null; course: string | null; contact: string | null; is_identity_verified: boolean | null }
  type Proxy = { order_id: string; kind: "student" | "guest"; full_name: string; id_number: string; relation: string | null; status: string }
  // All at once (one round trip of waiting, not four): items, buyers, pasalo (scripts/76), delivery batch (scripts/77)
  const [lines, people, proxies, batchRows] = await Promise.all([
    inBatches<Line>(ids, (b) => service.from("order_items")
      .select("order_id, seller_id, product_name, variant, quantity, product_image_url").in("order_id", b)),
    inBatches<Person>([...new Set(orders.map((o) => o.buyer_id))], (b) => service.from("profiles")
      .select("id, full_name, student_employee_id, department, course, contact, is_identity_verified").in("id", b)),
    inBatches<Proxy>(ids, (b) => service.from("pickup_proxies")
      .select("order_id, kind, full_name, id_number, relation, status").in("order_id", b).in("status", ["pending", "active", "locked", "used"])),
    inBatches<{ id: string; batch_id: string | null }>(ids, (b) => service.from("orders").select("id, batch_id").in("id", b)),
  ])
  const personById = new Map(people.map((p) => [p.id, p]))
  const batchIds = [...new Set(batchRows.map((r) => r.batch_id).filter((x): x is string => !!x))]
  const batches = batchIds.length ? await inBatches<{ id: string; product_name: string | null; arrived_label: string | null; created_at: string }>(batchIds, (b) =>
    service.from("preorder_batches").select("id, product_name, arrived_label, created_at").in("id", b)) : []
  const batchLabel = new Map(batches.map((b) => [b.id, [b.product_name, b.arrived_label, new Date(b.created_at).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric" })].filter(Boolean).join(" · ")]))
  const batchOf = new Map(batchRows.map((r) => [r.id, r.batch_id]))
  const batchFor = (orderId: string) => {
    const id = batchOf.get(orderId)
    const label = id ? batchLabel.get(id) : undefined
    return id && label !== undefined ? { id, label } : null
  }
  // Pick-up sessions (empty before scripts/80)
  type SessionRow = { id: string; day: string; starts: string; ends: string; location: string | null }
  const sessionRows = await inBatches<{ id: string; pickup_session_id: string | null }>(ids, (b) => service.from("orders").select("id, pickup_session_id").in("id", b))
  const sessionIds = [...new Set(sessionRows.map((r) => r.pickup_session_id).filter((x): x is string => !!x))]
  const sessionList = sessionIds.length ? await inBatches<SessionRow>(sessionIds, (b) => service.from("pickup_sessions").select("id, day, starts, ends, location").in("id", b)) : []
  const sessionById = new Map(sessionList.map((x) => [x.id, x]))
  const sessionOf = new Map(sessionRows.map((r) => [r.id, r.pickup_session_id ? sessionById.get(r.pickup_session_id) ?? null : null]))
  const proxyByOrder = new Map(proxies.map((p) => [p.order_id, { kind: p.kind, fullName: p.full_name, idNumber: p.id_number, relation: p.relation, status: p.status }]))

  return orders.map((o) => {
    const p = personById.get(o.buyer_id)
    return {
      orderId: o.id,
      code: o.id.slice(0, 8).toUpperCase(),
      // Only this store's own orders carry the code back to the page
      token: storeId && o.seller_id === storeId ? o.pickup_token ?? null : null,
      status: o.status,
      isPreorder: !!o.is_preorder,
      pickupDate: o.pickup_date,
      pickupDeadline: o.pickup_deadline,
      createdAt: o.created_at,
      readyAt: o.status === "ready_for_pickup" ? o.updated_at : null,
      pickedUpAt: o.picked_up_at,
      total: Number(o.total),
      balance: balanceOf(o),
      paymentMethod: o.payment_method,
      buyerName: p?.full_name ?? null,
      idNumber: p?.student_employee_id ?? null,
      department: p?.department ?? null,
      course: p?.course ?? null,
      contact: p?.contact ?? null,
      verified: !!p?.is_identity_verified,
      items: lines.filter((l) => l.order_id === o.id && (!storeId || l.seller_id === storeId))
        .map((l) => ({ name: l.product_name, variant: l.variant, quantity: l.quantity, imageUrl: l.product_image_url })),
      proxy: proxyByOrder.get(o.id) ?? null,
      session: sessionOf.get(o.id) ?? null,
      batch: batchFor(o.id),
    }
  })
}

/** Manila midnight today, as an ISO time (orders claimed since then are listed as done). */
function manilaTodayStart() {
  const ymd = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })
  return new Date(`${ymd}T00:00:00+08:00`).toISOString()
}

/**
 * Data Privacy Act: photos a buyer sent WITH an order (pre-order I.D., requested COR) and reschedule
 * proofs are deleted 30 days after the order closes — the files first, then their paths. The account's
 * verified I.D./COR and an I.D. the buyer saved in their account are kept (scripts/79 lists only the rest).
 */
async function forgetClosedOrderDocuments(service: ReturnType<typeof serviceClient>, storeId: string) {
  const { data, error } = await service.rpc("closed_order_documents", { p_store: storeId, p_days: 30, p_limit: 50 })
  if (error || !data?.length) return
  const docs = data as { kind: "order_id" | "order_cor" | "reschedule_proof"; row_id: string; path: string }[]
  const { error: rmError } = await service.storage.from("preorder-ids").remove(docs.map((d) => d.path))
  if (rmError) return // keep the paths so the next load tries again
  const ids = (kind: string) => docs.filter((d) => d.kind === kind).map((d) => d.row_id)
  await Promise.all([
    ids("order_id").length ? service.from("orders").update({ buyer_id_path: null }).in("id", ids("order_id")) : null,
    ids("order_cor").length ? service.from("orders").update({ buyer_cor_path: null }).in("id", ids("order_cor")) : null,
    ids("reschedule_proof").length ? service.from("pickup_reschedules").update({ proof_path: null }).in("id", ids("reschedule_proof")) : null,
  ])
}

/** Every order of this store waiting to be picked up, plus the ones handed over today. */
async function getPickupListImpl(module: ModuleKey): Promise<PickupRow[]> {
  const { supabase, storeId } = await storeFor(module)
  const service = serviceClient()
  // Housekeeping while the list loads (no scheduler needed; each is ignored before its script is run):
  // day-before reminders (scripts/79) and forgetting order I.D. photos of orders closed 30+ days ago
  await Promise.all([
    supabase.rpc("notify_pickup_reminders").then(noop, noop),
    forgetClosedOrderDocuments(service, storeId).catch(noop),
  ])
  const [ready, claimed] = await Promise.all([
    service.from("orders").select(ORDER_COLUMNS).eq("seller_id", storeId).eq("status", "ready_for_pickup")
      .order("pickup_date", { ascending: true, nullsFirst: false }).limit(3000),
    service.from("orders").select(ORDER_COLUMNS).eq("seller_id", storeId).eq("status", "completed")
      .gte("picked_up_at", manilaTodayStart()).limit(3000),
  ])
  if (ready.error) throw new Error(ready.error.message.includes("picked_up_at") ? MIGRATION : ready.error.message)
  return toRows(service, [...ready.data, ...(claimed.data ?? [])] as OrderRow[], storeId)
}

const REASONS = {
  not_ready: "This order isn't ready for pick up yet.",
  claimed: "This order was already picked up.",
  cancelled: "This order was cancelled or refunded.",
} as const

async function pickupProblem(order: OrderRow, storeId: string, service: SupabaseClient) {
  let reason: Exclude<PickupLookup, { ok: true }>["reason"] | null = null
  let message = ""
  if (order.seller_id !== storeId) {
    const { data: shop } = await service.from("seller_profiles").select("org_name").eq("id", order.seller_id ?? "").maybeSingle()
    reason = "other_store"
    message = `This order is from ${shop?.org_name ?? "another store"}, not yours. Don't hand anything over.`
  } else if (order.status === "completed") { reason = "claimed"; message = REASONS.claimed }
  else if (order.status === "cancelled" || order.status === "refunded") { reason = "cancelled"; message = REASONS.cancelled }
  else if (order.status !== "ready_for_pickup") { reason = "not_ready"; message = REASONS.not_ready }
  return { reason, message }
}

/**
 * A scanned QR (the link, or just the code) or a typed order number. A QR that doesn't match one
 * of this store's ready orders is turned down with the reason; the buyer is told (once an hour), so
 * a copied QR can't be used without them knowing.
 */
async function lookupPickupImpl(module: ModuleKey, input: string): Promise<PickupLookup> {
  const { storeId } = await storeFor(module)
  const service = serviceClient()
  const text = input.trim()
  const token = text.match(UUID)?.[0]?.toLowerCase()

  let order: OrderRow | null = null
  if (token) {
    const { data, error } = await service.from("orders").select(`${ORDER_COLUMNS}, pickup_scan_alerted_at`).eq("pickup_token", token).maybeSingle()
    if (error) throw new Error(error.message.includes("pickup_token") ? MIGRATION : error.message)
    order = data
  } else {
    // Typed order number (the first 8 characters): only this store's orders
    const code = text.replace(/^#/, "").toLowerCase()
    if (!/^[0-9a-f]{6,8}$/.test(code)) return { ok: false, reason: "invalid", message: "Type the 8-character order number, or scan the buyer's QR." }
    const { data } = await service.from("orders").select(ORDER_COLUMNS).eq("seller_id", storeId)
      .gte("id", `${code}${"0".repeat(8 - code.length)}-0000-0000-0000-000000000000`)
      .lte("id", `${code}${"f".repeat(8 - code.length)}-ffff-ffff-ffff-ffffffffffff`).limit(2)
    if ((data ?? []).length > 1) return { ok: false, reason: "invalid", message: "More than one order starts with that number. Type all 8 characters, or scan the QR." }
    order = (data ?? []).at(0) ?? null
    if (!order) return { ok: false, reason: "invalid", message: "No order of your store has that number." }
  }

  if (!order) return { ok: false, reason: "invalid", message: "Invalid QR. Ask the buyer to open the order in My Orders and show the QR there." }

  const [row] = await toRows(service, [order], order.seller_id === storeId ? storeId : null)
  let { reason, message } = await pickupProblem(order, storeId, service)

  if (!reason) return { ok: true, row }

  // Tell the buyer (QR scans only, at most once an hour per order)
  const last = order.pickup_scan_alerted_at ? new Date(order.pickup_scan_alerted_at).getTime() : 0
  if (token && Date.now() - last > 60 * 60 * 1000) {
    await service.from("orders").update({ pickup_scan_alerted_at: new Date().toISOString() }).eq("id", order.id)
    const why = reason === "other_store" ? "it was shown at a different store" : message.replace(/^This order /, "the order ").replace(/\.$/, "")
    await notifyUserFromServer(order.buyer_id, "Your pick-up QR was turned down",
      `Your QR for order #${row.code} was scanned, but ${why}. If this wasn't you, open the order and tap "Make new QR".`,
      `/marketplace/orders/${order.id}`, { email: false })
  }
  // The other store sees only why, never the buyer's details
  return { ok: false, reason, message, row: reason === "other_store" ? undefined : row }
}

/** Hand the order over. A balance still due is collected at the counter first (collected = true). */
async function markPickedUpImpl(module: ModuleKey, orderId: string, collected: boolean): Promise<void> {
  const { supabase, storeId } = await storeFor(module)
  const { data: o, error } = await supabase.from("orders").select("id, status, seller_id, total, amount_paid, payment_method, is_preorder").eq("id", orderId).maybeSingle()
  if (error || !o || o.seller_id !== storeId) throw new Error("Order not found")
  if (o.status !== "ready_for_pickup") throw new Error(o.status === "completed" ? "This order was already picked up." : "This order isn't ready for pick up.")
  const balance = balanceOf({ ...(o as unknown as OrderRow), status: o.status })
  if (balance > 0 && !collected) throw new Error(`Collect the ₱${balance.toFixed(2)} balance first.`)
  const update: Record<string, unknown> = { status: "completed" }
  if (balance > 0) update.amount_paid = o.total
  // Under the store's own permissions: the database checks it, takes pre-order stock and records who handed it over
  const { data: changed, error: err } = await supabase.from("orders").update(update).eq("id", orderId).eq("status", "ready_for_pickup").select("id")
  if (err) throw new Error(err.message)
  if (!changed.length) throw new Error("The order changed in the meantime. Refresh and try again.")
}

// ── "Can't come?" requests (scripts/75) ──────────────────────────────────────
export type RescheduleRequest = {
  id: string
  orderId: string
  code: string
  buyerName: string | null
  idNumber: string | null
  requestedDate: string
  /** The session asked for (scripts/80), e.g. "1:00 PM – 4:00 PM · Supply Office lobby" */
  requestedSession: string | null
  previousDate: string | null
  reason: string
  proofUrl: string | null
  orderStatus: string
  createdAt: string
}

/** Waiting requests for this store's orders, oldest first. Empty before scripts/75 is run. */
async function getRescheduleRequestsImpl(module: ModuleKey): Promise<RescheduleRequest[]> {
  const { storeId } = await storeFor(module)
  const service = serviceClient()
  type Req = { id: string; order_id: string; requested_date: string; previous_date: string | null; reason: string; proof_path: string | null; created_at: string; orders: { buyer_id: string; status: string; seller_id: string } | null }
  const { data, error } = await service.from("pickup_reschedules")
    .select("id, order_id, requested_date, previous_date, reason, proof_path, created_at, orders!inner(buyer_id, status, seller_id)")
    .eq("status", "pending").eq("orders.seller_id", storeId).order("created_at").limit(500)
  if (error) return []
  const reqs = data as unknown as Req[]
  const people = await inBatches<{ id: string; full_name: string | null; student_employee_id: string | null }>(
    [...new Set(reqs.map((r) => r.orders?.buyer_id).filter((x): x is string => !!x))],
    (b) => service.from("profiles").select("id, full_name, student_employee_id").in("id", b))
  const byId = new Map(people.map((p) => [p.id, p]))
  // Sessions asked for (empty before scripts/80)
  const asked = await inBatches<{ id: string; requested_session: string | null }>(reqs.map((r) => r.id), (b) => service.from("pickup_reschedules").select("id, requested_session").in("id", b))
  const askedIds = [...new Set(asked.map((a) => a.requested_session).filter((x): x is string => !!x))]
  const askedSessions = askedIds.length ? await inBatches<{ id: string; starts: string; ends: string; location: string | null }>(askedIds, (b) => service.from("pickup_sessions").select("id, starts, ends, location").in("id", b)) : []
  const hm = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}` }
  const sessionText = new Map(askedSessions.map((x) => [x.id, `${hm(x.starts)} – ${hm(x.ends)}${x.location ? ` · ${x.location}` : ""}`]))
  const askedFor = new Map(asked.map((a) => [a.id, a.requested_session ? sessionText.get(a.requested_session) ?? null : null]))
  return Promise.all(reqs.map(async (r) => {
    const p = byId.get(r.orders?.buyer_id ?? "")
    const proofUrl = r.proof_path ? (await service.storage.from("preorder-ids").createSignedUrl(r.proof_path, 60 * 10)).data?.signedUrl ?? null : null
    return {
      id: r.id, orderId: r.order_id, code: r.order_id.slice(0, 8).toUpperCase(),
      buyerName: p?.full_name ?? null, idNumber: p?.student_employee_id ?? null,
      requestedDate: r.requested_date, requestedSession: askedFor.get(r.id) ?? null, previousDate: r.previous_date, reason: r.reason, proofUrl,
      orderStatus: r.orders?.status ?? "", createdAt: r.created_at,
    }
  }))
}

async function decideRescheduleImpl(module: ModuleKey, id: string, approve: boolean, note: string): Promise<void> {
  const { supabase } = await storeFor(module)
  // The database checks this store's Orders access again
  const { error } = await supabase.rpc("decide_reschedule", { p_id: id, p_approve: approve, p_note: note.trim() || null })
  if (error) throw new Error(error.message)
}

export async function getRescheduleRequests(module: ModuleKey) {
  return await attempt(() => getRescheduleRequestsImpl(module))
}
export async function decideReschedule(module: ModuleKey, id: string, approve: boolean, note = "") {
  return await attempt(() => decideRescheduleImpl(module, id, approve, note))
}

// ── Pasalo at the counter (scripts/76) ───────────────────────────────────────
export type ProxyClaim = { ok: true } | { ok: false; message: string }

/** Checks the pasalo PIN and hands the order over in one step (5 wrong PINs lock it and tell the buyer). */
async function claimByProxyImpl(module: ModuleKey, orderId: string, pin: string, collected: boolean): Promise<ProxyClaim> {
  const { supabase } = await storeFor(module)
  if (!/^\d{6}$/.test(pin.trim())) return { ok: false, message: "The PIN has 6 digits." }
  const { data, error } = await supabase.rpc("claim_by_proxy", { p_order: orderId, p_pin: pin.trim(), p_collected: collected })
  if (error) throw new Error(error.message)
  const res = String(data)
  if (res === "ok") return { ok: true }
  if (res.startsWith("wrong_pin")) return { ok: false, message: `Wrong PIN. ${res.split(":")[1] ?? "A few"} tries left before it locks.` }
  if (res === "locked") return { ok: false, message: "Locked after 5 wrong PINs. The buyer was told; they must name the person again." }
  if (res === "not_ready") return { ok: false, message: "This order isn't ready for pick up." }
  return { ok: false, message: "This pasalo isn't active (not accepted yet, or cancelled by the buyer)." }
}

export async function claimByProxy(module: ModuleKey, orderId: string, pin: string, collected = false) {
  return await attempt(() => claimByProxyImpl(module, orderId, pin, collected))
}

// ── Pick-up report (scripts/79) ──────────────────────────────────────────────
export type PickupReport = {
  scheduled: number; on_time: number; late: number; missed: number; waiting: number
  cancelled: number; pasalo: number; rescheduled: number; requests: number
}

/** Orders by pick-up day in a period: picked up on time / late, missed, still waiting, rescheduled, pasalo. */
async function getPickupReportImpl(module: ModuleKey, from: string, to: string): Promise<PickupReport> {
  const { supabase, storeId } = await storeFor(module)
  if (!isDay(from) || !isDay(to) || from > to) throw new Error("Choose a valid period.")
  const { data, error } = await supabase.rpc("pickup_report", { p_store: storeId, p_from: from, p_to: to })
  if (error) throw new Error(/pickup_report/.test(error.message) ? "Run scripts/79_pickup_tools.sql in Supabase to turn on the report." : error.message)
  return data as PickupReport
}

export async function getPickupReport(module: ModuleKey, from: string, to: string) {
  return await attempt(() => getPickupReportImpl(module, from, to))
}

export async function getPickupList(module: ModuleKey) {
  return await attempt(() => getPickupListImpl(module))
}
export async function lookupPickup(module: ModuleKey, input: string) {
  return await attempt(() => lookupPickupImpl(module, input))
}
export async function markPickedUp(module: ModuleKey, orderId: string, collected = false) {
  return await attempt(() => markPickedUpImpl(module, orderId, collected))
}
