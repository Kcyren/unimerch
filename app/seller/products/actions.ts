"use server"

import { attempt } from "@/lib/action-result"
import { needsUntil, parseSellUntil } from "@/lib/sell-until"

import { assertDashboard } from "@/lib/dashboards"
import { MODULES, type ModuleKey } from "@/lib/modules"
import { revalidatePath } from "next/cache"
import { parsePaymentModes } from "@/lib/product-pricing"
import { loadVariants, parseVariantInputs, variantName, variantRow } from "@/lib/variants"
import { parseAllowed } from "@/lib/campus-catalog"
import { CATEGORIES, MAX_EXTRA_CATEGORIES } from "@/lib/categories"
import { noop } from "@/lib/noop"
import { omit } from "@/lib/omit"
import { must } from "@/lib/must"
import { firstFilled } from "@/lib/first-filled"
import { maybe } from "@/lib/maybe"

const NEEDS_SCRIPT_28 = "Sizes with their own price and stock need scripts/28_product_variants.sql. Ask the admin to run it in Supabase."

const STORE_MODULES: ModuleKey[] = ["seller", "cashier", "supply_office"]
const INTEREST = "Interest Check"
const NEEDS_SCRIPT_55 = "Per-buyer limits need scripts/55_max_per_buyer.sql. Ask the admin to run it in Supabase."
/** Optional "max N per buyer" (scripts/55) */
function parseMaxPerBuyer(value: FormDataEntryValue | null): number | null {
  const raw = typeof value === "string" ? value.trim() : ""
  if (!raw) return null
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error("The limit per buyer must be a whole number of 1 or more.")
  return Number(raw)
}
const NEEDS_SCRIPT_48 = "Pre-order limits need scripts/48_preorder_reminders_limits.sql. Ask the admin to run it in Supabase."

/** Optional "stop taking pre-orders after N items": a whole number ≥ 1, or null for no limit */
function parsePreorderLimit(value: FormDataEntryValue | null): number | null {
  const raw = typeof value === "string" ? value.trim() : ""
  if (!raw) return null
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error("The pre-order limit must be a whole number of 1 or more.")
  return Number(raw)
}

/** Products belong to the dashboard's store — never to the member who happens to add them. */
async function storeContext(moduleRaw: unknown) {
  const mod = (STORE_MODULES.includes(moduleRaw as ModuleKey) ? moduleRaw : "seller") as ModuleKey
  const { supabase, storeId } = await assertDashboard(mod, "products")
  if (!storeId) throw new Error("This dashboard has no store.")
  return { supabase, storeId, mod, path: `${MODULES[mod].basePath}/products` }
}

