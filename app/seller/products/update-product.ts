
import { needsUntil, parseSellUntil } from "@/lib/sell-until"
import { assertDashboard } from "@/lib/dashboards"
import { MODULES, type ModuleKey } from "@/lib/modules"
import { revalidatePath } from "next/cache"
import { loadVariants } from "@/lib/variants"
import { CATEGORIES, MAX_EXTRA_CATEGORIES } from "@/lib/categories"
import { noop } from "@/lib/noop"
import { omit } from "@/lib/omit"
import { firstFilled } from "@/lib/first-filled"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { PaymentMode } from "@/lib/product-pricing"
import type { Variant } from "@/lib/variants"
import type { StoreProduct } from "@/lib/table-rows"
import type { Nullable } from "@/lib/types"

const STORE_MODULES: ModuleKey[] = ["seller", "cashier", "supply_office"]

export const INTEREST = "Interest Check"

export const NEEDS_SCRIPT_55 = "Per-buyer limits need scripts/55_max_per_buyer.sql. Ask the admin to run it in Supabase."

/** Optional "max N per buyer" (scripts/55) */
export function parseMaxPerBuyer(value: FormDataEntryValue | null): number | null {
  const raw = typeof value === "string" ? value.trim() : ""
  if (!raw) return null
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error("The limit per buyer must be a whole number of 1 or more.")
  return Number(raw)
}

export const NEEDS_SCRIPT_48 = "Pre-order limits need scripts/48_preorder_reminders_limits.sql. Ask the admin to run it in Supabase."

/** Optional "stop taking pre-orders after N items": a whole number ≥ 1, or null for no limit */
export function parsePreorderLimit(value: FormDataEntryValue | null): number | null {
  const raw = typeof value === "string" ? value.trim() : ""
  if (!raw) return null
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error("The pre-order limit must be a whole number of 1 or more.")
  return Number(raw)
}

/** Products belong to the dashboard's store — never to the member who happens to add them. */
export async function storeContext(moduleRaw: unknown) {
  const mod = (STORE_MODULES.includes(moduleRaw as ModuleKey) ? moduleRaw : "seller") as ModuleKey
  const { supabase, storeId } = await assertDashboard(mod, "products")
  if (!storeId) throw new Error("This dashboard has no store.")
  return { supabase, storeId, mod, path: `${MODULES[mod].basePath}/products` }
}

/**
 * Replaces a product's sizes with the seller's edited list: changed sizes are updated, new ones added,
 * removed ones deleted. The database keeps the product's price range, total stock and size list in sync.
 */
/** "Also show in" categories from the form (scripts/95): known names only, without the main one, at most 3 */
export function parseExtraCategories(formData: FormData, exclude: string[]) {
  const known = new Set(CATEGORIES.filter((c) => c !== "Other"))
  return [...new Set(formData.getAll("extra_categories").map((c) => String(c).trim()))]
    .filter((c) => known.has(c) && !exclude.includes(c)).slice(0, MAX_EXTRA_CATEGORIES)
}

export const PENDING_LOCKED = "This product is waiting for BAO review. You can edit it after BAO reviews it."

export const NEEDS_REASON = "This product is live. Give a reason for the change; BAO applies it once approved."

export const NEEDS_SCRIPT_47 = "Live product edits need scripts/47_product_change_requests.sql. Ask the admin to run it in Supabase."

/** Details BAO reviewed: on a live product they change only through an approved edit request. */
const REQUEST_FIELDS = ["name", "description", "category", "badge", "sku", "tags", "sell_until", "payment_modes", "is_restricted", "allowed_roles", "has_logo", "supply_office_collab"] as const

type RequestField = (typeof REQUEST_FIELDS)[number]

const same = (a: unknown, b: unknown) => {
  const norm = (v: unknown) => Array.isArray(v) ? JSON.stringify([...v].map(String).sort()) : JSON.stringify(v ?? null)
  return norm(a) === norm(b)
}

const sameTime = (a: unknown, b: unknown) =>
  (a == null && b == null) || (a != null && b != null && new Date(String(a)).getTime() === new Date(String(b)).getTime())

type Supa = Awaited<ReturnType<typeof storeContext>>["supabase"]

/** Tells BAO a live product changed (price, photos, stock). Ignored until scripts/47 is run. */
export async function notifyBao(supabase: Supa, productId: string, what: string) {
  await supabase.rpc("notify_bao_product_change", { p_product: productId, p_what: what.slice(0, 200) }).then(noop, noop)
}

