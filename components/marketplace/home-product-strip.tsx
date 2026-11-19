import Link from "next/link"
import { ChevronRight, Flame, TrendingUp } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { findBestSellers, findDeals } from "@/lib/products"
import { ProductCard, type Product } from "@/components/marketplace/product-card"

/** A titled row of product cards that scrolls sideways, with "See all". Hidden when empty. */
function Strip({ id, title, icon, note, href, products, accent }: {
  id: string; title: string; icon: React.ReactNode; note: string; href: string; products: Product[]; accent?: string
}) {
  if (products.length === 0) return null
  return (
    <section aria-labelledby={id}>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className={`flex items-center gap-2 font-serif text-xl font-semibold ${accent ?? "text-foreground"}`}>{icon}{title}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>
        </div>
        <Link href={href} className="inline-flex shrink-0 items-center gap-0.5 text-sm font-semibold text-primary hover:underline">
          See all<span className="sr-only"> {title}</span><ChevronRight className="size-4" aria-hidden />
        </Link>
      </div>
      <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
        {products.map((p) => <li key={p.id} className="w-44 shrink-0 snap-start sm:w-52"><ProductCard product={p} /></li>)}
      </ul>
    </section>
  )
}

/** Hot Deals: products on a store sale right now, biggest discount first. */
export async function HomeHotDeals() {
  const deals = await findDeals(await createClient(), 12).catch(() => [])
  const top = deals.reduce((n, d) => Math.max(n, d.percentOff), 0)
  return (
    <Strip id="home-hot-deals" title="Hot Deals" accent="text-rose-700 dark:text-rose-400" href="/marketplace/deals"
      icon={<Flame className="size-5 text-rose-600" aria-hidden />} note={`On sale now · up to ${top}% off`} products={deals} />
  )
}

/** Best sellers: the products bought most. */
export async function HomeBestSellers() {
  const best = await findBestSellers(await createClient(), 12).catch(() => [])
  return (
    <Strip id="home-best-sellers" title="Best sellers" href="/marketplace/search?sort=popular"
      icon={<TrendingUp className="size-5 text-primary" aria-hidden />} note="What other buyers picked up most" products={best} />
  )
}
