import Link from "next/link"
import { AlertTriangle, ChevronRight } from "lucide-react"
import { createClient } from "@/lib/supabase/server"

type Row = { id: string; name: string; status: "rejected" | "pulled"; bao_comment: string | null; pulled_reason?: string | null }

/**
 * The number on the Products menu counts products BAO declined or pulled out (nav_badges, scripts/63).
 * This names them at the top of Products, with BAO's reason and a link to fix each one.
 */
export async function ProductsNeedFixing({ storeId, base }: { storeId: string; base: string }) {
  if (!storeId) return null
  const supabase = await createClient()
  const load = (cols: string) => supabase.from("products").select(cols).eq("seller_id", storeId)
    .in("status", ["rejected", "pulled"]).order("updated_at", { ascending: false }).limit(10)
  let { data, error } = await load("id, name, status, bao_comment, pulled_reason")
  if (error) ({ data, error } = await load("id, name, status, bao_comment")) // before pulled_reason existed
  const rows = (error ? [] : (data ?? [])) as unknown as Row[]
  if (!rows.length) return null
  return (
    <section aria-labelledby="needs-fixing" className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">
      <h2 id="needs-fixing" className="flex items-center gap-2 font-semibold text-destructive">
        <AlertTriangle className="size-4" aria-hidden />
        {rows.length === 1 ? "1 product needs fixing" : `${rows.length} products need fixing`}
        <span className="font-normal text-muted-foreground">· this is the number on Products</span>
      </h2>
      <ul className="mt-2 divide-y divide-destructive/15">
        {rows.map((p) => {
          const reason = (p.status === "pulled" ? p.pulled_reason : null) ?? p.bao_comment
          return (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="font-medium text-foreground">{p.name}</span>
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                {p.status === "pulled" ? "Pulled out by BAO" : "Declined by BAO"}
              </span>
              {reason && <span className="min-w-0 flex-1 text-xs text-muted-foreground">“{reason}”</span>}
              <Link href={`${base}?tab=${p.status}`} className="ml-auto inline-flex items-center gap-0.5 text-xs font-semibold text-primary hover:underline">
                Fix it<ChevronRight className="size-3.5" aria-hidden />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
