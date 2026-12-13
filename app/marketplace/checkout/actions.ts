"use server"

import { attempt } from "@/lib/action-result"

import { createClient } from "@/lib/supabase/server"
import { validateFullName } from "@/lib/profile-rules"
import { PAYMENT_METHOD_MODE, parsePaymentModes } from "@/lib/product-pricing"
import { loadVariants, type Variant } from "@/lib/variants"
import { canShopAsMember } from "@/lib/member-shopping"
import { getBuyerAccess } from "@/lib/member-shopping-server"
import { loadRunningSales, saleUnitsUsed } from "@/lib/sales-data"
import { saleBlock, salePieces, salePrice, type SaleBuyer } from "@/lib/sales"
import { omit } from "@/lib/omit"
import { lookUp } from "@/lib/look-up"
import { must } from "@/lib/must"
import type { SupabaseClient, User } from "@supabase/supabase-js"
import type { Optional, With } from "@/lib/types"
import { matches } from "@/lib/matches"

type OrderItem = {
  id: string
  sellerId?: string
  name: string
  seller: string
  price: number
  image: string
  quantity: number
  variant?: string
  /** The exact variant chosen (scripts/28) */
  variantId?: string
}

/** What checkout sends when the buyer places the order */
type OrderArgs = {
  items: OrderItem[]
  paymentMethod: string
  receiptUrl?: string
  total: number
  /** Pre-orders: the buyer's uploaded I.D. (preorder-ids bucket) and, paying online, full or half now */
  idPath?: string
  paymentPlan?: "full" | "half"
  /** GCash (scripts/96): what the receipt screenshot says, read on the buyer's phone, and the account
   *  the buyer was shown. These are only claims: the store's GCash history decides, and the database
   *  works out by itself whether they fit what is due. */
  receipt?: ReceiptClaim
}

type ReceiptClaim = {
  accountId?: string | null; ref?: string | null; amount?: number | null; paidAt?: string | null; toNumber?: string | null; toName?: string | null
  /** Paid from a bank / e-wallet / remittance into GCash (scripts/101) */
  bank?: string | null; fromLast4?: string | null
  /** No screenshot: the buyer typed the Reference No. and amount (the store confirms it by hand) */
  typed?: boolean
}

type ProductRow = {
  id: string; seller_id: string; name: string; price: number; royalty_amount: number | null; royalty_percentage?: number | null
  is_royalty_product: boolean; image_url: string | null; stock: number; badge: string
  variations?: unknown; payment_modes?: unknown; sell_until: string | null
}
type StoreRow = { id: string; pickup_location: string | null; pickup_notes: string | null; claim_window_days?: number | null }
type Buyer = With<SaleBuyer, { is_identity_verified: boolean | null }>
type PreOrder = { idPath: string | null; plan: "full" | "half" | null }
type ResolvedItem = { item: OrderItem; product: ProductRow; variant: Optional<Variant> }
type OrderLine = ReturnType<typeof orderLine>
type ItemsByStore = Map<string, OrderLine[]>

/** Buyers need a real, complete profile and an account in good standing to order. */
async function loadBuyer(supabase: SupabaseClient, user: User): Promise<Buyer> {
  const [{ data: buyer }, { data: memberRows }, buyerAccess] = await Promise.all([
    supabase.from("profiles").select("full_name, contact, account_status, is_identity_verified, affiliation, campus, department").eq("id", user.id).maybeSingle(),
    supabase.from("dashboard_members").select("dashboards(module)").eq("user_id", user.id),
    getBuyerAccess(supabase, user.id),
  ])
  // Plain accounts buy. People on a dashboard buy only when their "Buyer account" setting is Yes
  // (scripts/72); store logins never do.
  const memberModules = ((memberRows ?? []) as { dashboards: { module: string } | { module: string }[] | null }[])
    .flatMap((r) => (Array.isArray(r.dashboards) ? r.dashboards : r.dashboards ? [r.dashboards] : []).map((d) => d.module))
  if (!canShopAsMember(buyer, memberModules, user, buyerAccess)) {
    throw new Error("This account is for work only and can't place orders. Ask the Verification Admin for a buyer account from My Account, or sign in with your own account.")
  }
  if (buyer?.account_status === "suspended" || buyer?.account_status === "banned") {
    throw new Error("Your account is restricted and can't place orders. Contact the Verification Admin.")
  }
  const nameError = validateFullName(buyer?.full_name)
  if (nameError) throw new Error(`Update your profile first: ${nameError}`)
  if (!buyer?.contact) throw new Error("Add your contact number in your profile before ordering.")
  return buyer
}