async function addProductImpl(formData: FormData) {
  const { supabase, storeId, mod, path } = await storeContext(formData.get("module"))

  // The store must be active before listing products.
  const { data: sellerProfile } = await supabase
    .from("seller_profiles")
    .select("status")
    .eq("id", storeId)
    .maybeSingle()
  if (sellerProfile && sellerProfile.status !== "active") {
    throw new Error("Your storefront must be active before you can list products.")
  }

  const name = formData.get("name") as string
  const description = formData.get("description") as string
  const category = formData.get("category") as string
  // Sizes: each is its own variant (price, stock, SKU, image); the product shows the range and total
  const variants = parseVariantInputs(JSON.parse((formData.get("variants") as string | null) ?? "[]"))
  // Supply Office branches get their stock from the Main Supply Office (restock requests), and so do
  // organizations' collaboration products (paid supply orders): start at 0
  const branch = mod === "cashier" || (mod === "seller" && formData.get("has_logo") === "true" && formData.get("supply_office_collab") === "true")
  if (branch) for (const v of variants) v.stock = 0
  const price = variants.length ? Math.min(...variants.map((v) => v.price)) : parseFloat(formData.get("price") as string)
  const stock = branch ? 0 : variants.length ? variants.reduce((n, v) => n + v.stock, 0) : parseInt(formData.get("stock") as string, 10)
  const badge = formData.get("badge") as string
  // Interest checks collect "I'm interested" only: no price, stock or sizes
  const interest = badge === INTEREST
  if (interest) variants.length = 0
  const images = (formData.get("images") as string | null)?.split(",").map((u) => u.trim()).filter(Boolean) ?? []
  const sku = formData.get("sku") as string | null
  const tags = (formData.get("tags") as string | null)?.split(",").map((t) => t.trim()).filter(Boolean) ?? []
  const extraCategories = parseExtraCategories(formData, [category || "General"])
  const variations = variants.map((v) => variantName(v.size, v.color))
  const paymentModes = parsePaymentModes(JSON.parse((formData.get("payment_modes") as string | null) ?? "[]"))
  const draft = formData.get("draft") === "true"
  const isRestricted = formData.get("is_restricted") === "true"
  const allowedRolesRaw = formData.get("allowed_roles") as string | null
  // Roles + optional campus / college / program tokens, checked against the catalog
  const allowedRoles = isRestricted && allowedRolesRaw ? parseAllowed(JSON.parse(allowedRolesRaw)) : []
  const hasLogo = formData.get("has_logo") === "true"
  // Collaboration products receive stock through the Main Supply Office.
  const supplyOfficeCollab = mod === "seller" && hasLogo && formData.get("supply_office_collab") === "true"
  const preorderLimit = parsePreorderLimit(formData.get("preorder_limit"))
  const maxPerBuyer = parseMaxPerBuyer(formData.get("max_per_buyer"))
  // Interest Check: an estimated price range (scripts/81)
  const est = (key: string) => {
    const v = String(formData.get(key) ?? "").trim()
    if (!v) return null
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0) throw new Error("Enter the estimated price as a number.")
    return Math.round(n * 100) / 100
  }
  const estMin = interest ? est("est_price_min") : null
  const estMax = interest ? est("est_price_max") : null
  if (estMin != null && estMax != null && estMin > estMax) throw new Error("The lowest estimated price can't be more than the highest.")
  const estimate: { est_price_min?: number | null; est_price_max?: number | null; est_price_note?: string | null } = estMin != null || estMax != null
    ? { est_price_min: estMin ?? estMax, est_price_max: estMax ?? estMin, est_price_note: String(formData.get("est_price_note") ?? "").trim().slice(0, 200) || null }
    : {}

  if (!maybe(name)?.trim()) throw new Error("Product name is required.")
  if (!draft && !interest && (!Number.isFinite(price) || price < 0.01)) throw new Error("Enter a price of at least ₱0.01 for every variant.")
  if (!draft && !interest && (isNaN(stock) || stock < 0)) throw new Error("Enter a valid stock quantity.")
  if (!draft && images.length === 0) throw new Error("At least one product image is required.")
  if (!draft && isRestricted && !allowedRoles.some((t) => !t.includes(":"))) throw new Error("Select who can buy this restricted product.")

  const row = {
    seller_id: storeId,
    name, description, category: category || "General", price: interest ? 0 : Number.isFinite(price) ? price : 0, stock: interest || variants.length ? 0 : Number.isFinite(stock) ? stock : 0, badge,
    image_url: images[0] ?? null,
    images,
    sku: firstFilled(sku, null),
    tags,
    variations,
    is_restricted: isRestricted,
    allowed_roles: allowedRoles,
    has_logo: hasLogo,
    // An interest check sells nothing (it only asks who's interested), so it goes live without BAO review
    status: draft ? "draft" : interest ? "approved" : "pending",
    sell_until: parseSellUntil(formData.get("sell_until"), { required: !draft && needsUntil(badge), badge }),
    ...(supplyOfficeCollab ? { supply_office_collab: true } : {}),
    ...(badge === "Pre-Order" && preorderLimit ? { preorder_limit: preorderLimit } : {}),
    ...(!interest && maxPerBuyer ? { max_per_buyer: maxPerBuyer } : {}),
    ...estimate,
    ...(extraCategories.length ? { extra_categories: extraCategories } : {}),
  }
  let { data: created, error } = await supabase.from("products").insert({ ...row, payment_modes: paymentModes }).select("id").single()
  if (error && /extra_categories/.test(error.message)) {
    // Database before scripts/95: listed under its main category only
    delete (row as Record<string, unknown>).extra_categories
    ;({ data: created, error } = await supabase.from("products").insert({ ...row, payment_modes: paymentModes }).select("id").single())
  }
  if (error && /supply_office_collab/.test(error.message)) {
    throw new Error("Supply Office collaborations are unavailable. Ask the database administrator to check the setup; do not rerun old setup scripts on a live database.")
  }
  if (error && /preorder_limit/.test(error.message)) throw new Error(NEEDS_SCRIPT_48)
  if (error && /max_per_buyer/.test(error.message)) throw new Error(NEEDS_SCRIPT_55)
  if (error && /est_price/.test(error.message)) throw new Error("Estimated prices need scripts/81_refunds_deals.sql. Ask the admin to run it in Supabase, or leave the estimate empty.")
  if (error && /payment_modes/.test(error.message)) {
    if (paymentModes.length < 2) throw new Error("Payment modes need scripts/27_variant_prices_payment_modes.sql. Ask the admin to run it in Supabase.")
    ;({ data: created, error } = await supabase.from("products").insert(row).select("id").single()) // database without scripts/27 yet
  }
  if (error || !created) throw new Error(error?.message ?? "Couldn't save the product.")
  if (variants.length) {
    const { error: variantError } = await supabase.from("product_variants").insert(variants.map((v, i) => variantRow(created.id, v, i)))
    if (variantError) {
      // Don't leave a product without its sizes behind
      const { error: cleanupError } = await supabase.from("products").delete().eq("id", created.id)
      if (cleanupError) throw new Error(`Could not save product variants: ${variantError.message}. The incomplete product could not be removed: ${cleanupError.message}`)
      throw new Error(/product_variants/.test(variantError.message) ? NEEDS_SCRIPT_28 : variantError.message)
    }
  }
  // Only a campus organization's logo product (royalty) waits for BAO; the rest is live now (scripts/88)
  const { data: saved } = await supabase.from("products").select("status").eq("id", created.id).maybeSingle()
  const live = !draft && saved?.status === "approved"
  revalidatePath(path)
  if (live) revalidatePath("/marketplace", "layout")
  return { live, draft }
}

