import { createClient } from "@/lib/supabase/server"
import { notFound } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import Link from "next/link"
import { cn } from "@/lib/utils"
import { ProductPurchasePanel } from "@/components/marketplace/product-purchase-panel"
import { SellerVisitBar } from "@/components/storefront/seller-visit-bar"
import { MessageSellerButton } from "@/components/messages/message-seller-button"
import { ProductReviews } from "@/components/reviews/product-reviews"
import { Stars } from "@/components/reviews/stars"
import { SellerProductCarousel } from "@/components/storefront/seller-product-carousel"
import { getStorefront, storefrontHref } from "@/lib/storefront"
import { loadVariants } from "@/lib/variants"
import { BackLink } from "@/components/navigation/history-nav"
import { InterestButton } from "@/components/marketplace/interest-button"
import { StorePickupRules } from "@/components/orders/pickup-rules"
import { PriceEstimateTag } from "@/components/marketplace/price-estimate"
import { getEstimates, getInterestCount } from "@/lib/interest-checks"
import { ProductDescription } from "@/components/marketplace/product-description"
import { Clock } from "lucide-react"
import { untilLabel } from "@/lib/manila-time"
import { BackInStockButton, SaveProductButton, SizeGuideBox, type SizeGuide } from "@/components/marketplace/product-extras"
import { SpecialSizeRequest } from "@/components/marketplace/special-size-request"
import { lookUp } from "@/lib/look-up"
import type { User } from "@supabase/supabase-js"
import type { Variant } from "@/lib/variants"
import type { Storefront } from "@/lib/storefront"
import type { SupabaseClient } from "@supabase/supabase-js"

const BADGE_STYLES: Record<string, string> = {
  "Available":      "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30",
  "Pre-Order":      "bg-gold/15 text-amber-800 dark:text-amber-300 border border-gold/30",
  "Interest Check": "bg-primary/10 text-primary border border-primary/20",
  "Sold Out":       "bg-muted text-muted-foreground border border-border",
}

function ProductHeading({ product, perBuyer, slotsLeft, rating, sellerHref, sellerName, user, soldOut, variants }: { product: { id: any; name: any; description: any; category: any; price: any; final_price: any; is_royalty_product: any; image_url: any; images: any; badge: any; stock: any; seller_id: any; variations: any; sell_until: any }; perBuyer: { max: number; left: number | null } | null; slotsLeft: number | null; rating: { rating_avg: any; rating_count: any } | null; sellerHref: string; sellerName: string; user: User | null; soldOut: boolean; variants: Variant[] }) {
  return (
    <div>
      <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold", lookUp(BADGE_STYLES, product.badge) ?? BADGE_STYLES.Available)}>
        {product.badge}
      </span>
      <h1 className="mt-2 font-serif text-2xl font-semibold tracking-tight text-foreground">{product.name}</h1>
      {product.sell_until && (
        <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-foreground">
          <Clock className="size-4 text-gold" />
          {product.badge === "Interest Check" ? "Interest check open until" : product.badge === "Pre-Order" ? "Pre-orders open until" : "Available until"} {untilLabel(product.sell_until)}
        </p>
      )}
      {perBuyer && (
        <p className={cn("mt-1 text-sm", perBuyer.left === 0 ? "font-semibold text-destructive" : "text-muted-foreground")}>
          Limit: {perBuyer.max} per buyer{perBuyer.left === 0 ? " · you've reached it" : perBuyer.left !== null && perBuyer.left < perBuyer.max ? ` · you can still get ${perBuyer.left}` : ""}
        </p>
      )}
      {slotsLeft !== null && (
        <p className={cn("mt-1 text-sm font-semibold", slotsLeft === 0 ? "text-destructive" : "text-amber-700 dark:text-amber-300")}>
          {slotsLeft === 0 ? "Pre-orders are full" : `Only ${slotsLeft} pre-order slot${slotsLeft === 1 ? "" : "s"} left`}
        </p>
      )}
      {rating && rating.rating_count > 0 && (
        <a href="#reviews" className="mt-1 inline-flex items-center gap-1.5 text-sm hover:underline">
          <Stars value={Number(rating.rating_avg)} size="xs" />
          <span className="font-medium">{Number(rating.rating_avg).toFixed(1)}</span>
          <span className="text-muted-foreground">({rating.rating_count} review{rating.rating_count === 1 ? "" : "s"})</span>
        </a>
      )}
      {/* Buyers know the pick-up window and the penalty before they buy */}
      {product.badge !== "Interest Check" && <div className="mt-3"><StorePickupRules storeId={product.seller_id} /></div>}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <Link href={sellerHref} className="text-sm text-muted-foreground hover:text-primary hover:underline">Sold by {sellerName}</Link>
        <SaveProductButton productId={product.id} signedIn={!!user} />
      </div>
      {soldOut && <div className="mt-3"><BackInStockButton productId={product.id} signedIn={!!user} /></div>}
      {/* Pre-orders: ask the store for a size it doesn't list (scripts/92) */}
      {product.badge === "Pre-Order" && <SpecialSizeRequest productId={product.id} productName={product.name} signedIn={!!user} sizes={variants.filter((v) => !/\(special\)/.test(v.name)).map((v) => v.name)} />}
    </div>
  )
}

