import type { SupabaseClient } from "@supabase/supabase-js"
import type { EditRequestView, VariantGroup } from "@/components/bao/edit-request-row"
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

function groupNewVariants(current: { id: string; product_id: string; name: string; price: number; sku: string | null }[], r: { id: string; product_id: string; store_id: string; reason: string; changes: Record<string, unknown> | null; variants: unknown; created_at: string }, variantGroups: VariantGroup[]) {
  const byId = new Map(current.map((v) => [v.id, v]))
  const next = r.variants as VariantPayload[]
  const kept = new Set(next.map((v) => v.id).filter(Boolean))
  // New options grouped by the first part of the name and price: "Black: S, M, L · ₱220"
  const added = new Map<string, { head: string; price: number; tails: string[] }>()
  const renamed: string[] = [], prices: string[] = [], skus: string[] = [], removed: string[] = []
  for (const v of next) {
    const c = v.id ? byId.get(v.id) : undefined
    if (!c) {
      const parts = v.name.split(" / "), head = parts.length > 1 ? parts.slice(0, -1).join(" / ") : "", tail = parts[parts.length - 1]
      const key = `${head}|${v.price}`
      const g = added.get(key) ?? { head, price: Number(v.price), tails: [] }
      g.tails.push(tail); added.set(key, g)
      continue
    }
    if (c.name !== v.name) renamed.push(`${c.name} → ${v.name}`)
    if (Number(c.price) !== Number(v.price)) prices.push(`${v.name}: ₱${Number(c.price)} → ₱${v.price}`)
    if ((c.sku ?? null) !== (v.sku ?? null)) skus.push(`${v.name}: ${c.sku ?? "—"} → ${v.sku ?? "—"}`)
  }
  for (const c of current) if (!kept.has(c.id)) removed.push(c.name)
  const newCount = [...added.values()].reduce((n, g) => n + g.tails.length, 0)
  variantGroups = [
    { kind: "add", label: `New options (${newCount})`, note: "Start at 0 stock", items: [...added.values()].map((g) => `${g.head ? `${g.head}: ` : ""}${g.tails.join(", ")} · ₱${g.price}`) },
    { kind: "rename", label: `Renamed (${renamed.length})`, items: renamed },
    { kind: "price", label: "Price", items: prices },
    { kind: "sku", label: "SKU", items: skus },
    { kind: "remove", label: `Removed (${removed.length})`, items: removed },
  ].filter((g) => g.items.length > 0) as VariantGroup[]
  return variantGroups
}

/** BAO's view of pending live-product edit requests (scripts/47), oldest first. Null before the script. */
export async function loadEditRequestsForBao(supabase: SupabaseClient): Promise<EditRequestView[] | null> {
  const { data, error } = await supabase.from("product_change_requests")
    .select("id, product_id, store_id, reason, changes, variants, created_at")
    .eq("status", "pending").order("created_at")
  if (error) return null
  const requests = data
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
    let variantGroups: VariantGroup[] = []
    if (Array.isArray(r.variants)) {
      const current = (variants ?? []).filter((v) => v.product_id === r.product_id)
      variantGroups = groupNewVariants(current, r, variantGroups)
      if (variantGroups.length === 0) variantGroups = [{ kind: "other", label: "Options", items: ["Option or order changes"] }]
    }
    return {
      id: r.id as string, productId: r.product_id as string,
      productName: (p.name as string | null) ?? "Deleted product", image: (p.image_url as string | null) ?? null,
      storeName: stores.get(r.store_id as string) ?? "Unknown store",
      reason: r.reason as string, createdAt: r.created_at as string, diff, variantGroups,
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
  for (const r of data) out.set(r.product_id as string, { reason: r.reason as string, createdAt: r.created_at as string })
  return out
}
