import { requireDashboard } from "@/lib/dashboards"
import { OfficeHome } from "@/components/store/office-home"

/** A Supply Office branch — secondary seller of uniforms and university merchandise for its campus / department. */
export default async function CashierPage() {
  const ctx = await requireDashboard("cashier")
  return (
    <OfficeHome
      ctx={ctx}
      title={ctx.dashboardName}
      description="Uniforms and university merchandise sold by this Supply Office branch: stock, sales, orders and restricted items."
    />
  )
}
