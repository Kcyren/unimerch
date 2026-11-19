import { Flame } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { findDeals } from "@/lib/products"
import { ProductCard } from "@/components/marketplace/product-card"
import { BackLink } from "@/components/navigation/history-nav"

export const metadata = { title: "Hot Deals" }

/** Every product on a store sale right now, biggest discount first, then the sale ending soonest. */
export default async function DealsPage() {
  const deals = await findDeals(await createClient(), 120).catch(() => [])
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <BackLink href="/marketplace" className="mb-4" />
      <h1 className="flex items-center gap-2 font-serif text-2xl font-semibold tracking-tight text-rose-700 dark:text-rose-400">
        <Flame className="size-6 text-rose-600" aria-hidden />Hot Deals
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">Products on sale right now at campus stores, biggest discount first. Some sales are only for certain buyers; the card says so.</p>
      <div className="mt-3 h-px bg-linear-to-r from-rose-400/50 via-rose-400/10 to-transparent" />
      {deals.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">No sales right now. Check back soon.</p>
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {deals.map((p) => <li key={p.id}><ProductCard product={p} /></li>)}
        </ul>
      )}
    </div>
  )
}
