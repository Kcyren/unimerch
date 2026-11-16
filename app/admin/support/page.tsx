import { requireDashboard } from "@/lib/dashboards"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { SupportChat } from "@/components/support/support-chat"

export default async function AdminSupportPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const ctx = await requireDashboard("verification")
  const { t } = await searchParams
  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Support Chat" description="Messages from users who need help. Reply here, then mark it solved once the problem is fixed." />
      <div className="mt-5 max-w-3xl"><SupportChat asAdmin initialId={t ?? null} /></div>
    </ManagementShell>
  )
}
