import type { VariantDraft } from "@/components/seller/variant-editor"
import { lookUp } from "@/lib/look-up"
import { activeOptions, availabilityFor, cartesian, formatValue, inheritGroupPhotos, optionId, photoGroupKey, preferredOptions, sortValues, syncVariants, type Availability, type OptionValue, type ProductOption } from "@/lib/variant-options"
import type { Fn, Optional } from "@/lib/types"

// The rules behind the variant editor (components/seller/variant-options-editor.tsx): what happens to the
// rows when an option, a value or the pricing changes. Nothing here touches the screen.

export type PriceMode = "same" | "size" | "design" | "each"
export type Pricing = { mode: PriceMode; all: string; bySize: Record<string, string>; byDesign: Record<string, string> }
export type OptionSetup = { options: ProductOption[]; availability: Availability }
type Editing = OptionSetup & { rows: VariantDraft[]; pricing: Pricing }

const isNamed = (name: string) => (o: ProductOption) => o.name.trim().toLowerCase() === name
export const findOption = (options: ProductOption[], name: string) => options.find(isNamed(name))
/** The value this row has for an option, e.g. "Black" for Color */
export const valueFor = (row: VariantDraft, option: ProductOption): string | undefined => row.options?.[option.name.trim()]

/** Exactly Design, Color and Size: edited one design and color at a time */
function isDesignColorSize(options: ProductOption[]) {
  const active = activeOptions(options)
  return active.length === 3 && ["design", "color", "size"].every((name) => active.some(isNamed(name)))
}

export function applyPricing(rows: VariantDraft[], { mode, all, bySize, byDesign }: Pricing): VariantDraft[] {
  if (mode === "each") return rows
  if (mode === "same") return rows.map((r) => ({ ...r, price: all }))
  const prices = mode === "size" ? bySize : byDesign
  return rows.map((r) => {
    const value = Object.entries(r.options ?? {}).find(([k]) => k.trim().toLowerCase() === mode)?.[1]
    return { ...r, price: lookUp(prices, value) ?? r.price }
  })
}

export const sizeNameOf = (options: ProductOption[]) => findOption(options, "size")?.name

export const withoutSize = (r: VariantDraft, sizeName?: string) => Object.fromEntries(Object.entries(r.options ?? {}).filter(([k]) => k !== sizeName))

/** Rows that differ only in size share one key (and one SKU) */
export const groupKey = (r: VariantDraft, sizeName?: string) => (sizeName ? JSON.stringify(Object.entries(withoutSize(r, sizeName))) : r.key)

export function shareWithinGroups(rows: VariantDraft[], sizeName?: string): VariantDraft[] {
  if (!sizeName) return rows
  const sku = new Map<string, string>()
  for (const r of rows) {
    const g = groupKey(r, sizeName)
    if (r.sku.trim() && !sku.has(g)) sku.set(g, r.sku)
  }
  return rows.map((r) => ({ ...r, sku: r.sku.trim() ? r.sku : sku.get(groupKey(r, sizeName)) ?? r.sku }))
}

/** Every combination as a row; rows that already exist keep their price, stock, SKU and photo */
export function buildRows({ options, availability, rows, pricing }: Editing, make: Fn<[label: string, combo: Record<string, string>], VariantDraft>) {
  const synced = inheritGroupPhotos(syncVariants(options, availability, rows, make), rows)
  return shareWithinGroups(applyPricing(synced, pricing), sizeNameOf(options))
}

/** Design, Color and Size only changed order or values: keep exactly the combinations there are now */
function keepCombinations(current: Editing, ordered: ProductOption[], av: Availability): Availability {
  if (av !== current.availability || !isDesignColorSize(current.options) || !isDesignColorSize(ordered)) return av
  const active = activeOptions(ordered)
  const combos = current.rows.map((r) => r.options ?? {}).filter((combo) =>
    active.every((o) => o.values.some((v) => v.value === combo[o.name.trim()])))
  return availabilityFor(ordered, combos) ?? av
}

type Placed = (OptionSetup & { error: string | null }) | { options: null; error: string }

