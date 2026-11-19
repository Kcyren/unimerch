import Link from "next/link"
import Image from "@/components/ui/smart-image"
import { CalendarClock, Lightbulb, Store } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getCurrentUser } from "@/lib/auth"
import { getInterestChecks, type InterestCheck } from "@/lib/interest-checks"
import { InterestButton } from "@/components/marketplace/interest-button"
import { MessageSellerButton } from "@/components/messages/message-seller-button"
import { BackLink } from "@/components/navigation/history-nav"
import { priceRangeLabel } from "@/lib/variants"
import { untilLabel } from "@/lib/manila-time"
import { PriceEstimateTag } from "@/components/marketplace/price-estimate"

export const metadata = { title: "Interest Checks" }

/**
 * Every open Interest Check in one place. Sellers are asking "would you buy this?" before making it,
 * so buyers can't add these to the cart: they say they're interested, or ask the seller.
 */
export default async function InterestChecksPage() {
  const supabase = await createClient()
  const user = await getCurrentUser()
  const checks = await getInterestChecks(supabase, user?.id ?? null)
  const mine = checks.filter((c) => c.mine)
  const others = checks.filter((c) => !c.mine)

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <BackLink href="/marketplace" className="mb-4" />
      <h1 className="flex items-center gap-2 font-serif text-2xl font-semibold tracking-tight text-foreground">
        <Lightbulb className="size-6 text-primary" aria-hidden />Interest Checks
      </h1>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        Sellers are asking whether you&apos;d buy these before they make them. They aren&apos;t for sale yet, so there&apos;s no cart:
        tap <span className="font-medium text-foreground">I&apos;m interested</span> to be counted, or ask the seller a question.
      </p>
      <div className="mt-3 h-px bg-linear-to-r from-primary/40 via-primary/10 to-transparent" />

      {checks.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          No interest checks right now. Check back later.
        </p>
      ) : (
        <div className="mt-6 space-y-8">
          {mine.length > 0 && <Section title="You're interested" count={mine.length} checks={mine} signedIn={!!user} />}
          {others.length > 0 && <Section title={mine.length ? "More interest checks" : "Open interest checks"} count={others.length} checks={others} signedIn={!!user} />}
        </div>
      )}
    </div>
  )
}

function Section({ title, count, checks, signedIn }: { title: string; count: number; checks: InterestCheck[]; signedIn: boolean }) {
  return (
    <section>
      <h2 className="mb-3 font-serif text-lg font-semibold">{title} <span className="text-sm font-normal text-muted-foreground">· {count}</span></h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {checks.map((c) => <CheckCard key={c.id} check={c} signedIn={signedIn} />)}
      </ul>
    </section>
  )
}

function CheckCard({ check: c, signedIn }: { check: InterestCheck; signedIn: boolean }) {
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-3 shadow-sm">
      <Link href={`/marketplace/product/${c.id}`} className="flex min-w-0 gap-3">
        <span className="relative size-20 shrink-0 overflow-hidden rounded-xl bg-muted">
          <Image src={c.image} alt="" fill sizes="80px" className="object-cover" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-semibold text-foreground hover:text-primary">{c.name}</span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground"><Store className="size-3 shrink-0" /><span className="truncate">{c.seller}</span></span>
          {c.estimate ? <span className="mt-0.5 block"><PriceEstimateTag estimate={c.estimate} compact /></span>
            : c.price > 0 && <span className="mt-0.5 block text-xs text-muted-foreground">Expected price <span className="font-semibold text-foreground">{priceRangeLabel(c.price, undefined, c.priceMax)}</span></span>}
          {c.sellUntil && <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground"><CalendarClock className="size-3" />Open until {untilLabel(c.sellUntil)}</span>}
        </span>
      </Link>
      <div className="mt-auto grid gap-2 sm:grid-cols-[1fr_auto] sm:items-start">
        <InterestButton productId={c.id} signedIn={signedIn} initialInterest={c.mine} count={c.interested} compact />
        {signedIn && <MessageSellerButton productId={c.id} label="Ask seller" className="sm:w-32" compact />}
      </div>
    </li>
  )
}
