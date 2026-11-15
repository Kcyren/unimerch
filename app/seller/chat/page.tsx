import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { SellerChatPanel } from "@/components/seller/chat-panel"

export default async function SellerChatPage() {
  const ctx = await requireDashboard("seller", "messages")
  const sellerId = ctx.storeId ?? ""
  const supabase = await createClient()

  const [{ data: products }, { data: members }] = await Promise.all([
    supabase.from("products").select("id, name, status, image_url").eq("seller_id", sellerId).order("created_at", { ascending: false }),
    // Everyone on this store's team: their messages are the store's side of the chat
    supabase.from("dashboard_members").select("user_id").eq("dashboard_id", ctx.dashboardId),
  ])

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading
        title="BAO Conversations"
        description="Messages from the Business Affairs Office about your product submissions."
      />
      <div className="mt-6">
        <SellerChatPanel products={products ?? []} storeId={sellerId} teamIds={[ctx.userId, ...(members ?? []).map((m) => m.user_id as string)]} />
      </div>
    </ManagementShell>
  )
}
