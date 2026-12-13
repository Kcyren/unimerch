import Link from "next/link"
import { ArrowRight, CalendarCheck, MessageSquareReply, Package, RotateCcw, type LucideIcon } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { cn } from "@/lib/utils"

const manilaDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })

/**
 * Store dashboards: everything waiting on the staff today, in one box. Each tile opens the page
 * where it's done. A count that can't be loaded (script not run yet) shows "—".
 */
export async function TodoToday({ storeId, basePath }: { storeId: string | null; basePath: string }) {
  if (!storeId) return null
  const supabase = await createClient()
  const count = (r: { count: number | null; error: unknown }) => (r.error ? null : r.count ?? 0)

  const [prepare, pickups, refunds, reviews] = await Promise.all([
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("seller_id", storeId).in("status", ["paid", "partially_paid"]),
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("seller_id", storeId).eq("status", "ready_for_pickup").eq("pickup_date", manilaDay()),
    supabase.from("refund_requests").select("id, orders!inner(seller_id)", { count: "exact", head: true }).eq("status", "pending").eq("orders.seller_id", storeId),
    supabase.from("product_reviews").select("id", { count: "exact", head: true }).eq("seller_id", storeId).is("seller_reply", null).is("hidden_at", null)
      .then(async (r) => r.error ? await supabase.from("product_reviews").select("id", { count: "exact", head: true }).eq("seller_id", storeId).is("seller_reply", null) : r),
  ])

  const tiles: { label: string; n: number | null; href: string; icon: LucideIcon; tone: string }[] = [
    { label: "Orders to prepare", n: count(prepare), href: `${basePath}/orders`, icon: Package, tone: "text-primary" },
    { label: "Pick-ups today", n: count(pickups), href: `${basePath}/pickups`, icon: CalendarCheck, tone: "text-emerald-700 dark:text-emerald-400" },
    { label: "Refund requests", n: count(refunds), href: `${basePath}/refunds`, icon: RotateCcw, tone: "text-orange-700 dark:text-orange-300" },
    { label: "Reviews to reply to", n: count(reviews), href: `${basePath}/reviews`, icon: MessageSquareReply, tone: "text-amber-700 dark:text-amber-300" },
  ]
  const waiting = tiles.reduce((n, t) => n + (t.n ?? 0), 0)

  return (
    <section aria-label="To do today" className="rounded-2xl border border-border bg-card p-4">
      <h2 className="flex items-baseline justify-between gap-2 font-serif text-base font-semibold">
        To do today
        <span className="font-sans text-xs font-normal text-muted-foreground">{waiting === 0 ? "Nothing waiting. Nice!" : `${waiting} thing${waiting === 1 ? "" : "s"} waiting`}</span>
      </h2>
      <ul className="mt-3 grid grid-cols-2 gap-2 xl:grid-cols-4">
        {tiles.map((t) => {
          const done = t.n === 0
          return (
            <li key={t.label}>
              <Link href={`/${t.href.slice(1)}`} className={cn("group flex h-full items-center gap-3 rounded-xl border p-3 transition hover:border-primary/40 hover:bg-muted/40",
                done ? "border-border" : "border-primary/20 bg-primary/[0.03]")}>
                <t.icon className={cn("size-5 shrink-0", done ? "text-muted-foreground/50" : t.tone)} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-xl font-semibold leading-tight", done && "text-muted-foreground")}>{t.n ?? "—"}</span>
                  <span className="block text-xs text-muted-foreground">{done ? `${t.label} · all done` : t.label}</span>
                </span>
                <ArrowRight className="size-3.5 shrink-0 text-muted-foreground/50 transition group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
