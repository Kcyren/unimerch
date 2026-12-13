"use client"

import { Sparkles } from "lucide-react"
import { useVariantOptions, type VariantOptionsProps, type VariantOptionsState } from "@/components/seller/use-variant-options"
import { VariantEditor, type VariantDraft } from "@/components/seller/variant-editor"
import { FocusedSizes } from "@/components/seller/variant-focused-sizes"
import { VariantIncompleteSummary } from "@/components/seller/variant-incomplete-summary"
import { ItemAvailability, OptionSets, PricingChoice } from "@/components/seller/variant-option-sets"
import { DesignPicker, PhotoGroups, RowPages, RowsTable, SameForAll } from "@/components/seller/variant-rows-table"
import { Button } from "@/components/ui/button"
import { cartesian } from "@/lib/variant-options"

export function variantSummary(rows: VariantDraft[]) {
  const prices = rows.map((r) => Number.parseFloat(r.price)).filter((price) => Number.isFinite(price) && price > 0)
  const stock = rows.reduce((n, r) => n + (Number.parseInt(r.stock, 10) || 0), 0)
  const fmt = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const price = prices.length === 0 ? "—" : Math.min(...prices) === Math.max(...prices) ? fmt(prices[0]) : `${fmt(Math.min(...prices))} – ${fmt(Math.max(...prices))}`
  return { price, stock }
}

function HowRowsWork({ ed }: { ed: VariantOptionsState }) {
  return (
    <div className="rounded-lg bg-muted/30 p-2 text-[11px] leading-relaxed text-muted-foreground">
      <p><span className="font-medium text-foreground">How this works:</span> every row below is one thing a buyer can order, e.g. Seal / Black / L.</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        <li><span className="font-medium text-foreground">Price</span>: what the buyer pays. <span className="font-medium text-foreground">Stock</span>: how many you have of that exact row.</li>
        <li><span className="font-medium text-foreground">Photo</span>: {ed.photoGroups.size ? "choose one for each design and/or color below" : "choose or upload one for each variant"}. Optional.</li>
        <li><span className="font-medium text-foreground">SKU</span>: your own item code. Optional{ed.sizeName ? "; sizes of the same design share one" : ""}.</li>
      </ul>
    </div>
  )
}

/** The rows as a table, with the design or photo group they belong to above it */
function AllRows({ ed }: { ed: VariantOptionsState }) {
  const { tableRows } = ed
  return (
    <>
      <HowRowsWork ed={ed} />
      {ed.designOnly ? <DesignPicker ed={ed} designOption={ed.designOnly.designOption} design={ed.designOnly.design} /> : <PhotoGroups ed={ed} />}
      <RowsTable ed={ed} />
      <RowPages ed={ed} />
      {!ed.lockStock && tableRows.length > 1 && <SameForAll label={`Same stock for all ${tableRows.length}`} onApply={(stock) => ed.updateAll(tableRows, { stock })} />}
    </>
  )
}

/**
 * Option attributes (Design, Color, Size...) with values; every combination becomes a variant row with its own
 * price, stock, SKU and image. Older size-only variants keep the simple editor.
 * The rules are in lib/variant-editing.ts, the state in use-variant-options.ts.
 */
export function VariantOptionsEditor(props: VariantOptionsProps) {
  const ed = useVariantOptions(props)
  const { rows, focus, lockStock, preOrder, confirmRemovals } = ed
  const incomplete = <VariantIncompleteSummary rows={rows} lockStock={lockStock} preOrder={preOrder} confirmRemovals={confirmRemovals} />
  const legacy = rows.some((r) => !r.options || Object.keys(r.options).length === 0)
  if (legacy) return <><VariantEditor rows={rows} onChange={props.onChange} lockStock={ed.lockFromMain} confirmRemovals={confirmRemovals} savedPhotos={ed.savedPhotos} />{incomplete}</>

  const { price, stock } = variantSummary(rows)
  return (
    <div className="flex flex-col gap-3">
      <OptionSets ed={ed} />
      <ItemAvailability ed={ed} />
      {ed.groupingError && <p role="alert" className="text-xs text-destructive">{ed.groupingError}</p>}

      {(rows.length > 0 || focus) && (
        <div className="flex flex-col gap-2">
          {rows.length > 0 && <PricingChoice ed={ed} />}
          {focus ? <FocusedSizes ed={ed} focus={focus} /> : <AllRows ed={ed} />}
          {rows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={ed.suggestAll} className="h-7 gap-1 text-xs"><Sparkles className="size-3" />Suggest SKUs</Button>
            <p className="text-[11px] text-muted-foreground">{cartesian(ed.options, ed.availability).length} variants · {stock} in stock · {price}</p>
          </div>}
        </div>
      )}
      {incomplete}
    </div>
  )
}
