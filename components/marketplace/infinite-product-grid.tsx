"use client"

import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { ProductCard, type Product } from "@/components/marketplace/product-card"
import { loadMoreProducts } from "@/app/marketplace/product-actions"
import { MARKETPLACE_PAGE_SIZE } from "@/lib/marketplace-pagination"

/** First page comes from the server; more products load as the buyer scrolls near the bottom. */
export function InfiniteProductGrid({ initial }: { initial: Product[] }) {
  const [products, setProducts] = useState(initial)
  const [done, setDone] = useState(initial.length < MARKETPLACE_PAGE_SIZE)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const sentinel = useRef<HTMLDivElement>(null)
  const busy = useRef(false)
  const count = useRef(initial.length)

  useEffect(() => {
    const el = sentinel.current
    if (!el || done || loadError) return
    const observer = new IntersectionObserver(([entry]) => { void (async () => {
      if (!entry.isIntersecting || busy.current) return
      busy.current = true
      setLoading(true)
      try {
        const next = await loadMoreProducts(count.current, MARKETPLACE_PAGE_SIZE)
        setProducts((cur) => {
          const seen = new Set(cur.map((p) => p.id))
          return [...cur, ...next.filter((p) => !seen.has(p.id))]
        })
        count.current += next.length
        if (next.length < MARKETPLACE_PAGE_SIZE) setDone(true)
      } catch (error) {
        console.error("Could not load more marketplace products", error)
        setLoadError(true)
      } finally {
        setLoading(false)
        busy.current = false
      }
    })() }, { rootMargin: "600px" })
    observer.observe(el)
    return () => observer.disconnect()
  }, [done, loadError])

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
        {products.map((p) => <ProductCard key={p.id} product={p} />)}
        {products.length === 0 && (
          <p className="col-span-full rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No approved products are available yet.</p>
        )}
      </div>
      {!done && <div ref={sentinel} className="flex h-16 items-center justify-center">{loading && <Loader2 className="size-5 animate-spin text-primary" />}</div>}
      {loadError && (
        <div role="alert" className="text-center text-sm text-destructive">
          Could not load more products.{" "}
          <button type="button" className="underline" onClick={() => setLoadError(false)}>Try again</button>
        </div>
      )}
      {done && products.length > MARKETPLACE_PAGE_SIZE && <p className="py-6 text-center text-xs text-muted-foreground">You&apos;ve seen everything for now.</p>}
    </>
  )
}
