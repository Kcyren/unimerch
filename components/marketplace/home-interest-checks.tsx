import Link from "next/link"
import Image from "@/components/ui/smart-image"
import { ChevronRight, Lightbulb } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getCurrentUser } from "@/lib/auth"
import { getInterestChecks } from "@/lib/interest-checks"
import { InterestButton } from "@/components/marketplace/interest-button"
import { PriceEstimateTag } from "@/components/marketplace/price-estimate"

/**
 * Interest Checks on the marketplace Home page: sellers asking "would you buy this?". Not for sale
 * yet, so no cart: buyers tap "I'm interested". Hidden when there are none.
 */
export async function HomeInterestChecks() {
  const supabase = await createClient()
  const user = await getCurrentUser()
  const checks = await getInterestChecks(supabase, user?.id ?? null, 12)
  if (checks.length === 0) return null

  return (
    <section aria-labelledby="home-interest-checks">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="home-interest-checks" className="flex items-center gap-2 font-serif text-xl font-semibold text-foreground">
            <Lightbulb className="size-5 text-primary" aria-hidden />Interest Checks
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Not for sale yet. Tell the seller you&apos;d buy it.</p>
        </div>
        <Link href="/marketplace/interest-checks" className="inline-flex shrink-0 items-center gap-0.5 text-sm font-semibold text-primary hover:underline">
          See all<span className="sr-only"> Interest Checks</span><ChevronRight className="size-4" aria-hidden />
        </Link>
      </div>
      <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
        {checks.map((c) => (
          <li key={c.id} className="flex w-44 shrink-0 snap-start flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <Link href={`/marketplace/product/${c.id}`} className="group block">
              <span className="relative block aspect-square bg-muted">
                <Image src={c.image} alt="" fill sizes="176px" className="object-cover" />
              </span>
              <span className="block px-3 pt-2">
                <span className="line-clamp-2 text-sm font-semibold leading-snug text-foreground group-hover:text-primary">{c.name}</span>
                <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{c.seller}</span>
              </span>
            </Link>
            {c.estimate && <div className="px-3"><PriceEstimateTag estimate={c.estimate} compact /></div>}
            <div className="mt-auto p-3 pt-2">
              <InterestButton productId={c.id} signedIn={!!user} initialInterest={c.mine} count={c.interested} compact />
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
