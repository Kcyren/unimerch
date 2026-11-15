import { requireDashboard } from "@/lib/dashboards"
import { StoreSales } from "@/components/store/store-sales"

export default async function Page() {
  const ctx = await requireDashboard("supply_office", "products")
  return <StoreSales ctx={ctx} />
}
