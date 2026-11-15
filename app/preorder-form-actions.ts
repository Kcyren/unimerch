"use server"

import { revalidatePath } from "next/cache"
import { attempt } from "@/lib/action-result"
import { assertDashboard } from "@/lib/dashboards"
import { MODULES, type ModuleKey } from "@/lib/modules"

const STORE_MODULES: ModuleKey[] = ["seller", "cashier", "supply_office"]

/**
 * Creates or updates a pre-order form: a title and Size / Qty cells, each listing the
 * store's products it covers. Product names are saved with the ids so a deleted product still shows.
 */
async function saveFormImpl(args: { module: ModuleKey; id?: string; title: string; columns: { productIds: string[] }[] }) {
  if (!STORE_MODULES.includes(args.module)) throw new Error("Invalid dashboard")
  const { supabase, storeId } = await assertDashboard(args.module, "orders")
  if (!storeId) throw new Error("This dashboard has no store.")

  const title = args.title.trim().replace(/\s+/g, " ")
  if (!title) throw new Error("Give the form a title, e.g. School Uniform.")
  if (title.length > 120) throw new Error("Keep the title under 120 characters.")

  const wanted = [...new Set(args.columns.flatMap((c) => c.productIds))]
  const { data: products, error: productsError } = wanted.length
    ? await supabase.from("products").select("id, name, badge").eq("seller_id", storeId).in("id", wanted)
    : { data: [] as { id: string; name: string; badge: string }[], error: null }
  if (productsError) throw new Error(productsError.message)
  // Only Pre-Order items can be added. Items already on the form (e.g. switched to Available later) stay.
  const { data: existing } = args.id
    ? await supabase.from("preorder_forms").select("columns").eq("id", args.id).eq("store_id", storeId).maybeSingle()
    : { data: null }
  const onForm = new Set(((existing?.columns ?? []) as { products?: { id: string }[] }[]).flatMap((c) => (c.products ?? []).map((p) => p.id)))
  const notPreorder = (products ?? []).filter((p) => p.badge !== "Pre-Order" && !onForm.has(p.id as string))
  if (notPreorder.length) {
    throw new Error(`Only Pre-Order items can be added to a form. ${notPreorder.map((p) => `"${p.name}"`).join(", ")} ${notPreorder.length === 1 ? "is" : "are"} sold from stock; their buyers appear in Orders.`)
  }
  const nameById = new Map((products ?? []).map((p) => [p.id as string, p.name as string]))

  const columns = args.columns
    .map((c) => ({ products: [...new Set(c.productIds)].filter((id) => nameById.has(id)).map((id) => ({ id, name: nameById.get(id)! })) }))
    .filter((c) => c.products.length > 0)
  if (columns.length === 0) throw new Error("Add at least one Size / Qty cell with a product.")

  const row = { title, columns, updated_at: new Date().toISOString() }
  const { data, error } = args.id
    ? await supabase.from("preorder_forms").update(row).eq("id", args.id).eq("store_id", storeId).select("id").single()
    : await supabase.from("preorder_forms").insert({ ...row, store_id: storeId }).select("id").single()
  if (error || !data) {
    throw new Error(/preorder_forms/.test(error?.message ?? "") ? "Pre-order forms need the latest scripts/29_preorder_id_penalties.sql. Ask the admin to run it in Supabase." : error?.message ?? "The form couldn't be saved.")
  }
  revalidatePath(`${MODULES[args.module].basePath}/preorders`)
  return { id: data.id as string }
}

async function deleteFormImpl(args: { module: ModuleKey; id: string }) {
  if (!STORE_MODULES.includes(args.module)) throw new Error("Invalid dashboard")
  const { supabase, storeId } = await assertDashboard(args.module, "orders")
  const { error } = await supabase.from("preorder_forms").delete().eq("id", args.id).eq("store_id", storeId ?? "")
  if (error) throw new Error(error.message)
  revalidatePath(`${MODULES[args.module].basePath}/preorders`)
}

type Held = { order_id: string; product_id: string | null; variant_id: string | null; product_name: string; variant: string | null; quantity: number }

/**
 * Stock is held for buyers marked ready: a size can only be promised to as many buyers as there are
 * units in stock that aren't already held for someone else who is ready for pick up.
 * Returns the sizes the selection would over-promise, e.g. "PE Shirt · M: 3 selected, 1 free".
 */
