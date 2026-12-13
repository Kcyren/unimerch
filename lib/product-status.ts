import type { Fn } from "@/lib/types"

/**
 * Store Products pages: one tab per state a product can be in, so a store sees at a glance what is
 * live, waiting for BAO, still a draft, refused, or no longer selling.
 */
export type ProductTab = "all" | "live" | "pending" | "draft" | "rejected" | "pulled" | "ended" | "interest"

export const PRODUCT_TAB_LABELS: Record<ProductTab, string> = {
  all: "All", live: "Live", pending: "Pending review", draft: "Draft", rejected: "Rejected",
  pulled: "Pulled out", ended: "Sale ended", interest: "Interest checks",
}
const ORDER: ProductTab[] = ["all", "live", "pending", "draft", "interest", "ended", "rejected", "pulled"]

type Lite = { status: string; badge?: string | null; sell_until?: string | null }

/** The one tab a product belongs to. */
export function productTab(p: Lite, now = new Date()): Exclude<ProductTab, "all"> {
  if (p.status === "approved") {
    if (p.sell_until && new Date(p.sell_until) <= now) return "ended"
    return p.badge === "Interest Check" ? "interest" : "live"
  }
  if (p.status === "draft" || p.status === "rejected" || p.status === "pulled") return p.status
  return "pending"
}

export function parseProductTab(raw: string | undefined): ProductTab {
  return ORDER.includes(raw as ProductTab) ? (raw as ProductTab) : "all"
}

/** A product that sold before and stopped (ended, closed or sold out): it can be sold again */
export function canSellAgain(p: Lite & { stock?: number | null }, now = new Date()) {
  if (p.status !== "approved" || p.badge === "Interest Check") return false
  return productTab(p, now) === "ended" || p.badge === "Sold Out" || (p.badge === "Available" && Number(p.stock ?? 0) <= 0)
}

/** What kind of product it is: sold from stock, taken as a pre-order, or only asking who's interested */
export type ProductType = "all" | "available" | "preorder" | "interest"
export const PRODUCT_TYPE_LABELS: Record<ProductType, string> = { all: "All Types", available: "Available", preorder: "Pre-Order", interest: "Interest Check" }
const TYPES: ProductType[] = ["all", "available", "preorder", "interest"]

export function productType(p: { badge?: string | null }): Exclude<ProductType, "all"> {
  return p.badge === "Pre-Order" ? "preorder" : p.badge === "Interest Check" ? "interest" : "available"
}
export function parseProductType(raw: string | undefined): ProductType {
  return TYPES.includes(raw as ProductType) ? (raw as ProductType) : "all"
}
/** The type switch above the status tabs, with counts; empty types are left out */
export function productTypeLinks(items: { badge?: string | null }[], active: ProductType, hrefFor: Fn<[type: ProductType], string>) {
  const counts = Object.fromEntries(TYPES.map((t) => [t, 0])) as Record<ProductType, number>
  for (const p of items) { counts.all++; counts[productType(p)]++ }
  return TYPES
    .filter((t) => t === "all" || t === active || counts[t] > 0)
    .map((t) => ({ href: hrefFor(t), label: `${PRODUCT_TYPE_LABELS[t]} (${counts[t]})`, active: t === active }))
}

/**
 * Tabs for TabLinks with their counts. Empty tabs are left out (All, Live and the open tab always
 * show) so the row stays short.
 */
export function productTabLinks(items: Lite[], active: ProductTab, hrefFor: Fn<[tab: ProductTab], string>) {
  const now = new Date()
  const counts = Object.fromEntries(ORDER.map((t) => [t, 0])) as Record<ProductTab, number>
  for (const p of items) { counts.all++; counts[productTab(p, now)]++ }
  return ORDER
    .filter((t) => t === "all" || t === "live" || t === active || counts[t] > 0)
    .map((t) => ({ href: hrefFor(t), label: `${PRODUCT_TAB_LABELS[t]} (${counts[t]})`, active: t === active }))
}
