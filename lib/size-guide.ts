import { firstFilled } from '@/lib/first-filled'

/**
 * Size guides (products.size_guide, scripts/84). Different clothes are measured at different places,
 * so the store first says what kind of item it is:
 *   top    – chest, length, shoulder, sleeve        (shirts, polos, jackets)
 *   bottom – waist, hip, length, inseam             (pants, shorts, skirts)
 *   dress  – bust, waist, hip, length               (dresses, one-piece uniforms)
 *   other  – up to 4 measurements the store names   (caps: head size; bags: width…)
 * Stored as { kind, unit, columns: [{ key, label }], rows: [{ size, values: { key: value } }], note }.
 * Older guides ({ rows: [{ size, chest, length }] }) are read as a top with chest and length.
 *
 * No imports, so tests and both screens use it.
 */

export type SizeGuideKind = "top" | "bottom" | "dress" | "other"
export type SizeGuideColumn = { key: string; label: string }
export type SizeGuideRow = { size: string; values: Record<string, string> }
export type SizeGuide = { kind: SizeGuideKind; unit: "in" | "cm"; columns: SizeGuideColumn[]; rows: SizeGuideRow[]; note: string | null }

export const SIZE_GUIDE_KINDS: { kind: SizeGuideKind; label: string; hint: string; columns: SizeGuideColumn[] }[] = [
  { kind: "top", label: "Top", hint: "Shirts, polos, blouses, jackets", columns: [
    { key: "chest", label: "Chest" }, { key: "length", label: "Length" }, { key: "shoulder", label: "Shoulder" }, { key: "sleeve", label: "Sleeve" }] },
  { kind: "bottom", label: "Bottom", hint: "Pants, shorts, skirts", columns: [
    { key: "waist", label: "Waist" }, { key: "hip", label: "Hip" }, { key: "length", label: "Length" }, { key: "inseam", label: "Inseam" }] },
  { kind: "dress", label: "Dress", hint: "Dresses, one-piece uniforms", columns: [
    { key: "bust", label: "Bust" }, { key: "waist", label: "Waist" }, { key: "hip", label: "Hip" }, { key: "length", label: "Length" }] },
  { kind: "other", label: "Other", hint: "Caps, bags, anything else: name what you measure", columns: [
    { key: "m1", label: "" }, { key: "m2", label: "" }] },
]

export const MAX_SIZES = 12
export const MAX_COLUMNS = 4

export function presetColumns(kind: SizeGuideKind): SizeGuideColumn[] {
  return (SIZE_GUIDE_KINDS.find((k) => k.kind === kind) ?? SIZE_GUIDE_KINDS[0]).columns.map((c) => ({ ...c }))
}

/** Any stored guide (new or old) → the current shape, or null when there is none */
export function readSizeGuide(raw: unknown): SizeGuide | null {
  if (!raw || typeof raw !== "object") return null
  const g = raw as Record<string, unknown>
  const rowsIn = Array.isArray(g.rows) ? (g.rows as Record<string, unknown>[]) : []
  if (!rowsIn.length) return null
  const unit = g.unit === "cm" ? "cm" : "in"
  const note = typeof g.note === "string" && g.note.trim() ? g.note : null
  const kind = (["top", "bottom", "dress", "other"] as const).includes(g.kind as SizeGuideKind) ? (g.kind as SizeGuideKind) : "top"
  // Old guides: chest and length on each row
  if (!Array.isArray(g.columns)) {
    return {
      kind: "top", unit, note,
      columns: [{ key: "chest", label: "Chest" }, { key: "length", label: "Length" }],
      rows: rowsIn.map((r) => ({ size: String(r.size ?? ""), values: { chest: String(r.chest ?? ""), length: String(r.length ?? "") } })),
    }
  }
  const columns = (g.columns as Record<string, unknown>[]).slice(0, MAX_COLUMNS)
    .map((c) => ({ key: String(c.key ?? ""), label: String(c.label ?? "") })).filter((c) => c.key)
  return {
    kind, unit, note, columns,
    rows: rowsIn.map((r) => {
      const v = (r.values && typeof r.values === "object" ? r.values : {}) as Record<string, unknown>
      return { size: String(r.size ?? ""), values: Object.fromEntries(columns.map((c) => [c.key, String(v[c.key] ?? "")])) }
    }),
  }
}

/** Only the columns that have a name and at least one value are shown to buyers */
export function shownColumns(g: SizeGuide): SizeGuideColumn[] {
  return g.columns.filter((c) => c.label.trim() && g.rows.some((r) => (r.values[c.key] ?? "").trim()))
}

/** What the store filled in → what is saved, or the reason it can't be saved */
export function cleanSizeGuide(g: SizeGuide): { guide: SizeGuide } | { error: string } {
  const columns = g.columns.slice(0, MAX_COLUMNS).map((c) => ({ key: c.key, label: c.label.trim().slice(0, 24) }))
  if (g.kind === "other" && columns.some((c) => !c.label && g.rows.some((r) => (r.values[c.key] ?? "").trim())) ) {
    return { error: "Name each measurement you filled in (e.g. Head size, Width)." }
  }
  const named = columns.filter((c) => c.label)
  const rows = g.rows
    .map((r) => ({ size: r.size.trim().slice(0, 10), values: Object.fromEntries(named.map((c) => [c.key, (r.values[c.key] ?? "").trim().slice(0, 10)])) }))
    .filter((r) => r.size && Object.values(r.values).some(Boolean))
  if (!rows.length) return { error: "Fill in at least one measurement for at least one size." }
  if (rows.length > MAX_SIZES) return { error: `A size guide has up to ${MAX_SIZES} sizes.` }
  return { guide: { kind: g.kind, unit: g.unit, columns: named, rows, note: firstFilled(g.note?.trim().slice(0, 200), null) } }
}

/** "Top" / "Bottom"… for the buyer's heading */
export function kindLabel(kind: SizeGuideKind): string {
  return SIZE_GUIDE_KINDS.find((k) => k.kind === kind)?.label ?? "Size"
}
