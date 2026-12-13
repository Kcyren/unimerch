import type { Variant } from "@/lib/variants"
import { firstFilled } from "@/lib/first-filled"

export type ApprovalColorGroup = { color: string | null; variants: Variant[]; stock: number }
export type ApprovalDesignGroup = { design: string | null; colors: ApprovalColorGroup[]; stock: number; count: number }

function optionValue(variant: Variant, name: string) {
  return firstFilled(Object.entries(variant.options).find(([key]) => key.trim().toLowerCase() === name)?.[1]?.trim(), null)
}

export function approvalVariantGroups(variants: Variant[]): ApprovalDesignGroup[] {
  const designs = new Map<string | null, Map<string | null, Variant[]>>()
  for (const variant of variants) {
    const design = optionValue(variant, "design")
    const color = optionValue(variant, "color") ?? variant.color?.trim() ?? null
    const colors = designs.get(design) ?? new Map<string | null, Variant[]>()
    colors.set(firstFilled(color, null), [...(colors.get(firstFilled(color, null)) ?? []), variant])
    designs.set(design, colors)
  }
  return [...designs].map(([design, colors]) => {
    const groups = [...colors].map(([color, rows]) => ({ color, variants: rows, stock: rows.reduce((sum, row) => sum + row.stock, 0) }))
    return { design, colors: groups, stock: groups.reduce((sum, group) => sum + group.stock, 0), count: groups.reduce((sum, group) => sum + group.variants.length, 0) }
  })
}

export function approvalVariantLabel(variant: Variant): string {
  const other = Object.entries(variant.options).filter(([name]) => !["design", "color"].includes(name.trim().toLowerCase()))
  if (other.length) return other.map(([name, value]) => `${name.trim()}: ${value}`).join(" · ")
  if (Object.keys(variant.options).length) return "No additional options"
  return variant.size?.trim() ? `Size: ${variant.size.trim()}` : variant.name
}

export function approvalAdditionalName(variant: Variant): string | null {
  const values = Object.values(variant.options)
  if (!values.length) {
    const size = variant.size?.trim()
    if (!size) return null
    const color = variant.color?.trim()
    const generatedName = color ? `${size} / ${color}` : size
    return variant.name.trim() === generatedName ? null : variant.name
  }
  const normalize = (parts: string[]) => [...new Set(parts.map((part) => part.trim().toLowerCase()).filter(Boolean))].sort().join("\u0000")
  return normalize(variant.name.split("/")) === normalize(values) ? null : variant.name
}
