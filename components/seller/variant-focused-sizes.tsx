"use client"

import { useState } from "react"
import { PAGE_SIZE, toggled, type VariantOptionsState } from "@/components/seller/use-variant-options"
import type { VariantDraft } from "@/components/seller/variant-editor"
import { GroupPhoto } from "@/components/seller/variant-rows-table"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { valueFor, type PhotoGroup, type VariantFocus } from "@/lib/variant-editing"
import { formatValue, photoGroupKey, type ProductOption } from "@/lib/variant-options"
import type { Fn } from "@/lib/types"

// Design + Color + Size: pick one design and color, then set up its sizes

type Props = { ed: VariantOptionsState; focus: VariantFocus }
const chip = (on: boolean) => on
  ? "rounded-full border border-primary bg-primary/10 px-3 py-1 text-xs font-medium text-primary"
  : "rounded-full border border-border px-3 py-1 text-xs text-muted-foreground"

/** Where the stock comes from; `typed`: what to say when the seller types it */
function stockNote({ lockStock, lockFromMain }: VariantOptionsState, typed: string) {
  if (!lockStock) return typed
  return lockFromMain ? "Stock comes from the Main Supply Office." : "Pre-orders have no stock yet: it is added when the batch arrives (Orders → Pre-order stock arrived)."
}

function HowTo({ ed }: { ed: VariantOptionsState }) {
  return (
    <details className="rounded-lg bg-muted/40 p-2.5 text-xs leading-relaxed text-muted-foreground">
      <summary className="cursor-pointer font-semibold text-foreground">How to enter sizes, stock and photos</summary>
      <ol className="mt-1 list-decimal space-y-1 pl-4">
        <li>Choose a design and color. Tap a size to select it; tap it again to remove it from this combination. A design or color is saved only when it has at least one selected size.</li>
        <li>{stockNote(ed, "Enter stock for each size, or select sizes in the bulk stock section and apply one quantity to them. Bulk selection does not change which sizes are available. Use 0 for sold out.")}</li>
        <li>Enter the selling price using the pricing choice above. SKU is an optional item code shared by this design and color.</li>
        <li>Choose or upload a photo for the selected design and color. It applies to all its sizes; repeat for other designs and colors. Photos are optional.</li>
      </ol>
    </details>
  )
}

const needsPrice = (row: VariantDraft) => !Number.isFinite(Number.parseFloat(row.price)) || Number.parseFloat(row.price) < 0.01

function OverviewGroup({ group, sizeOption }: { group: PhotoGroup; sizeOption: ProductOption }) {
  const photo = group.rows[0]
  const mixed = group.rows.some((row) => row.imageFile !== photo.imageFile || (!row.imageFile && row.imageUrl !== photo.imageUrl))
  const assigned = photo.imageFile || photo.imageUrl ? "Photo assigned" : "No photo assigned"
  const sizes = (rows: VariantDraft[]) => rows.map((row) => valueFor(row, sizeOption) ?? row.size).join(", ")
  const unpriced = group.rows.filter(needsPrice)
  return (
    <li className="flex gap-2 rounded-lg bg-muted/30 p-2">
      {photo.preview && !mixed
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={photo.preview} alt="" className="size-10 shrink-0 rounded object-cover" />
        : <span className="flex size-10 shrink-0 items-center justify-center rounded bg-muted text-[10px] text-muted-foreground">{mixed ? "Mixed" : "No photo"}</span>}
      <div className="min-w-0 text-xs">
        <p className="font-semibold">{group.label}</p>
        <p className="text-muted-foreground">Sizes: {sizes(group.rows)}</p>
        <p className="text-muted-foreground">{mixed ? "Different photos" : assigned}</p>
        {unpriced.length > 0 && <p className="text-destructive">Price needed: {sizes(unpriced)}</p>}
      </div>
    </li>
  )
}

/** Every design and color at once, to look at only */
function Overview({ ed, focus }: Props) {
  const [page, setPage] = useState(0)
  const groups = [...ed.photoGroups.values()]
  const pages = Math.max(1, Math.ceil(groups.length / PAGE_SIZE))
  const safePage = Math.min(page, pages - 1)
  return (
    <details className="rounded-lg border border-border p-2.5">
      <summary className="cursor-pointer text-xs font-semibold">View all designs, colors, sizes and photos</summary>
      <p className="mt-1 text-[11px] text-muted-foreground">Preview only. This includes changes in this editor; save the product to keep them.</p>
      {groups.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">No sizes selected yet.</p> : <>
        <ul className="mt-2 space-y-2">
          {groups.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE).map((group) => <OverviewGroup key={photoGroupKey(group.rows[0].options)} group={group} sizeOption={focus.sizeOption} />)}
        </ul>
        {pages > 1 && <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
          <span>Groups {safePage * PAGE_SIZE + 1}–{Math.min(groups.length, (safePage + 1) * PAGE_SIZE)} of {groups.length} · Page {safePage + 1} of {pages}</span>
          <div className="flex gap-1">
            <Button type="button" variant="outline" size="sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous</Button>
            <Button type="button" variant="outline" size="sm" disabled={safePage === pages - 1} onClick={() => setPage(safePage + 1)}>Next</Button>
          </div>
        </div>}
      </>}
    </details>
  )
}

