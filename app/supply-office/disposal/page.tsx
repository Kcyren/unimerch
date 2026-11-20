import { requireDashboard } from "@/lib/dashboards"
import { DisposalPage } from "@/components/store/disposal-page"

export default async function Page() {
  const ctx = await requireDashboard("supply_office", "inventory")
  return <DisposalPage ctx={ctx} />
}