/** The products being bought, all still for sale and all from one shop */
async function loadProducts(supabase: SupabaseClient, productIds: string[]): Promise<ProductRow[]> {
  const load = async (columns: string) =>
    (await supabase.from("products").select(columns).in("id", productIds).eq("status", "approved")) as unknown as { data: ProductRow[] | null; error: { message: string } | null }
  const baseColumns = "id, seller_id, name, price, royalty_amount, royalty_percentage, is_royalty_product, image_url, stock, badge, variations, sell_until"
  // payment_modes arrives with scripts/27
  let { data: products, error } = await load(`${baseColumns}, payment_modes`)
  if (error?.message.includes("payment_modes")) ({ data: products, error } = await load(baseColumns))

  if (error) throw new Error(`Could not check product availability: ${error.message}`)
  if (products?.length !== new Set(productIds).size) throw new Error("One or more products are no longer available.")
  const unavailable = products.find((p) => p.badge === "Interest Check" || p.badge === "Sold Out" || (p.sell_until && new Date(p.sell_until).getTime() <= Date.now()))
  if (unavailable) throw new Error(`${unavailable.name} is no longer available for purchase.`)

  // One shop per checkout: the buyer pays one seller one amount (cart and checkout enforce this too).
  if (new Set(products.map((product) => product.seller_id)).size > 1) {
    throw new Error("Check out one shop at a time. Each shop is paid separately.")
  }
  return products
}

/** An unpaid penalty with a shop (unclaimed pre-order) blocks ordering from that shop — scripts/29 */
async function checkPenalties(supabase: SupabaseClient, userId: string, shopIds: string[]) {
  const { data: penalties, error } = await supabase.from("buyer_penalties").select("store_id, amount")
    .eq("buyer_id", userId).in("status", ["unpaid", "pending_review"]).in("store_id", shopIds)
  if (error || penalties.length === 0) return
  const owed = penalties.reduce((n, p) => n + Number(p.amount), 0)
  throw new Error(`You have an unpaid ₱${owed.toLocaleString()} penalty with this shop. Pay it from your account page to order again.`)
}

/** Paid at a store and couldn't save the screenshot: the Reference No. and the amount typed in */
function isTypedReceipt(receipt: ReceiptClaim | undefined) {
  return !!receipt?.typed && /^\d{6,20}$/.test(receipt.ref ?? "") && typeof receipt.amount === "number" && receipt.amount > 0
}

/** Each product allows walk-in payment, online payment or both; the chosen method must suit every item. */
function checkPayment(args: OrderArgs, products: ProductRow[]) {
  const mode = lookUp(PAYMENT_METHOD_MODE, args.paymentMethod)
  if (!mode) throw new Error("Choose a payment method.")
  if (args.paymentMethod === "gcash" && !args.receiptUrl?.trim() && !isTypedReceipt(args.receipt)) throw new Error("Upload your payment receipt, or type its Reference No. and amount, before placing the order.")
  const notAllowed = products.find((product) => !parsePaymentModes(product.payment_modes).includes(mode))
  if (notAllowed) {
    throw new Error(`${notAllowed.name} can only be paid ${mode === "online" ? "at the store (walk-in)" : "online"}.`)
  }
  return mode
}