/**
 * Replaces a product's sizes with the seller's edited list: changed sizes are updated, new ones added,
 * removed ones deleted. The database keeps the product's price range, total stock and size list in sync.
 */
/** "Also show in" categories from the form (scripts/95): known names only, without the main one, at most 3 */
function parseExtraCategories(formData: FormData, exclude: string[]) {
  const known = new Set(CATEGORIES.filter((c) => c !== "Other"))
  return [...new Set(formData.getAll("extra_categories").map((c) => String(c).trim()))]
    .filter((c) => known.has(c) && !exclude.includes(c)).slice(0, MAX_EXTRA_CATEGORIES)
}

async function saveVariantsImpl(productId: string, module: ModuleKey, variantsJson: string, reason?: string) {
  const { supabase, storeId, path, mod } = await storeContext(module)
  const variants = parseVariantInputs(JSON.parse(variantsJson || "[]"))
  if (variants.length === 0) throw new Error("Add at least one size.")
  const unpriced = variants.find((variant) => variant.price < 0.01)
  if (unpriced) throw new Error(`Enter a price of at least ₱0.01 for ${variantName(unpriced.size, unpriced.color)}.`)

  const { data: product } = await supabase.from("products").select("*").eq("id", productId).maybeSingle()
  if (!product || product.seller_id !== storeId) throw new Error("Product not found in your store.")
  if (product.status === "pending") throw new Error(PENDING_LOCKED)
  const live = product.status === "approved"
  // Branch and collaboration products: stock only comes from the Main Supply Office.
  // Live products: stock only changes on the Inventory page, where every change is recorded.
  const lockStock = mod === "cashier" || !!product.supply_office_collab || live

  const existing = await loadVariants(supabase, [productId])
  if (!existing) throw new Error(NEEDS_SCRIPT_28)
  const current = existing.get(productId) ?? []
  const keepIds = new Set(variants.map((v) => v.id).filter(Boolean))

  // BAO reviews only royalty products (scripts/88); before that script, every live product is reviewed
  const reviewed = live && await supabase.rpc("product_needs_bao_review", { p_has_logo: !!product.has_logo, p_collab: !!product.supply_office_collab, p_store: storeId })
    .then(({ data, error }) => error ? true : data !== false, () => true)

  if (reviewed) {
    // Price and photo save directly (BAO is told); adding, removing or renaming variants is an edit request
    const byId = new Map(current.map((c) => [c.id, c]))
    const structural = variants.length !== current.length || variants.some((v) => {
      const c = v.id ? byId.get(v.id) : undefined
      return !c || variantName(v.size, v.color) !== c.name || (v.sku ?? null) !== (c.sku ?? null)
        || JSON.stringify(v.options ?? {}) !== JSON.stringify(c.options)
    })
    if (structural) {
      const why = (reason ?? "").trim()
      if (why.length < 3) throw new Error(NEEDS_REASON)
      const payload = variants.map((v) => ({
        id: v.id && byId.has(v.id) ? v.id : null, name: variantName(v.size, v.color), size: v.size, color: v.color ?? null,
        price: v.price, sku: v.sku ?? null, image_url: v.imageUrl ?? null, options: v.options ?? {},
      }))
      await insertChangeRequest(supabase, productId, storeId, why, {}, payload)
      revalidatePath(path)
      return { requested: true }
    }
    const notes: string[] = []
    for (const [i, v] of variants.entries()) {
      const c = must(byId.get(v.id ?? ""))
      const patch: Record<string, unknown> = {}
      if (v.price !== c.price) { patch.price = v.price; notes.push(`${c.name} ₱${c.price} → ₱${v.price}`) }
      if ((v.imageUrl ?? null) !== (c.imageUrl ?? null)) { patch.image_url = v.imageUrl ?? null; notes.push(`${c.name} photo`) }
      if (Object.keys(patch).length === 0) continue
      const { error } = await supabase.from("product_variants").update({ ...patch, position: i, updated_at: new Date().toISOString() }).eq("id", c.id).eq("product_id", productId)
      if (error) throw new Error(error.message)
    }
    if (notes.length) await notifyBao(supabase, productId, `Variants: ${notes.join("; ")}`)
    revalidatePath(path)
    revalidatePath(`/marketplace/product/${productId}`)
    return { requested: false }
  }

  const removed = current.filter((v) => !keepIds.has(v.id)).map((v) => v.id)
  if (removed.length) {
    const { error } = await supabase.from("product_variants").delete().in("id", removed)
    if (error) throw new Error(error.message)
  }
  for (const [i, v] of variants.entries()) {
    const row = variantRow(productId, v, i)
    // Branches and collaboration products can't change stock here: it comes from the Main Supply Office
    if (lockStock) row.stock = current.find((c) => c.id === v.id)?.stock ?? 0
    const { error } = v.id && current.some((c) => c.id === v.id)
      ? await supabase.from("product_variants").update(row).eq("id", v.id).eq("product_id", productId)
      : await supabase.from("product_variants").insert(row)
    if (error) throw new Error(/duplicate|unique/i.test(error.message) ? `"${row.name}" is listed twice.` : error.message)
  }
  revalidatePath(path)
  revalidatePath(`/marketplace/product/${productId}`)
  return { requested: false }
}

