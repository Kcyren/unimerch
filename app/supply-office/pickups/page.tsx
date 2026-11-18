import { Suspense } from "react"
import { requireDashboard } from "@/lib/dashboards"
import { PickupList } from "@/components/store/pickup-list"

export default async function Page() {
  const ctx = await requireDashboard("supply_office", "orders")
  return <Suspense><PickupList ctx={ctx} /></Suspense>
}