/** How much of a pre-order the shop asks for now (scripts/33): 50, 100, or 0 = the buyer chooses */
async function loadDownpayment(supabase: SupabaseClient, shopId: string) {
  const { data, error } = await supabase.from("seller_profiles").select("preorder_downpayment").eq("id", shopId).maybeSingle()
  // Shops without the setting take full payment
  if (error?.message.includes("preorder_downpayment")) return 100
  if (error) throw new Error(`Could not check the shop's payment settings: ${error.message}`)
  if (!data) throw new Error("Could not find the shop's payment settings.")
  return Number(data.preorder_downpayment ?? 100)
}

function paymentPlan(downpayment: number, chosen: OrderArgs["paymentPlan"]): "full" | "half" {
  if (downpayment === 50) return "half"
  if (downpayment !== 0) return "full"
  if (chosen !== "half" && chosen !== "full") throw new Error("Choose whether to pay half or the full amount.")
  return chosen
}

/**
 * Pre-orders (scripts/29): checked out on their own, with the buyer's I.D. for the shop to check.
 * Paid online in full or half (paid pre-orders are served first), or walk-in at the counter.
 * The pick-up day is chosen later, once the shop marks the pre-order ready.
 */
async function checkPreOrder(supabase: SupabaseClient, { args, products, buyer, userId, online }: {
  args: OrderArgs; products: ProductRow[]; buyer: Buyer; userId: string; online: boolean
}): Promise<PreOrder | null> {
  if (!products.some((product) => product.badge === "Pre-Order")) return null
  if (products.some((product) => product.badge !== "Pre-Order")) throw new Error("Check out pre-order items on their own.")
  const shopId = must(products[0]).seller_id
  // Verified buyers don't upload again: the shop sees the I.D. the Verification Admin approved
  const rawIdPath = (args.idPath ?? "").trim()
  const idPath = buyer.is_identity_verified && !rawIdPath ? null : rawIdPath
  if (idPath !== null && !idPath.startsWith(`${shopId}/${userId}/`)) throw new Error("Upload a photo of your I.D. so the shop can check it.")
  const downpayment = await loadDownpayment(supabase, shopId)
  return { idPath, plan: online ? paymentPlan(downpayment, args.paymentPlan) : null }
}

/** The exact size of a product the buyer chose, or undefined for a product without sizes */
function chooseVariant(item: OrderItem, product: ProductRow, variants: Variant[]): Optional<Variant> {
  if (variants.length) {
    // Older carts may only carry the size name
    const variant = variants.find((v) => v.id === item.variantId) ?? variants.find((v) => !item.variantId && v.name === item.variant)
    if (!variant) throw new Error(`Choose a size for ${product.name}. The size you picked may no longer be available.`)
    return variant
  }
  const legacySizes = Array.isArray(product.variations) ? (product.variations as string[]) : []
  if (legacySizes.length && (!item.variant || !legacySizes.includes(item.variant))) throw new Error(`Choose a size for ${product.name}.`)
  return undefined
}

/** Each cart line with its product and chosen size, and how many pieces of each are wanted in all */
async function resolveItems(supabase: SupabaseClient, items: OrderItem[], products: ProductRow[]) {
  const productById = new Map(products.map((product) => [product.id, product]))
  // Each size is its own variant with its own price and stock (scripts/28; null before that script)
  const variantsByProduct = await loadVariants(supabase, items.map((item) => item.id))
  if (!variantsByProduct) throw new Error("Could not check product options and stock. Please try again or contact the administrator.")
  // Stock is checked per variant (or per product when it has none): add up repeated lines first
  const wanted = new Map<string, number>()
  const resolved = items.map((item): ResolvedItem => {
    const product = productById.get(item.id)
    if (!product) throw new Error("An item in your cart is no longer available.")
    if (!Number.isInteger(item.quantity) || item.quantity < 1) throw new Error(`Choose a quantity for ${product.name}.`)
    const variant = chooseVariant(item, product, variantsByProduct.get(product.id) ?? [])
    const key = variant?.id ?? product.id
    wanted.set(key, (wanted.get(key) ?? 0) + item.quantity)
    return { item, product, variant }
  })
  return { resolved, wanted }
}

/** For official-logo products a royalty (like a tax) is taken from the seller's earnings and goes to
 *  BAO — recorded per unit, from the price paid. */
