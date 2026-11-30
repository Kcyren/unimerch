import Link from "next/link"
import { ChevronRight, Flame, RotateCcw, Sparkles, TrendingUp } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { findProducts } from "@/lib/products"
import { findShopBestSellers, findShopDeals, findShopNewArrivals } from "@/lib/public-data"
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
      {/* scroll-px keeps the page's side space when a card snaps into place; each card fills its slot so the row lines up */}
      <ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:scroll-px-0 sm:px-0">
        {products.map((p) => <li key={p.id} className="flex w-44 shrink-0 snap-start sm:w-52 [&>*]:w-full"><ProductCard product={p} /></li>)}
      </ul>
    </section>
  )
}

/** Hot Deals: products on a store sale right now, biggest discount first. */
export async function HomeHotDeals() {
  const deals = await findShopDeals(12).catch(() => [])
  const top = deals.reduce((n, d) => Math.max(n, d.percentOff), 0)
  return (
    <Strip id="home-hot-deals" title="Hot Deals" accent="text-rose-700 dark:text-rose-400" href="/marketplace/deals"
      icon={<Flame className="size-5 text-rose-600" aria-hidden />} note={`On sale now · up to ${top}% off`} products={deals} />
  )
}

/** New arrivals: listed in the last week, newest first (each card also says "New"). Hidden when none. */
export async function HomeNewArrivals() {
  const fresh = await findShopNewArrivals(12).catch(() => [])
  return (
    <Strip id="home-new-arrivals" title="New arrivals" accent="text-emerald-700 dark:text-emerald-400" href="/marketplace/search?sort=newest"
      icon={<Sparkles className="size-5 text-emerald-600" aria-hidden />} note="Just listed this week" products={fresh} />
  )
}

/** Best sellers: the products bought most. */
export async function HomeBestSellers() {
  const best = await findShopBestSellers(12).catch(() => [])
  return (
    <Strip id="home-best-sellers" title="Best sellers" href="/marketplace/search?sort=popular"
      icon={<TrendingUp className="size-5 text-primary" aria-hidden />} note="What other buyers picked up most" products={best} />
  )
}

/** Buy again: things the signed-in buyer picked up before that are still sold. Hidden for visitors. */
export async function HomeBuyAgain() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data } = await supabase.from("order_items").select("product_id, orders!inner(buyer_id, status, created_at)")
    .eq("orders.buyer_id", user.id).eq("orders.status", "completed").not("product_id", "is", null)
    .order("created_at", { referencedTable: "orders", ascending: false }).limit(60)
  const ids = [...new Set(((data ?? []) as { product_id: string }[]).map((r) => r.product_id))].slice(0, 12)
  if (ids.length === 0) return null
  const products = await findProducts(supabase, { ids, limit: 12 }).catch(() => [])
  return (
    <Strip id="home-buy-again" title="Buy again" href="/marketplace/orders?tab=completed"
      icon={<RotateCcw className="size-5 text-primary" aria-hidden />} note="Things you picked up before" products={products} />
  )
}
