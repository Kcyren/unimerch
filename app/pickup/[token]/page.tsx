import Link from "next/link"
import { redirect } from "next/navigation"
import { QrCode } from "lucide-react"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase/server"
import { getCurrentUser } from "@/lib/auth"
import { getMyMemberships } from "@/lib/dashboards"
import { MODULES, canUse, type ModuleKey } from "@/lib/modules"

const STORE_MODULES: ModuleKey[] = ["seller", "cashier", "supply_office"]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A pick-up QR opened with the phone's own camera app. Store staff land on their Pick-ups page
 * with the order open (in the dashboard of the store that sold it, when they belong to it);
 * the buyer lands on their order; anyone else is told this is for store staff.
 */
export default async function PickupLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login")
  const valid = UUID.test(token)

  if (valid) {
    // The buyer scanned their own QR: show them their order
    const supabase = await createClient()
    const { data: own } = await supabase.from("orders").select("id").eq("pickup_token", token).eq("buyer_id", user.id).maybeSingle()
    if (own) redirect(`/marketplace/orders/${own.id}`)

    const desks = (await getMyMemberships(user.id)).filter((m) => STORE_MODULES.includes(m.module) && m.storeId && canUse(m, "orders"))
    if (desks.length) {
      // Prefer the dashboard of the store that sold it, so the order opens there
      let sellerId: string | null = null
      const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY
      if (url && key) {
        const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
        const { data } = await service.from("orders").select("seller_id").eq("pickup_token", token).maybeSingle()
        sellerId = (data?.seller_id as string | null) ?? null
      }
      const desk = desks.find((d) => d.storeId === sellerId) ?? desks[0]
      const next = `${MODULES[desk.module].basePath}/pickups?scan=${token}`
      redirect(`/dashboards/switch?id=${desk.id}&next=${encodeURIComponent(next)}`)
    }
  }

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-3 px-4 text-center">
      <QrCode className="size-10 text-primary" aria-hidden />
      <h1 className="font-serif text-xl font-semibold">{valid ? "This is a pick-up QR" : "Invalid pick-up QR"}</h1>
      <p className="text-sm text-muted-foreground">
        {valid
          ? "Only the store's staff can open it. If this is your order, open it from My Orders and show the QR at the counter."
          : "This QR code isn't a UniMerch pick-up code. Ask the buyer to open the order in My Orders and show the QR there."}
      </p>
      <Link href="/marketplace/orders" className="text-sm font-semibold text-primary underline underline-offset-2">Go to My Orders</Link>
    </div>
  )
}