async function overPromised(supabase: Awaited<ReturnType<typeof assertDashboard>>["supabase"], storeId: string, ids: string[]) {
  const [{ data: selected, error: e1 }, { data: ready, error: e2 }] = await Promise.all([
    supabase.from("order_items").select("order_id, product_id, variant_id, product_name, variant, quantity, orders!inner(id, status, is_preorder)")
      .eq("seller_id", storeId).in("order_id", ids).eq("orders.is_preorder", true).in("orders.status", ["paid", "partially_paid"]),
    supabase.from("order_items").select("order_id, product_id, variant_id, product_name, variant, quantity, orders!inner(id, status, is_preorder, stock_taken)")
      .eq("seller_id", storeId).eq("orders.is_preorder", true).eq("orders.status", "ready_for_pickup").eq("orders.stock_taken", false),
  ])
  if (e1 || e2) throw new Error((e1 ?? e2)!.message)
  const key = (l: Held) => `${l.product_id}:${l.variant_id ?? ""}`
  const need = new Map<string, { label: string; units: number; productId: string | null; variantId: string | null }>()
  for (const l of (selected ?? []) as unknown as Held[]) {
    const k = key(l)
    const cur = need.get(k) ?? { label: `${l.product_name}${l.variant ? ` · ${l.variant}` : ""}`, units: 0, productId: l.product_id, variantId: l.variant_id }
    cur.units += l.quantity
    need.set(k, cur)
  }
  const held = new Map<string, number>()
  for (const l of (ready ?? []) as unknown as Held[]) held.set(key(l), (held.get(key(l)) ?? 0) + l.quantity)
  const variantIds = [...need.values()].map((n) => n.variantId).filter((v): v is string => !!v)
  const productIds = [...need.values()].filter((n) => !n.variantId && n.productId).map((n) => n.productId!)
  const [{ data: vs }, { data: ps }] = await Promise.all([
    variantIds.length ? supabase.from("product_variants").select("id, stock").in("id", variantIds) : Promise.resolve({ data: [] as { id: string; stock: number }[] }),
    productIds.length ? supabase.from("products").select("id, stock").in("id", productIds) : Promise.resolve({ data: [] as { id: string; stock: number }[] }),
  ])
  const stockOf = new Map<string, number>([
    ...(vs ?? []).map((v) => [`v:${v.id}`, Number(v.stock)] as [string, number]),
    ...(ps ?? []).map((p) => [`p:${p.id}`, Number(p.stock)] as [string, number]),
  ])
  const problems: string[] = []
  for (const [k, n] of need) {
    const stock = n.variantId ? stockOf.get(`v:${n.variantId}`) ?? 0 : stockOf.get(`p:${n.productId}`) ?? 0
    const free = Math.max(0, stock - (held.get(k) ?? 0))
    if (n.units > free) problems.push(`${n.label}: ${n.units} selected, ${free} free`)
  }
  return problems
}

/**
 * Batch "ready for pick up": the selected waitlisted pre-orders (paid half or full, this store's)
 * become Ready for Pick Up. The database notifies each buyer to choose a pick-up day and gives
 * them the shop's claim window. Only stock that isn't already held for other ready buyers can be promised.
 */
async function markReadyImpl(args: { module: ModuleKey; orderIds: string[] }) {
  if (!STORE_MODULES.includes(args.module)) throw new Error("Invalid dashboard")
  const ids = [...new Set(args.orderIds)].slice(0, 500)
  if (ids.length === 0) throw new Error("Select at least one buyer.")
  const { supabase, storeId } = await assertDashboard(args.module, "orders")
  const problems = await overPromised(supabase, storeId ?? "", ids)
  if (problems.length) throw new Error(`Not enough free stock (some is already held for buyers marked ready): ${problems.join("; ")}. Add stock in Inventory or select fewer buyers.`)
  const { data, error } = await supabase.from("orders")
    .update({ status: "ready_for_pickup" })
    .in("id", ids).eq("seller_id", storeId ?? "").eq("is_preorder", true).in("status", ["paid", "partially_paid"])
    .select("id")
  if (error) throw new Error(error.message)
  revalidatePath(`${MODULES[args.module].basePath}/preorders`, "layout")
  revalidatePath(`${MODULES[args.module].basePath}/orders`)
  return { updated: (data ?? []).length, skipped: ids.length - (data ?? []).length }
}

/** Picked up at the counter: the remaining balance is collected and the order is completed (stock is taken then). */
async function claimImpl(args: { module: ModuleKey; orderId: string }) {
  if (!STORE_MODULES.includes(args.module)) throw new Error("Invalid dashboard")
  const { supabase, storeId } = await assertDashboard(args.module, "orders")
  const { data: order } = await supabase.from("orders").select("id, total").eq("id", args.orderId).eq("seller_id", storeId ?? "")
    .eq("is_preorder", true).eq("status", "ready_for_pickup").maybeSingle()
  if (!order) throw new Error("This pre-order is no longer ready for pick up.")
  const { error } = await supabase.from("orders").update({ status: "completed", amount_paid: order.total })
    .eq("id", order.id).eq("status", "ready_for_pickup")
  if (error) throw new Error(error.message)
  revalidatePath(`${MODULES[args.module].basePath}/preorders`, "layout")
  revalidatePath(`${MODULES[args.module].basePath}/orders`)
}

export async function claimPreorder(...args: Parameters<typeof claimImpl>) {
  return attempt(() => claimImpl(...args))
}

export async function markPreordersReady(...args: Parameters<typeof markReadyImpl>) {
  return attempt(() => markReadyImpl(...args))
}

export async function savePreorderForm(...args: Parameters<typeof saveFormImpl>) {
  return attempt(() => saveFormImpl(...args))
}
export async function deletePreorderForm(...args: Parameters<typeof deleteFormImpl>) {
  return attempt(() => deleteFormImpl(...args))
}
