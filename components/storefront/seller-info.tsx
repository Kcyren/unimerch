import Link from "next/link"
import { CalendarDays, MapPin, Star, Tag, Users } from "lucide-react"
import { CAMPUS_LABELS } from "@/lib/roles"
import { ACCENTS, storefrontHref, type Storefront } from "@/lib/storefront"
import { formatJoinDate } from "@/components/storefront/seller-header"
import { cn } from "@/lib/utils"
import { ShopClosedNotice } from "@/components/orders/shop-closed-notice"
import { firstFilled } from "@/lib/first-filled"
import { lookUp } from "@/lib/look-up"

/** About the seller: description, facts and the seller's own categories. */
export function SellerInfo({
  storefront,
  categories,
  activeCategory,
  collections = [],
  activeCollection = null,
  followers,
  baseHref,
}: {
  storefront: Storefront
  categories: { name: string; count: number }[]
  activeCategory: string | null
  /** The store's own categories (Store categories in the dashboard). When there are any, they're listed instead. */
  collections?: { id: string; name: string; productIds: string[] }[]
  activeCollection?: string | null
  followers: number
  /** Where category links point (default: the public storefront); the dashboard preview stays in place */
  baseHref?: string
}) {
  const accent = ACCENTS[storefront.theme.accent]
  const base = baseHref ?? storefrontHref(storefront.id)
  const join = (q: string) => `${base}${base.includes("?") ? "&" : "?"}${q}`
  // The store's own categories come first; without them, the marketplace categories of its products
  const items = collections.length > 0
    ? collections.map((c) => ({ key: c.id, name: c.name, count: c.productIds.length, href: join(`collection=${c.id}`), active: activeCollection === c.id }))
    : categories.map((c) => ({ key: c.name, name: c.name, count: c.count, href: join(`category=${encodeURIComponent(c.name)}`), active: activeCategory === c.name }))
  const allActive = !activeCategory && !activeCollection

  return (
    <aside className="min-w-0 space-y-4">
      <div className="rounded-2xl border border-border bg-card p-5">
        <h2 className="font-serif text-base font-semibold text-foreground">About {storefront.name}</h2>
        <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">
          {firstFilled(storefront.description, "This seller hasn't added a description yet.")}
        </p>
        <dl className="mt-4 space-y-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-2"><Star className="size-3.5 fill-gold text-gold" />
            <dd>{storefront.rating > 0 ? `${storefront.rating.toFixed(1)} out of 5 · ${storefront.ratingCount} rating${storefront.ratingCount === 1 ? "" : "s"}` : "No ratings yet"}</dd></div>
          <div className="flex items-center gap-2"><CalendarDays className="size-3.5" /><dd>Joined {formatJoinDate(storefront.joinedAt)}</dd></div>
          {storefront.campus && (
            <div className="flex items-center gap-2"><MapPin className="size-3.5" /><dd>{lookUp(CAMPUS_LABELS, storefront.campus) ?? storefront.campus}</dd></div>
          )}
          {storefront.orgCategory && <div className="flex items-center gap-2"><Tag className="size-3.5" /><dd>{storefront.orgCategory}</dd></div>}
          {storefront.pickupLocation && (
            <div className="flex items-start gap-2"><MapPin className="mt-0.5 size-3.5 shrink-0 text-gold" />
              <dd><span className="font-medium text-foreground">Pickup:</span> {storefront.pickupLocation}{storefront.pickupNotes ? <span className="block">{storefront.pickupNotes}</span> : null}</dd></div>
          )}
          <div className="flex items-center gap-2"><Users className="size-3.5" /><dd>{followers} follower{followers === 1 ? "" : "s"}</dd></div>
        </dl>
        <ShopClosedNotice storeId={storefront.id} className="mt-4" />
      </div>

      <nav aria-label="Seller categories" className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card p-5">
        <h2 className="font-serif text-base font-semibold text-foreground">Categories</h2>
        {items.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No categories yet.</p>
        ) : (
          // Phones: one row that scrolls sideways (many categories never push the products far down).
          // Larger screens: a list, scrolling inside itself when it's long.
          <div className="scrollbar-none -mx-5 mt-3 flex gap-2 overflow-x-auto px-5 lg:mx-0 lg:max-h-[26rem] lg:flex-col lg:items-stretch lg:overflow-x-visible lg:overflow-y-auto lg:px-0">
            <Link href={base} scroll={false} aria-current={allActive ? "page" : undefined}
              className={cn("flex shrink-0 items-center justify-between rounded-full border px-3 py-1 text-xs font-medium lg:rounded-lg",
                allActive ? accent.chip : "border-border text-muted-foreground hover:text-foreground")}>
              All products
            </Link>
            {items.map((c) => (
              <Link key={c.key} href={c.href} scroll={false} title={c.name} aria-current={c.active ? "page" : undefined}
                // relative: keeps the screen-reader-only count inside the pill, or it escapes the
                // sideways-scrolling row and makes the whole page wider on phones
                className={cn("relative flex max-w-[14rem] shrink-0 items-center justify-between gap-2 rounded-full border px-3 py-1 text-xs font-medium lg:max-w-none lg:rounded-lg",
                  c.active ? accent.chip : c.count === 0 ? "border-dashed border-border text-muted-foreground hover:text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
                <span className="min-w-0 truncate">{c.name}</span>{" "}
                <span className={cn("shrink-0 rounded-full px-1.5 text-[10px] font-semibold tabular-nums", c.count === 0 ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}>{c.count}<span className="sr-only"> product{c.count === 1 ? "" : "s"}</span></span>
              </Link>
            ))}
          </div>
        )}
      </nav>
    </aside>
  )
}
