import type { Variant } from "@/lib/variants"

export type BaoOptionRow = { variant: Variant; options: Record<string, string> }

export function baoOptionRows(variants: Variant[]): { names: string[]; rows: BaoOptionRow[] } | null {
  const rows = variants.map((variant) => {
    const options: Record<string, string> = {}
    for (const [name, value] of Object.entries(variant.options)) {
      const key = name.trim().toLowerCase()
      if (!key || !value.trim() || key in options) return null
      options[key] = value.trim()
    }
    return { variant, options }
  })
  if (rows.some((row) => row === null)) return null
  const valid = rows.filter((row): row is BaoOptionRow => row !== null)
  const names = Object.keys(valid[0]?.options ?? {})
  if (!names.length || valid.some(({ options }) => Object.keys(options).length !== names.length || names.some((name) => !(name in options)))) return null
  const rank = (name: string) => name === "design" ? 0 : name === "color" ? 1 : name === "size" ? 2 : 3
  return { names: names.sort((a, b) => rank(a) - rank(b)), rows: valid }
}

export function baoOptionAvailable(rows: BaoOptionRow[], name: string, value: string, prior: Record<string, string>, preOrder: boolean, soldOut: boolean): boolean {
  return !soldOut && rows.some(({ variant, options }) => options[name] === value
    && Object.entries(prior).every(([key, selected]) => options[key] === selected)
    && (preOrder || variant.stock > 0))
}

export function baoPhotoOptions(
  variants: Variant[], url: string, preOrder: boolean, soldOut: boolean,
): Record<string, string> {
  const data = baoOptionRows(variants)
  if (!data) return {}
  const matches = data.rows.filter(({ variant }) => variant.imageUrl === url)
  if (!matches.length) return {}
  const selected: Record<string, string> = {}
  for (const name of data.names) {
    if (name !== "design" && name !== "color") break
    const value = matches[0].options[name]
    if (!matches.every(({ options }) => options[name] === value)
      || !baoOptionAvailable(data.rows, name, value, selected, preOrder, soldOut)) break
    selected[name] = value
  }
  return selected
}
