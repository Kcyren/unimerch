"use client"

import { useState } from "react"
import { Check, ChevronDown, Plus, Sparkles, X } from "lucide-react"
import { toggled, type VariantOptionsState } from "@/components/seller/use-variant-options"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { firstFilled } from "@/lib/first-filled"
import { lookUp } from "@/lib/look-up"
import { findOption, valueFor, type PriceMode } from "@/lib/variant-editing"
import { VALUE_PRESETS, activeOptions, formatValue, type OptionValue, type ProductOption } from "@/lib/variant-options"

const removeButton = "rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-destructive"

/** Enter or a comma adds the typed value */
function onAddKey(e: React.KeyboardEvent, add: () => void) {
  if (e.key !== "Enter" && e.key !== ",") return
  e.preventDefault()
  add()
}

function FoldedOption({ ed, option: o }: { ed: VariantOptionsState; option: ProductOption }) {
  return (
    <div className="flex items-center gap-1 rounded-xl border border-border bg-muted/20 pr-1.5">
      <button type="button" aria-expanded={false} onClick={() => ed.toggleFolded(o.id)} className="flex min-w-0 flex-1 items-center gap-2 p-2.5 text-left text-xs">
        <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground" />
        <span className="font-semibold">{o.name.trim()}</span>
        <span className="shrink-0 text-muted-foreground">({o.values.length})</span>
        <span className="truncate text-muted-foreground">{o.values.map((v) => v.value).join(", ")}</span>
      </button>
      <button type="button" onClick={() => { void ed.removeOption(o.id) }} aria-label={`Remove ${o.name}`} className={removeButton}><X className="size-4" /></button>
    </div>
  )
}

function QuickAdd({ ed, option: o }: { ed: VariantOptionsState; option: ProductOption }) {
  const presets = lookUp(VALUE_PRESETS, o.name.trim().toLowerCase())
  if (!presets) return null
  const have = new Set(o.values.map((v) => v.value.toLowerCase()))
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
      Quick add:
      {presets.filter((p) => !have.has(p.toLowerCase())).map((p) => (
        <button key={p} type="button" onClick={() => ed.pushValues(o.id, [p])} className="rounded-full border border-border px-2 py-0.5 hover:bg-muted">+ {p}</button>
      ))}
      <button type="button" onClick={() => ed.pushValues(o.id, presets)} className="rounded-full px-2 py-0.5 font-medium text-primary hover:underline">Add all</button>
    </div>
  )
}

function OpenOption({ ed, option: o }: { ed: VariantOptionsState; option: ProductOption }) {
  const name = firstFilled(o.name, "option")
  return (
    <div className="rounded-xl border border-border bg-muted/20 p-2.5">
      <div className="flex items-center gap-2">
        <Input value={o.name} readOnly={!!ed.focus} onChange={(e) => ed.rename(o.id, e.target.value)} onBlur={ed.commitRename} placeholder="Option name, e.g. Color" aria-label="Option name" className="h-8 text-xs font-medium" />
        <button type="button" onClick={() => { void ed.removeOption(o.id) }} aria-label={`Remove ${name}`} className={removeButton}>
          <X className="size-4" />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {o.values.map((v) => (
          <Badge key={v.id} variant="secondary" className="gap-1 pr-1">
            {v.value}
            <button type="button" onClick={() => { void ed.removeValue(o.id, v.id) }} aria-label={`Remove ${v.value}`} className="rounded-full p-0.5 hover:bg-background"><X className="size-3" /></button>
          </Badge>
        ))}
        <Input value={lookUp(ed.draftValues, o.id) ?? ""} onChange={(e) => ed.setDraftValues({ ...ed.draftValues, [o.id]: formatValue(o.name, e.target.value) })}
          onKeyDown={(e) => onAddKey(e, () => ed.addTyped(o.id))} onBlur={() => ed.addTyped(o.id)}
          placeholder="Add value, press Enter" aria-label={`Add ${name} value`} className="h-7 w-40 text-xs" />
      </div>
      <QuickAdd ed={ed} option={o} />
      {o.name.trim() && o.values.length > 0 && (
        <button type="button" onClick={() => ed.toggleFolded(o.id)} className="mt-2 inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground hover:bg-primary/85"><Check className="size-3" />Done</button>
      )}
    </div>
  )
}

