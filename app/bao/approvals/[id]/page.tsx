import Link from "next/link"
import { notFound } from "next/navigation"
import { PhotoPreviewGallery } from "@/components/ui/photo-viewer"
import { BaoApprovalCard } from "@/components/bao/approval-card"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { loadVariants } from "@/lib/variants"
import { describeAllowed } from "@/lib/campus-catalog"

export default async function ReviewProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireDashboard("bao", "approvals")
  const supabase = await createClient()
  const { data: product, error } = await supabase.from("products")
    .select("id, name, description, category, price, image_url, images, stock, status, badge, created_at, seller_id, is_restricted, allowed_roles")
    .eq("id", id).maybeSingle()
  if (error) throw new Error(`Could not load product: ${error.message}`)
  if (!product) notFound()
  const [variants, storeResult] = await Promise.all([
    loadVariants(supabase, [id]),
    supabase.from("seller_profiles").select("org_name").eq("id", product.seller_id).maybeSingle(),
  ])
  if (storeResult.error) throw new Error(`Could not load seller: ${storeResult.error.message}`)
  if (!variants) throw new Error("Could not load product variants.")
  const rows = variants.get(id) ?? []
  const photos = [...new Set([product.image_url, ...(Array.isArray(product.images) ? product.images : []), ...rows.map((v) => v.imageUrl)].filter((url): url is string => typeof url === "string" && !!url))]

  return (
    <ManagementShell ctx={ctx}>
      <Link href="/bao/approvals" className="text-sm font-medium text-primary hover:underline">← Back to approvals</Link>
      <div className="mt-4"><PageHeading title="Review product" description="Review the photos and variants before making a decision." /></div>
      <div className="mt-4 space-y-1 text-sm text-muted-foreground">
        <p>Seller: <span className="font-medium text-foreground">{storeResult.data?.org_name ?? "Unknown store"}</span></p>
        <p>{product.is_restricted ? `Restricted: ${describeAllowed(product.allowed_roles ?? [])}` : "Available to all buyers"}</p>
      </div>
      <div className="mt-5">
        {product.status === "pending" ? <BaoApprovalCard product={product} variants={rows} photos={photos} /> : (
          <div className="rounded-xl border border-border bg-card p-4 text-sm">
            <p>This product is no longer awaiting review.</p>
            {photos.length > 0 && <section className="mt-4">
              <h2 className="mb-2 font-semibold">Product and variant photos</h2>
              <PhotoPreviewGallery photos={photos.map((src, index) => ({ src, alt: `${product.name} photo ${index + 1}` }))} />
            </section>}
          </div>
        )}
      </div>
    </ManagementShell>
  )
}
