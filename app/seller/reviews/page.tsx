import { requireDashboard } from "@/lib/dashboards"
import { ReviewsPage } from "@/components/store/reviews-page"

export default async function Page() {
  const ctx = await requireDashboard("seller", "products")
  return <ReviewsPage ctx={ctx} />
}