/** Puts the options in their best order (Design first) when that keeps the same combinations */
function placeOptions(current: Editing, next: ProductOption[], av: Availability): Placed {
  const ordered = preferredOptions(next)
  const kept = keepCombinations(current, ordered, av)
  const oldPrimary = activeOptions(current.options).at(0)
  const newPrimary = activeOptions(ordered).at(0)
  if (!oldPrimary || !newPrimary || oldPrimary.id === newPrimary.id) return { options: ordered, availability: kept, error: null }

  const oldFirst = [...next].sort((a, b) => Number(b.id === oldPrimary.id) - Number(a.id === oldPrimary.id))
  const keepsOld = oldFirst.some((o) => o.id === oldPrimary.id && o.values.length)
  const combos = keepsOld
    ? cartesian(oldFirst, av)
    : current.rows.map((r) => Object.fromEntries(activeOptions(ordered).map((o) => [o.name.trim(), valueFor(r, o) ?? ""])))
  const rebased = availabilityFor(ordered, combos)
  if (rebased) return { options: ordered, availability: rebased, error: null }
  if (!keepsOld) return { options: null, error: "These combinations cannot be regrouped safely. Adjust their availability before removing this option." }
  return { options: oldFirst, availability: kept, error: "Some combinations cannot be grouped by design without changing their availability. They remain grouped as before." }
}

/** What an option change does: the new options and rows, or only an error when it would lose saved variants */
export function planOptions(current: Editing, next: ProductOption[], av: Availability, make: Fn<[label: string, combo: Record<string, string>], VariantDraft>):
  { error: string | null; change: (OptionSetup & { rows: VariantDraft[] }) | null } {
  const placed = placeOptions(current, next, av)
  if (!placed.options) return { error: placed.error, change: null }
  const { options, availability, error } = placed
  const rows = buildRows({ ...current, options, availability }, make)
  const oldNames = new Set(activeOptions(current.options).map((o) => o.name.trim()))
  const addedDimension = activeOptions(options).some((o) => !oldNames.has(o.name.trim()))
  const kept = new Set(rows.map((r) => r.key))
  if (addedDimension && current.rows.some((r) => !kept.has(r.key))) {
    return { error: "Add one value for the new option first so existing variant prices, stock and photos can be preserved. You can add more values afterward.", change: null }
  }
  return { error, change: { options, availability, rows } }
}

/** "S, M, L" typed in one box */
export const splitTyped = (text: string | undefined) => (text ?? "").split(",").map((s) => s.trim()).filter(Boolean)

/** Adds typed values to one option, for every item or only for one (onlyFor = its value id) */
export function addOptionValues({ options, availability }: OptionSetup, id: string, typed: string[], onlyFor?: string): OptionSetup {
  const option = options.find((o) => o.id === id)
  if (!option) return { options, availability }
  const clean = typed.map((t) => formatValue(option.name, t).trim()).filter(Boolean)
  const lower = clean.map((t) => t.toLowerCase())
  const have = new Set(option.values.map((v) => v.value.toLowerCase()))
  const fresh: OptionValue[] = clean.filter((t, i) => !have.has(t.toLowerCase()) && lower.indexOf(t.toLowerCase()) === i).map((value) => ({ id: optionId(), value }))
  const known = onlyFor ? option.values.filter((v) => lower.includes(v.value.toLowerCase())) : []
  const added = [...known, ...fresh].map((v) => v.id)
  const next = options.map((o) => (o.id === id ? { ...o, values: sortValues(o.name, [...o.values, ...fresh]) } : o))
  if (!onlyFor && isDesignColorSize(options)) return { options: next, availability }

  // New values of a non-first option are available for every item that already has a chosen list
  const oldIds = option.values.map((v) => v.id)
  const perItem = new Map(Object.entries(availability))
  for (const item of activeOptions(options).at(0)?.values ?? []) {
    const per = perItem.get(item.id) ?? {}
    const chosen = lookUp(per, id)
    if (onlyFor) perItem.set(item.id, { ...per, [id]: [...new Set([...(chosen ?? oldIds), ...(item.id === onlyFor ? added : [])])] })
    else if (chosen) perItem.set(item.id, { ...per, [id]: [...chosen, ...added] })
  }
  return { options: next, availability: Object.fromEntries(perItem) }
}

