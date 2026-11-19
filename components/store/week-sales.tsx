import { TrendingDown, TrendingUp } from "lucide-react"
import type { SaleLine } from "@/lib/analytics"
import { cn } from "@/lib/utils"

const SOLD = new Set(["paid", "partially_paid", "ready_for_pickup", "completed"])
const peso = (n: number) => `₱${Math.round(n).toLocaleString()}`
const manilaDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

/**
 * Store dashboard: sales this week (Mon–Sun, Manila time) against last week, one column per day,
 * and the three best-selling products this week. Paid orders count; cancelled and refunded don't.
 */
export function WeekSales({ lines }: { lines: SaleLine[] }) {
  const today = new Date(`${manilaDay(new Date())}T00:00:00Z`)
  const monday = new Date(today); monday.setUTCDate(today.getUTCDate() - ((today.getUTCDay() + 6) % 7))
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setUTCDate(monday.getUTCDate() + i); return d.toISOString().slice(0, 10) })
  const lastMonday = new Date(monday); lastMonday.setUTCDate(monday.getUTCDate() - 7)
  const lastStart = lastMonday.toISOString().slice(0, 10)
  // Same point of last week (Mon → the same weekday), so a Tuesday isn't compared with a whole week
  const sameDayLast = new Date(today); sameDayLast.setUTCDate(today.getUTCDate() - 7)
  const lastUntil = sameDayLast.toISOString().slice(0, 10)

  const perDay = new Map(days.map((d) => [d, 0]))
  let lastWeek = 0
  const products = new Map<string, { name: string; qty: number; total: number }>()
  for (const l of lines) {
    if (!SOLD.has(l.status)) continue
    const day = manilaDay(new Date(l.createdAt))
    const amount = l.unitPrice * l.quantity
    if (perDay.has(day)) {
      perDay.set(day, (perDay.get(day) ?? 0) + amount)
      const key = l.productId ?? l.productName
      const p = products.get(key) ?? { name: l.productName, qty: 0, total: 0 }
      p.qty += l.quantity; p.total += amount
      products.set(key, p)
    } else if (day >= lastStart && day <= lastUntil) lastWeek += amount
  }
  const thisWeek = [...perDay.values()].reduce((a, b) => a + b, 0)
  const change = lastWeek > 0 ? Math.round(((thisWeek - lastWeek) / lastWeek) * 100) : null
  const max = Math.max(...perDay.values(), 1)
  const top = [...products.values()].sort((a, b) => b.total - a.total).slice(0, 3)
  const todayKey = today.toISOString().slice(0, 10)

  return (
    <section aria-labelledby="week-sales-title" className="grid gap-4 rounded-2xl border border-border bg-card p-4 md:grid-cols-[1fr_16rem]">
      <div>
        <h2 id="week-sales-title" className="font-serif text-base font-semibold">Sales this week</h2>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className="text-2xl font-semibold tabular-nums">{peso(thisWeek)}</span>
          {change !== null ? (
            <span className={cn("inline-flex items-center gap-1 text-xs font-semibold", change >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-destructive")}>
              {change >= 0 ? <TrendingUp className="size-3.5" aria-hidden /> : <TrendingDown className="size-3.5" aria-hidden />}
              {change >= 0 ? "+" : ""}{change}% vs last week so far ({peso(lastWeek)})
            </span>
          ) : <span className="text-xs text-muted-foreground">No sales at this point last week</span>}
        </p>
        {/* One column per day; hover or focus shows the amount */}
        <ul className="mt-4 grid h-28 grid-cols-7 items-end gap-1.5 border-b border-border" aria-label="Sales per day this week">
          {days.map((d, i) => {
            const v = perDay.get(d) ?? 0
            const future = d > todayKey
            return (
              <li key={d} className="group relative flex h-full flex-col justify-end" tabIndex={0} aria-label={`${DAY_NAMES[i]}: ${future ? "not yet" : peso(v)}`}>
                <span className="pointer-events-none absolute -top-6 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-foreground px-1.5 py-0.5 text-[10px] font-semibold text-background group-hover:block group-focus:block">
                  {future ? "—" : peso(v)}
                </span>
                <span className={cn("block w-full rounded-t-[4px]", d === todayKey ? "bg-primary" : "bg-primary/60")}
                  style={{ height: v > 0 ? `${Math.max(4, (v / max) * 100)}%` : "0" }} />
              </li>
            )
          })}
        </ul>
        <div className="mt-1 grid grid-cols-7 gap-1.5 text-center text-[10px] text-muted-foreground">
          {DAY_NAMES.map((n, i) => <span key={n} className={cn(days[i] === todayKey && "font-semibold text-foreground")}>{n}</span>)}
        </div>
      </div>

      <div>
        <h3 className="text-sm font-semibold">Top products this week</h3>
        {top.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">No sales yet this week.</p>
        ) : (
          <ol className="mt-2 space-y-2.5">
            {top.map((p, i) => (
              <li key={p.name} className="text-xs">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate font-medium text-foreground">{i + 1}. {p.name}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{p.qty} sold</span>
                </div>
                <span className="mt-1 block h-1.5 rounded-full bg-muted">
                  <span className="block h-full rounded-full bg-primary/70" style={{ width: `${(p.total / top[0].total) * 100}%` }} />
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  )
}
