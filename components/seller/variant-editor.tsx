"use client"

import { useRef, useState } from "react"
import { ImagePlus, Plus, X } from "lucide-react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { optionLengthError, variantName, type Variant, type VariantInput } from "@/lib/variants"
import { compressImage } from "@/lib/image-compress"
import { VariantGroupPhoto } from "@/components/seller/variant-group-photo"
import { confirmAction } from "@/components/ui/confirm"
import { randomId } from "@/lib/random-id"
import { firstFilled } from "@/lib/first-filled"
import type { Fn } from "@/lib/types"
import { isWholeNumber } from "@/lib/matches"

/** One size row while the seller is editing (numbers stay strings until saved). */
export type VariantDraft = {
  key: string
  id?: string
  size: string
  color: string
  price: string
  stock: string
  sku: string
  imageUrl: string | null
  imageFile: File | null
  preview: string | null
  options?: Record<string, string>
}

let seq = 0
const newKey = () => `v${Date.now()}-${seq++}`

export function emptyDraft(size = ""): VariantDraft {
  return { key: newKey(), size, color: "", price: "", stock: "", sku: "", imageUrl: null, imageFile: null, preview: null }
}

export function draftFromVariant(v: Variant): VariantDraft {
  return {
    key: newKey(), id: v.id, size: v.size ?? v.name, color: v.color ?? "", price: String(v.price), stock: String(v.stock),
    sku: v.sku ?? "", imageUrl: v.imageUrl, imageFile: null, preview: v.imageUrl, options: v.options,
  }
}

/** First problem with the rows, or null when they can be saved. */
/** `lockStock`: Supply Office branches — stock comes from the Main office, so it isn't entered here. */
export function draftFieldIssues(row: VariantDraft, { lockStock = false, preOrder = false }: { lockStock?: boolean; preOrder?: boolean } = {}) {
  const price = Number.parseFloat(row.price)
  const rawStock = row.stock.trim()
  return {
    price: !Number.isFinite(price) || price < 0.01,
    stock: !(!rawStock && (lockStock || preOrder)) && (!isWholeNumber(rawStock) || !Number.isSafeInteger(Number(rawStock))),
  }
}

export function validateDrafts(rows: VariantDraft[], { lockStock = false, preOrder = false }: { lockStock?: boolean; preOrder?: boolean } = {}): string | null {
  if (rows.length === 0) return "Add at least one size."
  const names = new Set<string>()
  for (const r of rows) {
    if (!r.size.trim()) return "Every variant needs a size."
    const optionError = optionLengthError(r.options ?? {})
    if (optionError) return optionError
    const name = variantName(r.size, r.color).toLowerCase()
    if (names.has(name)) return `"${variantName(r.size, r.color)}" is listed twice.`
    names.add(name)
    const issues = draftFieldIssues(r, { lockStock, preOrder })
    if (issues.price) return `Enter a price of at least ₱0.01 for ${variantName(r.size, r.color)}.`
    if (issues.stock) return `Enter a whole-number stock quantity for ${variantName(r.size, r.color)}.`
    if (r.imageFile && r.imageFile.size > 5 * 1024 * 1024) return "Each variant image must be under 5 MB."
    if (r.imageFile && !r.imageFile.type.startsWith("image/")) return "Please select image files only."
  }
  return null
}

/** Uploads any new variant images and returns the rows ready for the server action. */
export async function draftsToInputs(supabase: SupabaseClient, storeId: string, rows: VariantDraft[]): Promise<VariantInput[]> {
  const out: VariantInput[] = []
  const uploaded = new Map<File, string>() // rows sharing one photo upload it once
  for (const r of rows) {
    let imageUrl = r.imageUrl
    if (r.imageFile && uploaded.has(r.imageFile)) imageUrl = uploaded.get(r.imageFile) ?? null
    else if (r.imageFile) {
      const file = await compressImage(r.imageFile)
      const ext = firstFilled(file.name.split(".").pop(), "jpg")
      const path = `${storeId}/variants/${Date.now()}-${randomId()}.${ext}`
      const { error } = await supabase.storage.from("product-images").upload(path, file, { cacheControl: "3600", upsert: false })
      if (error) throw new Error("A variant image couldn't be uploaded. Please try again.")
      imageUrl = supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl
      uploaded.set(r.imageFile, imageUrl)
    }
    out.push({
      id: r.id, size: r.size.trim(), color: r.color.trim() || null, price: Number.parseFloat(r.price),
      stock: Number.parseInt(r.stock || "0", 10),       sku: r.sku.trim() || null, imageUrl, options: r.options,
    })
  }
  return out
}

