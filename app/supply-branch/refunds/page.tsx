import { requireDashboard } from "@/lib/dashboards"
import { RefundsPage } from "@/components/store/refunds-page"

export default async function Page() {
  const ctx = await requireDashboard("cashier", "orders")
  return <RefundsPage ctx={ctx} />
}