function royaltyFor(product: ProductRow, paid: number) {
  if (!product.is_royalty_product) return 0
  if (product.royalty_percentage == null) return Number(product.royalty_amount ?? 0)
  return Math.round(paid * (Number(product.royalty_percentage) / 100) * 100) / 100
}

function orderLine({ item, product, variant }: ResolvedItem, quantity: number, paid: number, saleId?: string) {
  return {
    product_id: product.id,
    seller_id: product.seller_id,
    quantity,
    unit_price: paid,
    original_price: variant ? variant.price : Number(product.price),
    royalty_amount: royaltyFor(product, paid),
    variant: variant?.name ?? item.variant ?? null,
    ...(variant ? { variant_id: variant.id } : {}),
    ...(saleId ? { sale_id: saleId } : {}),
    product_name: product.name,
    product_image_url: product.image_url,
    pre_order: product.badge === "Pre-Order",
  }
}

function checkStock({ product, variant }: ResolvedItem, wanted: Map<string, number>) {
  const available = variant ? variant.stock : product.stock
  if (product.badge !== "Pre-Order" && available < (wanted.get(variant?.id ?? product.id) ?? 0)) {
    throw new Error(`${product.name}${variant ? ` (${variant.name})` : ""} does not have enough stock.`)
  }
}

/** Store sales (scripts/53): the server decides who gets the sale price and for how many pieces.
 *  Pieces over a per-buyer or total limit become a second line at the normal price. */
async function priceItems(supabase: SupabaseClient, { resolved, wanted }: Awaited<ReturnType<typeof resolveItems>>, buyer: Buyer): Promise<OrderLine[]> {
  const sales = await loadRunningSales(supabase, resolved.map((r) => r.product.id))
  const saleUsed = new Map<string, { total: number; mine: number }>()
  for (const sale of new Set(sales.values())) {
    if (sale.max_per_buyer != null || sale.max_units != null) saleUsed.set(sale.id, await saleUnitsUsed(supabase, sale.id))
  }
  return resolved.flatMap((entry) => {
    checkStock(entry, wanted)
    const { item, product, variant } = entry
    // The buyer pays the price of the exact variant chosen
    const price = variant ? variant.price : Number(product.price)
    const sale = sales.get(product.id)
    if (!sale || saleBlock(sale, buyer) || sale.store_id !== product.seller_id) return [orderLine(entry, item.quantity, price)]
    const used = saleUsed.get(sale.id) ?? { total: 0, mine: 0 }
    const onSale = salePieces(sale, item.quantity, used)
    // Count these pieces before the next line of the same sale is priced
    saleUsed.set(sale.id, { total: used.total + onSale, mine: used.mine + onSale })
    return [
      ...(onSale > 0 ? [orderLine(entry, onSale, salePrice(price, sale.percent_off), sale.id)] : []),
      ...(item.quantity - onSale > 0 ? [orderLine(entry, item.quantity - onSale, price)] : []),
    ]
  })
}

async function loadStores(supabase: SupabaseClient, storeIds: string[]) {
  const load = async (columns: string) =>
    (await supabase.from("seller_profiles").select(columns).in("id", storeIds)) as unknown as { data: StoreRow[] | null; error: unknown }
  // claim_window_days arrives with scripts/22_preorder_pickup.sql
  let { data: stores, error } = await load("id, pickup_location, pickup_notes, claim_window_days")
  if (error) ({ data: stores, error } = await load("id, pickup_location, pickup_notes"))
  return new Map((stores ?? []).map((st) => [st.id, st]))
}

/** One GCash payment pays one order: a Reference No. already used for another order at this store
 *  (typed, or read from the screenshot) is refused before anything is saved */