function SizeChips({ ed, focus }: Props) {
  const [newSize, setNewSize] = useState("")
  const { design, color, sizeOption } = focus
  function addSize() {
    if (!newSize.trim()) return
    void ed.setFocusedSize(focus, newSize, true)
    setNewSize("")
  }
  return (
    <>
      <div>
        <p className="mb-1 text-xs font-medium">Available sizes <span className="font-normal text-muted-foreground">(selected sizes have a check)</span></p>
        <div className="flex flex-wrap gap-1.5" aria-label={`Sizes for ${design.value}, ${color.value}`}>
          {sizeOption.values.map((v) => {
            const enabled = ed.focusedRows.some((r) => valueFor(r, sizeOption) === v.value)
            return (
              <button key={v.id} type="button" aria-pressed={enabled} onClick={() => { void ed.setFocusedSize(focus, v.value, !enabled) }} className={chip(enabled)}>
                {enabled ? "✓ " : ""}{v.value}
              </button>
            )
          })}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Input value={newSize} onChange={(e) => setNewSize(formatValue(sizeOption.name, e.target.value))}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addSize() } }}
          placeholder="Add a size" aria-label={`Add a size for ${design.value}, ${color.value}`} className="h-8 max-w-40 text-xs" />
        <button type="button" disabled={!newSize.trim()} onClick={addSize}
          className="rounded-lg border border-border px-3 py-2 text-xs font-semibold disabled:opacity-50">Add size</button>
      </div>
      {!ed.focusedRows.length && <p className="text-xs text-muted-foreground">No sizes selected for this design and color. Select a size above to add its details.</p>}
    </>
  )
}

type Bulk = { stock: string; sizes: Set<string>; error: string | null }
const noBulk: Bulk = { stock: "", sizes: new Set(), error: null }

/** One stock number for the sizes that are ticked */
function BulkStock({ ed, focus, bulk, setBulk }: Props & { bulk: Bulk; setBulk: Fn<[next: Bulk]> }) {
  const { focusedRows } = ed
  const pick = (sizes: Set<string>) => setBulk({ ...bulk, sizes, error: null })
  function applyStock() {
    const chosen = focusedRows.filter((r) => bulk.sizes.has(r.key))
    if (!/^\d+$/.test(bulk.stock) || !Number.isSafeInteger(Number(bulk.stock))) { setBulk({ ...bulk, error: "Enter a whole number of items." }); return }
    if (!chosen.length) { setBulk({ ...bulk, error: "Select at least one size for bulk stock." }); return }
    ed.updateAll(chosen, { stock: bulk.stock })
    setBulk({ ...bulk, stock: "", error: null })
  }
  return (
    <div className="space-y-2 rounded-lg bg-muted/30 p-2.5">
      <p className="text-xs font-semibold">Bulk stock for {focus.design.value} / {focus.color.value}</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted-foreground">Stock per selected size
          <Input type="number" min="0" step="1" value={bulk.stock} onChange={(e) => setBulk({ ...bulk, stock: e.target.value, error: null })} className="mt-1 h-8 w-28 text-xs" />
        </label>
        <button type="button" onClick={applyStock} className="h-8 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">Apply to these sizes</button>
      </div>
      <div>
        <p className="text-xs text-muted-foreground">Select sizes for this stock update (separate from available sizes):</p>
        <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Sizes for bulk stock">
          {focusedRows.map((r) => {
            const on = bulk.sizes.has(r.key)
            return (
              <button key={r.key} type="button" aria-pressed={on} onClick={() => pick(toggled(bulk.sizes, r.key))} className={chip(on)}>
                {on ? "✓ " : "+ "}{valueFor(r, focus.sizeOption)}
              </button>
            )
          })}
          <button type="button" onClick={() => pick(new Set(focusedRows.map((r) => r.key)))} className="px-2 text-xs font-medium text-primary hover:underline">Select all</button>
          <button type="button" onClick={() => pick(new Set())} className="px-2 text-xs text-muted-foreground hover:underline">Clear</button>
        </div>
      </div>
      {bulk.error && <p role="alert" className="text-xs text-destructive">{bulk.error}</p>}
    </div>
  )
}