export async function insertChangeRequest(supabase: Supa, productId: string, storeId: string, reason: string, changes: Record<string, unknown>, variants: unknown[] | null) {
  const { data: { user } } = await supabase.auth.getUser()
  const { error } = await supabase.from("product_change_requests").insert({
    product_id: productId, store_id: storeId, requested_by: user?.id, reason: reason.slice(0, 500), changes, variants,
  })
  if (error) {
    if (/product_change_requests/.test(error.message) && /does not exist|schema cache|relation/i.test(error.message)) throw new Error(NEEDS_SCRIPT_47)
    if (/duplicate|unique/i.test(error.message)) throw new Error("This product already has an edit request waiting for BAO. Cancel it first to send a new one.")
    throw new Error(error.message)
  }
}

function fieldsToReview(current: StoreProduct, next: Record<"name" | "description" | "category" | "badge" | "sku" | "tags" | "supply_office_collab" | "sell_until" | "has_logo" | "payment_modes" | "is_restricted" | "allowed_roles", unknown>) {
  const changes: Record<string, unknown> = {}
  for (const f of REQUEST_FIELDS) {
    if (!(f in current)) continue // column not in this database yet
    const before = current[f] ?? (f === "supply_office_collab" || f === "has_logo" || f === "is_restricted" ? false : f === "tags" || f === "allowed_roles" ? [] : null)
    const changed = f === "sell_until" ? !sameTime(next[f], before) : f === "description" ? firstFilled(next[f], "") !== firstFilled(before, "") : !same(next[f], before)
    if (changed && !(f === "supply_office_collab" && current.supply_office_collab === undefined)) changes[f] = next[f]
  }
  return changes
}

function checkLiveChanges({ current, next, reason, hasSizes, price, images, interest }: { current: StoreProduct; next: Record<"name" | "description" | "category" | "has_logo" | "supply_office_collab" | "badge" | "sku" | "tags" | "payment_modes" | "is_restricted" | "allowed_roles" | "sell_until", unknown>; reason: string; hasSizes: boolean; price: number; images: string[]; interest: boolean }) {
  const changes = fieldsToReview(current, next)
  if (Object.keys(changes).length > 0 && reason.length < 3) throw new Error(NEEDS_REASON)
  if (changes.badge && changes.badge !== INTEREST && !hasSizes && !(price >= 0.01)) throw new Error("Set a price of at least ₱0.01 before changing the availability.")

  const photosChanged = !same(images, current.images ?? (current.image_url ? [current.image_url] : []))
    || images[0] !== current.image_url
  const priceChanged = !hasSizes && price !== Number(current.price)
  if (priceChanged && !interest && price < 0.01) throw new Error("Enter a price of at least ₱0.01.")
  return { changes, photosChanged, priceChanged }
}

async function saveProductRow({ current, row, supabase, paymentModes, productId, storeId, liveInterest, path, resubmit, status }: { current: StoreProduct; row: { updated_at: string; pulled_reason?: null | undefined; pulled_at?: null | undefined; pulled_by?: null | undefined; bao_comment?: null | undefined; status: string; max_per_buyer?: number | null | undefined; preorder_limit?: number | null | undefined; name: string; description: string; category: string; images: string[]; has_logo: boolean; supply_office_collab: boolean; is_restricted: boolean; allowed_roles: string[]; image_url: string; badge: string; sku: string | null; tags: string[]; price: number; sell_until: string | null }; supabase: SupabaseClient; paymentModes: PaymentMode[]; productId: string; storeId: string; liveInterest: boolean; path: string; resubmit: boolean; status: string }) {
  if (current.supply_office_collab === undefined) delete (row as Partial<typeof row>).supply_office_collab

  let { error } = await supabase.from("products").update({ ...row, payment_modes: paymentModes }).eq("id", productId).eq("seller_id", storeId)
  if (error && /payment_modes/.test(error.message)) {
    ({ error } = await supabase.from("products").update(row).eq("id", productId).eq("seller_id", storeId)) // database without scripts/27 yet
  }
  if (error && /supply_office_collab/.test(error.message)) {
    throw new Error("Supply Office collaborations are unavailable. Ask the database administrator to check the setup; do not rerun old setup scripts on a live database.")
  }
  if (error && /updated_at/.test(error.message)) {
    ({ error } = await supabase.from("products").update(omit(row, "updated_at")).eq("id", productId).eq("seller_id", storeId))
  }
  if (error) throw new Error(/This product is live/.test(error.message) && liveInterest ? "Editing a live interest check needs scripts/68_interest_checks_skip_review.sql. Ask the admin to run it in Supabase." : error.message)
  revalidatePath(path)
  revalidatePath(`/marketplace/product/${productId}`)
  revalidatePath("/marketplace", "layout")
  // A product without royalty goes live instead of waiting for BAO (scripts/88)
  const { data: after } = resubmit ? await supabase.from("products").select("status").eq("id", productId).maybeSingle() : { data: null }
  const nowStatus = (after?.status as string | undefined) ?? status
  return { status: nowStatus, sentForReview: resubmit && nowStatus === "pending", requested: false }
}

