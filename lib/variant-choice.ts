import type { Variant } from "@/lib/variants"

export function availableOption(
  variants: Variant[], name: string, value: string, prior: Record<string, string>, preOrder: boolean,
) {
  return variants.some((variant) => variant.options[name] === value
    && Object.entries(prior).every(([key, selected]) => variant.options[key] === selected)
    && (preOrder || variant.stock > 0))
}

export function changeOption(names: string[], chosen: Record<string, string>, name: string, value: string) {
  if (chosen[name] === value) return chosen
  const index = names.indexOf(name)
  return { ...Object.fromEntries(names.slice(0, index).filter((key) => chosen[key]).map((key) => [key, chosen[key]])), [name]: value }
}
