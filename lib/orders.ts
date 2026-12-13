import { createClient } from "@/lib/supabase/server"

type Supabase = Awaited<ReturnType<typeof createClient>>

export type BuyerOrderItem = {
  id: string
  productId: string | null
  name: string
  image: string | null
  variant: string | null
  quantity: number
  unitPrice: number
  originalPrice: number
  preOrder: boolean
}

export type BuyerOrder = {
  id: string
  status: string
  createdAt: string
  total: number
  paymentMethod: string
  referenceNumber: string | null
  receiptUrl: string | null
  store: { id: string; name: string; logoUrl: string | null } | null
  pickupLocation: string | null
  pickupNotes: string | null
  storeHours: string | null
  /** Claim-by time for pre-orders; null when the order has no deadline. */
  pickupDeadline: string | null
  /** Pre-orders (scripts/29): the pick-up day the buyer chose, what's been paid, full / half online */
  isPreorder: boolean
  pickupDate: string | null
  amountPaid: number | null
  paymentPlan: string | null
  items: BuyerOrderItem[]
  history: { status: string; created_at: string }[]
}

type OrderRow = {
  id: string; status: string; created_at: string; total: number; payment_method: string
  reference_number?: string | null; receipt_url: string | null
  seller_id?: string | null; pickup_location?: string | null; pickup_notes?: string | null
  order_items: {
    id: string; product_id: string | null; seller_id: string; product_name: string; product_image_url: string | null
    variant: string | null; quantity: number; unit_price: number; original_price?: number | null
    products: { badge: string | null; price: number | null } | { badge: string | null; price: number | null }[] | null
  }[]
}

const numberOrNull = (value: number | null | undefined) => (value === null || value === undefined ? null : Number(value))
const ITEM_COLUMNS = "id, product_id, seller_id, product_name, product_image_url, variant, quantity, unit_price"
const BASE = `id, status, created_at, total, payment_method, reference_number, receipt_url`

function toOrderStore(storeId: string | null, store: { id: string; org_name: string; logo_url?: string | null; pickup_location?: string | null; pickup_notes?: string | null } | undefined) {
  return storeId ? { id: storeId, name: store?.org_name ?? "Campus Seller", logoUrl: store?.logo_url ?? null } : null
}

function orderStoreId(o: OrderRow) {
  const storeId = o.seller_id ?? o.order_items.at(0)?.seller_id ?? null
  return storeId
}

function orderPickupLocation(o: OrderRow, store: { id: string; org_name: string; logo_url?: string | null; pickup_location?: string | null; pickup_notes?: string | null } | undefined) {
  return o.pickup_location ?? store?.pickup_location ?? null
}

/** The signed-in buyer's orders (RLS limits rows to their own), newest first. */
/**
 * The signed-in buyer's own orders. `buyerId` is required: store staff can read their store's orders,
 * so without it a staff member's buyer pages would also list (and open) other buyers' orders.
 */
