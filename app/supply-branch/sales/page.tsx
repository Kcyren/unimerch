import { requireDashboard } from "@/lib/dashboards"
import { StoreSales } from "@/components/store/store-sales"

export default async function Page() {
  const ctx = await requireDashboard("cashier", "products")
  return <StoreSales ctx={ctx} />
}