/** The values of an option whose rows don't all have the same price */
export function mixedPrices(rows: VariantDraft[], option: ProductOption): string[] {
  return option.values.map((v) => v.value).filter((value) => new Set(rows.filter((r) => valueFor(r, option) === value).map((r) => r.price)).size > 1)
}

/** The price of each value of an option, where all its rows already share one */
export function sharedPrices(rows: VariantDraft[], option: ProductOption): Record<string, string> {
  return Object.fromEntries(option.values.flatMap(({ value }) => {
    const prices = new Set(rows.filter((r) => valueFor(r, option) === value).map((r) => r.price))
    return prices.size === 1 ? [[value, [...prices][0]]] : []
  }))
}

/** Which design (and color) is being edited. `focus`: Design + Color + Size; `designOnly`: designs without sizes */
export function pickFocus(options: ProductOption[], selectedDesign: string, selectedColor: string) {
  const active = activeOptions(options)
  const designOption = findOption(active, "design")
  const colorOption = findOption(active, "color")
  const sizeOption = findOption(active, "size")
  const design = designOption?.values.find((v) => v.id === selectedDesign) ?? designOption?.values.at(0)
  const color = colorOption?.values.find((v) => v.id === selectedColor) ?? colorOption?.values.at(0)
  const focus = active.length === 3 && designOption && colorOption && sizeOption && design && color
    ? { designOption, colorOption, sizeOption, design, color }
    : null
  const designOnly = designOption && design && !sizeOption ? { designOption, design } : null
  return { designOption, colorOption, sizeOption, focus, designOnly }
}

export type VariantFocus = NonNullable<ReturnType<typeof pickFocus>["focus"]>

/** The rows of the chosen design (and color); every row when there is nothing to choose */
export function rowsInFocus(rows: VariantDraft[], { focus, designOnly }: Pick<ReturnType<typeof pickFocus>, "focus" | "designOnly">) {
  if (focus) return rows.filter((r) => valueFor(r, focus.designOption) === focus.design.value && valueFor(r, focus.colorOption) === focus.color.value)
  if (designOnly) return rows.filter((r) => valueFor(r, designOnly.designOption) === designOnly.design.value)
  return rows
}

/** Turns one size of the chosen design and color on or off; null when that would change other variants */
export function planSize(current: Editing, focus: VariantFocus, size: string, enabled: boolean): OptionSetup | null {
  const { designOption, colorOption, sizeOption, design, color } = focus
  const next = sizeOption.values.some((v) => v.value === size) ? current.options : current.options.map((o) => (o.id === sizeOption.id
    ? { ...o, values: sortValues(o.name, [...o.values, { id: optionId(), value: size }]) } : o))
  const combo = { [designOption.name.trim()]: design.value, [colorOption.name.trim()]: color.value, [sizeOption.name.trim()]: size }
  const matches = (r: VariantDraft) => Object.entries(combo).every(([name, v]) => r.options?.[name] === v)
  const combos = current.rows.filter((r) => !matches(r)).map((r) => r.options ?? {})
  if (enabled) combos.push(combo)
  const availability = availabilityFor(next, combos)
  return availability && { options: next, availability }
}

export type PhotoGroup = { label: string; rows: VariantDraft[] }

/** Rows that share one photo (the same design and/or color) */
export function photoGroupsOf(rows: VariantDraft[], named: Optional<ProductOption>[]) {
  const groups = new Map<string, PhotoGroup>()
  for (const row of rows) {
    const key = photoGroupKey(row.options)
    if (!key) continue
    const label = named.map((o) => o && valueFor(row, o)).filter(Boolean).join(" / ")
    const group = groups.get(key) ?? { label, rows: [] }
    group.rows.push(row)
    groups.set(key, group)
  }
  return groups
}