export async function getBuyerOrders(supabase: Supabase, opts: { buyerId: string; ids?: string[]; limit?: number }): Promise<BuyerOrder[]> {
  const run = (extended: boolean) => {
    let q = supabase
      .from("orders")
      .select(
        extended
          ? `${BASE}, seller_id, pickup_location, pickup_notes, order_items(${ITEM_COLUMNS}, original_price, products(badge, price))`
          : `${BASE}, order_items(${ITEM_COLUMNS}, products(badge, price))`,
      )
      .eq("buyer_id", opts.buyerId)
      .order("created_at", { ascending: false })
      .limit(opts.limit ?? 50)
    if (opts.ids?.length) q = q.in("id", opts.ids)
    return q
  }
  let { data, error } = await run(true)
  if (error) ({ data } = await run(false)) // before scripts/13_orders_pickup.sql
  const rows = (data ?? []) as unknown as OrderRow[]
  if (rows.length === 0) return []

  // Store (seller) of each order
  const storeIds = [...new Set(rows.map((o) => o.seller_id ?? o.order_items.at(0)?.seller_id).filter(Boolean))]
  let stores: unknown[] | null = []
  if (storeIds.length) {
    const full = await supabase.from("seller_profiles").select("id, org_name, logo_url, pickup_location, pickup_notes").in("id", storeIds)
    stores = full.error ? (await supabase.from("seller_profiles").select("id, org_name").in("id", storeIds)).data : full.data
  }
  const storeById = new Map(((stores ?? []) as { id: string; org_name: string; logo_url?: string | null; pickup_location?: string | null; pickup_notes?: string | null }[]).map((s) => [s.id, s]))

  // store_hours / pickup_deadline arrive with scripts/22_preorder_pickup.sql; errors just leave them empty.
  const { data: hourRows } = storeIds.length ? await supabase.from("seller_profiles").select("id, store_hours").in("id", storeIds) : { data: null }
  const hoursByStore = new Map(((hourRows ?? []) as { id: string; store_hours: string | null }[]).map((r) => [r.id, r.store_hours]))
  type Extra = { id: string; pickup_deadline: string | null; pickup_date?: string | null; is_preorder?: boolean; amount_paid?: number | null; payment_plan?: string | null }
  // Up to 500 orders: ask about them 100 at a time, so the request address never gets too long
  const idChunks = Array.from({ length: Math.ceil(rows.length / 100) }, (_, i) => rows.slice(i * 100, i * 100 + 100).map((o) => o.id))
  const extraFor = async (columns: string) => {
    const parts = await Promise.all(idChunks.map((ids) => supabase.from("orders").select(columns).in("id", ids) as unknown as Promise<{ data: Extra[] | null; error: unknown }>))
    const failed = parts.find((p) => p.error)
    return failed ? { data: null, error: failed.error } : { data: parts.flatMap((p) => p.data ?? []), error: null }
  }
  let { data: extraRows, error: extraError } = await extraFor("id, pickup_deadline, pickup_date, is_preorder, amount_paid, payment_plan")
  if (extraError) ({ data: extraRows } = await extraFor("id, pickup_deadline")) // before scripts/29
  const extraByOrder = new Map((extraRows ?? []).map((r) => [r.id, r]))

  const historyRows = (await Promise.all(idChunks.map((ids) => supabase
    .from("order_status_history")
    .select("order_id, status, created_at")
    .in("order_id", ids)
    .order("created_at")))).flatMap((r) => r.data ?? [])
  const historyByOrder = new Map<string, { status: string; created_at: string }[]>()
  for (const h of historyRows as { order_id: string; status: string; created_at: string }[]) {
    historyByOrder.set(h.order_id, [...(historyByOrder.get(h.order_id) ?? []), h])
  }

  return rows.map((o) => {
    const storeId = orderStoreId(o)
    const store = storeId ? storeById.get(storeId) : undefined
    return {
      id: o.id,
      status: o.status,
      createdAt: o.created_at,
      total: Number(o.total),
      paymentMethod: o.payment_method,
      referenceNumber: o.reference_number ?? null,
      receiptUrl: o.receipt_url,
      store: toOrderStore(storeId, store),
      // Snapshot taken at checkout; falls back to the store's current pickup location.
      pickupLocation: orderPickupLocation(o, store),
      pickupNotes: o.pickup_notes ?? store?.pickup_notes ?? null,
      storeHours: storeId ? hoursByStore.get(storeId) ?? null : null,
      pickupDeadline: extraByOrder.get(o.id)?.pickup_deadline ?? null,
      // Every ready order has a pick-up day since scripts/74: only older databases (no is_preorder) go by the day
      isPreorder: extraByOrder.get(o.id)?.is_preorder ?? !!extraByOrder.get(o.id)?.pickup_date,
      pickupDate: extraByOrder.get(o.id)?.pickup_date ?? null,
      amountPaid: numberOrNull(extraByOrder.get(o.id)?.amount_paid),
      paymentPlan: extraByOrder.get(o.id)?.payment_plan ?? null,
      items: o.order_items.map((i) => {
        const product = Array.isArray(i.products) ? i.products[0] : i.products
        return {
          id: i.id,
          productId: i.product_id,
          name: i.product_name,
          image: i.product_image_url,
          variant: i.variant,
          quantity: i.quantity,
          unitPrice: Number(i.unit_price),
          originalPrice: Number(i.original_price ?? Math.max(Number(i.unit_price), Number(product?.price ?? i.unit_price))),
          preOrder: product?.badge === "Pre-Order",
        }
      }),
      history: historyByOrder.get(o.id) ?? [],
    }
  })
}
