"use client"

import { Check } from "lucide-react"
import { cn } from "@/lib/utils"
import { MAX_EXTRA_CATEGORIES } from "@/lib/categories"
import type { Fn } from "@/lib/types"


/** The other categories a product also shows in, without its main one (scripts/95) */
export function cleanExtraCategories(list: string[], main: string) {
  return [...new Set(list)].filter((c) => c && c !== main && c !== "Other").slice(0, MAX_EXTRA_CATEGORIES)
}

/**
 * "Also show in": up to 3 more categories, so a department shirt listed under Merch & Souvenirs
 * is also found under Shirts & Uniforms.
 */
export function AlsoShowIn({ categories, main, value, onChange }: {
  categories: string[]
  main: string
  value: string[]
  onChange: Fn<[next: string[]]>
}) {
  const choices = categories.filter((c) => c !== "Other" && c !== main)
  const full = value.length >= MAX_EXTRA_CATEGORIES
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">
        Also show in <span className="font-normal text-muted-foreground">(optional, up to {MAX_EXTRA_CATEGORIES})</span>
      </legend>
      <p className="-mt-1 text-xs text-muted-foreground">Buyers also find it under these categories, e.g. a department shirt under Shirts & Uniforms.</p>
      <div className="flex flex-wrap gap-1.5">
        {choices.map((c) => {
          const on = value.includes(c)
          return (
            <button key={c} type="button" aria-pressed={on} disabled={!on && full}
              onClick={() => onChange(on ? value.filter((x) => x !== c) : [...value, c])}
              className={cn(
                "inline-flex min-h-9 items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-40",
                on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground/80 hover:border-primary/50",
              )}>
              {on && <Check className="size-3.5" />}{c}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