async function checkReferenceUnused(receipt: ReceiptClaim, storeIds: string[]) {
  const refDigits = typeof receipt.ref === "string" ? receipt.ref.replace(/\D/g, "") : ""
  if (!/^\d{6,20}$/.test(refDigits) || !process.env.SUPABASE_SERVICE_ROLE_KEY) return
  const { createClient: createServiceClient } = await import("@supabase/supabase-js")
  const service = createServiceClient(process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { autoRefreshToken: false, persistSession: false } })
  for (const storeId of storeIds) {
    const { data: usedBy } = await service.rpc("gcash_ref_used_by", { p_store: storeId, p_ref: refDigits })
    if (usedBy) throw new Error(`This GCash payment (Reference No. ${refDigits}) was already used for order #${usedBy}. One payment pays one order: send a new payment for this order.`)
  }
}

/** A text the phone sent, kept only when it looks the way it should */
const textLike = (value: unknown, pattern: RegExp) => (typeof value === "string" && matches(value, pattern) ? value : null)

/** GCash receipt fields (scripts/96), cleaned up; place_orders writes only columns that exist */
function receiptColumns(r: ReceiptClaim) {
  const paidAt = textLike(r.paidAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  const bank = typeof r.bank === "string" ? r.bank.trim().slice(0, 60) : ""
  return {
    gcash_account_id: textLike(r.accountId, /^[0-9a-f-]{36}$/i),
    receipt_ref: textLike(r.ref, /^\d{6,20}$/),
    receipt_amount: typeof r.amount === "number" && Number.isFinite(r.amount) && r.amount > 0 ? Math.round(r.amount * 100) / 100 : null,
    receipt_paid_at: paidAt ? `${paidAt}:00+08:00` : null,
    receipt_to_number: textLike(r.toNumber, /^09\d{9}$/),
    receipt_to_name: typeof r.toName === "string" ? r.toName.slice(0, 80) : null,
    // Paid from a bank / e-wallet (scripts/101; place_orders leaves out columns the database doesn't have yet)
    receipt_bank: bank || null,
    receipt_from_last4: textLike(r.fromLast4, /^[0-9]{3,6}$/),
  }
}

const totalOf = (items: OrderLine[]) => items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0)

const preOrderColumns = (preOrder: PreOrder) =>
  ({ is_preorder: true, payment_plan: preOrder.plan, buyer_id_path: preOrder.idPath, id_status: preOrder.idPath ? "pending" : "approved" })

function orderInsertError(error: { message: string } | null, isPreOrder: boolean) {
  if (isPreOrder && error?.message.includes("column")) {
    return new Error("Pre-orders need scripts/29_preorder_id_penalties.sql. Ask the admin to run it in Supabase.")
  }
  const msg = error?.message ?? "Failed to create order"
  return new Error(msg.includes("schema cache") || msg.includes("does not exist")
    ? "Database not set up yet. Run scripts/1_tables.sql in Supabase SQL Editor first."
    : msg)
}

/** Saves one store's order, then its items; an order whose items can't be saved is removed again */
async function saveStoreOrder(supabase: SupabaseClient, { args, userId, storeId, items, store, preOrder }: {
  args: OrderArgs; userId: string; storeId: string; items: OrderLine[]; store: StoreRow | undefined; preOrder: PreOrder | null
}) {
  const base = { buyer_id: userId, status: "pending", total: totalOf(items), payment_method: args.paymentMethod, receipt_url: args.receiptUrl ?? null }
  const pickup = { seller_id: storeId, pickup_location: store?.pickup_location ?? null, pickup_notes: store?.pickup_notes ?? null }
  // Pre-order: the shop checks the I.D. first; no pick-up deadline until it's ready
  const attempts = preOrder
    ? [{ ...base, ...pickup, ...preOrderColumns(preOrder) }]
    // Older databases lack scripts/13 (pickup columns): retry with fewer columns.
    : [{ ...base, ...pickup }, base]
  let order: { id: string } | null = null
  let orderError: { message: string } | null = null
  for (const row of attempts) {
    ({ data: order, error: orderError } = await supabase.from("orders").insert(row).select("id").single())
    if (!orderError?.message.includes("column")) break
  }
  if (!!orderError || !order) throw orderInsertError(orderError, !!preOrder)
  const orderId = order.id

  let rows: Record<string, unknown>[] = items.map((item) => ({ ...omit(item, "pre_order"), order_id: orderId }))
  let { error: itemsError } = await supabase.from("order_items").insert(rows)
  if (itemsError && /original_price|royalty_amount/.test(itemsError.message)) {
    // Older database without these columns (scripts 13 / 15 not run yet)
    rows = rows.map((item) => omit(item, "original_price", "royalty_amount"))
    ;({ error: itemsError } = await supabase.from("order_items").insert(rows))
  }
  if (itemsError) {
    const { error: cleanupError } = await supabase.rpc("discard_empty_pending_order", { p_order: orderId })
    if (cleanupError) throw new Error(`${itemsError.message} The incomplete order could not be removed: ${cleanupError.message}`)
    throw new Error(itemsError.message)
  }
  return orderId
}