async function saveUnpublishedProduct({ current, liveInterest, interest, variants, productId, hasSizes, price, name, description, category, images, hasLogo, supplyOfficeCollab, isRestricted, allowedRoles, badge, sku, tags, sellUntil, limitChanged, preorderLimit, maxChanged, maxPerBuyer, supabase, paymentModes, storeId, path }: { current: StoreProduct; liveInterest: boolean; interest: boolean; variants: Map<string, Variant[]> | null; productId: string; hasSizes: boolean; price: number; name: string; description: string; category: string; images: string[]; hasLogo: boolean; supplyOfficeCollab: boolean; isRestricted: boolean; allowedRoles: string[]; badge: string; sku: string | null; tags: string[]; sellUntil: string | null; limitChanged: boolean; preorderLimit: number | null; maxChanged: boolean; maxPerBuyer: number | null; supabase: SupabaseClient; paymentModes: PaymentMode[]; storeId: string; path: string }) {
  const resubmit = current.status === "rejected" || current.status === "pulled" || (liveInterest && !interest)
  const status = resubmit ? "pending" : current.status
  if (status === "pending" && !interest) {
    if (!variants) throw new Error("Could not check variant prices. Please try again.")
    const unpriced = (variants.get(productId) ?? []).find((variant) => !Number.isFinite(variant.price) || variant.price <= 0)
    if (unpriced) throw new Error(`Set a price of at least ₱0.01 for ${unpriced.name} in Sizes & Prices before submitting.`)
    if (!hasSizes && !(price >= 0.01)) throw new Error("Set a price of at least ₱0.01 before submitting.")
  }

  const row = {
    name, description, category, images, has_logo: hasLogo, supply_office_collab: supplyOfficeCollab,
    is_restricted: isRestricted, allowed_roles: allowedRoles,
    image_url: images[0],
    badge, sku, tags, price, sell_until: sellUntil,
    ...(limitChanged ? { preorder_limit: preorderLimit } : {}),
    ...(maxChanged ? { max_per_buyer: maxPerBuyer } : {}),
    status,
    ...(resubmit
      ? { bao_comment: null, ...(current.status === "pulled" ? { pulled_reason: null, pulled_at: null, pulled_by: null } : {}) }
      : {}),
    updated_at: new Date().toISOString(),
  }
  // Database before scripts/32 has no collaboration column: don't send it
  return await saveProductRow({ current, row, supabase, paymentModes, productId, storeId, liveInterest, path, resubmit, status })
}

async function saveDirectChanges({ photosChanged, priceChanged, limitChanged, maxChanged, supabase, images, price, preorderLimit, maxPerBuyer, productId, storeId, current }: { photosChanged: boolean; priceChanged: boolean; limitChanged: boolean; maxChanged: boolean; supabase: SupabaseClient; images: string[]; price: number; preorderLimit: number | null; maxPerBuyer: number | null; productId: string; storeId: string; current: StoreProduct }) {
  if (photosChanged || priceChanged || limitChanged || maxChanged) {
    const { error } = await supabase.from("products")
      .update({ images, image_url: images[0], price, ...(limitChanged ? { preorder_limit: preorderLimit } : {}), ...(maxChanged ? { max_per_buyer: maxPerBuyer } : {}), updated_at: new Date().toISOString() })
      .eq("id", productId).eq("seller_id", storeId)
    if (error) throw new Error(error.message)
    await notifyBao(supabase, productId, [
      priceChanged && `price ₱${Number(current.price)} → ₱${price}`, photosChanged && "photos changed",
      limitChanged && `pre-order limit ${current.preorder_limit ?? "none"} → ${preorderLimit ?? "none"}`,
      maxChanged && `limit per buyer ${current.max_per_buyer ?? "none"} → ${maxPerBuyer ?? "none"}`,
    ].filter(Boolean).join(", "))
  }
}

