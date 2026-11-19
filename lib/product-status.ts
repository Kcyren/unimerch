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

/**
 * Tabs for TabLinks with their counts. Empty tabs are left out (All, Live and the open tab always
 * show) so the row stays short.
 */
export function productTabLinks(items: Lite[], active: ProductTab, hrefFor: (tab: ProductTab) => string) {
  const now = new Date()
  const counts = Object.fromEntries(ORDER.map((t) => [t, 0])) as Record<ProductTab, number>
  for (const p of items) { counts.all++; counts[productTab(p, now)]++ }
  return ORDER
    .filter((t) => t === "all" || t === "live" || t === active || counts[t] > 0)
    .map((t) => ({ href: hrefFor(t), label: `${PRODUCT_TAB_LABELS[t]} (${counts[t]})`, active: t === active }))
}
