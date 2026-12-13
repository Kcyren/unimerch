import type { SupabaseClient } from "@supabase/supabase-js"
import { parseAllowed } from "@/lib/campus-catalog"
import { firstFilled } from "@/lib/first-filled"
import { compressImage } from "@/lib/image-compress"
import { randomId } from "@/lib/random-id"
import { optionLengthError } from "@/lib/variants"
import { validateDrafts, type VariantDraft } from "@/components/seller/variant-editor"
import { isWholeNumber } from "@/lib/matches"

/** What is wrong with one field, and the field to jump to */
export type FieldProblem = { message: string; field?: string }

/** Everything typed in the Add product form */
export type NewProduct = {
  name: string; category: string; badge: string
  /** Whether this listing must say until when it's open (interest checks and pre-orders) */
  isInterest: boolean; isPreOrder: boolean; isBranch: boolean
  imageFiles: File[]; variantRows: VariantDraft[]; wantsOptions: boolean | null
  price: string; stock: string; sellUntil: string; preorderLimit: string; maxPerBuyer: string
  isRestricted: boolean; allowedRoles: string[]
}

const isWhole = (text: string) => /^[1-9]\d*$/.test(text.trim())
const closesBy = (sellUntil: string, now: number) => sellUntil !== "" && Date.parse(`${sellUntil}:00+08:00`) <= now

/** A restricted product must say who can buy it */
export function buyersMissing(isRestricted: boolean, allowedRoles: string[]): string | null {
  return isRestricted && !parseAllowed(allowedRoles).some((t) => !t.includes(":")) ? "Select who can buy this restricted product." : null
}

/** The optional limits, when filled in, are whole numbers of 1 or more */
export function limitProblem(f: Pick<NewProduct, "isPreOrder" | "isInterest" | "preorderLimit" | "maxPerBuyer">): FieldProblem | null {
  if (f.isPreOrder && f.preorderLimit.trim() && !isWhole(f.preorderLimit)) return { message: "The pre-order limit must be a whole number of 1 or more.", field: "p-limit" }
  if (!f.isInterest && f.maxPerBuyer.trim() && !isWhole(f.maxPerBuyer)) return { message: "Max per buyer must be a whole number of 1 or more.", field: "p-max" }
  return null
}

const listingKind = (isInterest: boolean) => (isInterest ? "interest check" : "pre-order")

function photoStep(f: NewProduct): FieldProblem | null {
  if (f.imageFiles.length === 0) return { message: "Add at least one photo of the product.", field: "p-photos" }
  if (!f.name.trim()) return { message: "Enter the product name.", field: "p-name" }
  return f.category ? null : { message: "Choose a category.", field: "p-category" }
}

function listingStep(f: NewProduct, now: number | undefined): FieldProblem | null {
  if ((f.isInterest || f.isPreOrder) && !f.sellUntil) return { message: `Set until when this ${listingKind(f.isInterest)} is open.`, field: "p-until" }
  if (now !== undefined && closesBy(f.sellUntil, now)) return { message: "The closing date and time must be in the future.", field: "p-until" }
  return limitProblem(f)
}

function priceStep(f: NewProduct): FieldProblem | null {
  if (f.isInterest) return null
  if (f.variantRows.length > 0) {
    const problem = validateDrafts(f.variantRows, { lockStock: f.isBranch, preOrder: f.isPreOrder })
    return problem ? { message: problem } : null
  }
  if (f.wantsOptions === null) return { message: "Answer whether this item comes in different designs, colors or sizes.", field: "p-options-no" }
  if (f.wantsOptions) return { message: "Add at least one design, color or size, or choose “No, just one kind”.", field: "p-options-no" }
  if (!(parseFloat(f.price) >= 0.01)) return { message: "Enter a price of at least ₱0.01.", field: "p-price" }
  if (!f.isBranch && !f.isPreOrder && !isWholeNumber(f.stock.trim())) return { message: "Enter how many you have in stock (a whole number).", field: "p-stock" }
  return null
}

/** What is still missing on one step of the Add product form (0 photos, 1 listing, 2 price, 3 buyers) */
export function productStepProblem(f: NewProduct, step: number, now?: number): FieldProblem | null {
  if (step === 0) return photoStep(f)
  if (step === 1) return listingStep(f, now)
  if (step === 2) return priceStep(f)
  const message = step === 3 ? buyersMissing(f.isRestricted, f.allowedRoles) : null
  return message ? { message } : null
}

/** A draft keeps whatever is filled in so far: unfinished sizes are dropped and blanks default to 0 */
function draftRows(rows: VariantDraft[]): VariantDraft[] {
  const seen = new Set<string>()
  return rows.filter((r) => {
    const key = `${r.size.trim()}|${r.color.trim()}`.toLowerCase()
    if (!r.size.trim() || seen.has(key)) return false
    seen.add(key)
    return true
  }).map((r) => ({ ...r, price: Number.isFinite(parseFloat(r.price)) ? r.price : "0", stock: Number.isFinite(parseInt(r.stock, 10)) ? r.stock : "0" }))
}

function rowsToSave(f: NewProduct, draft: boolean): VariantDraft[] {
  if (f.isInterest) return []
  const kept = draft ? draftRows(f.variantRows) : f.variantRows
  // Pre-order sizes start with no stock (added when the batch arrives)
  return f.isPreOrder ? kept.map((r) => ({ ...r, stock: "0" })) : kept
}

function startingStock(f: NewProduct, rows: VariantDraft[]): number {
  // Pre-orders start with no stock: it is added when the batch arrives (Pre-order stock arrived)
  if (f.isBranch || f.isInterest || f.isPreOrder) return 0
  if (rows.length) return rows.reduce((n, r) => n + parseInt(r.stock, 10), 0)
  return f.stock ? Number(f.stock) : NaN
}

