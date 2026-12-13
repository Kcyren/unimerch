import type { ReactNode } from "react"
import { ProductThumb } from "@/components/ui/product-thumb"
import { AlertTriangle, ChevronDown, PackageX } from "lucide-react"
import { cn } from "@/lib/utils"
import { PagedRows } from "@/components/ui/paged-rows"
import { must } from "@/lib/must"
import type { Fn } from "@/lib/types"

export const LOW_STOCK = 5

export type StockSize = { id: string; name: string; stock: number; sku?: string | null; options?: Record<string, string> | null; image?: string | null; price?: number | null }
type DesignGroup = { design: string | null; image: string | null; rows: (StockSize & { color: string; size: string })[] }

/** Sizes of a product with Design/Color/Size options, grouped by design ("Design" option, else the first one). */
function designGroups(sizes: StockSize[]): DesignGroup[] {
  const keyOf = (s: StockSize) => {
    const keys = Object.keys(s.options ?? {})
    return keys.length < 2 ? null : keys.find((k) => k.trim().toLowerCase() === "design") ?? keys[0]
  }
  if (sizes.some((s) => keyOf(s) === null)) return [{ design: null, image: null, rows: sizes.map((s) => ({ ...s, color: "", size: s.name })) }]
  const groups = new Map<string, DesignGroup>()
  for (const s of sizes) {
    const k = must(keyOf(s))
    const chosen = s.options ?? {}
    const design = chosen[k]
    const g = groups.get(design) ?? { design, image: null, rows: [] }
    g.image ??= s.image ?? null
    const rest = Object.entries(chosen).filter(([key]) => key !== k)
    const pick = (n: string) => rest.find(([key]) => key.trim().toLowerCase() === n)?.[1] ?? ""
    const other = rest.filter(([key]) => !["color", "size"].includes(key.trim().toLowerCase())).map(([, v]) => v).join(" / ")
    g.rows.push({ ...s, color: [pick("color"), other].filter(Boolean).join(" / "), size: pick("size") })
    groups.set(design, g)
  }
  return [...groups.values()]
}
/** One row per color: its sizes with their stock, and the color's total. */
function colorRows(rows: DesignGroup["rows"]) {
  const map = new Map<string, { color: string; image: string | null; total: number; rows: DesignGroup["rows"] }>()
  for (const r of rows) {
    const c = map.get(r.color) ?? { color: r.color, image: null, total: 0, rows: [] }
    c.image ??= r.image ?? null
    c.total += r.stock
    c.rows.push(r)
    map.set(r.color, c)
  }
  return [...map.values()]
}
/**
 * One row per variant: what it is (color, size / option), its exact price, how many are in stock,
 * and (stores) its own action at the end. The color's photo shows on its first row. BAO: view only.
 */
