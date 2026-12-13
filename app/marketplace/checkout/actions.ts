"use server"

import { attempt } from "@/lib/action-result"

import { createClient } from "@/lib/supabase/server"
import { validateFullName } from "@/lib/profile-rules"
import { PAYMENT_METHOD_MODE, parsePaymentModes } from "@/lib/product-pricing"
import { loadVariants } from "@/lib/variants"
import { canShopAsMember } from "@/lib/member-shopping"
import { getBuyerAccess } from "@/lib/member-shopping-server"
import { loadRunningSales, saleUnitsUsed } from "@/lib/sales-data"
import { saleBlock, salePieces, salePrice } from "@/lib/sales"
import { omit } from "@/lib/omit"
import { lookUp } from "@/lib/look-up"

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

async function submitOrderImpl(args: {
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
  receipt?: { accountId?: string | null; ref?: string | null; amount?: number | null; paidAt?: string | null; toNumber?: string | null; toName?: string | null
    /** Paid from a bank / e-wallet / remittance into GCash (scripts/101) */
    bank?: string | null; fromLast4?: string | null
    /** No screenshot: the buyer typed the Reference No. and amount (the store confirms it by hand) */
    typed?: boolean }
}) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  // A dropped connection to the sign-in service isn't "signed out": the buyer just tries again
  if (!user && authError?.name === "AuthRetryableFetchError") throw new Error("Couldn't reach the server just now, so the order wasn't placed. Check your connection and try again.")
  if (!user) throw new Error("Not authenticated")
  if (args.items.length === 0) throw new Error("Cart is empty")

  // Buyers need a real, complete profile and an account in good standing to order.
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

  const productIds = args.items.map((item) => item.id)
  type ProductRow = {
    id: string; seller_id: string; name: string; price: number; royalty_amount: number | null; royalty_percentage?: number | null
    is_royalty_product: boolean; image_url: string | null; stock: number; badge: string
    variations?: unknown; payment_modes?: unknown; sell_until: string | null
  }
  const loadProducts = async (columns: string) =>
    (await supabase.from("products").select(columns).in("id", productIds).eq("status", "approved")) as unknown as { data: ProductRow[] | null; error: { message: string } | null }
  const baseColumns = "id, seller_id, name, price, royalty_amount, royalty_percentage, is_royalty_product, image_url, stock, badge, variations, sell_until"
  // payment_modes arrives with scripts/27
  let { data: products, error: productsError } = await loadProducts(`${baseColumns}, payment_modes`)
  if (productsError && /payment_modes/.test(productsError.message)) {
    ({ data: products, error: productsError } = await loadProducts(baseColumns))
  }

  if (productsError || !products || products.length !== new Set(productIds).size) {
    throw new Error(productsError ? `Could not check product availability: ${productsError.message}` : "One or more products are no longer available.")
  }
  const unavailable = products.find((p) => p.badge === "Interest Check" || p.badge === "Sold Out" || (p.sell_until && new Date(p.sell_until).getTime() <= Date.now()))
  if (unavailable) throw new Error(`${unavailable.name} is no longer available for purchase.`)

  // One shop per checkout: the buyer pays one seller one amount (cart and checkout enforce this too).
  if (new Set(products.map((product) => product.seller_id)).size > 1) {
    throw new Error("Check out one shop at a time. Each shop is paid separately.")
  }

  // An unpaid penalty with a shop (unclaimed pre-order) blocks ordering from that shop — scripts/29
  const shopIds = [...new Set(products.map((product) => product.seller_id))]
  const { data: penalties, error: penaltyError } = await supabase.from("buyer_penalties").select("store_id, amount")
    .eq("buyer_id", user.id).in("status", ["unpaid", "pending_review"]).in("store_id", shopIds)
  if (!penaltyError && penalties.length > 0) {
    const owed = penalties.reduce((n, p) => n + Number(p.amount), 0)
    throw new Error(`You have an unpaid ₱${owed.toLocaleString()} penalty with this shop. Pay it from your account page to order again.`)
  }

  // Each product allows walk-in payment, online payment or both; the chosen method must suit every item.
  const mode = lookUp(PAYMENT_METHOD_MODE, args.paymentMethod)
  if (!mode) throw new Error("Choose a payment method.")
  // GCash: a receipt screenshot, or (paid at a store, couldn't save it) the 13-digit Reference No. and the amount typed in
  const typedOk = !!args.receipt?.typed && /^\d{6,20}$/.test(args.receipt.ref ?? "") && typeof args.receipt.amount === "number" && args.receipt.amount > 0
  if (args.paymentMethod === "gcash" && !args.receiptUrl?.trim() && !typedOk) throw new Error("Upload your payment receipt, or type its Reference No. and amount, before placing the order.")
  const notAllowed = products.find((product) => !parsePaymentModes(product.payment_modes).includes(mode))
  if (notAllowed) {
    throw new Error(`${notAllowed.name} can only be paid ${mode === "online" ? "at the store (walk-in)" : "online"}.`)
  }

  // Pre-orders (scripts/29): checked out on their own, with the buyer's I.D. for the shop to check.
  // Paid online in full or half (paid pre-orders are served first), or walk-in at the counter.
  // The pick-up day is chosen later, once the shop marks the pre-order ready.
  const isPreOrder = products.some((product) => product.badge === "Pre-Order")
  let preOrder: { idPath: string | null; plan: "full" | "half" | null } | null = null
  if (isPreOrder) {
    if (products.some((product) => product.badge !== "Pre-Order")) throw new Error("Check out pre-order items on their own.")
    // Verified buyers don't upload again: the shop sees the I.D. the Verification Admin approved
    const rawIdPath = (args.idPath ?? "").trim()
    const idPath = buyer.is_identity_verified && !rawIdPath ? null : rawIdPath
    if (idPath !== null && !idPath.startsWith(`${shopIds[0]}/${user.id}/`)) throw new Error("Upload a photo of your I.D. so the shop can check it.")
    // The pre-order seller decides the downpayment (scripts/33); shops without the setting take full payment
    const { data: shopRow, error: shopError } = await supabase.from("seller_profiles").select("preorder_downpayment").eq("id", shopIds[0]).maybeSingle()
    if (shopError && !/preorder_downpayment/.test(shopError.message)) throw new Error(`Could not check the shop's payment settings: ${shopError.message}`)
    if (!shopError && !shopRow) throw new Error("Could not find the shop's payment settings.")
    const downpayment = shopError ? 100 : Number(shopRow?.preorder_downpayment ?? 100)
    if (mode === "online" && downpayment === 0 && args.paymentPlan !== "half" && args.paymentPlan !== "full") {
      throw new Error("Choose whether to pay half or the full amount.")
    }
    const plan = mode === "online" ? (downpayment === 50 ? "half" : downpayment === 0 && args.paymentPlan === "half" ? "half" : "full") : null
    preOrder = { idPath, plan }
  }

  const productById = new Map(products.map((product) => [product.id, product]))
  // Each size is its own variant with its own price and stock (scripts/28; null before that script)
  const variantsByProduct = await loadVariants(supabase, productIds)
  if (!variantsByProduct) throw new Error("Could not check product options and stock. Please try again or contact the administrator.")
  // Stock is checked per variant (or per product when it has none): add up repeated lines first
  const wanted = new Map<string, number>()
  const resolved = args.items.map((item) => {
    const product = productById.get(item.id)
    if (!product) throw new Error("An item in your cart is no longer available.")
    if (!Number.isInteger(item.quantity) || item.quantity < 1) throw new Error(`Choose a quantity for ${product.name}.`)
    const variants = variantsByProduct.get(product.id) ?? []
    // Older carts may only carry the size name
    const variant = variants.length
      ? variants.find((v) => v.id === item.variantId) ?? variants.find((v) => !item.variantId && v.name === item.variant)
      : undefined
    if (variants.length && !variant) throw new Error(`Choose a size for ${product.name}. The size you picked may no longer be available.`)
    const legacySizes = !variants.length && Array.isArray(product.variations) ? (product.variations as string[]) : []
    if (legacySizes.length && (!item.variant || !legacySizes.includes(item.variant))) throw new Error(`Choose a size for ${product.name}.`)
    const key = variant?.id ?? product.id
    wanted.set(key, (wanted.get(key) ?? 0) + item.quantity)
    return { item, product, variant }
  })
  // Store sales (scripts/53): the server decides who gets the sale price and for how many pieces.
  // Pieces over a per-buyer or total limit become a second line at the normal price.
  const sales = await loadRunningSales(supabase, productIds)
  const saleUsed = new Map<string, { total: number; mine: number }>()
  for (const sale of new Set(sales.values())) {
    if (sale.max_per_buyer != null || sale.max_units != null) saleUsed.set(sale.id, await saleUnitsUsed(supabase, sale.id))
  }
  const orderItems = resolved.flatMap(({ item, product, variant }) => {
    const available = variant ? variant.stock : product.stock
    if (product.badge !== "Pre-Order" && available < (wanted.get(variant?.id ?? product.id) ?? 0)) {
      throw new Error(`${product.name}${variant ? ` (${variant.name})` : ""} does not have enough stock.`)
    }
    // The buyer pays the price of the exact variant chosen. For official-logo products a royalty (like a
    // tax) is taken from the seller's earnings and goes to BAO — recorded per unit, from the price paid.
    const linePrice = variant ? variant.price : Number(product.price)
    const royaltyFor = (paid: number) => !product.is_royalty_product ? 0
      : product.royalty_percentage != null
        ? Math.round(paid * (Number(product.royalty_percentage) / 100) * 100) / 100
        : Number(product.royalty_amount ?? 0)
    const line = (quantity: number, paid: number, saleId?: string) => ({
      product_id: product.id,
      seller_id: product.seller_id,
      quantity,
      unit_price: paid,
      original_price: linePrice,
      royalty_amount: royaltyFor(paid),
      variant: variant?.name ?? item.variant ?? null,
      ...(variant ? { variant_id: variant.id } : {}),
      ...(saleId ? { sale_id: saleId } : {}),
      product_name: product.name,
      product_image_url: product.image_url,
      pre_order: product.badge === "Pre-Order",
    })
    const sale = sales.get(product.id)
    if (!sale || saleBlock(sale, buyer) || sale.store_id !== product.seller_id) return [line(item.quantity, linePrice)]
    const used = saleUsed.get(sale.id) ?? { total: 0, mine: 0 }
    const onSale = salePieces(sale, item.quantity, used)
    // Count these pieces before the next line of the same sale is priced
    saleUsed.set(sale.id, { total: used.total + onSale, mine: used.mine + onSale })
    return [
      ...(onSale > 0 ? [line(onSale, salePrice(linePrice, sale.percent_off), sale.id)] : []),
      ...(item.quantity - onSale > 0 ? [line(item.quantity - onSale, linePrice)] : []),
    ]
  })

  // One order per store: each store confirms, prepares and hands over its own items.
  const byStore = new Map<string, typeof orderItems>()
  for (const item of orderItems) byStore.set(item.seller_id, [...(byStore.get(item.seller_id) ?? []), item])

  type StoreRow = { id: string; pickup_location: string | null; pickup_notes: string | null; claim_window_days?: number | null }
  const loadStores = async (columns: string) =>
    (await supabase.from("seller_profiles").select(columns).in("id", [...byStore.keys()])) as unknown as { data: StoreRow[] | null; error: unknown }
  // claim_window_days arrives with scripts/22_preorder_pickup.sql
  let { data: stores, error: storesError } = await loadStores("id, pickup_location, pickup_notes, claim_window_days")
  if (storesError) ({ data: stores } = await loadStores("id, pickup_location, pickup_notes"))
  const storeById = new Map((stores ?? []).map((st) => [st.id, st]))

  // GCash receipt fields (scripts/96), cleaned up; place_orders writes only columns that exist
  const r = args.paymentMethod === "gcash" ? args.receipt : undefined
  // One GCash payment pays one order: a Reference No. already used for another order at this store
  // (typed, or read from the screenshot) is refused before anything is saved
  const refDigits = typeof r?.ref === "string" ? r.ref.replace(/\D/g, "") : ""
  if (r && /^\d{6,20}$/.test(refDigits) && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const { createClient: createServiceClient } = await import("@supabase/supabase-js")
    const service = createServiceClient(process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { autoRefreshToken: false, persistSession: false } })
    for (const storeId of byStore.keys()) {
      const { data: usedBy } = await service.rpc("gcash_ref_used_by", { p_store: storeId, p_ref: refDigits })
      if (usedBy) throw new Error(`This GCash payment (Reference No. ${refDigits}) was already used for order #${usedBy}. One payment pays one order: send a new payment for this order.`)
    }
  }
  const receiptFields = r ? {
    gcash_account_id: typeof r.accountId === "string" && /^[0-9a-f-]{36}$/i.test(r.accountId) ? r.accountId : null,
    receipt_ref: typeof r.ref === "string" && /^\d{6,20}$/.test(r.ref) ? r.ref : null,
    receipt_amount: typeof r.amount === "number" && Number.isFinite(r.amount) && r.amount > 0 ? Math.round(r.amount * 100) / 100 : null,
    receipt_paid_at: typeof r.paidAt === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(r.paidAt) ? `${r.paidAt}:00+08:00` : null,
    receipt_to_number: typeof r.toNumber === "string" && /^09\d{9}$/.test(r.toNumber) ? r.toNumber : null,
    receipt_to_name: typeof r.toName === "string" ? r.toName.slice(0, 80) : null,
    // Paid from a bank / e-wallet (scripts/101; place_orders leaves out columns the database doesn't have yet)
    receipt_bank: typeof r.bank === "string" && r.bank.trim() ? r.bank.trim().slice(0, 60) : null,
    receipt_from_last4: typeof r.fromLast4 === "string" && /^[0-9]{3,6}$/.test(r.fromLast4) ? r.fromLast4 : null,
  } : {}

  // One step (scripts/86): every store's order and all its items are saved together, or nothing is
  const orderRow = (storeId: string, storeItems: typeof orderItems) => {
    const store = storeById.get(storeId)
    const row = {
      buyer_id: user.id, status: "pending", seller_id: storeId,
      total: storeItems.reduce((sum, item) => sum + item.unit_price * item.quantity, 0),
      payment_method: args.paymentMethod, receipt_url: args.receiptUrl ?? null,
      pickup_location: store?.pickup_location ?? null, pickup_notes: store?.pickup_notes ?? null,
      ...receiptFields,
    }
    return preOrder
      ? { ...row, is_preorder: true, payment_plan: preOrder.plan, buyer_id_path: preOrder.idPath, id_status: preOrder.idPath ? "pending" : "approved" }
      : row
  }
  const { data: placed, error: placeError } = await supabase.rpc("place_orders", {
    p_orders: [...byStore].map(([storeId, storeItems]) => ({
      order: orderRow(storeId, storeItems),
      items: storeItems.map((item) => omit(item, "pre_order")),
    })),
  })
  if (!placeError) return { orderIds: (placed ?? []) as string[] }
  // Before scripts/86 the function doesn't exist yet: save step by step as before
  if (placeError.code !== "PGRST202" && !/place_orders/.test(placeError.message)) throw new Error(placeError.message)

  const orderIds: string[] = []
  for (const [storeId, storeItems] of byStore) {
    const total = storeItems.reduce((sum, item) => sum + item.unit_price * item.quantity, 0)
    const store = storeById.get(storeId)
    const base = {
      buyer_id: user.id,
      status: "pending",
      total,
      payment_method: args.paymentMethod,
      receipt_url: args.receiptUrl ?? null,
    }
    const pickup = { seller_id: storeId, pickup_location: store?.pickup_location ?? null, pickup_notes: store?.pickup_notes ?? null }
    // Pre-order: the shop checks the I.D. first; no pick-up deadline until it's ready
    const attempts = preOrder
      ? [{ ...base, ...pickup, is_preorder: true, payment_plan: preOrder.plan, buyer_id_path: preOrder.idPath, id_status: preOrder.idPath ? "pending" : "approved" }]
      // Older databases lack scripts/13 (pickup columns): retry with fewer columns.
      : [{ ...base, ...pickup }, base]
    let order: { id: string } | null = null
    let orderError: { message: string } | null = null
    for (const row of attempts) {
      ({ data: order, error: orderError } = await supabase.from("orders").insert(row).select("id").single())
      if (!orderError?.message.includes("column")) break
    }
    if (orderError || !order) {
      if (preOrder && orderError?.message.includes("column")) {
        throw new Error("Pre-orders need scripts/29_preorder_id_penalties.sql. Ask the admin to run it in Supabase.")
      }
      const msg = orderError?.message ?? "Failed to create order"
      if (msg.includes("schema cache") || msg.includes("does not exist"))
        throw new Error("Database not set up yet. Run scripts/1_tables.sql in Supabase SQL Editor first.")
      throw new Error(msg)
    }

    let rows: Record<string, unknown>[] = storeItems.map((item) => ({ ...omit(item, "pre_order"), order_id: order.id }))
    let { error: itemsError } = await supabase.from("order_items").insert(rows)
    if (itemsError && /original_price|royalty_amount/.test(itemsError.message)) {
      // Older database without these columns (scripts 13 / 15 not run yet)
      rows = rows.map((item) => omit(item, "original_price", "royalty_amount"))
      ;({ error: itemsError } = await supabase.from("order_items").insert(rows))
    }
    if (itemsError) {
      const { error: cleanupError } = await supabase.rpc("discard_empty_pending_order", { p_order: order.id })
      if (cleanupError) throw new Error(`${itemsError.message} The incomplete order could not be removed: ${cleanupError.message}`)
      throw new Error(itemsError.message)
    }
    orderIds.push(order.id)
  }

  return { orderIds }
}

// ── Exported actions: return ActionResult (lib/action-result.ts) instead of throwing ──
export async function submitOrder(...args: Parameters<typeof submitOrderImpl>) {
  return await attempt(() => submitOrderImpl(...args))
}
