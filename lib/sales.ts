/**
 * Store sales (scripts/53): the rules for who gets a sale price and how much of it.
 * Kept free of imports so it runs the same in the browser, on the server and in tests.
 * Checkout (app/marketplace/checkout/actions.ts) is the only place a price is actually decided.
 */

export type SaleBuyerType = "student" | "faculty" | "staff" | "guest"

export type StoreSale = {
  id: string
  store_id: string
  name: string
  percent_off: number
  starts_at: string
  ends_at: string
  /** Empty = everyone. student/faculty/staff mean VERIFIED members; guest = everyone else */
  buyer_types: string[]
  campuses: string[]
  colleges: string[]
  max_per_buyer: number | null
  max_units: number | null
  ended_early_at: string | null
  ended_reason?: string | null
}

export type SaleBuyer = {
  affiliation?: string | null
  is_identity_verified?: boolean | null
  campus?: string | null
  department?: string | null
} | null

export const SALE_BUYER_TYPES: { id: SaleBuyerType; label: string; plural: string }[] = [
  { id: "student", label: "Student", plural: "students" },
  { id: "faculty", label: "Faculty", plural: "faculty" },
  { id: "staff", label: "Staff", plural: "staff" },
  { id: "guest", label: "Guest", plural: "guests" },
]

/** Verified students, faculty and staff count as such; everyone else (or signed out) is a guest. */
export function saleBuyerType(buyer: SaleBuyer): SaleBuyerType {
  const a = buyer?.affiliation
  return buyer?.is_identity_verified && (a === "student" || a === "faculty" || a === "staff") ? a : "guest"
}

/** Main and Baribag are one campus for stores (lib/campus-catalog.ts effectiveCampus) */
const sameCampus = (c: string | null | undefined) => (c === "sorsogon_city_baribag" ? "sorsogon_city_main" : c ?? "")

/** Price after the discount, to the centavo */
export function salePrice(price: number, percentOff: number) {
  return Math.round(Number(price) * (100 - percentOff)) / 100
}

export function isRunning(sale: Pick<StoreSale, "starts_at" | "ends_at" | "ended_early_at">, now = Date.now()) {
  return !sale.ended_early_at && new Date(sale.starts_at).getTime() <= now && now < new Date(sale.ends_at).getTime()
}

export type SaleStatus = "scheduled" | "live" | "ended"
export function saleStatus(sale: Pick<StoreSale, "starts_at" | "ends_at" | "ended_early_at">, now = Date.now()): SaleStatus {
  if (sale.ended_early_at || new Date(sale.ends_at).getTime() <= now) return "ended"
  return new Date(sale.starts_at).getTime() > now ? "scheduled" : "live"
}

/** Which rule (if any) keeps this buyer out of the sale */
export function saleBlock(sale: Pick<StoreSale, "buyer_types" | "campuses" | "colleges">, buyer: SaleBuyer): "type" | "campus" | "college" | null {
  if (sale.buyer_types.length && !sale.buyer_types.includes(saleBuyerType(buyer))) return "type"
  if (sale.campuses.length && !sale.campuses.map(sameCampus).includes(sameCampus(buyer?.campus))) return "campus"
  if (sale.colleges.length && !sale.colleges.includes(buyer?.department ?? "")) return "college"
  return null
}

/**
 * How many of `quantity` pieces get the sale price, given what was already sold at it.
 * `used.total` = all buyers, `used.mine` = this buyer. Never negative.
 */
export function salePieces(sale: Pick<StoreSale, "max_per_buyer" | "max_units">, quantity: number, used: { total: number; mine: number }) {
  let allowed = quantity
  if (sale.max_per_buyer != null) allowed = Math.min(allowed, sale.max_per_buyer - used.mine)
  if (sale.max_units != null) allowed = Math.min(allowed, sale.max_units - used.total)
  return Math.max(0, allowed)
}

/** "−20%" */
export const percentLabel = (sale: Pick<StoreSale, "percent_off">) => `−${sale.percent_off}%`

export type QuoteLine = { productId: string; sellerId?: string | null; unitPrice: number; quantity: number }
export type LineQuote = {
  /** What the buyer pays for the whole line */
  total: number
  /** The line at normal price */
  original: number
  /** Pieces that get the sale price (the rest are normal price) */
  salePieces: number
  sale: StoreSale | null
}

/**
 * The same split checkout makes on the server: each line's pieces at the sale price, in cart order,
 * within the per-buyer and total limits. `used` = pieces already sold at each sale's price.
 */
export function quoteLines(lines: QuoteLine[], sales: Map<string, StoreSale>, buyer: SaleBuyer, used: Map<string, { total: number; mine: number }>): LineQuote[] {
  const running = new Map(used)
  return lines.map((l) => {
    const original = Math.round(l.unitPrice * l.quantity * 100) / 100
    const sale = sales.get(l.productId) ?? null
    if (!sale || saleBlock(sale, buyer) || (l.sellerId && sale.store_id !== l.sellerId)) return { total: original, original, salePieces: 0, sale: null }
    const u = running.get(sale.id) ?? { total: 0, mine: 0 }
    const pieces = salePieces(sale, l.quantity, u)
    running.set(sale.id, { total: u.total + pieces, mine: u.mine + pieces })
    const total = Math.round((salePrice(l.unitPrice, sale.percent_off) * pieces + l.unitPrice * (l.quantity - pieces)) * 100) / 100
    return { total, original, salePieces: pieces, sale: pieces > 0 ? sale : null }
  })
}
