import type { VariantDraft } from "@/components/seller/variant-editor"
import { lookUp } from "@/lib/look-up"
import { maybe } from "@/lib/maybe"
import type { Fn } from "@/lib/types"

export interface OptionValue { id: string; value: string }
export interface ProductOption { id: string; name: string; values: OptionValue[] }
export type ProductVariant = VariantDraft
export type OptionCombo = Record<string, string>
/** The first option (e.g. Design) is the "item"; for each of its values, which values of the other options are sold: value id → option id → value ids. */
export type Availability = Record<string, Record<string, string[]>>
const EXCLUDED = "__excluded_combinations__"

let seq = 0
export const optionId = () => `o${Date.now()}-${seq++}`

export const activeOptions = (options: ProductOption[]) => options.filter((o) => o.name.trim() && o.values.length > 0)

export function preferredOptions(options: ProductOption[]) {
  const rank = (name: string) => {
    const n = name.trim().toLowerCase()
    return n === "design" ? 0 : n === "color" ? 1 : n === "size" ? 2 : 3
  }
  return [...options].sort((a, b) => rank(a.name) - rank(b.name))
}

const comboKey = (combo: OptionCombo) => JSON.stringify(Object.entries(combo)
  .map(([k, v]) => [k.trim().toLowerCase(), v.trim().toLowerCase()])
  .sort(([a], [b]) => a.localeCompare(b)))

/** Explicit exclusions preserve non-rectangular combinations such as sizes that vary by color. */
export function excludeCombinations(availability: Availability, combos: OptionCombo[], exclude: boolean): Availability {
  const excluded = { ...(availability[EXCLUDED] ?? {}) }
  for (const combo of combos) {
    const key = comboKey(combo)
    if (exclude) excluded[key] = []
    else delete excluded[key]
  }
  return { ...availability, [EXCLUDED]: excluded }
}

/** Rebuild per-primary availability only when it represents the same combinations exactly. */
export function availabilityFor(options: ProductOption[], combos: OptionCombo[]): Availability | null {
  const [primary, ...rest] = activeOptions(options)
  if (!maybe(primary)) return combos.length ? null : {}
  const availability: Availability = {}
  for (const pv of primary.values) {
    const mine = combos.filter((c) => c[primary.name.trim()] === pv.value)
    availability[pv.id] = Object.fromEntries(rest.map((o) => [o.id, o.values.filter((v) => mine.some((c) => c[o.name.trim()] === v.value)).map((v) => v.id)]))
  }
  const expected = new Set(combos.map(comboKey))
  const actual = cartesian(options, availability)
  const actualKeys = new Set(actual.map(comboKey))
  if ([...expected].some((key) => !actualKeys.has(key))) return null
  return excludeCombinations(availability, actual.filter((combo) => !expected.has(comboKey(combo))), true)
}

const isAllowed = (av: Availability, primaryValueId: string, o: ProductOption, valueId: string) => {
  const list = lookUp(av, primaryValueId)?.[o.id]
  return list ? list.includes(valueId) : true
}

/** Every combination of one value per option; the other options are limited to what's available for each first-option value. */
export function cartesian(options: ProductOption[], availability: Availability = {}): OptionCombo[] {
  const [primary, ...rest] = activeOptions(options)
  if (!maybe(primary)) return []
  return primary.values.flatMap((pv) => {
    const combos = rest.reduce<OptionCombo[]>(
      (acc, o) => {
        const values = o.values.filter((v) => isAllowed(availability, pv.id, o, v.id))
        return acc.flatMap((combo) => values.map((v) => ({ ...combo, [o.name.trim()]: v.value })))
      },
      [{ [primary.name.trim()]: pv.value }],
    )
    return combos
  }).filter((combo) => !(comboKey(combo) in (availability[EXCLUDED] ?? {})))
}

export const comboLabel = (combo: OptionCombo) => Object.values(combo).join(" / ")

export function photoGroupKey(options?: OptionCombo): string | null {
  const entries = Object.entries(options ?? {})
    .filter(([name]) => ["design", "color"].includes(name.trim().toLowerCase()))
    .map(([name, value]) => [name.trim().toLowerCase(), value.trim().toLowerCase()])
    .sort(([a], [b]) => a.localeCompare(b))
  return entries.length ? JSON.stringify(entries) : null
}