function VariantTable({ rows, noStock, lowAt, action }: { rows: DesignGroup["rows"]; noStock: boolean; lowAt: number; action?: Fn<[s: StockSize], ReactNode> }) {
  const money = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const showColor = rows.some((r) => r.color)
  const showPrice = rows.some((r) => r.price != null)
  const ordered = colorRows(rows).flatMap((c) => c.rows)
  return (
    <table className="w-full min-w-[22rem] text-left text-sm">
      <thead>
        <tr className="border-b border-border text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {showColor && <th className="py-1.5 pr-3 font-medium">Color</th>}
          <th className="py-1.5 pr-3 font-medium">Size / option</th>
          {showPrice && <th className="py-1.5 pr-3 text-right font-medium">Price</th>}
          <th className={cn("py-1.5 text-right font-medium", action && "pr-3")}>Stock</th>
          {action && <th className="py-1.5 text-right font-medium"><span className="sr-only">Action</span></th>}
        </tr>
      </thead>
      <tbody>
        {ordered.map((r, i) => {
          const first = i === 0 || ordered[i - 1].color !== r.color
          return (
            <tr key={r.id} className={cn("border-t", first ? "border-border" : "border-border/40")}>
              {showColor && (
                <td className="py-1.5 pr-3">
                  {first && <span className="flex items-center gap-2">
                    {r.image ? <ProductThumb src={r.image} alt="" size="xs" /> : <span className="size-8" />}
                    <span className="font-semibold">{r.color || "—"}</span>
                  </span>}
                </td>
              )}
              <td className="py-1.5 pr-3">{r.size || r.name || "—"}</td>
              {showPrice && <td className="py-1.5 pr-3 text-right font-semibold tabular-nums">{r.price != null ? money(r.price) : "—"}</td>}
              <td className={cn("py-1.5 text-right tabular-nums", action && "pr-3",
                noStock ? "text-muted-foreground" : r.stock === 0 ? "font-semibold text-destructive" : r.stock <= lowAt ? "font-semibold text-amber-600 dark:text-amber-400" : "")}>
                {noStock ? "No stock yet" : r.stock === 0 ? "Out of stock" : r.stock.toLocaleString()}
              </td>
              {action && <td className="py-1 text-right"><span className="inline-flex justify-end">{action(r)}</span></td>}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export type StockItem = {
  id: string; name: string; image: string | null; subtitle?: ReactNode; royalty?: number | null; stock: number; sizes: StockSize[]
  /** Where the name links to (e.g. BAO's product page) */
  href?: string
  /** Pre-orders and interest checks have no stock by design: no warning, and this label instead */
  noStockLabel?: string | null
  /** false: not for sale right now (draft, in review, ended, marked Sold Out), so stock isn't urgent */
  watch?: boolean
}

export type StockAlert = { level: "out" | "low"; label: string; detail: string } | null

/**
 * What needs the store's attention on a product, shown on its photo so it's seen while scrolling:
 * the whole product out or low, or else some of its sizes out or low.
 */
export function stockAlert(item: { stock: number; sizes: { stock: number }[]; noStockLabel?: string | null; watch?: boolean }, lowAt = LOW_STOCK): StockAlert {
  if (!!item.noStockLabel || item.watch === false) return null
  if (item.stock === 0) return { level: "out", label: "Out", detail: "Out of stock: buyers can't order it" }
  if (item.stock <= lowAt) return { level: "low", label: "Low", detail: `Almost out: ${item.stock} left` }
  const out = item.sizes.filter((s) => s.stock === 0).length
  if (out) return { level: "out", label: `${out} out`, detail: `${out} ${out === 1 ? "size is" : "sizes are"} out of stock` }
  const low = item.sizes.filter((s) => s.stock <= lowAt).length
  if (low) return { level: "low", label: `${low} low`, detail: `${low} ${low === 1 ? "size is" : "sizes are"} almost out` }
  return null
}

const ALERT_TONE = {
  out: { bar: "bg-destructive text-white", edge: "border-l-destructive", ring: "ring-destructive" },
  low: { bar: "bg-amber-500 text-black", edge: "border-l-amber-500", ring: "ring-amber-500" },
}

/** The product photo with its warning across the bottom (red: out, amber: almost out) */
export function AlertThumb({ src, alt, alert, size = "md" }: { src: string | null; alt: string; alert: StockAlert; size?: "xs" | "md" | "lg" }) {
  if (!alert) return <ProductThumb src={src} alt={alt} size={size} />
  const tone = ALERT_TONE[alert.level]
  const Icon = alert.level === "out" ? PackageX : AlertTriangle
  return (
    <span className="relative flex shrink-0" title={alert.detail}>
      <ProductThumb src={src} alt={alt} size={size} className={cn("ring-2 ring-offset-1 ring-offset-card", tone.ring)} />
      {size === "xs"
        ? <span className={cn("absolute -right-1 -top-1 flex size-3.5 items-center justify-center rounded-full", tone.bar)}><Icon className="size-2.5" aria-hidden /></span>
        : <span className={cn("absolute inset-x-0 bottom-0 flex items-center justify-center gap-0.5 rounded-b-lg py-px text-[9px] font-bold uppercase leading-tight", tone.bar)}>
            <Icon className="size-2.5 shrink-0" aria-hidden />{alert.label}
          </span>}
      <span className="sr-only">{alert.detail}</span>
    </span>
  )
}

/** "12 in stock" / "Low · 3" / "Out of stock" */
export function StockPill({ n, className, lowAt = LOW_STOCK }: { n: number; className?: string; lowAt?: number }) {
  const [label, tone] = n === 0 ? ["Out of stock", "bg-destructive/10 text-destructive"]
    : n <= lowAt ? [`Low · ${n}`, "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"]
    : [`${n} in stock`, "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"]
  return <span className={cn("inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums", tone, className)}>{label}</span>
}

/**
 * Products and their sizes as cards — photo, name, stock — each with its own action (update,
 * request, correct…). Works the same on phones (no sideways scrolling) and on desktops.
 * Without `action` it only shows stock (and each size's price, when given): BAO's Product Monitor.
 */
export function StockList({ items, action, productAction, empty = "No products yet.", lowAt = LOW_STOCK }: {
  items: StockItem[]
  /** The store's low-stock level (scripts/84) */
  lowAt?: number
  /** The action for a product without sizes (size = null), or for one size; none = view only */
  action?: Fn<[item: StockItem, size: StockSize | null], ReactNode>
  /** An action for the whole product, shown on its row even when it has sizes */
  productAction?: Fn<[item: StockItem], ReactNode>
  empty?: ReactNode
}) {
  if (items.length === 0) return <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{empty}</p>
  return (
    <PagedRows variant="plain" sizes pageSize={10} items={
      items.map((p) => { const alert = stockAlert(p, lowAt); return (
        <div key={p.id} className={cn("overflow-hidden rounded-xl border border-border bg-card", alert && cn("border-l-4", ALERT_TONE[alert.level].edge))}>
          <div className="flex flex-wrap items-center gap-3 p-3">
            <AlertThumb src={p.image} alt={p.name} alert={alert} />
            <div className="min-w-0 flex-1">
              {p.href
                ? <a href={p.href} className="block truncate font-medium hover:text-primary hover:underline">{p.name}</a>
                : <p className="truncate font-medium">{p.name}</p>}
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {p.noStockLabel
                  ? <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold">{p.noStockLabel}</span>
                  : <StockPill n={p.stock} lowAt={lowAt} />}
                {alert && p.stock > lowAt && <span className={cn("font-semibold", alert.level === "out" ? "text-destructive" : "text-amber-700 dark:text-amber-400")}>{alert.detail}</span>}
                {p.sizes.length > 0 && <span>{p.sizes.length} sizes</span>}
                {p.subtitle}
              </div>
            </div>
            {(!!productAction || !!(action && p.sizes.length === 0)) && (
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                {productAction?.(p)}
                {p.sizes.length === 0 && action?.(p, null)}
              </div>
            )}
          </div>
          {p.sizes.length > 0 && designGroups(p.sizes).map((g, gi, all) => (
            <details key={g.design ?? "all"} open={!g.design || all.length === 1 || undefined} className="group border-t border-border">
              {g.design ? (
                // A design is part of the product above: indented, smaller, and named on its own
                <summary className="flex cursor-pointer list-none items-center gap-2.5 bg-card py-2 pl-6 pr-3 transition-colors hover:bg-primary/5 group-open:bg-primary/8 sm:pl-10 [&::-webkit-details-marker]:hidden">
                  <span aria-hidden className="h-6 w-3 shrink-0 rounded-bl-md border-b-2 border-l-2 border-primary/25 -translate-y-2" />
                  <AlertThumb src={g.image ?? p.image} alt={g.design} size="xs"
                    alert={stockAlert({ stock: g.rows.reduce((n, s) => n + s.stock, 0), sizes: g.rows, noStockLabel: p.noStockLabel, watch: p.watch }, lowAt)} />
                  <p className="min-w-0 flex-1 truncate text-sm">
                    <span className="mr-1.5 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">Design</span>
                    <span className="font-semibold text-foreground">{g.design}</span>
                    <span className="sr-only"> of {p.name}</span>
                  </p>
                  {p.noStockLabel
                    ? <span className="inline-flex shrink-0 items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{p.noStockLabel.split(" · ")[0]}</span>
                    : <StockPill n={g.rows.reduce((n, s) => n + s.stock, 0)} lowAt={lowAt} />}
                  <span className="flex shrink-0 items-center gap-1 rounded-full border border-primary/40 bg-primary/5 px-3 py-1 text-xs font-semibold text-primary transition-colors group-open:border-primary group-open:bg-primary group-open:text-primary-foreground">
                    <span className="group-open:hidden">Show</span><span className="hidden group-open:inline">Hide</span><ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                  </span>
                </summary>
              ) : <summary className="sr-only">Sizes</summary>}
              <div className={cn("px-3 pb-2", g.design ? "bg-primary/3 pl-6 sm:pl-10" : "bg-card")}>
                {g.design && p.royalty != null && p.royalty > 0 && (
                  <p className="pt-2 text-[11px] text-muted-foreground">Royalty: {p.royalty}% of every unit sold of this design, at the price it sold for. Stock is counted per color and size; the design total is their sum.</p>
                )}
                <div className="mt-2 overflow-x-auto">
                  {!action ? <VariantTable rows={g.rows} noStock={!!p.noStockLabel} lowAt={lowAt} /> : (() => {
                    const colors = colorRows(g.rows)
                    const sizes = [...new Set(g.rows.map((r) => r.size))]
                    const cols = { gridTemplateColumns: `10.5rem repeat(${sizes.length}, 13rem)` }
                    return (
                      <div className="w-max min-w-full divide-y divide-border">
                        <div className="grid items-center gap-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground" style={cols}>
                          <span>Color</span>{sizes.map((z) => <span key={z} className="px-2">{z || "—"}</span>)}
                        </div>
                        {colors.map((c) => (
                          <div key={c.color} className="grid items-center gap-2 py-2" style={cols}>
                            <div className="flex items-center gap-2">
                              <span className="flex size-8 shrink-0 items-center justify-center">{c.image && <ProductThumb src={c.image} alt="" size="xs" />}</span>
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold">{c.color || "—"}</p>
                                {!p.noStockLabel && <p className="text-[11px] tabular-nums text-muted-foreground">{c.total} total</p>}
                              </div>
                            </div>
                            {sizes.map((z) => {
                              const s = c.rows.find((r) => r.size === z)
                              if (!s) return <span key={z} className="text-center text-muted-foreground/40">—</span>
                              // Pre-orders and interest checks have no stock by design: not "Out"
                              const tone = p.noStockLabel ? "text-muted-foreground" : s.stock === 0 ? "font-semibold text-destructive" : s.stock <= lowAt ? "font-semibold text-amber-600 dark:text-amber-400" : "font-medium"
                              return (
                                <div key={z} className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border px-2 py-1">
                                  <span className={cn("min-w-8 text-sm tabular-nums", tone)}>{p.noStockLabel ? "—" : s.stock === 0 ? "Out" : s.stock}</span>
                                  {action(p, s)}
                                </div>
                              )
                            })}
                          </div>
                        ))}
                      </div>
                    )
                  })()}
                </div>
              </div>
            </details>
          ))}
        </div>
      )})
    } />
  )
}