function isClosingDateRequired(badge: string, current: StoreProduct) {
  const untilRequired = needsUntil(badge) && (current.status !== "approved" || badge !== current.badge || !!current.sell_until)
  return untilRequired
}

export async function applyProductChanges({ badge, current, formData, name, description, category, sku, tags, paymentModes, isRestricted, allowedRoles, hasLogo, supplyOfficeCollab, supabase, storeId, interest, hasSizes, price, images, limitChanged, preorderLimit, maxChanged, maxPerBuyer, productId, path, reason, variants }: { badge: string; current: StoreProduct; formData: FormData; name: string; description: string; category: string; sku: string | null; tags: string[]; paymentModes: PaymentMode[]; isRestricted: boolean; allowedRoles: string[]; hasLogo: boolean; supplyOfficeCollab: boolean; supabase: SupabaseClient; storeId: string; interest: boolean; hasSizes: boolean; price: number; images: string[]; limitChanged: boolean; preorderLimit: number | null; maxChanged: boolean; maxPerBuyer: number | null; productId: string; path: string; reason: string; variants: Map<string, Variant[]> | null }) {
  const untilRequired = isClosingDateRequired(badge, current)
  const sellUntil = parseSellUntil(formData.get("sell_until"), { required: untilRequired, badge })

  const next: Record<RequestField, unknown> = {
    name, description, category, badge, sku, tags, sell_until: sellUntil, payment_modes: paymentModes,
    is_restricted: isRestricted, allowed_roles: allowedRoles, has_logo: hasLogo, supply_office_collab: supplyOfficeCollab,
  }

  // A live interest check isn't reviewed by BAO: edits save directly. Turning it into something buyers
  // can actually buy (Available / Pre-Order) sends it to BAO for review.
  const liveInterest = current.status === "approved" && current.badge === INTEREST

  // BAO reviews only royalty products (scripts/88): a live product that doesn't carry royalty, before or
  // after this edit, saves every change directly. Before scripts/88 everything needs review, as before.
  const needsReview = async (logo: boolean, collab: boolean) => {
    const { data, error } = await supabase.rpc("product_needs_bao_review", { p_has_logo: logo, p_collab: collab, p_store: storeId })
    return error ? true : data !== false
  }
  if (current.status === "approved" && !liveInterest
      && !(await needsReview(!!current.has_logo, !!current.supply_office_collab)) && !(await needsReview(hasLogo, supplyOfficeCollab))) {
    if (!interest && !hasSizes && !(price >= 0.01)) throw new Error("Enter a price of at least ₱0.01.")
    const direct: Record<string, unknown> = {
      images, image_url: images[0], price, ...next,
      ...(limitChanged ? { preorder_limit: preorderLimit } : {}), ...(maxChanged ? { max_per_buyer: maxPerBuyer } : {}),
      updated_at: new Date().toISOString(),
    }
    if (current.supply_office_collab === undefined) delete direct.supply_office_collab // database before scripts/32
    const missing = REQUEST_FIELDS.filter((f) => !(f in current) && f !== "payment_modes")
    let { error } = await supabase.from("products").update(omit(direct, ...missing)).eq("id", productId).eq("seller_id", storeId)
    if (error && /payment_modes/.test(error.message)) {
      delete direct.payment_modes
      ;({ error } = await supabase.from("products").update(omit(direct, ...missing)).eq("id", productId).eq("seller_id", storeId))
    }
    if (error) throw new Error(error.message)
    revalidatePath(path)
    revalidatePath(`/marketplace/product/${productId}`)
    revalidatePath("/marketplace", "layout")
    return { status: "approved", sentForReview: false, requested: false }
  }

  // ── Live: photos / price directly, the rest as an edit request ──
  if (current.status === "approved" && !liveInterest) {
    const { changes, photosChanged, priceChanged } = checkLiveChanges({ current, next, reason, hasSizes, price, images, interest })
    await saveDirectChanges({ photosChanged, priceChanged, limitChanged, maxChanged, supabase, images, price, preorderLimit, maxPerBuyer, productId, storeId, current })
    if (Object.keys(changes).length > 0) await insertChangeRequest(supabase, productId, storeId, reason, changes, null)
    revalidatePath(path)
    revalidatePath(`/marketplace/product/${productId}`)
    revalidatePath("/marketplace", "layout")
    return { status: "approved", sentForReview: false, requested: Object.keys(changes).length > 0 }
  }

  // ── Draft / rejected / pulled ──
  return await saveUnpublishedProduct({ current, liveInterest, interest, variants, productId, hasSizes, price, name, description, category, images, hasLogo, supplyOfficeCollab, isRestricted, allowedRoles, badge, sku, tags, sellUntil, limitChanged, preorderLimit, maxChanged, maxPerBuyer, supabase, paymentModes, storeId, path })
}