/** The options and their values, and the buttons that add another one */
export function OptionSets({ ed }: { ed: VariantOptionsState }) {
  const { options, gallery } = ed
  const unused = ed.presets.filter((p) => !findOption(options, p.toLowerCase()))
  const folded = (o: ProductOption) => ed.foldedOptions.has(o.id) && !!o.name.trim() && o.values.length > 0
  return (
    <div className="flex flex-col gap-2">
      {options.map((o) => (folded(o) ? <FoldedOption key={o.id} ed={ed} option={o} /> : <OpenOption key={o.id} ed={ed} option={o} />))}
      <div className="flex flex-wrap gap-1.5">
        {gallery && gallery.length > 1 && !findOption(options, "design") && (
          <Button type="button" size="sm" onClick={ed.designsFromPhotos} className="h-7 gap-1 text-xs"><Sparkles className="size-3" />Make {gallery.length} designs from my {gallery.length} photos</Button>
        )}
        {unused.map((p) => (
          <Button key={p} type="button" variant="outline" size="sm" onClick={() => ed.addOption(p)} className="h-7 gap-1 text-xs"><Plus className="size-3" />{p}</Button>
        ))}
        <Button type="button" variant="ghost" size="sm" onClick={() => ed.addOption()} className="h-7 gap-1 text-xs"><Plus className="size-3" />Custom option</Button>
      </div>
    </div>
  )
}

/** Which values of one option this item comes in */
function ItemValues({ ed, item, option: o }: { ed: VariantOptionsState; item: OptionValue; option: ProductOption }) {
  const chosen = lookUp(ed.availability, item.id)?.[o.id]
  const box = `${item.id}:${o.id}`
  async function toggle(v: OptionValue, on: boolean) {
    if (!on || await ed.allowed(`Make "${v.value}" unavailable for "${item.value}"? Its associated variants will be removed when saved.`)) ed.toggleAvailable(item.id, o, v.id)
  }
  return (
    <div className="mb-1 mt-1 flex flex-wrap items-center gap-1 last:mb-0">
      <span className="w-14 shrink-0 text-[11px] text-muted-foreground">{o.name.trim()}</span>
      {o.values.map((v) => {
        const on = chosen?.includes(v.id) ?? true
        return (
          <button key={v.id} type="button" aria-pressed={on} onClick={() => { void toggle(v, on) }}
            className={on ? "rounded-full border border-primary bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary" : "rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground line-through"}>
            {v.value}
          </button>
        )
      })}
      <Input value={lookUp(ed.draftValues, box) ?? ""} onChange={(e) => ed.setDraftValues({ ...ed.draftValues, [box]: formatValue(o.name, e.target.value) })}
        onKeyDown={(e) => onAddKey(e, () => ed.addTyped(o.id, item.id))} onBlur={() => ed.addTyped(o.id, item.id)}
        placeholder={`+ ${o.name.trim().toLowerCase()}`} aria-label={`Add ${o.name.trim()} for ${item.value}`} className="h-6 w-24 text-[11px]" />
    </div>
  )
}

/** The options each item (the first option's values) is available in */
export function ItemAvailability({ ed }: { ed: VariantOptionsState }) {
  // Finished items fold into a one-line summary; tap it to edit again
  const [foldedItems, setFoldedItems] = useState<Set<string>>(() => new Set())
  const [primary, ...others] = activeOptions(ed.options)
  if (ed.focus || others.length === 0) return null
  const primaryName = primary.name.trim().toLowerCase()
  const countFor = (item: OptionValue, o: ProductOption) => (lookUp(ed.availability, item.id)?.[o.id] ?? o.values).length
  return (
    <div className="flex max-h-72 flex-col gap-2 overflow-y-auto rounded-xl border border-border p-2.5">
      <p className="text-xs font-semibold">Available options for each {primaryName}</p>
      <p className="text-[11px] text-muted-foreground">Choose the options available for each {primaryName}. Highlighted values are available; tap a value to change it.</p>
      {primary.values.map((item) => {
        const folded = foldedItems.has(item.id)
        const photo = ed.rows.find((r) => valueFor(r, primary) === item.value && (!!r.preview || !!r.imageUrl))
        return (
          <div key={item.id} className="rounded-lg bg-muted/30 p-2">
            <button type="button" aria-expanded={!folded} onClick={() => setFoldedItems(toggled(foldedItems, item.id))} className="flex w-full items-center gap-1.5 text-left text-xs font-semibold">
              <ChevronDown className={folded ? "size-4 shrink-0 -rotate-90 text-muted-foreground" : "size-4 shrink-0 text-muted-foreground"} />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {photo && <img src={firstFilled(photo.preview, photo.imageUrl, "")} alt="" className="size-8 rounded-md object-cover" />}
              {item.value}
              {folded && (
                <span className="truncate font-normal text-muted-foreground">
                  {others.map((o) => `${countFor(item, o)} ${o.name.trim().toLowerCase()}`).join(" · ")}
                </span>
              )}
            </button>
            {!folded && others.map((o) => <ItemValues key={o.id} ed={ed} item={item} option={o} />)}
          </div>
        )
      })}
    </div>
  )
}

