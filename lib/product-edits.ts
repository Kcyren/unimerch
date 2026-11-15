import type { SupabaseClient } from "@supabase/supabase-js"
import type { EditRequestView } from "@/components/bao/edit-request-row"
import { storeNames } from "@/lib/analytics"

const FIELD_LABELS: Record<string, string> = {
  name: "Name", description: "Description", category: "Category", badge: "Availability", sku: "SKU", tags: "Tags",
  sell_until: "Sell until", payment_modes: "Payment", is_restricted: "Restricted", allowed_roles: "Who can buy",
  has_logo: "Official logo", supply_office_collab: "Supply Office collab",
}
const PAYMENT_LABELS: Record<string, string> = { walk_in: "Walk-in", online: "Online" }

function show(field: string, v: unknown): string {
  if (v == null || v === "") return ""
  if (typeof v === "boolean") return v ? "Yes" : "No"
  if (field === "sell_until") return new Date(String(v)).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila" })
  if (Array.isArray(v)) return v.map((x) => field === "payment_modes" ? PAYMENT_LABELS[String(x)] ?? String(x) : String(x)).join(", ")
  return String(v)
}

type VariantPayload = { id: string | null; name: string; price: number; sku: string | null }

/** BAO's view of pending live-product edit requests (scripts/47), oldest first. Null before the script. */
export async function loadEditRequestsForBao(supabase: SupabaseClient): Promise<EditRequestView[] | null> {
  const { data, error } = await supabase.from("product_change_requests")
    .select("id, product_id, store_id, reason, changes, variants, created_at")
    .eq("status", "pending").order("created_at")
  if (error) return null
  const requests = data ?? []
  if (requests.length === 0) return []
  const productIds = [...new Set(requests.map((r) => r.product_id as string))]
  const [{ data: products }, { data: variants }, stores] = await Promise.all([
    supabase.from("products").select("*").in("id", productIds),
    supabase.from("product_variants").select("id, product_id, name, price, sku").in("product_id", productIds),
    storeNames(supabase, requests.map((r) => r.store_id as string)),
  ])
  const productById = new Map((products ?? []).map((p) => [p.id as string, p as Record<string, unknown>]))
  return requests.map((r) => {
    const p = productById.get(r.product_id as string) ?? {}
    const changes = (r.changes ?? {}) as Record<string, unknown>
    const diff = Object.entries(changes).map(([f, after]) => ({ label: FIELD_LABELS[f] ?? f, before: show(f, p[f]), after: show(f, after) }))
    const variantNotes: string[] = []
    if (Array.isArray(r.variants)) {
      const current = (variants ?? []).filter((v) => v.product_id === r.product_id)
      const byId = new Map(current.map((v) => [v.id as string, v]))
      const next = r.variants as VariantPayload[]
      const kept = new Set(next.map((v) => v.id).filter(Boolean))
      for (const v of next) {
        const c = v.id ? byId.get(v.id) : undefined
        if (!c) { variantNotes.push(`Add ${v.name} (₱${v.price}, starts at 0 stock)`); continue }
        if (c.name !== v.name) variantNotes.push(`Rename ${c.name} → ${v.name}`)
        if (Number(c.price) !== Number(v.price)) variantNotes.push(`${v.name}: ₱${Number(c.price)} → ₱${v.price}`)
        if ((c.sku ?? null) !== (v.sku ?? null)) variantNotes.push(`${v.name} SKU: ${c.sku ?? "—"} → ${v.sku ?? "—"}`)
      }
      for (const c of current) if (!kept.has(c.id as string)) variantNotes.push(`Remove ${c.name}`)
      if (variantNotes.length === 0) variantNotes.push("Option or order changes")
    }
    return {
      id: r.id as string, productId: r.product_id as string,
      productName: (p.name as string) ?? "Deleted product", image: (p.image_url as string | null) ?? null,
      storeName: stores.get(r.store_id as string) ?? "Unknown store",
      reason: r.reason as string, createdAt: r.created_at as string, diff, variantNotes,
    }
  })
}

/** A store's live-product edit requests still waiting for BAO (scripts/47): product id → reason. Empty before the script. */
export async function loadPendingEdits(supabase: SupabaseClient, storeId: string) {
  const out = new Map<string, { reason: string; createdAt: string }>()
  if (!storeId) return out
  const { data, error } = await supabase.from("product_change_requests")
    .select("product_id, reason, created_at").eq("store_id", storeId).eq("status", "pending")
  if (error) return out
  for (const r of data ?? []) out.set(r.product_id as string, { reason: r.reason as string, createdAt: r.created_at as string })
  return out
}