/** With sizes, each size carries its own price and stock (the product shows the range and total) */
function sizesProblem(f: NewProduct, rows: VariantDraft[], draft: boolean): string | null {
  const problem = !draft && rows.length > 0 ? validateDrafts(f.variantRows, { lockStock: f.isBranch, preOrder: f.isPreOrder }) : null
  if (problem) return problem
  for (const row of rows) {
    const tooLong = optionLengthError(row.options ?? {})
    if (tooLong) return tooLong
  }
  return null
}

/** What must be filled in before posting; a draft can leave these empty */
function postingProblem(f: NewProduct, { rows, price, stock }: PreparedProduct): FieldProblem | null {
  if (!f.isInterest && !(Number.isFinite(price) && price >= 0.01)) return { message: "Enter a price of at least ₱0.01." }
  const typedStockOk = rows.length > 0 || f.stock.trim() === "" || isWholeNumber(f.stock.trim())
  if (!f.isInterest && !(Number.isSafeInteger(stock) && stock >= 0 && typedStockOk)) return { message: "Enter a whole-number stock quantity." }
  if (f.imageFiles.length === 0) return { message: "At least one product image is required." }
  if ((f.isInterest || f.isPreOrder) && !f.sellUntil) return { message: `Set until when this ${listingKind(f.isInterest)} is open (date and time).`, field: "p-until" }
  return null
}

export type PreparedProduct = { rows: VariantDraft[]; price: number; stock: number }

/** Checks the whole form and works out the sizes, price and stock to save */
export function prepareProduct(f: NewProduct, draft: boolean, now: number): { problem: FieldProblem } | { problem: null; product: PreparedProduct } {
  if (!f.name.trim()) return { problem: { message: "Product name is required." } }
  if (!draft && !f.category) return { problem: { message: "Please select a category." } }
  const rows = rowsToSave(f, draft)
  const sizes = sizesProblem(f, rows, draft)
  if (sizes) return { problem: { message: sizes } }
  const typedPrice = rows.length ? Math.min(...rows.map((r) => parseFloat(r.price))) : parseFloat(f.price)
  const product = { rows, price: f.isInterest ? 0 : typedPrice, stock: startingStock(f, rows) }
  const missing = draft ? null : postingProblem(f, product)
  if (missing) return { problem: missing }
  if (closesBy(f.sellUntil, now)) return { problem: { message: "The closing date and time must be in the future." } }
  const limit = limitProblem(f)
  if (limit) return { problem: { message: limit.message } }
  const buyers = draft ? null : buyersMissing(f.isRestricted, f.allowedRoles)
  return buyers ? { problem: { message: buyers } } : { problem: null, product }
}

/** Says why a photo couldn't be sent, so the fix is clear (a missing upload rule, a sign-in that ran out, a weak signal…) */
export function photoUploadText(why: string): string {
  if (/row-level security|unauthorized|not allowed|403/i.test(why)) return "Photo upload was refused by the database. Ask the admin to run scripts/87_upload_policies.sql in Supabase, then try again."
  if (/jwt|expired|token/i.test(why)) return "Your sign-in expired. Sign in again, then add the product."
  if (/fetch|network|timeout/i.test(why)) return "The photo couldn't be sent. Check the internet connection and try again."
  return `Photo upload failed: ${firstFilled(why, "unknown error")}.`
}

/** Makes a photo smaller and saves it in the store's folder */
export async function uploadProductPhoto(supabase: SupabaseClient, storeId: string, original: File): Promise<{ url: string; error: null } | { url: null; error: string }> {
  const file = await compressImage(original)
  const ext = firstFilled(file.name.split(".").pop(), "jpg")
  const path = `${storeId}/${Date.now()}-${randomId()}.${ext}`
  const { error } = await supabase.storage.from("product-images").upload(path, file, { cacheControl: "3600", upsert: false })
  if (error) return { url: null, error: error.message }
  return { url: supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl, error: null }
}

/** The form's values ready to send; null values are left out */
export function toFormData(values: Record<string, string | null>): FormData {
  const formData = new FormData()
  for (const [name, value] of Object.entries(values)) if (value !== null) formData.set(name, value)
  return formData
}

const closingNeeded = (badge: string) => badge === "Interest Check" || badge === "Pre-Order"

/** What is wrong with an edited product, if anything */
export function editProblem(f: {
  name: string; photoCount: number; isRestricted: boolean; allowedRoles: string[]; hasSizes: boolean; price: string
  badge: string; preorderLimit: string; maxPerBuyer: string; sellUntil: string
  /** Same rule as the server: a live item listed before closing dates were required isn't forced */
  mustClose: boolean
  needsRequest: boolean; reason: string
}): string | null {
  if (!f.name.trim()) return "Product name is required."
  if (f.photoCount === 0) return "Keep at least one photo."
  const buyers = buyersMissing(f.isRestricted, f.allowedRoles)
  if (buyers) return buyers
  if (!f.hasSizes && !(parseFloat(f.price) >= 0)) return "Enter a valid price."
  const limit = limitProblem({ isPreOrder: f.badge === "Pre-Order", isInterest: f.badge === "Interest Check", preorderLimit: f.preorderLimit, maxPerBuyer: f.maxPerBuyer })
  if (limit) return limit.message
  if (closingNeeded(f.badge) && !f.sellUntil && f.mustClose) return `Set until when this ${listingKind(f.badge === "Interest Check")} is open (date and time).`
  return f.needsRequest && f.reason.trim().length < 3 ? "This product is live. Tell BAO why you're changing it." : null
}
