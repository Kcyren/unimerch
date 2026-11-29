import { redirect } from "next/navigation"
import { Users } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getCurrentUser } from "@/lib/auth"
import { PickupQr } from "@/components/orders/pickup-qr"
import { PasaloAnswer } from "@/components/orders/pasalo-answer"
import { BackLink } from "@/components/navigation/history-nav"

type Row = { order_id: string; status: string; order_status: string; buyer_name: string | null; store_name: string | null; pickup_date: string | null; pickup_token: string | null; items: string | null
  /** scripts/105: the PIN once accepted, and the pick-up session (time and place) */
  pin?: string | null; pickup_session?: string | null }
const day = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })

/** Pasalo (scripts/76, 105): orders a student was asked to pick up for someone else, with the QR and the PIN once accepted. */
export default async function PasaloPage() {
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("my_pasalo")
  const rows = (error ? [] : (data ?? [])) as Row[]

  return (
    <div className="mx-auto max-w-xl px-4 py-6">
      <BackLink href="/marketplace/orders" className="mb-4" />
      <h1 className="flex items-center gap-2 font-serif text-2xl font-semibold"><Users className="size-6 text-primary" />Pasalo for friends</h1>
      <p className="mt-1 text-sm text-muted-foreground">Orders you were asked to pick up for someone. After you accept, the pick-up QR and the PIN show here, and you get the pick-up notices. Bring your school I.D.</p>
      {rows.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No pasalo requests.</p>
      ) : (
        <ul className="mt-5 space-y-4">
          {rows.map((r) => {
            const code = r.order_id.slice(0, 8).toUpperCase()
            return (
              <li key={r.order_id} className="rounded-2xl border border-border bg-card p-4 text-sm shadow-sm">
                <p className="font-semibold">For {r.buyer_name ?? "a buyer"} · {r.store_name ?? "Store"}</p>
                <p className="text-xs text-muted-foreground">Order #{code} · {r.items}</p>
                {r.status === "pending" && <PasaloAnswer orderId={r.order_id} />}
                {r.status === "used" && <p className="mt-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">Picked up. Thank you!</p>}
                {r.status === "active" && r.pin && (
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-muted/60 px-3 py-2">
                    <span className="text-xs font-semibold">PIN to give at the counter</span>
                    <span className="font-mono text-2xl font-bold tracking-[0.3em]">{r.pin}</span>
                  </div>
                )}
                {r.status === "active" && (r.pickup_token
                  ? <>
                      <p className="mt-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        Pick-up: {r.pickup_session ?? (r.pickup_date ? day(r.pickup_date) : "—")}
                      </p>
                      <PickupQr orderId={r.order_id} token={r.pickup_token} code={code} canRenew={false} />
                      <p className="mt-2 text-xs text-muted-foreground">At the counter: show this QR and your school I.D., and give the PIN{r.pin ? " above" : ` ${r.buyer_name ?? "the buyer"} sent you`}.</p>
                    </>
                  : <p className="mt-2 text-xs text-muted-foreground">Accepted. The QR shows here once the order is ready and {r.buyer_name ?? "the buyer"} has chosen a pick-up day. You&apos;ll get a notice.</p>)}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