export function inheritGroupPhotos(next: ProductVariant[], existing: ProductVariant[]): ProductVariant[] {
  const previousKeys = new Set(existing.map((row) => row.key))
  return next.map((row) => {
    if (previousKeys.has(row.key) || row.imageFile || row.imageUrl) return row
    const key = photoGroupKey(row.options)
    if (!key) return row
    const group = existing.filter((old) => photoGroupKey(old.options) === key)
    const first = group.at(0)
    if (!first || (!first.imageFile && !first.imageUrl)) return row
    const same = group.every((old) => first.imageFile ? old.imageFile === first.imageFile : !old.imageFile && old.imageUrl === first.imageUrl)
    return same ? { ...row, imageFile: first.imageFile, imageUrl: first.imageUrl, preview: first.preview } : row
  })
}

/** Regenerates the variant rows; rows whose combination still exists keep their price, stock, SKU and image. */
export function syncVariants(options: ProductOption[], availability: Availability, existing: ProductVariant[], make: Fn<[label: string, combo: OptionCombo], ProductVariant>): ProductVariant[] {
  const byCombo = new Map(existing.flatMap((r) => (r.options && Object.keys(r.options).length ? [[comboKey(r.options), r] as const] : [])))
  const byLabel = new Map(existing.map((r) => [r.size.trim().toLowerCase(), r]))
  const combos = cartesian(options, availability)
  const subset = (old: OptionCombo, next: OptionCombo) => Object.entries(old).every(([name, value]) => next[name] === value)
  return combos.map((combo) => {
    const label = comboLabel(combo)
    let kept = byCombo.get(comboKey(combo)) ?? byLabel.get(label.toLowerCase())
    if (!kept) {
      const candidates = existing.filter((r) => r.options && Object.keys(r.options).length > 0 && subset(r.options, combo))
      if (candidates.length === 1 && combos.filter((c) => subset(candidates[0].options ?? {}, c)).length === 1) kept = candidates[0]
    }
    return kept ? { ...kept, size: label, color: "", options: combo } : make(label, combo)
  })
}

/** Rebuilds the option sets and per-item availability from saved variants (first-seen order). */
export function deriveOptions(rows: ProductVariant[]): { options: ProductOption[]; availability: Availability } {
  const map = new Map<string, string[]>()
  for (const r of rows) for (const [name, value] of Object.entries(r.options ?? {})) {
    const list = map.get(name) ?? []
    if (!list.includes(value)) list.push(value)
    map.set(name, list)
  }
  const original = [...map].map(([name, values], i) => ({ id: `initial-option-${i}`, name, values: values.map((value, j) => ({ id: `initial-value-${i}-${j}`, value })) }))
  const preferred = preferredOptions(original)
  const preferredAvailability = availabilityFor(preferred, rows.map((r) => r.options ?? {}))
  if (preferredAvailability) return { options: preferred, availability: preferredAvailability }
  const options = original
  const availability: Availability = {}
  const [primary, ...rest] = options
  if (maybe(primary)) for (const pv of primary.values) {
    const mine = rows.filter((r) => r.options?.[primary.name] === pv.value)
    availability[pv.id] = Object.fromEntries(rest.map((o) => [o.id, o.values.filter((v) => mine.some((r) => r.options?.[o.name] === v.value)).map((v) => v.id)]))
  }
  return { options, availability }
}

/** "SEAL-BEI-STD" style suggestion. */
export function suggestSku(combo: OptionCombo) {
  return Object.values(combo).map((v) => v.replace(/[^a-z0-9]/gi, "").slice(0, 3).toUpperCase()).filter(Boolean).join("-")
}

export const VALUE_PRESETS: Record<string, string[]> = {
  size: ["XS", "S", "M", "L", "XL", "2XL", "3XL"],
  color: ["White", "Black", "Maroon", "Navy", "Beige", "Gray"],
}

const SIZE_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "XXXL", "3XL", "4XL", "5XL"]

/** Typed values start with a capital letter; sizes like xs / 2xl become XS / 2XL. */
export function formatValue(optionName: string, raw: string) {
  const text = raw.replace(/\s+/g, " ").trimStart()
  if (optionName.trim().toLowerCase() === "size" && /^[0-9]?x{0,3}[sml]?l?$/i.test(text.trim()) && text.trim().length <= 4) return text.toUpperCase()
  return text.replace(/(^|[\s/-])([a-z])/g, (_, sep: string, c: string) => sep + c.toUpperCase())
}

/** Sizes go smallest to largest (XS S M L XL ...) no matter the order they were picked; other options keep theirs. */
export function sortValues(optionName: string, values: OptionValue[]): OptionValue[] {
  if (optionName.trim().toLowerCase() !== "size") return values
  const rank = (v: string) => { const i = SIZE_ORDER.indexOf(v.trim().toUpperCase()); return i < 0 ? Number.POSITIVE_INFINITY : i }
  return values.map((v, i) => ({ v, i })).sort((a, b) => rank(a.v.value) - rank(b.v.value) || a.i - b.i).map((x) => x.v)
}
