import type { SupabaseClient } from "@supabase/supabase-js"
import { CAMPUS_LABELS } from "@/lib/roles"

export type ScopeStore = { id: string; org_name: string; campus: string | null }
const NONE = "00000000-0000-0000-0000-000000000000"

/**
 * BAO pages: narrow products to one campus and/or one store (organization or office store).
 * `scopeIds` is null when nothing is chosen, otherwise the store ids to keep (never empty, so
 * `.in("seller_id", scopeIds)` matches nothing when the campus has no stores).
 */
export async function loadStoreScope(supabase: SupabaseClient, campus: string, store: string) {
  const { data } = await supabase.from("seller_profiles").select("id, org_name, campus").order("org_name")
  const stores = (data ?? []) as ScopeStore[]
  const storesInCampus = campus ? stores.filter((s) => (campus === "none" ? !s.campus : s.campus === campus)) : stores
  const selectedStore = store && storesInCampus.some((s) => s.id === store) ? store : ""
  const scope = selectedStore ? [selectedStore] : campus ? storesInCampus.map((s) => s.id) : null
  return { stores, storesInCampus, selectedStore, scopeIds: scope ? (scope.length ? scope : [NONE]) : null }
}

/** The Campus and Store selects (stores grouped by campus until a campus is chosen). Put inside a GET form. */
export function StoreScopeSelects({ stores, storesInCampus, campus, selectedStore }: {
  stores: ScopeStore[]; storesInCampus: ScopeStore[]; campus: string; selectedStore: string
}) {
  return (
    <>
      <select name="campus" defaultValue={campus} aria-label="Campus" className="h-9 rounded-xl border border-input bg-background px-3 text-sm">
        <option value="">All campuses</option>
        {Object.entries(CAMPUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        <option value="none">No campus set</option>
      </select>
      <select name="store" defaultValue={selectedStore} aria-label="Store" className="h-9 max-w-64 rounded-xl border border-input bg-background px-3 text-sm">
        <option value="">{campus ? "All stores in this campus" : "All stores"}</option>
        {campus ? (
          storesInCampus.map((s) => <option key={s.id} value={s.id}>{s.org_name}</option>)
        ) : (
          [...Object.entries(CAMPUS_LABELS), ["", "No campus set"] as const].map(([value, label]) => {
            const group = stores.filter((s) => (value ? s.campus === value : !s.campus))
            return group.length ? (
              <optgroup key={value || "none"} label={label}>
                {group.map((s) => <option key={s.id} value={s.id}>{s.org_name}</option>)}
              </optgroup>
            ) : null
          })
        )}
      </select>
    </>
  )
}