/** One price box per size */
function SizePrices({ ed }: { ed: VariantOptionsState }) {
  const { bySize } = ed.pricing
  return (
    <>
      {ed.focus ? <p className="text-[11px] text-muted-foreground">Edit a price below to apply it to that size across all designs and colors.</p> : (
        <div className="flex flex-wrap gap-2">
          {ed.sizeOption?.values.map((v) => (
            <label key={v.id} className="flex items-center gap-1.5 text-xs">
              <span className="w-10 font-medium">{v.value}</span>
              <span className="text-muted-foreground">₱</span>
              <Input type="number" min="0" step="0.01" value={lookUp(bySize, v.value) ?? ""} onChange={(e) => ed.changePricing({ bySize: { ...bySize, [v.value]: e.target.value } })} aria-label={`Price for size ${v.value}`} className="h-8 w-24 text-xs" />
            </label>
          ))}
        </div>
      )}
      {ed.mixedSizePrices.length > 0 && <p role="status" className="text-xs text-destructive">Existing prices differ for {ed.mixedSizePrices.join(", ")}. Enter a price for each of those sizes to make it the same across designs and colors; existing prices are kept until you do.</p>}
    </>
  )
}

/** One price box per design */
function DesignPrices({ ed }: { ed: VariantOptionsState }) {
  const { byDesign } = ed.pricing
  if (!ed.designOption) return null
  return (
    <>
      <p className="text-[11px] text-muted-foreground">One price per design applies to all of its colors and sizes. Existing prices stay unchanged until you enter a price.</p>
      <div className="flex flex-wrap gap-2">
        {ed.designOption.values.map((v) => (
          <label key={v.id} className="flex items-center gap-1.5 text-xs">
            <span>{v.value} ₱</span>
            <Input type="number" min="0" step="0.01" value={lookUp(byDesign, v.value) ?? ""} onChange={(e) => ed.changePricing({ byDesign: { ...byDesign, [v.value]: e.target.value } })} aria-label={`Price for design ${v.value}`} placeholder={ed.mixedDesignPrices.includes(v.value) ? "Different prices" : "Enter price"} className="h-8 w-28 text-xs" />
          </label>
        ))}
      </div>
      {ed.mixedDesignPrices.length > 0 && <p role="status" className="text-xs text-destructive">Existing prices differ for {ed.mixedDesignPrices.join(", ")}. Enter a price to make them the same for that design.</p>}
    </>
  )
}

/** Same price for all, per design, per size, or per combination */
export function PricingChoice({ ed }: { ed: VariantOptionsState }) {
  const { mode, all } = ed.pricing
  const choices: [PriceMode, string][] = [["same", "Same price for all"]]
  if (ed.designOption) choices.push(["design", "Price per design"])
  if (ed.sizeOption) choices.push(["size", "Price per size"])
  choices.push(["each", "Price per combination"])
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border p-2.5">
      <p className="text-xs font-medium">Pricing</p>
      <div role="radiogroup" aria-label="Pricing" className="flex flex-wrap gap-1.5">
        {choices.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => ed.selectPricing(v)}
            className={mode === v ? "rounded-full border border-primary bg-primary/10 px-3 py-1 text-xs font-medium text-primary" : "rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-muted"}>{l}</button>
        ))}
      </div>
      {mode === "same" && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Every variant costs ₱</span>
          <Input type="number" min="0" step="0.01" value={all} onChange={(e) => ed.changePricing({ all: e.target.value })} aria-label="Price for all variants" className="h-8 w-28 text-xs" />
        </div>
      )}
      {mode === "size" && <SizePrices ed={ed} />}
      {mode === "design" && <DesignPrices ed={ed} />}
      {mode === "each" && <p className="text-[11px] text-muted-foreground">Enter a price on each variant row below.</p>}
    </div>
  )
}