/** One step (scripts/86): every store's order and all its items are saved together, or nothing is */
async function placeOrders(supabase: SupabaseClient, { args, userId, byStore, storeById, preOrder }: {
  args: OrderArgs; userId: string; byStore: ItemsByStore; storeById: Map<string, StoreRow>; preOrder: PreOrder | null
}): Promise<string[]> {
  const receiptFields = args.paymentMethod === "gcash" && args.receipt ? receiptColumns(args.receipt) : {}
  const { data: placed, error } = await supabase.rpc("place_orders", {
    p_orders: [...byStore].map(([storeId, items]) => ({
      order: {
        buyer_id: userId, status: "pending", seller_id: storeId, total: totalOf(items),
        payment_method: args.paymentMethod, receipt_url: args.receiptUrl ?? null,
        pickup_location: storeById.get(storeId)?.pickup_location ?? null, pickup_notes: storeById.get(storeId)?.pickup_notes ?? null,
        ...receiptFields,
        ...(preOrder ? preOrderColumns(preOrder) : {}),
      },
      items: items.map((item) => omit(item, "pre_order")),
    })),
  })
  if (!error) return (placed ?? []) as string[]
  // Before scripts/86 the function doesn't exist yet: save step by step as before
  if (error.code !== "PGRST202" && !error.message.includes("place_orders")) throw new Error(error.message)
  const orderIds: string[] = []
  for (const [storeId, items] of byStore) {
    orderIds.push(await saveStoreOrder(supabase, { args, userId, storeId, items, store: storeById.get(storeId), preOrder }))
  }
  return orderIds
}

async function submitOrderImpl(args: OrderArgs) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  // A dropped connection to the sign-in service isn't "signed out": the buyer just tries again
  if (!user && authError?.name === "AuthRetryableFetchError") throw new Error("Couldn't reach the server just now, so the order wasn't placed. Check your connection and try again.")
  if (!user) throw new Error("Not authenticated")
  if (args.items.length === 0) throw new Error("Cart is empty")

  const buyer = await loadBuyer(supabase, user)
  const products = await loadProducts(supabase, args.items.map((item) => item.id))
  await checkPenalties(supabase, user.id, [...new Set(products.map((product) => product.seller_id))])
  const mode = checkPayment(args, products)
  const preOrder = await checkPreOrder(supabase, { args, products, buyer, userId: user.id, online: mode === "online" })
  const lines = await priceItems(supabase, await resolveItems(supabase, args.items, products), buyer)

  // One order per store: each store confirms, prepares and hands over its own items.
  const byStore: ItemsByStore = new Map()
  for (const line of lines) byStore.set(line.seller_id, [...(byStore.get(line.seller_id) ?? []), line])

  const storeById = await loadStores(supabase, [...byStore.keys()])
  if (args.paymentMethod === "gcash" && args.receipt) await checkReferenceUnused(args.receipt, [...byStore.keys()])
  return { orderIds: await placeOrders(supabase, { args, userId: user.id, byStore, storeById, preOrder }) }
}

// ── Exported actions: return ActionResult (lib/action-result.ts) instead of throwing ──
export async function submitOrder(...args: Parameters<typeof submitOrderImpl>) {
  return await attempt(() => submitOrderImpl(...args))
}