function loadProductOptions(storefront: Storefront | null, product: { id: any; name: any; description: any; category: any; price: any; final_price: any; is_royalty_product: any; image_url: any; images: any; badge: any; stock: any; seller_id: any; variations: any; sell_until: any }, variantMap: Map<string, Variant[]> | null) {
  const sellerName = storefront?.name ?? "Campus Seller"
  const sellerHref = storefrontHref(product.seller_id)
  // Buyers pay the listed price; the logo royalty is deducted from the seller's earnings and goes to BAO.
  const displayPrice = Number(product.price)
  const variations: string[] = Array.isArray(product.variations) ? product.variations : []
  const variants = variantMap?.get(product.id) ?? []
  // Sold out (every size): buyers can ask to be told when it's back (scripts/84)
  const soldOut = product.badge !== "Interest Check" && product.badge !== "Pre-Order"
    && (variants.length ? variants.every((v) => v.stock <= 0) : Number(product.stock ?? 0) <= 0)
  return { sellerName, sellerHref, displayPrice, variations, variants, soldOut }
}

async function loadInterest(product: { id: any; name: any; description: any; category: any; price: any; final_price: any; is_royalty_product: any; image_url: any; images: any; badge: any; stock: any; seller_id: any; variations: any; sell_until: any }, user: User | null, supabase: SupabaseClient) {
  const interestResult = product.badge === "Interest Check" && user
    ? await supabase.from("product_interests").select("product_id").eq("product_id", product.id).eq("user_id", user.id).maybeSingle()
    : null
  if (interestResult?.error) throw new Error(`Could not load your interest: ${interestResult.error.message}`)
  const interestCount = product.badge === "Interest Check" ? await getInterestCount(supabase, product.id) : null
  const estimate = product.badge === "Interest Check" ? (await getEstimates(supabase, [product.id])).get(product.id) ?? null : null
  return { interestResult, interestCount, estimate }
}

async function loadBuyerLimit({ product, supabase, user, perBuyer }: { product: { id: any; name: any; description: any; category: any; price: any; final_price: any; is_royalty_product: any; image_url: any; images: any; badge: any; stock: any; seller_id: any; variations: any; sell_until: any }; supabase: SupabaseClient; user: User | null; perBuyer: { max: number; left: number | null } | null }) {
  if (product.badge !== "Interest Check") {
    const { data: lim, error: limError } = await supabase.from("products").select("max_per_buyer").eq("id", product.id).maybeSingle()
    if (!limError && lim?.max_per_buyer) {
      const max = Number(lim.max_per_buyer)
      const { data: had } = user ? await supabase.rpc("bought_by_me", { p_product: product.id }) : { data: null }
      perBuyer = { max, left: typeof had === "number" ? Math.max(0, max - had) : null }
    }
  }
  return perBuyer
}

async function loadProduct(params: Promise<{ id: string }>) {
  const { id } = await params
  const supabase = await createClient()

  const { data: product, error: productError } = await supabase
    .from("products")
    .select("id, name, description, category, price, final_price, is_royalty_product, image_url, images, badge, stock, seller_id, variations, sell_until")
    .eq("id", id)
    .eq("status", "approved")
    .maybeSingle()

  // notFound() also covers restricted products the signed-in viewer isn't verified for — the
  // "approved products are public" RLS policy in scripts/5_seller_ecosystem.sql simply omits the row.
  if (productError) throw new Error(`Could not load product: ${productError.message}`)
  if (!product) notFound()
  if (product.sell_until && new Date(product.sell_until) <= new Date()) notFound()
  return { supabase, product }
}