function SizeRow({ ed, focus, row: r }: Props & { row: VariantDraft }) {
  const size = valueFor(r, focus.sizeOption) ?? ""
  const { mode, bySize } = ed.pricing
  const fromMain = `From Main: ${r.id ? r.stock || 0 : "pending"}`
  const setPrice = (price: string) => (mode === "size" ? ed.changePricing({ bySize: { ...bySize, [size]: price } }) : ed.update(r, { price }))
  return (
    <div className="flex flex-wrap items-end gap-x-3 gap-y-2 p-2">
      <span className="w-10 self-center text-sm font-semibold">{size}</span>
      <label className="text-xs text-muted-foreground">Stock
        {ed.lockStock ? <span className="mt-1 flex h-8 items-center text-xs">{ed.lockFromMain ? fromMain : "None yet"}</span>
          : <Input type="number" min="0" step="1" value={r.stock} onChange={(e) => ed.update(r, { stock: e.target.value })} aria-label={`Stock for ${r.size}`} className="mt-1 h-8 w-20 text-xs" />}
      </label>
      <label className="text-xs text-muted-foreground">Price (₱)
        <Input type="number" min="0" step="0.01" value={r.price} onChange={(e) => setPrice(e.target.value)} aria-label={`Price for ${r.size}`} disabled={mode === "same" || mode === "design"} className="mt-1 h-8 w-24 text-xs" />
      </label>
    </div>
  )
}

/** Photo, SKU, stock and price of the chosen design and color */
function SizeDetails({ ed, focus }: Props) {
  const { focusedRows, safePage, pageCount } = ed
  const label = `${focus.design.value} / ${focus.color.value}`
  const first = focusedRows[0]
  return (
    <>
      <GroupPhoto key={label} ed={ed} label={label} group={focusedRows} />
      <p className="text-xs text-muted-foreground">{stockNote(ed, "Enter stock for each size; 0 means sold out.")}</p>
      <label className="block text-xs text-muted-foreground">SKU for this design and color (optional)
        <Input value={first.sku} onChange={(e) => ed.update(first, { sku: e.target.value })} placeholder={ed.skuHint(first)} aria-label={`SKU for ${label}`} className="mt-1 h-8 max-w-48 text-xs" />
      </label>
      {new Set(focusedRows.map((r) => r.sku)).size > 1 && <p className="text-xs text-muted-foreground">Existing sizes have different SKUs. Editing this field applies the new SKU to all these sizes.</p>}
      <div className="divide-y divide-border rounded-lg border border-border">
        {ed.visibleRows.map((r) => <SizeRow key={r.key} ed={ed} focus={focus} row={r} />)}
      </div>
      {pageCount > 1 && <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground" aria-label="Size pages">
        <span>Sizes {safePage * PAGE_SIZE + 1}–{Math.min(focusedRows.length, (safePage + 1) * PAGE_SIZE)} of {focusedRows.length} · Page {safePage + 1} of {pageCount}</span>
        <div className="flex gap-1">
          <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={safePage === 0} onClick={() => ed.setPage(safePage - 1)}>Previous</Button>
          <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={safePage >= pageCount - 1} onClick={() => ed.setPage(safePage + 1)}>Next</Button>
        </div>
      </div>}
    </>
  )
}

export function FocusedSizes({ ed, focus }: Props) {
  const [bulk, setBulk] = useState<Bulk>(noBulk)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const { designOption, colorOption, design, color } = focus
  const hasRows = ed.focusedRows.length > 0

  function switchTo(open: () => void) {
    const problem = ed.newRowsProblem() ?? (bulk.stock.trim() ? "Apply or clear the bulk stock amount before changing design or color." : null)
    setSwitchError(problem)
    if (problem) return
    open()
    ed.setPage(0)
    setBulk(noBulk)
  }

  return (
    <section className="space-y-3 rounded-xl border border-border p-3" aria-label="Sizes, stock and photos">
      <div>
        <p className="text-sm font-semibold">Sizes, stock and photos</p>
        <p className="text-xs text-muted-foreground">Choose a design and color, then select its available sizes and enter their details below.</p>
      </div>
      <HowTo ed={ed} />
      <Overview ed={ed} focus={focus} />
      <p className="rounded-lg bg-muted/40 p-2 text-xs text-muted-foreground">Changes stay in this editor when you switch groups, but are not saved yet. {ed.confirmRemovals ? "Select Save sizes below to save them." : "Save or submit the product to keep them."}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs font-medium">Design
          <select value={design.id} onChange={(e) => { const { value } = e.target; switchTo(() => ed.setSelectedDesign(value)) }} className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-sm">
            {designOption.values.map((v) => <option key={v.id} value={v.id}>{v.value}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium">Color
          <select value={color.id} onChange={(e) => { const { value } = e.target; switchTo(() => ed.setSelectedColor(value)) }} className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-sm">
            {colorOption.values.map((v) => <option key={v.id} value={v.id}>{v.value}</option>)}
          </select>
        </label>
      </div>
      {switchError && <p role="alert" className="rounded-lg bg-destructive/10 p-2 text-xs text-destructive">{switchError}</p>}
      <SizeChips ed={ed} focus={focus} />
      {!ed.lockStock && hasRows && <BulkStock ed={ed} focus={focus} bulk={bulk} setBulk={setBulk} />}
      {hasRows && <SizeDetails ed={ed} focus={focus} />}
    </section>
  )
}
