"use client"

import { useState } from "react"
import { baoOptionAvailable, baoOptionRows } from "@/lib/bao-variant-selection"
import { cn } from "@/lib/utils"
import type { Variant } from "@/lib/variants"
import { ApprovalVariantGroups } from "@/components/bao/approval-variant-groups"
import { useReviewPhoto } from "@/components/bao/product-review-photos"
import { sharedVariantPhoto } from "@/lib/variant-photo-selection"

export function ProductVariantSelector({ variants, badge }: { variants: Variant[]; badge: string }) {
  const [localSelected, setLocalSelected] = useState<Record<string, string>>({})
  const review = useReviewPhoto()
  const selected = review?.selected ?? localSelected
  const setSelected = review?.setSelected ?? setLocalSelected
  const data = baoOptionRows(variants)
  if (!data) return <ApprovalVariantGroups variants={variants} />
  const { names, rows } = data
  const selectedRows = rows.filter(({ options }) => names.every((name) => selected[name] && options[name] === selected[name]))
  const preOrder = badge === "Pre-Order"
  const soldOut = badge === "Sold Out"

  function choose(name: string, value: string) {
    const index = names.indexOf(name)
    const next = {
      ...Object.fromEntries(names.slice(0, index).filter((key) => selected[key]).map((key) => [key, selected[key]])),
      [name]: value,
    }
    const matching = rows.filter(({ options }) => Object.entries(next).every(([key, selectedValue]) => options[key] === selectedValue))
    const photo = sharedVariantPhoto(matching.map(({ variant }) => variant))
    setSelected(next)
    review?.setPhoto({
      url: photo,
      note: photo ? "Photo for the selected options." : matching.some(({ variant }) => variant.imageUrl)
        ? "Photos differ or are missing. The current photo may not match; choose more options."
        : "No photo added for these options. The current photo may not match.",
    })
  }

  return <section className="space-y-3 rounded-lg bg-muted/40 p-3">
    <h2 className="text-sm font-semibold">Choose a variant to review</h2>
    <p className="text-xs text-muted-foreground">Choose options in order. Gray options are unavailable for the choices above{preOrder ? "." : " or out of stock."}</p>
    {names.map((name, index) => {
      const priorNames = names.slice(0, index)
      const ready = priorNames.every((key) => !!selected[key])
      const prior = Object.fromEntries(priorNames.filter((key) => selected[key]).map((key) => [key, selected[key]]))
      const values = [...new Set(rows.map(({ options }) => options[name]))]
      return <fieldset key={name}>
        <legend className="mb-1.5 text-xs font-semibold capitalize">{name}: <span className="font-normal text-muted-foreground">{selected[name] ?? (ready ? "Choose one" : "Choose the previous option first")}</span></legend>
        <div className="flex flex-wrap gap-2">
          {values.map((value) => {
            const available = ready && baoOptionAvailable(rows, name, value, prior, preOrder, soldOut)
            return <button key={value} type="button" disabled={!available} aria-pressed={selected[name] === value} title={!available ? "Unavailable for the current selection" : undefined} onClick={() => choose(name, value)}
              className={cn("rounded-lg border px-3 py-1.5 text-xs font-medium", selected[name] === value ? "border-primary bg-primary/10 text-primary" : "border-border bg-background",
                !available && "cursor-not-allowed bg-muted text-muted-foreground opacity-50")}>{value}</button>
          })}
        </div>
      </fieldset>
    })}
    {selectedRows.length > 0 && <div aria-live="polite" className="space-y-1 text-sm">
      {selectedRows.map(({ variant }) => <p key={variant.id}>Price: ₱{variant.price.toLocaleString()} · Stock: {variant.stock.toLocaleString()}{variant.sku ? ` · SKU: ${variant.sku}` : ""}{selectedRows.length > 1 ? ` · ${variant.name}` : ""}</p>)}
    </div>}
    <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">View all variants, including unavailable options</summary><ApprovalVariantGroups variants={variants} /></details>
  </section>
}
