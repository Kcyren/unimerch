"use server"

import { revalidatePath } from "next/cache"
import { attempt } from "@/lib/action-result"
import { assertDashboard } from "@/lib/dashboards"
import { MODULES, type ModuleKey } from "@/lib/modules"
import { maybe } from "@/lib/maybe"

/**
 * A store's own categories (scripts/46): the store names them and picks which of its products
 * belong in each. Buyers filter the storefront by them.
 */
const STORE_MODULES: ModuleKey[] = ["seller", "cashier", "supply_office"]
const NEEDS_SCRIPT = "Store categories need scripts/46_store_collections.sql. Ask the admin to run it in Supabase."
const MAX_NAME = 40

async function ctx(moduleRaw: unknown) {
  const mod = (STORE_MODULES.includes(moduleRaw as ModuleKey) ? moduleRaw : "seller") as ModuleKey
  const { supabase, storeId } = await assertDashboard(mod, "products")
  if (!storeId) throw new Error("This dashboard has no store.")
  return { supabase, storeId, mod }
}

function cleanName(raw: unknown) {
  const name = String(raw ?? "").trim().replace(/\s+/g, " ")
  if (!name) throw new Error("Enter a category name.")
  if (name.length > MAX_NAME) throw new Error(`Keep the category name under ${MAX_NAME} characters.`)
  return name
}

function failure(message: string) {
  if (message.includes("store_collection") && /does not exist|schema cache|relation/i.test(message)) return new Error(NEEDS_SCRIPT)
  if (/duplicate|unique/i.test(message)) return new Error("You already have a category with that name.")
  return new Error(message)
}

function refresh(mod: ModuleKey, storeId: string) {
  revalidatePath(`${MODULES[mod].basePath}/shop`)
  revalidatePath(`/seller/${storeId}`)
}

async function createImpl(module: ModuleKey, rawName: string) {
  const { supabase, storeId, mod } = await ctx(module)
  const name = cleanName(rawName)
  const { data: last } = await supabase.from("store_collections").select("position").eq("store_id", storeId).order("position", { ascending: false }).limit(1).maybeSingle()
  const { data, error } = await supabase.from("store_collections")
    .insert({ store_id: storeId, name, position: (last?.position ?? -1) + 1 }).select("id").single()
  if (error) throw failure(error.message)
  refresh(mod, storeId)
  return { id: data.id as string }
}

async function renameImpl(module: ModuleKey, id: string, rawName: string) {
  const { supabase, storeId, mod } = await ctx(module)
  const name = cleanName(rawName)
  const { data, error } = await supabase.from("store_collections").update({ name }).eq("id", id).eq("store_id", storeId).select("id").maybeSingle()
  if (error) throw failure(error.message)
  if (!data) throw new Error("That category no longer exists.")
  refresh(mod, storeId)
}

async function deleteImpl(module: ModuleKey, id: string) {
  const { supabase, storeId, mod } = await ctx(module)
  const { error } = await supabase.from("store_collections").delete().eq("id", id).eq("store_id", storeId)
  if (error) throw failure(error.message)
  refresh(mod, storeId)
}

/** Moves a category one place up (-1) or down (+1) */
async function moveImpl(module: ModuleKey, id: string, dir: -1 | 1) {
  const { supabase, storeId, mod } = await ctx(module)
  const { data, error } = await supabase.from("store_collections").select("id").eq("store_id", storeId).order("position").order("created_at")
  if (error) throw failure(error.message)
  const ids = data.map((c) => c.id as string)
  const i = ids.indexOf(id)
  const j = i + dir
  if (i < 0 || j < 0 || j >= ids.length) return
  ;[ids[i], ids[j]] = [ids[j], ids[i]]
  for (const [position, cid] of ids.entries()) {
    const { error: e } = await supabase.from("store_collections").update({ position }).eq("id", cid).eq("store_id", storeId)
    if (e) throw failure(e.message)
  }
  refresh(mod, storeId)
}

async function addItemsImpl(module: ModuleKey, id: string, productIds: string[]) {
  const { supabase, storeId, mod } = await ctx(module)
  const ids = [...new Set(productIds.filter((p) => typeof p === "string" && p))]
  if (ids.length === 0) return
  const { data: owned } = await supabase.from("products").select("id").eq("seller_id", storeId).in("id", ids)
  const valid = (owned ?? []).map((p) => p.id as string)
  if (valid.length === 0) throw new Error("Those products aren't in your store.")
  const { data: last } = await supabase.from("store_collection_items").select("position").eq("collection_id", id).order("position", { ascending: false }).limit(1).maybeSingle()
  const start = (last?.position ?? -1) + 1
  const { error } = await supabase.from("store_collection_items")
    .upsert(valid.map((product_id, i) => ({ collection_id: id, product_id, position: start + i })), { onConflict: "collection_id,product_id", ignoreDuplicates: true })
  if (error) throw failure(error.message)
  refresh(mod, storeId)
}

async function removeItemImpl(module: ModuleKey, id: string, productId: string) {
  const { supabase, storeId, mod } = await ctx(module)
  const { error } = await supabase.from("store_collection_items").delete().eq("collection_id", id).eq("product_id", productId)
  if (error) throw failure(error.message)
  refresh(mod, storeId)
}

/** The store's products whose name matches, for "Add products" (all statuses; buyers only see live ones) */
async function searchImpl(module: ModuleKey, query: string) {
  const { supabase, storeId } = await ctx(module)
  const term = String(maybe(query) ?? "").trim().replace(/[%,()]/g, "").slice(0, 60)
  const { data, error } = await supabase.from("products").select("id, name, image_url, status, category")
    .eq("seller_id", storeId).ilike("name", `%${term}%`).order("name").limit(40)
  if (error) throw new Error(error.message)
  return data.map((p) => ({ id: p.id as string, name: p.name as string, image: (p.image_url as string | null) ?? null, status: p.status as string, category: p.category as string }))
}

export async function createStoreCollection(...a: Parameters<typeof createImpl>) { return await attempt(() => createImpl(...a)) }
export async function renameStoreCollection(...a: Parameters<typeof renameImpl>) { return await attempt(() => renameImpl(...a)) }
export async function deleteStoreCollection(...a: Parameters<typeof deleteImpl>) { return await attempt(() => deleteImpl(...a)) }
export async function moveStoreCollection(...a: Parameters<typeof moveImpl>) { return await attempt(() => moveImpl(...a)) }
export async function addStoreCollectionItems(...a: Parameters<typeof addItemsImpl>) { return await attempt(() => addItemsImpl(...a)) }
export async function removeStoreCollectionItem(...a: Parameters<typeof removeItemImpl>) { return await attempt(() => removeItemImpl(...a)) }
export async function searchStoreProducts(...a: Parameters<typeof searchImpl>) { return await attempt(() => searchImpl(...a)) }
