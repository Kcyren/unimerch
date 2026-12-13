import type { Variant } from "@/lib/variants"
import type { Nullable } from "@/lib/types"

export function sharedVariantPhoto(variants: Variant[]): string | null {
  const first = variants[0]?.imageUrl ?? null
  return first && variants.every((variant) => variant.imageUrl === first) ? first : null
}

export function variantsForPhoto(variants: Variant[], url: string): Variant[] {
  return variants.filter((variant) => variant.imageUrl === url)
}

export function selectionForPhoto(variants: Variant[], url: string, selected: Nullable<Variant>):
  { type: "keep" } | { type: "clear" } | { type: "select"; variant: Variant } {
  if (selected?.imageUrl === url) return { type: "keep" }
  const matches = variantsForPhoto(variants, url)
  if (matches.length === 1) return { type: "select", variant: matches[0] }
  return matches.length > 1 ? { type: "clear" } : { type: "keep" }
}
