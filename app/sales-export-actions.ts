"use server"

import { attempt } from "@/lib/action-result"
import { assertDashboard } from "@/lib/dashboards"
import { CAMPUS_LABELS } from "@/lib/roles"
import type { ModuleKey } from "@/lib/modules"
import { must } from "@/lib/must"
import { firstFilled } from "@/lib/first-filled"
import { lookUp } from "@/lib/look-up"

/** One sold item line in a downloaded sales report */
export type ExportLine = {
  date: string
  orderNo: string
  status: string
  payment: string
  storeId: string
  store: string
  campus: string
  product: string
  design: string
  color: string
  size: string
  /** The full variant label as sold, e.g. "Seal / Maroon / L" */
  variant: string
  qty: number
  unitPrice: number
  total: number
  royaltyRate: number | null
  royalty: number
  /** Part of the order was refunded (scripts/81): amounts are what the store kept */
  partlyRefunded?: boolean
}

export type SalesExport = { lines: ExportLine[]; storeName: string | null; from: string; to: string; capped: boolean }

const STORE_MODULES: ModuleKey[] = ["seller", "supply_office", "cashier"]
const MAX_ROWS = 20_000
const PAGE = 1000

/** The order a sold line belongs to; total and refunded_amount arrive with scripts/81 */
type OrderPart = { created_at: string; status: string; payment_method: string | null; total?: number | string; refunded_amount?: number | string | null }

type Row = {
  order_id: string; product_name: string; variant: string | null; quantity: number; unit_price: number; seller_id: string
  royalty_amount?: number | null; royalty_percentage?: number | null; royalty_store_id?: string | null
  orders: OrderPart | OrderPart[] | null
  product_variants?: { options: Record<string, string> | null; size: string | null } | { options: Record<string, string> | null; size: string | null }[] | null
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

/** Pull design / color / size out of a variant's options (names vary: "Colour", "Sizes"…) */
function splitOptions(options: Record<string, string> | null, size: string | null, label: string | null) {
  const out = { design: "", color: "", size: "" }
  if (options) {
    for (const [k, v] of Object.entries(options)) {
      const key = k.trim().toLowerCase()
      if (key.startsWith("design")) out.design = v
      else if (/^colou?r/.test(key)) out.color = v
      else if (key.startsWith("size")) out.size = v
    }
  }
  if (!out.size && size) out.size = size
  // Older sales only kept the label, e.g. "Seal / Maroon / L"
  if (!out.design && !out.color && !out.size && label) {
    const parts = label.split("/").map((p) => p.trim()).filter(Boolean)
    if (parts.length === 1) out.size = parts[0]
    else if (parts.length === 2) { out.color = parts[0]; out.size = parts[1] }
    else if (parts.length >= 3) { out.design = parts[0]; out.color = parts[1]; out.size = parts.slice(2).join(" / ") }
  }
  return out
}

const PAYMENT: Record<string, string> = { gcash: "GCash", bank: "Bank transfer", bank_transfer: "Bank transfer", cash: "Cash (walk-in)", walk_in: "Cash (walk-in)" }

async function readExportRequest(isBao: boolean, input: { module: ModuleKey; from: string; to: string; storeId?: string | null; campus?: string | null }) {
  if (!isBao && !STORE_MODULES.includes(input.module)) throw new Error("This dashboard has no sales to download.")
  const { supabase, storeId: ownStore } = await assertDashboard(input.module, isBao ? "reports" : "orders")
  // Stores only ever get their own sales; BAO may choose a store and/or campus
  const storeFilter = isBao ? firstFilled(input.storeId, null) : ownStore
  if (!isBao && !storeFilter) throw new Error("This dashboard has no store.")

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.from) || !/^\d{4}-\d{2}-\d{2}$/.test(input.to)) throw new Error("Choose a From and To date.")
  if (input.from > input.to) throw new Error("The From date must be on or before the To date.")
  // Whole days in Philippine time
  const start = new Date(`${input.from}T00:00:00+08:00`)
  const end = new Date(`${input.to}T23:59:59.999+08:00`)

  // Store names and campuses (and the campus filter)
  let storesQuery = supabase.from("seller_profiles").select("id, org_name, campus")
  if (storeFilter) storesQuery = storesQuery.eq("id", storeFilter)
  else if (input.campus) storesQuery = input.campus === "sorsogon_city_main" ? storesQuery.in("campus", ["sorsogon_city_main", "sorsogon_city_baribag"]) : storesQuery.eq("campus", input.campus)
  const { data: stores, error: storeError } = await storesQuery
  if (storeError) throw new Error(`Could not load stores: ${storeError.message}`)
  return { supabase, storeFilter, start, end, stores }
}

