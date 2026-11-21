import Link from "next/link"
import { redirect } from "next/navigation"
import { Heart } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getCurrentUser } from "@/lib/auth"
import { findProducts } from "@/lib/products"
import { ProductCard } from "@/components/marketplace/product-card"
import { BackLink } from "@/components/navigation/history-nav"

export const metadata = { title: "Saved items" }

/** Products the buyer saved with the heart (scripts/84), newest first. Products no longer sold drop out. */
export default async function SavedPage() {
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login?next=/marketplace/saved")
  const supabase = await createClient()
  const { data, error } = await supabase.from("saved_products").select("product_id, created_at").order("created_at", { ascending: false }).limit(200)
  const ids = ((data ?? []) as { product_id: string }[]).map((r) => r.product_id)
  const found = ids.length ? await findProducts(supabase, { ids, limit: 200 }).catch(() => []) : []
  const order = new Map(ids.map((id, i) => [id, i]))
  const products = found.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <BackLink href="/marketplace" className="mb-4" />
      <h1 className="flex items-center gap-2 font-serif text-2xl font-semibold tracking-tight"><Heart className="size-6 text-rose-600" aria-hidden />Saved items</h1>
      <p className="mt-1 text-sm text-muted-foreground">Things you saved for later. Tap the heart on a product to save or remove it.</p>
      <div className="mt-3 h-px bg-linear-to-r from-gold/60 via-gold/20 to-transparent" />
      {error ? (
        <p className="mt-6 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">Saved items aren&apos;t turned on yet.</p>
      ) : products.length === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          Nothing saved yet.
          <Link href="/marketplace" className="mt-2 block font-semibold text-primary hover:underline">Browse the marketplace</Link>
        </div>
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {products.map((p) => <li key={p.id}><ProductCard product={p} /></li>)}
        </ul>
      )}
    </div>
  )
}
