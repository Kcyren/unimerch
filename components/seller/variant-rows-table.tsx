"use client"

import { useRef, useState } from "react"
import { ImagePlus, X } from "lucide-react"
import { PAGE_SIZE, type VariantOptionsState } from "@/components/seller/use-variant-options"
import type { VariantDraft } from "@/components/seller/variant-editor"
import { VariantGroupPhoto } from "@/components/seller/variant-group-photo"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { groupKey } from "@/lib/variant-editing"
import { activeOptions, photoGroupKey, type OptionValue, type ProductOption } from "@/lib/variant-options"
import type { Fn } from "@/lib/types"

// Every combination as a table row, or the rows of one design / photo group at a time

type RowProps = { ed: VariantOptionsState; row: VariantDraft }
const noPhoto = { imageFile: null, imageUrl: null, preview: null }

/** The one photo a design and/or color uses for all its rows */
export function GroupPhoto({ ed, label, group }: { ed: VariantOptionsState; label: string; group: VariantDraft[] }) {
  const first = group.at(0)
  return (
    <VariantGroupPhoto label={label} group={group} gallery={ed.gallery} savedPhotos={ed.savedPhotos} confirmRemovals={ed.confirmRemovals} onUploadPhoto={ed.onUploadPhoto} onReplacePhoto={ed.onReplacePhoto}
      isTaken={(photo) => !!first && ed.takenElsewhere(photo, ed.ownerOf(first))}
      onApply={(photo) => ed.updateAll(group, photo)} />
  )
}

/** A photo of the product as a small button; tapping the chosen one removes it from the variant */
function PhotoChoice({ ed, row, label, on, photo }: RowProps & { label: string; on: boolean; photo: Pick<VariantDraft, "imageFile" | "imageUrl"> & { preview: string } }) {
  async function choose() {
    if (on && !(await ed.allowed("Remove this photo from the variant? It will stay in the product gallery."))) return
    ed.update(row, on ? noPhoto : photo)
  }
  return (
    <button type="button" aria-label={`${label} for ${row.size}`} aria-pressed={on} onClick={() => { void choose() }}
      className={cn("size-8 shrink-0 overflow-hidden rounded-md border-2", on ? "border-primary" : "border-border hover:border-primary/60")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photo.preview} alt="" className="h-full w-full object-cover" />
    </button>
  )
}

function RemovePhoto({ ed, row }: RowProps) {
  async function remove() {
    if (await ed.allowed("Remove this variant photo?")) ed.update(row, noPhoto)
  }
  return (
    <button type="button" onClick={() => { void remove() }}
      aria-label={`Remove photo for ${row.size}`} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-destructive"><X className="size-4" /></button>
  )
}

/** The product's photos that no other design or color uses, and a box to upload another */
function PhotoChoices({ ed, row: r, onUpload }: RowProps & { onUpload: () => void }) {
  const owner = ed.ownerOf(r)
  const ownPhoto = !ed.gallery && (!!r.imageFile || (!!r.imageUrl && !ed.savedPhotos.includes(r.imageUrl)))
  return (
    <>
      {ed.savedPhotos.map((url, i) => (ed.takenElsewhere({ imageUrl: url }, owner) ? null : (
        <PhotoChoice key={url} ed={ed} row={r} label={`Use saved photo ${i + 1}`} on={r.imageUrl === url && !r.imageFile} photo={{ imageFile: null, imageUrl: url, preview: url }} />
      )))}
      {ed.gallery?.map((g, i) => (ed.takenElsewhere({ imageFile: g.file }, owner) ? null : (
        <PhotoChoice key={g.preview} ed={ed} row={r} label={`Use photo ${i + 1}`} on={r.imageFile === g.file} photo={{ imageFile: g.file, imageUrl: null, preview: g.preview }} />
      )))}
      <button type="button" onClick={onUpload} aria-label={`Upload a photo for ${r.size}`}
        className="flex size-8 shrink-0 items-center justify-center rounded-md border border-dashed border-border bg-background hover:border-primary/50"><ImagePlus className="size-4 text-muted-foreground/60" /></button>
      {ownPhoto && r.preview && <span className="size-8 overflow-hidden rounded-md border border-primary">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={r.preview} alt="Current variant photo" className="h-full w-full object-cover" />
      </span>}
    </>
  )
}