function toExportLine({ o, r, kept, s, parts, unit, owes }: { o: OrderPart; r: Row; kept: number; s: { id: any; org_name: any; campus: any } | undefined; parts: { design: string; color: string; size: string }; unit: number; owes: boolean }) {
  return {
    date: o.created_at,
    orderNo: `#${r.order_id.slice(0, 8)}`,
    status: o.status,
    partlyRefunded: kept < 1,
    payment: PAYMENT[o.payment_method ?? ""] ?? (o.payment_method ?? ""),
    storeId: r.seller_id,
    store: (s?.org_name as string | undefined) ?? "Store",
    campus: s?.campus ? lookUp(CAMPUS_LABELS, s.campus) ?? String(s.campus) : "",
    product: r.product_name,
    ...parts,
    variant: r.variant ?? "",
    qty: r.quantity,
    unitPrice: unit,
    total: unit * r.quantity,
    royaltyRate: owes && r.royalty_percentage != null ? Number(r.royalty_percentage) : null,
    royalty: owes ? Number(r.royalty_amount ?? 0) * r.quantity * kept : 0,
  }
}

async function salesExportImpl(input: { module: ModuleKey; from: string; to: string; storeId?: string | null; campus?: string | null }): Promise<SalesExport> {
  const isBao = input.module === "bao"
  const { supabase, storeFilter, start, end, stores } = await readExportRequest(isBao, input)
  const storeById = new Map(stores.map((s) => [s.id as string, s]))
  const storeIds = [...storeById.keys()]
  if (storeIds.length === 0) return { lines: [], storeName: null, from: input.from, to: input.to, capped: false }

  const withRoyalty = isBao || input.module === "seller"
  // Refunds (scripts/81): fully refunded orders are left out, partly refunded ones scaled down
  let refunds = true
  const fetchPage = (index: number, royalty: boolean) => {
    const cols = `order_id, product_name, variant, quantity, unit_price, seller_id${royalty ? ", royalty_amount, royalty_percentage, royalty_store_id" : ""}, orders!inner(created_at, status, payment_method${refunds ? ", total, refunded_amount" : ""}), product_variants(options, size)`
    let q = supabase.from("order_items").select(cols).not("orders.status", "in", "(cancelled,refunded)")
      .gte("orders.created_at", start.toISOString()).lte("orders.created_at", end.toISOString())
      .order("id").range(index * PAGE, index * PAGE + PAGE - 1)
    q = storeIds.length === 1 ? q.eq("seller_id", storeIds[0]) : (storeFilter || input.campus) ? q.in("seller_id", storeIds) : q
    return q
  }

  let royalty = withRoyalty
  const rows: Row[] = []
  let capped = false
  for (let i = 0; ; i++) {
    let res = await fetchPage(i, royalty)
    if (res.error && refunds && /refunded_amount/.test(res.error.message)) { refunds = false; res = await fetchPage(i, royalty) }
    if (res.error && royalty && /royalty_/.test(res.error.message)) { royalty = false; res = await fetchPage(i, false) }
    if (res.error) throw new Error(`Could not load sales: ${res.error.message}`)
    const data = res.data as unknown as Row[]
    rows.push(...data)
    if (data.length < PAGE) break
    if (rows.length >= MAX_ROWS) { capped = true; break }
  }

  const lines: ExportLine[] = rows.map((r) => {
    const o = must(one(r.orders))
    const v = one(r.product_variants)
    const parts = splitOptions(v?.options ?? null, v?.size ?? null, r.variant)
    const s = storeById.get(r.seller_id)
    // Part of the order refunded: only the share the store kept counts
    const kept = o.total != null && Number(o.total) > 0 ? Math.max(0, 1 - Number(o.refunded_amount ?? 0) / Number(o.total)) : 1
    const unit = Number(r.unit_price) * kept
    // A store's own file shows only royalty that store owes (older collaboration sales may name another store)
    const owes = royalty && (isBao || !r.royalty_store_id || r.royalty_store_id === r.seller_id)
    return toExportLine({ o, r, kept, s, parts, unit, owes })
  }).sort((a, b) => a.date.localeCompare(b.date))

  const storeName = storeFilter ? ((storeById.get(storeFilter)?.org_name as string | undefined) ?? null) : null
  return { lines, storeName, from: input.from, to: input.to, capped }
}

export async function getSalesExport(...args: Parameters<typeof salesExportImpl>) {
  return await attempt(() => salesExportImpl(...args))
}

/** BAO's store picker */
export async function getExportStores() {
  return await attempt(async () => {
    const { supabase } = await assertDashboard("bao", "reports")
    const { data, error } = await supabase.from("seller_profiles").select("id, org_name, campus").order("org_name")
    if (error) throw new Error(error.message)
    return data.map((s) => ({ id: s.id as string, name: (s.org_name as string | null) ?? "Store", campus: (s.campus as string | null) ?? null }))
  })
}