const PENDING_LOCKED = "This product is waiting for BAO review. You can edit it after BAO reviews it."
const NEEDS_REASON = "This product is live. Give a reason for the change; BAO applies it once approved."
const NEEDS_SCRIPT_47 = "Live product edits need scripts/47_product_change_requests.sql. Ask the admin to run it in Supabase."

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
async function notifyBao(supabase: Supa, productId: string, what: string) {
  await supabase.rpc("notify_bao_product_change", { p_product: productId, p_what: what.slice(0, 200) }).then(noop, noop)
}

async function insertChangeRequest(supabase: Supa, productId: string, storeId: string, reason: string, changes: Record<string, unknown>, variants: unknown[] | null) {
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

/**
 * Edit a product.
 *  • Draft: everything, freely.  • Rejected / pulled: everything; saving resubmits it to BAO.
 *  • Pending: locked until BAO reviews it.
 *  • Live: photos and price (without sizes) save directly and BAO is notified. Any other change needs
 *    a reason and becomes an edit request; the live listing stays as it is until BAO approves.
 */
async function updateProductImpl(formData: FormData) {
  const { supabase, storeId, mod, path } = await storeContext(formData.get("module"))
  const productId = String(formData.get("product_id") ?? "")
  const { data: current } = await supabase.from("products").select("*").eq("id", productId).eq("seller_id", storeId).maybeSingle()
  if (!current) throw new Error("Product not found in your store.")
  if (current.status === "pending") throw new Error(PENDING_LOCKED)

  const name = String(formData.get("name") ?? "").trim()
  const description = String(formData.get("description") ?? "").trim()
  const category = String(formData.get("category") ?? "").trim()
  const badge = String(formData.get("badge") ?? "Available")
  const images = String(formData.get("images") ?? "").split(",").map((u) => u.trim()).filter(Boolean)
  const sku = String(formData.get("sku") ?? "").trim() || null
  const tags = String(formData.get("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean)
  const paymentModes = parsePaymentModes(JSON.parse((formData.get("payment_modes") as string | null) ?? "[]"))
  const isRestricted = formData.get("is_restricted") === "true"
  const allowedRoles = isRestricted ? parseAllowed(JSON.parse((formData.get("allowed_roles") as string | null) ?? "[]")) : []
  const hasLogo = formData.get("has_logo") === "true"
  const supplyOfficeCollab = mod === "seller" && hasLogo && formData.get("supply_office_collab") === "true"
  const reason = String(formData.get("reason") ?? "").trim()
  const interest = badge === INTEREST
  // The pre-order limit is operational: it saves directly, even on a live product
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
  if (formData.get("extra_categories_sent") && "extra_categories" in current) {
    const extras = parseExtraCategories(formData, [category, String(current.category ?? "")])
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
  let price = Number(current.price)
  if (!hasSizes && formData.get("price") != null) {
    price = parseFloat(formData.get("price") as string)
    if (isNaN(price) || price < 0) throw new Error("Enter a valid price.")
  }
  // Required for new interest checks / pre-orders, drafts, and switching to one. A live one listed
  // before this rule keeps working: editing its photos mustn't force a BAO date-change request.
  const untilRequired = needsUntil(badge) && (current.status !== "approved" || badge !== current.badge || !!current.sell_until)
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
    for (const f of REQUEST_FIELDS) if (!(f in current) && f !== "payment_modes") delete direct[f]
    let { error } = await supabase.from("products").update(direct).eq("id", productId).eq("seller_id", storeId)
    if (error && /payment_modes/.test(error.message)) {
      delete direct.payment_modes
      ;({ error } = await supabase.from("products").update(direct).eq("id", productId).eq("seller_id", storeId))
    }
    if (error) throw new Error(error.message)
    revalidatePath(path)
    revalidatePath(`/marketplace/product/${productId}`)
    revalidatePath("/marketplace", "layout")
    return { status: "approved", sentForReview: false, requested: false }
  }

  // ── Live: photos / price directly, the rest as an edit request ──
  if (current.status === "approved" && !liveInterest) {
    const changes: Record<string, unknown> = {}
    for (const f of REQUEST_FIELDS) {
      if (!(f in current)) continue // column not in this database yet
      const before = current[f] ?? (f === "supply_office_collab" || f === "has_logo" || f === "is_restricted" ? false : f === "tags" || f === "allowed_roles" ? [] : null)
      const changed = f === "sell_until" ? !sameTime(next[f], before) : f === "description" ? firstFilled(next[f], "") !== firstFilled(before, "") : !same(next[f], before)
      if (changed && !(f === "supply_office_collab" && current.supply_office_collab === undefined)) changes[f] = next[f]
    }
    if (Object.keys(changes).length > 0 && reason.length < 3) throw new Error(NEEDS_REASON)
    if (changes.badge && changes.badge !== INTEREST && !hasSizes && !(price >= 0.01)) throw new Error("Set a price of at least ₱0.01 before changing the availability.")

    const photosChanged = !same(images, current.images ?? (current.image_url ? [current.image_url] : []))
      || images[0] !== current.image_url
    const priceChanged = !hasSizes && price !== Number(current.price)
    if (priceChanged && !interest && price < 0.01) throw new Error("Enter a price of at least ₱0.01.")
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
    if (Object.keys(changes).length > 0) await insertChangeRequest(supabase, productId, storeId, reason, changes, null)
    revalidatePath(path)
    revalidatePath(`/marketplace/product/${productId}`)
    revalidatePath("/marketplace", "layout")
    return { status: "approved", sentForReview: false, requested: Object.keys(changes).length > 0 }
  }

  // ── Draft / rejected / pulled ──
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

/** Takes back a live product's pending edit request */
async function cancelProductEditImpl(productId: string, module: ModuleKey = "seller") {
  const { supabase, storeId, path } = await storeContext(module)
  const { error } = await supabase.from("product_change_requests").update({ status: "cancelled" })
    .eq("product_id", productId).eq("store_id", storeId).eq("status", "pending")
  if (error) throw new Error(error.message)
  revalidatePath(path)
}

async function deleteProductImpl(productId: string, module: ModuleKey = "seller") {
  const { supabase, storeId, path } = await storeContext(module)

  const { data, error } = await supabase.rpc("delete_store_product", { p_product: productId, p_store: storeId })

  if (error) throw new Error(error.code === "PGRST202" ? "Run scripts/43_product_deletion_notifications.sql in Supabase first." : error.message)
  if (!data) throw new Error(module !== "seller"
    ? "This product could not be deleted. If it is live, run scripts/103_supply_no_bao.sql in Supabase first (the Supply Office then deletes its own products)."
    : "This product could not be deleted. It may have changed status or already been deleted.")
  revalidatePath(path)
}

// Live / rejected / pulled products are removed by the BAO: the seller only asks (or takes the ask back)
async function requestProductDeletionImpl(productId: string, module: ModuleKey = "seller", cancel = false, reason = "") {
  const { supabase, storeId, path } = await storeContext(module)
  const why = reason.trim().slice(0, 500)
  if (!cancel && why.length < 3) throw new Error("Give BAO a reason for deleting this product.")

  const { data, error } = await supabase
    .from("products")
    .update(cancel ? { delete_requested_at: null, delete_reason: null } : { delete_requested_at: new Date().toISOString(), delete_reason: why })
    .eq("id", productId)
    .eq("seller_id", storeId)
    .in("status", ["approved", "rejected", "pulled"])
    .select("id")
    .maybeSingle()

  if (error) throw new Error(error.message.includes("delete_reason") ? NEEDS_SCRIPT_47 : error.message.includes("delete_requested_at") ? "Run scripts/42_product_delete_requests.sql in Supabase first." : error.message)
  if (!data) throw new Error("This product could not be updated. It may have changed status or already been deleted.")
  revalidatePath(path)
  revalidatePath("/bao/approvals")
}

async function publishDraftImpl(productId: string, module: ModuleKey = "seller") {
  const { supabase, storeId, path } = await storeContext(module)
  // Drafts made from supply orders may not have a photo yet
  const { data: draft, error: draftError } = await supabase.from("products").select("images, image_url, price, badge").eq("id", productId).eq("seller_id", storeId).eq("status", "draft").maybeSingle()
  if (draftError) throw new Error(draftError.message)
  if (!draft) throw new Error("Draft not found or already submitted.")
  if (draft.badge !== INTEREST) {
    const variants = await loadVariants(supabase, [productId])
    if (!variants) throw new Error("Could not check variant prices. Please try again.")
    const rows = variants.get(productId) ?? []
    const unpriced = rows.find((variant) => !Number.isFinite(variant.price) || variant.price <= 0)
    if (unpriced) throw new Error(`Set a price of at least ₱0.01 for ${unpriced.name} in Sizes & Prices before submitting.`)
    if (!rows.length && !(Number(draft.price) >= 0.01)) throw new Error("Set a price of at least ₱0.01 in Edit product before submitting.")
  }
  if (!draft.image_url && !(Array.isArray(draft.images) && draft.images.length)) {
    throw new Error("Add at least one photo (Edit) before submitting it for review.")
  }

  const { data: submitted, error } = await supabase
    .from("products")
    .update({ status: draft.badge === INTEREST ? "approved" : "pending" })
    .eq("id", productId)
    .eq("seller_id", storeId)
    .eq("status", "draft")
    .select("id")
    .maybeSingle()

  if (error) throw new Error(error.message)
  if (!submitted) throw new Error("The draft could not be submitted. Its status may have changed.")
  revalidatePath(path)
  // Interest checks, and products without logo royalty (scripts/88), are live right away
  revalidatePath("/marketplace", "layout")
}

/**
 * Sell again: an ended, closed or sold-out product reopens on the same listing (its reviews and sales
 * history stay). The store chooses Available or Pre-Order and, when needed, a new closing date; stock
 * is added on Inventory as usual. A royalty product (logo) goes back to BAO for review first (scripts/88).
 */
async function sellAgainImpl(productId: string, module: ModuleKey, badge: string, sellUntilRaw: string) {
  const { supabase, storeId, path } = await storeContext(module)
  if (badge !== "Available" && badge !== "Pre-Order") throw new Error("Choose Available or Pre-Order.")
  const { data: p } = await supabase.from("products").select("*").eq("id", productId).eq("seller_id", storeId).maybeSingle()
  if (!p) throw new Error("Product not found in your store.")
  if (p.status !== "approved" || p.badge === "Interest Check") throw new Error("Only a product that was on sale can be sold again.")
  const sellUntil = parseSellUntil(sellUntilRaw || null, { required: needsUntil(badge), badge })
  const { data: review, error: reviewError } = await supabase.rpc("product_needs_bao_review", { p_has_logo: !!p.has_logo, p_collab: !!p.supply_office_collab, p_store: storeId })
  const toBao = reviewError ? true : review !== false
  const { error } = await supabase.from("products").update({
    badge, sell_until: sellUntil, updated_at: new Date().toISOString(),
    ...(toBao ? { status: "pending", bao_comment: null } : {}),
  }).eq("id", productId).eq("seller_id", storeId)
  if (error) throw new Error(error.message)
  revalidatePath(path)
  revalidatePath(`/marketplace/product/${productId}`)
  revalidatePath("/marketplace", "layout")
  return { toBao, needsStock: badge === "Available" && Number(p.stock ?? 0) <= 0 }
}

// ── Exported actions: return ActionResult (lib/action-result.ts) instead of throwing ──
export async function sellAgain(...args: Parameters<typeof sellAgainImpl>) {
  return await attempt(() => sellAgainImpl(...args))
}
export async function addProduct(...args: Parameters<typeof addProductImpl>) {
  return await attempt(() => addProductImpl(...args))
}
export async function updateProduct(...args: Parameters<typeof updateProductImpl>) {
  return await attempt(() => updateProductImpl(...args))
}
export async function deleteProduct(...args: Parameters<typeof deleteProductImpl>) {
  return await attempt(() => deleteProductImpl(...args))
}
export async function requestProductDeletion(...args: Parameters<typeof requestProductDeletionImpl>) {
  return await attempt(() => requestProductDeletionImpl(...args))
}
export async function publishDraft(...args: Parameters<typeof publishDraftImpl>) {
  return await attempt(() => publishDraftImpl(...args))
}
export async function cancelProductEdit(...args: Parameters<typeof cancelProductEditImpl>) {
  return await attempt(() => cancelProductEditImpl(...args))
}
export async function saveVariants(...args: Parameters<typeof saveVariantsImpl>) {
  return await attempt(() => saveVariantsImpl(...args))
}