/** The photo of a single row */
function RowPhoto({ ed, row: r }: RowProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const openFiles = () => fileRef.current?.click()
  function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    const added = ed.onUploadPhoto ? ed.onUploadPhoto(file) : { file, preview: URL.createObjectURL(file) }
    if (added) ed.update(r, { imageFile: added.file, imageUrl: null, preview: added.preview })
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={upload} />
      {ed.gallery || ed.savedPhotos.length > 0 ? <PhotoChoices ed={ed} row={r} onUpload={openFiles} /> : (
        <button type="button" onClick={openFiles} aria-label={`Image for ${r.size}`}
          className="flex size-9 items-center justify-center overflow-hidden rounded-md border border-dashed border-border bg-background hover:border-primary/50">
          {r.preview
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={r.preview} alt="" className="h-full w-full object-cover" />
            : <ImagePlus className="size-4 text-muted-foreground/60" />}
        </button>
      )}
      {!ed.gallery && (!!r.imageFile || !!r.imageUrl) && <RemovePhoto ed={ed} row={r} />}
    </div>
  )
}

/** Designs without sizes: choose one, then set up its colors */
export function DesignPicker({ ed, designOption, design }: { ed: VariantOptionsState; designOption: ProductOption; design: OptionValue }) {
  const [query, setQuery] = useState("")
  const wanted = query.trim().toLowerCase()
  const choices = designOption.values.filter((v) => !wanted || v.id === design.id || v.value.toLowerCase().includes(wanted))
  return (
    <section className="space-y-2" aria-label="Choose a design">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-xs font-medium">Choose design
          <select value={design.id} onChange={(e) => { ed.setSelectedDesign(e.target.value); ed.setPage(0) }} className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-sm">
            {choices.map((v) => <option key={v.id} value={v.id}>{v.value}</option>)}
          </select>
        </label>
        {designOption.values.length > 8 && (
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search designs" aria-label="Search designs" className="h-9 w-40 text-xs" />
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {ed.colorOption ? <>Showing the colors of <span className="font-semibold text-foreground">{design.value}</span>. Pick a photo for each color; a photo used by one design or color is hidden from the others until you remove it.</>
          : <>Pick a photo for <span className="font-semibold text-foreground">{design.value}</span>. A photo used by one design is hidden from the others until you remove it.</>}
      </p>
    </section>
  )
}

function GroupTab({ ed, groupId, label, rows }: { ed: VariantOptionsState; groupId: string; label: string; rows: VariantDraft[] }) {
  const on = groupId === ed.selectedGroupKey
  const ready = rows.every((r) => r.price !== "" && (ed.lockStock || r.stock !== ""))
  const readyColor = ready ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
  return (
    <button type="button" role="tab" aria-selected={on} onClick={() => { ed.setSelectedPhotoGroup(groupId); ed.setPage(0) }}
      className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:border-primary/50")}>
      {label}
      <span className={cn("rounded-full px-1.5 text-[10px]", on ? "bg-primary-foreground/20" : readyColor)}>
        {ready ? "✓" : `${rows.length} size${rows.length === 1 ? "" : "s"}`}
      </span>
    </button>
  )
}

/** The photo of one design or color, with a tab for each when there are several */
export function PhotoGroups({ ed }: { ed: VariantOptionsState }) {
  const { photoGroups, selectedGroup } = ed
  if (!selectedGroup) return null
  return (
    <section className="space-y-2" aria-label="Photos by design and color">
      {photoGroups.size > 1 && <div>
        <p className="text-xs font-medium">Set up one at a time <span className="font-normal text-muted-foreground">· tap a {ed.colorOption ? "color" : "group"} to see its photo, sizes, prices and stock</span></p>
        <div className="mt-1.5 flex flex-wrap gap-1.5" role="tablist" aria-label="Choose design or color">
          {[...photoGroups].map(([key, group]) => <GroupTab key={key} ed={ed} groupId={key} label={group.label} rows={group.rows} />)}
        </div>
      </div>}
      <GroupPhoto key={selectedGroup.label} ed={ed} label={selectedGroup.label} group={selectedGroup.rows} />
    </section>
  )
}

function StockCell({ ed, row: r }: RowProps) {
  if (!ed.lockStock) return <Input type="number" min="0" step="1" value={r.stock} onChange={(e) => ed.update(r, { stock: e.target.value })} aria-label={`Stock for ${r.size}`} className="h-8 w-20 text-xs" />
  if (!ed.lockFromMain) return <span className="text-muted-foreground" title="Pre-order: stock is added when the batch arrives">none yet</span>
  return <span className="text-muted-foreground" title="Stock comes from the Main Supply Office">{r.id ? r.stock || 0 : "from Main"}</span>
}

export function RowsTable({ ed }: { ed: VariantOptionsState }) {
  const { rows, sizeName, designOnly } = ed
  // Sizes of one design share a SKU: it is typed on the first of them
  const firstSku = new Map<string, string>()
  for (const r of rows) {
    const group = groupKey(r, sizeName)
    if (!firstSku.has(group)) firstSku.set(group, r.key)
  }
  // Design, Color, ... then Size last, each in its own column
  const columns = activeOptions(ed.options).map((o) => o.name).sort((a, b) => Number(a === sizeName) - Number(b === sizeName))
  // With a design picked above, its column is redundant (unless it's the only option)
  const shown = designOnly && columns.length > 1 ? columns.filter((c) => c !== designOnly.designOption.name) : columns
  const showPhotos = !!designOnly || !ed.selectedGroup || rows.some((row) => !photoGroupKey(row.options))
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[560px] text-xs">
        <thead className="bg-muted/40 text-left text-muted-foreground">
          <tr>
            {shown.map((c) => <th key={c} className="p-2 font-medium">{c}</th>)}
            <th className="p-2 font-medium">Price (₱) *</th>
            <th className="p-2 font-medium">Stock{ed.lockStock ? "" : " *"}</th>
            <th className="p-2 font-medium">SKU</th>
            {showPhotos && <th className="p-2 font-medium">Photo</th>}
          </tr>
        </thead>
        <tbody>
          {ed.visibleRows.map((r) => {
            const sharesSku = firstSku.get(groupKey(r, sizeName)) !== r.key
            return (
              <tr key={r.key} className="border-t border-border">
                {shown.map((c) => <td key={c} className="p-2 font-medium">{r.options?.[c] ?? "—"}</td>)}
                <td className="p-2"><Input type="number" min="0" step="0.01" value={r.price} onChange={(e) => ed.update(r, { price: e.target.value })} aria-label={`Price for ${r.size}`} disabled={ed.pricing.mode !== "each"} className="h-8 w-24 text-xs" /></td>
                <td className="p-2"><StockCell ed={ed} row={r} /></td>
                <td className="p-2"><Input value={r.sku} onChange={(e) => ed.update(r, { sku: e.target.value })} placeholder={ed.skuHint(r)} aria-label={`SKU for ${r.size}`} className={cn("h-8 w-32 text-xs", sharesSku && "opacity-60")} readOnly={sharesSku} /></td>
                {showPhotos && <td className="p-2">{designOnly || !photoGroupKey(r.options) ? <RowPhoto ed={ed} row={r} /> : null}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function RowPages({ ed }: { ed: VariantOptionsState }) {
  const { tableRows, safePage, pageCount } = ed
  if (pageCount <= 1) return null
  return (
    <nav aria-label="Variant pages" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-2 py-1.5 text-xs text-muted-foreground">
      <span>{ed.oneGroup ? `${ed.selectedGroup?.label ?? ""} sizes` : "Variants"} <span className="font-semibold text-foreground">{safePage * PAGE_SIZE + 1}–{Math.min(tableRows.length, (safePage + 1) * PAGE_SIZE)}</span> of {tableRows.length} · page {safePage + 1} of {pageCount}</span>
      <div className="flex gap-1.5">
        <Button type="button" variant="outline" size="sm" className="h-8 px-3 text-xs" disabled={safePage === 0} onClick={() => ed.setPage(safePage - 1)}>Previous</Button>
        <Button type="button" size="sm" className="h-8 px-3 text-xs" disabled={safePage >= pageCount - 1} onClick={() => ed.setPage(safePage + 1)}>Next</Button>
      </div>
    </nav>
  )
}

/** One number applied to every row at once (e.g. 20 sizes with the same stock), instead of typing it 20 times */
export function SameForAll({ label, onApply }: { label: string; onApply: Fn<[value: string]> }) {
  const [value, setValue] = useState("")
  const ok = /^[0-9]+$/.test(value)
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted-foreground">{label}:</span>
      <Input type="number" min="0" step="1" value={value} onChange={(e) => setValue(e.target.value)} aria-label={label} placeholder="e.g. 10" className="h-8 w-24 text-xs" />
      <Button type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={!ok} onClick={() => { onApply(value); setValue("") }}>Apply</Button>
    </div>
  )
}