/** Seller's table of sizes: each with its own price, stock, SKU and optional image. */
export function VariantEditor({ rows, onChange, lockStock = false, confirmRemovals = true, savedPhotos = [] }: { rows: VariantDraft[]; onChange: Fn<[rows: VariantDraft[]]>; lockStock?: boolean; confirmRemovals?: boolean; savedPhotos?: string[] }) {
  const [quick, setQuick] = useState("")
  const [selectedColor, setSelectedColor] = useState("")
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({})

  const update = (key: string, patch: Partial<VariantDraft>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  function addQuick() {
    const sizes = quick.split(",").map((s) => s.trim()).filter(Boolean)
    const existing = new Set(rows.map((r) => r.size.trim().toLowerCase()))
    const fresh = sizes.filter((s) => !existing.has(s.toLowerCase())).map((s) => emptyDraft(s))
    // A single empty starter row is replaced by the typed sizes
    const base = rows.length === 1 && !rows[0].size && !rows[0].price && !rows[0].stock ? [] : rows
    onChange([...base, ...fresh])
    setQuick("")
  }

  const totalStock = rows.reduce((n, r) => n + (Number.parseInt(r.stock, 10) || 0), 0)
  const prices = rows.map((r) => Number.parseFloat(r.price)).filter(Number.isFinite)
  const colors = [...new Set(rows.map((r) => r.color.trim()).filter(Boolean))]
  const color = colors.includes(selectedColor) ? selectedColor : colors[0]
  const colorRows = rows.filter((r) => r.color.trim() === color)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Input placeholder="Add sizes quickly, e.g. S, M, L, XL" value={quick} onChange={(e) => setQuick(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addQuick() } }} className="text-xs" aria-label="Add sizes" />
        <Button type="button" variant="outline" size="sm" onClick={addQuick} disabled={!quick.trim()} className="shrink-0 gap-1">
          <Plus className="size-3.5" />Add
        </Button>
      </div>
      {color && <div className="space-y-2">
        {colors.length > 1 && <label className="block text-xs font-medium">Choose color
          <select value={color} onChange={(e) => setSelectedColor(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-sm">
            {colors.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>}
        <VariantGroupPhoto key={color} label={color} group={colorRows} confirmRemovals={confirmRemovals} savedPhotos={savedPhotos} onApply={(photo) => {
          const keys = new Set(colorRows.map((r) => r.key))
          onChange(rows.map((r) => keys.has(r.key) ? { ...r, ...photo } : r))
        }} />
      </div>}

      <ul className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <li key={r.key} className="rounded-xl border border-border bg-muted/20 p-2.5">
            <div className="flex items-start gap-2.5">
              {!r.color.trim() && <>
              <input ref={(el) => { fileRefs.current[r.key] = el }} type="file" accept="image/*" className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ""
                  if (file) update(r.key, { imageFile: file, imageUrl: null, preview: URL.createObjectURL(file) })
                }} />
              <button type="button" onClick={() => fileRefs.current[r.key]?.click()} aria-label={`Image for ${r.size || `variant ${i + 1}`}`}
                className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-background hover:border-primary/50">
                {r.preview
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={r.preview} alt="" className="h-full w-full object-cover" />
                  : <ImagePlus className="size-5 text-muted-foreground/60" />}
              </button>
              {(!!r.imageFile || !!r.imageUrl) && (
                <button type="button" onClick={() => { void (async () => { if (!confirmRemovals || await confirmAction("Remove this variant photo?")) update(r.key, { imageFile: null, imageUrl: null, preview: null }) })() }}
                  aria-label={`Remove image for ${r.size || `variant ${i + 1}`}`} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-destructive">
                  <X className="size-4" />
                </button>
              )}
              </>}

              <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5 sm:grid-cols-3">
                <Input value={r.size} onChange={(e) => update(r.key, { size: e.target.value })} placeholder="Size *" aria-label="Size" className="h-8 text-xs" />
                <Input value={r.color} onChange={(e) => update(r.key, { color: e.target.value })} placeholder="Colour (optional)" aria-label="Colour" className="h-8 text-xs" />
                <div className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">₱</span>
                  <Input type="number" min="0" step="0.01" value={r.price} onChange={(e) => update(r.key, { price: e.target.value })} placeholder="Price *" aria-label="Price" className="h-8 pl-6 text-xs" />
                </div>
                {lockStock ? (
                  <p className="flex h-8 items-center rounded-md border border-dashed border-border px-2 text-xs text-muted-foreground" title="Stock comes from the Main Supply Office">
                    {r.id ? `${r.stock || 0} in stock` : "Stock: from Main"}
                  </p>
                ) : (
                  <Input type="number" min="0" step="1" value={r.stock} onChange={(e) => update(r.key, { stock: e.target.value })} placeholder="Stock *" aria-label="Stock" className="h-8 text-xs" />
                )}
                <Input value={r.sku} onChange={(e) => update(r.key, { sku: e.target.value })} placeholder="SKU / item code" aria-label="SKU" className="col-span-2 h-8 text-xs sm:col-span-2" />
              </div>

              <button type="button" onClick={() => { void (async () => { if (!confirmRemovals || await confirmAction("Remove this variant?")) onChange(rows.filter((x) => x.key !== r.key)) })() }} aria-label={`Remove ${r.size || `variant ${i + 1}`}`}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-destructive">
                <X className="size-4" />
              </button>
            </div>
            {!r.color.trim() && savedPhotos.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-1">
              <span className="mr-1 text-xs text-muted-foreground">Product photos:</span>
              {savedPhotos.map((url, photoIndex) => <button key={url} type="button" aria-label={`Use saved photo ${photoIndex + 1} for ${r.size || `variant ${i + 1}`}`} aria-pressed={r.imageUrl === url && !r.imageFile}
                onClick={() => update(r.key, { imageFile: null, imageUrl: url, preview: url })}
                className={`size-8 overflow-hidden rounded-md border-2 ${r.imageUrl === url && !r.imageFile ? "border-primary" : "border-border"}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt="" className="h-full w-full object-cover" />
              </button>)}
            </div>}
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange([...rows, emptyDraft()])} className="gap-1 text-xs">
          <Plus className="size-3.5" />Add another size
        </Button>
        {rows.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            {rows.length} size{rows.length === 1 ? "" : "s"} · {totalStock} in stock
            {prices.length > 0 && <> · ₱{Math.min(...prices).toLocaleString()}{Math.max(...prices) !== Math.min(...prices) && <>–₱{Math.max(...prices).toLocaleString()}</>}</>}
          </p>
        )}
      </div>
    </div>
  )
}
