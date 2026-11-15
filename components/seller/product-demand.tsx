import type { ProductDemand } from "@/lib/product-demand"

export function ProductDemandSummary({ badge, sellUntil, demand, error }: {
  badge: string; sellUntil: string | null; demand?: ProductDemand; error: string | null
}) {
  return (
    <>
      {sellUntil && new Date(sellUntil) <= new Date() && <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">Sale ended · hidden from buyers</p>}
      {(badge === "Pre-Order" || (demand?.preorder_units ?? 0) > 0) && (error
        ? <p role="alert" className="text-[10px] text-destructive">Could not load pre-order totals: {error}</p>
        : <p className="text-[10px] text-muted-foreground">Paid pre-orders: {demand?.preorder_units ?? 0} items · {demand?.preorder_buyers ?? 0} buyers</p>)}
      {badge === "Interest Check" && (error
        ? <p role="alert" className="text-[10px] text-destructive">Could not load interest: {error}</p>
        : <p className="text-[10px] text-muted-foreground">Interested: {demand?.interested ?? 0} accounts</p>)}
    </>
  )
}
