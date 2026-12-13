import Link from "next/link"
import { notFound } from "next/navigation"
import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ProductControl } from "@/components/bao/product-control"
import { FlagViolationForm } from "@/components/bao/flag-violation-form"
import { ShieldAlert, Store } from "lucide-react"
import { peso } from "@/lib/analytics"
import { loadVariants, priceRangeLabel } from "@/lib/variants"
import { ProductVariantSelector } from "@/components/bao/product-variant-selector"
import { ProductReviewPhotos } from "@/components/bao/product-review-photos"
import { BackLink } from "@/components/navigation/history-nav"
import { describeAllowed } from "@/lib/campus-catalog"
import { firstFilled } from "@/lib/first-filled"
import type { Variant } from "@/lib/variants"

type ProductRow = {
  id: string; name: string; description: string | null; category: string; price: number; stock: number; badge: string; status: string
  image_url: string | null; images?: string[] | null; variations?: unknown; seller_id: string
  is_restricted: boolean | null; allowed_roles: string[] | null; has_logo: boolean | null; is_royalty_product: boolean | null; royalty_amount: number | null; pulled_reason?: string | null
}

function ProductDetails({ product, variants, variations, store, violations }: { product: ProductRow; variants: Variant[]; variations: string[]; store: { id: string; org_name: string; category: string; status: string } | null; violations: { reason: string; severity: string; product_name: string | null; created_at: string }[] | null }) {
  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{product.category} · {product.badge} · status: {product.status}</p>
        <h1 className="mt-1 font-serif text-2xl font-semibold">{product.name}</h1>
        <p className="mt-1 text-2xl font-bold text-gold">{priceRangeLabel(Number(product.price), variants)}</p>
        <p className="text-sm text-muted-foreground">{product.stock} in stock</p>
      </div>

      <section>
        <h2 className="text-sm font-semibold">Description</h2>
        <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{firstFilled(product.description, "No description provided.")}</p>
      </section>

      {variants.length ? <ProductVariantSelector variants={variants} badge={product.badge} /> : <div className="rounded-lg bg-muted/40 px-3 py-2 text-sm"><p className="text-xs text-muted-foreground">Variations</p><p>{variations.length ? variations.join(", ") : "None"}</p></div>}
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-lg bg-muted/40 px-3 py-2"><dt className="text-xs text-muted-foreground">Official logo</dt><dd>{product.has_logo ? `Yes · ${product.is_royalty_product ? `${peso(Number(product.royalty_amount ?? 0))} royalty per sale` : "no royalty on new sales"}` : "No"}</dd></div>
        <div className="col-span-2 rounded-lg bg-muted/40 px-3 py-2"><dt className="text-xs text-muted-foreground">Restricted to</dt>
          <dd>{product.is_restricted ? describeAllowed(product.allowed_roles) : "Everyone"}</dd></div>
      </dl>

      <Link href={`/bao/sellers/${product.seller_id}`} className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3 hover:border-primary/30">
        <Store className="size-5 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{store?.org_name ?? "Unknown store"}</span>
          <span className="block text-xs text-muted-foreground">{store?.category ?? "Store"} · {store?.status ?? "active"} · open in Seller Monitoring</span>
        </span>
      </Link>

      <Card className="border-destructive/20">
        <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 font-serif text-base"><ShieldAlert className="size-4 text-destructive" />BAO controls</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Pull out this product</p>
            <ProductControl id={product.id} status={product.status} pulledReason={product.pulled_reason} />
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Flag the seller for a violation</p>
            <FlagViolationForm storeId={product.seller_id} productId={product.id} />
          </div>
          {(violations ?? []).length > 0 && (
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Previous violations of this store</p>
              <ul className="space-y-1 text-xs">
                {(violations ?? []).map((v, i) => (
                  <li key={i} className="rounded-md bg-destructive/5 px-2 py-1">
                    <span className="font-semibold capitalize">{v.severity}</span> · {v.product_name ? `${v.product_name}: ` : ""}{v.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

/** A product as BAO reviews it: details and description, with pull-out and flag-the-seller controls. No buying. */
export default async function BaoProductReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireDashboard("bao", "marketplace")
  const supabase = await createClient()

  const { data } = await supabase.from("products").select("*").eq("id", id).maybeSingle()
  const product = data as ProductRow | null
  if (!product) notFound()

  const [{ data: store }, { data: violations }] = await Promise.all([
    supabase.from("seller_profiles").select("id, org_name, category, status").eq("id", product.seller_id).maybeSingle(),
    supabase.from("store_violations").select("reason, severity, product_name, created_at").eq("store_id", product.seller_id).order("created_at", { ascending: false }).limit(5),
  ])
  const variations = Array.isArray(product.variations) ? (product.variations as string[]) : []
  // Each size with its own price, stock and SKU (scripts/28)
  const variantMap = await loadVariants(supabase, [product.id])
  if (!variantMap) throw new Error("Could not load product variants.")
  const variants = variantMap.get(product.id) ?? []
  const images = [...new Set([product.image_url, ...(Array.isArray(product.images) ? product.images : []), ...variants.map((variant) => variant.imageUrl)].filter((url): url is string => typeof url === "string" && !!url))]

  return (
    <ManagementShell ctx={ctx}>
      <BackLink href="/bao/browse" className="mb-3 -ml-2 rounded-lg px-2 py-1.5 font-medium text-foreground hover:bg-muted" />

      <ProductReviewPhotos name={product.name} images={images} variants={variants} badge={product.badge}>
        <ProductDetails product={product} variants={variants} variations={variations} store={store} violations={violations} />
      </ProductReviewPhotos>
    </ManagementShell>
  )
}
