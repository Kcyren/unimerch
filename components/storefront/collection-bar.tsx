import Link from "next/link"
import { cn } from "@/lib/utils"

/** The store's own categories as chips above its products: "All", then each category. */
export function CollectionBar({ collections, active, baseHref }: {
  collections: { id: string; name: string; productIds: string[] }[]
  active: string | null
  baseHref: string
}) {
  if (collections.length === 0) return null
  const chip = (on: boolean) => cn(
    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
    on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground",
  )
  return (
    <nav aria-label="Store categories" className="scrollbar-none -mx-4 mb-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
      <Link href={baseHref} scroll={false} className={chip(!active)} aria-current={!active ? "page" : undefined}>All</Link>
      {collections.map((c) => (
        <Link key={c.id} href={`${baseHref}?collection=${c.id}`} scroll={false} className={chip(active === c.id)} aria-current={active === c.id ? "page" : undefined}>
          {c.name}<span className="opacity-70">{c.productIds.length}</span>
        </Link>
      ))}
    </nav>
  )
}
