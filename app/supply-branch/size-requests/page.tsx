import { requireDashboard } from "@/lib/dashboards"
import { SizeRequestsPage } from "@/components/store/size-requests-page"

export default async function Page() {
  const ctx = await requireDashboard("cashier", "orders")
  return <SizeRequestsPage ctx={ctx} />
}