async function loadSlotsLeft(product: { id: any; name: any; description: any; category: any; price: any; final_price: any; is_royalty_product: any; image_url: any; images: any; badge: any; stock: any; seller_id: any; variations: any; sell_until: any }, supabase: SupabaseClient) {
  let slotsLeft: number | null = null
  if (product.badge === "Pre-Order") {
    const { data: lim } = await supabase.from("products").select("preorder_limit").eq("id", product.id).maybeSingle()
    if (lim?.preorder_limit) {
      const { data: taken } = await supabase.rpc("preorder_taken", { p_product: product.id })
      if (typeof taken === "number") slotsLeft = Math.max(0, Number(lim.preorder_limit) - taken)
    }
  }
  return slotsLeft
}

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { supabase, product } = await loadProduct(params)

  // Everything else only needs the product, so it is fetched together rather than one after another.
  //  • The seller is the store that owns this product (products.seller_id) — never the viewer.
  //  • Each size is its own variant with its own price, stock, SKU and image (scripts/28); before that
  //    script, sizes are names only and share the product's price and stock.
  //  • price_max / rating_avg / rating_count arrive with scripts/28 and 26 — separate queries so older
  //    databases still load the page.
  const [storefront, variantMap, { data: range }, { data: rating }, { data: relatedRows, error: relatedError }, { data: { user } }, { data: extraRow }] = await Promise.all([
    getStorefront(supabase, product.seller_id),
    loadVariants(supabase, [product.id]),
    supabase.from("products").select("price_max").eq("id", product.id).maybeSingle(),
    supabase.from("products").select("rating_avg, rating_count").eq("id", product.id).maybeSingle(),
    supabase
      .from("products")
      .select("id, name, price, final_price, is_royalty_product, image_url, stock")
      .eq("seller_id", product.seller_id)
      .eq("status", "approved")
      .or(`sell_until.is.null,sell_until.gt.${new Date().toISOString()}`)
      .neq("id", product.id)
      .limit(10),
    supabase.auth.getUser(),
    // "Also show in" categories (scripts/95); none before that
    supabase.from("products").select("extra_categories").eq("id", product.id).maybeSingle(),
  ])
  if (relatedError) throw new Error(`Could not load related products: ${relatedError.message}`)
  const { interestResult, interestCount, estimate } = await loadInterest(product, user, supabase)
  // Pre-order limit (scripts/48): how many slots are left. Ignored before the script.
  let slotsLeft = await loadSlotsLeft(product, supabase)
  // Max per buyer (scripts/55): the limit and, signed in, how many this buyer can still get
  let perBuyer: { max: number; left: number | null } | null = null
  perBuyer = await loadBuyerLimit({ product, supabase, user, perBuyer })
  const { sellerName, sellerHref, displayPrice, variations, variants, soldOut } = loadProductOptions(storefront, product, variantMap)
  // The store's size chart (scripts/84; none before it is run)
  const { data: guideRow } = await supabase.from("products").select("size_guide").eq("id", product.id).maybeSingle()
    .then((r) => r, () => ({ data: null }))
  const sizeGuide: SizeGuide = (guideRow as { size_guide?: SizeGuide } | null)?.size_guide ?? null

  const relatedProducts = relatedRows.map((p) => ({
    id: p.id,
    name: p.name,
    price: Number(p.price),
    image_url: p.image_url,
    stock: p.stock,
  }))

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <BackLink href="/marketplace" className="mb-6" />

      <ProductPurchasePanel
        images={Array.isArray(product.images) ? product.images.filter((u: unknown): u is string => typeof u === "string" && !!u) : []}
        product={{
          id: product.id, name: product.name, seller: sellerName, sellerId: product.seller_id,
          price: displayPrice, priceMax: range?.price_max != null ? Number(range.price_max) : null,
          image: product.image_url ?? "/placeholder.jpg", badge: product.badge as "Available" | "Pre-Order" | "Interest Check" | "Sold Out",
        }}
        options={{ variants, legacySizes: variants.length ? [] : variations, stock: product.stock }}
        maxQty={perBuyer ? perBuyer.left ?? perBuyer.max : undefined}
        interest={product.badge === "Interest Check" ? <>{estimate && <p className="mb-2"><PriceEstimateTag estimate={estimate} /></p>}<InterestButton productId={product.id} signedIn={!!user} initialInterest={!!interestResult?.data} count={interestCount} /></> : undefined}
        header={
          <ProductHeading product={product} perBuyer={perBuyer} slotsLeft={slotsLeft} rating={rating} sellerHref={sellerHref} sellerName={sellerName} user={user} soldOut={soldOut} variants={variants} />
        }
        details={
          <>
            {product.is_royalty_product && (
              <p className="-mt-2 text-xs text-muted-foreground">Official university merch — includes a BAO royalty</p>
            )}
            {product.description && (
              <ProductDescription text={product.description} />
            )}
            <SizeGuideBox guide={sizeGuide} />
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span>Category:</span>
              {[product.category, ...((extraRow?.extra_categories as string[] | null | undefined) ?? [])].map((c) => (
                <Link key={c} href={`/marketplace/search?category=${encodeURIComponent(c)}`}><Badge variant="secondary">{c}</Badge></Link>
              ))}
            </div>
          </>
        }
        footer={<MessageSellerButton productId={product.id} />}
      />

      <ProductReviews productId={product.id} storeName={sellerName} />

      {storefront && <SellerVisitBar storefront={storefront} />}

      <SellerProductCarousel products={relatedProducts} sellerHref={sellerHref} sellerName={sellerName} />
    </div>
  )
}