function readLimitChanges({ formData, current, name, category }: { formData: FormData; current: StoreProduct; name: string; category: string }) {
  const limitSent = formData.has("preorder_limit")
  const preorderLimit = parsePreorderLimit(formData.get("preorder_limit"))
  if (limitSent && !("preorder_limit" in current) && preorderLimit !== null) throw new Error(NEEDS_SCRIPT_48)
  const limitChanged = limitSent && "preorder_limit" in current && (current.preorder_limit ?? null) !== preorderLimit
  // Same for the per-buyer limit (scripts/55)
  const maxSent = formData.has("max_per_buyer")
  const maxPerBuyer = parseMaxPerBuyer(formData.get("max_per_buyer"))
  if (maxSent && !("max_per_buyer" in current) && maxPerBuyer !== null) throw new Error(NEEDS_SCRIPT_55)
  const maxChanged = maxSent && "max_per_buyer" in current && (current.max_per_buyer ?? null) !== maxPerBuyer

  if (!name) throw new Error("Product name is required.")
  if (!category) throw new Error("Please select a category.")
  return { preorderLimit, limitChanged, maxPerBuyer, maxChanged }
}

export async function checkProductChanges({ badge, formData, current, name, category, supabase, productId, storeId, images, isRestricted, allowedRoles }: { badge: string; formData: FormData; current: StoreProduct; name: string; category: string; supabase: SupabaseClient; productId: string; storeId: string; images: string[]; isRestricted: boolean; allowedRoles: string[] }) {
  const interest = badge === INTEREST
  // The pre-order limit is operational: it saves directly, even on a live product
  const { preorderLimit, limitChanged, maxPerBuyer, maxChanged } = readLimitChanges({ formData, current, name, category })
  if (formData.get("extra_categories_sent") && "extra_categories" in current) {
    const extras = parseExtraCategories(formData, [category, current.category])
    if (!same(extras, current.extra_categories ?? [])) {
      const { error } = await supabase.from("products").update({ extra_categories: extras }).eq("id", productId).eq("seller_id", storeId)
      if (error) throw new Error(error.message)
    }
  }
  if (!["Available", "Pre-Order", "Interest Check", "Sold Out"].includes(badge)) throw new Error("Choose a valid availability.")
  if (images.length === 0) throw new Error("At least one product image is required.")
  if (isRestricted && !allowedRoles.some((t) => !t.includes(":"))) throw new Error("Select who can buy this restricted product.")

  // With sizes, prices live on each size (Sizes & Prices); otherwise the product has one price
  const variants = await loadVariants(supabase, [productId])
  const hasSizes = (variants?.get(productId)?.length ?? 0) > 0
  return { interest, preorderLimit, limitChanged, maxPerBuyer, maxChanged, variants, hasSizes }
}

export function readProductForm(current: Nullable<StoreProduct>, formData: FormData) {
  if (!current) throw new Error("Product not found in your store.")
  if (current.status === "pending") throw new Error(PENDING_LOCKED)

  const name = String(formData.get("name") ?? "").trim()
  const description = String(formData.get("description") ?? "").trim()
  const category = String(formData.get("category") ?? "").trim()
  const badge = String(formData.get("badge") ?? "Available")
  const images = String(formData.get("images") ?? "").split(",").map((u) => u.trim()).filter(Boolean)
  const sku = String(formData.get("sku") ?? "").trim() || null
  const tags = String(formData.get("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean)
  return { name, description, category, badge, images, sku, tags }
}
