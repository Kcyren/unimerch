"use client"

import { useState } from "react"
import { createPortal } from "react-dom"
import { useRouter } from "next/navigation"
import { AlertCircle, Loader2, Ruler, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ProductThumb } from "@/components/ui/product-thumb"
import { createClient } from "@/lib/supabase/client"
import { saveVariants } from "@/app/seller/products/actions"
import { unwrap } from "@/lib/action-result"
import { loadVariants } from "@/lib/variants"
import type { ModuleKey } from "@/lib/modules"
import { VariantOptionsEditor } from "@/components/seller/variant-options-editor"
import { draftFromVariant, draftsToInputs, emptyDraft, validateDrafts, type VariantDraft } from "@/components/seller/variant-editor"

function SavedNotice({ saved, requested, liveReviewed }: { saved: boolean; requested: boolean; liveReviewed: boolean }) {
  return saved && <p role="status" className="text-[10px] text-emerald-700 dark:text-emerald-400">{requested ? "Edit request sent to BAO." : liveReviewed ? "Saved. BAO was notified." : "Sizes, stock and photos saved."}</p>
}

/** "Sizes & Prices" on a store's product card: edit each size's price, stock, SKU and image. */
export function EditVariantsButton({
  productId,
  productName,
  productImage,
  productImages = [],
  storeId,
  module,
  basePrice,
  legacySizes = [],
  lockStock = false,
  preOrder = false,
  status = "draft",
  reviewed = true,
}: {
  productId: string
  productName: string
  productImage?: string | null
  productImages?: string[]
  storeId: string
  module: ModuleKey
  basePrice: number
  /** Size names saved before variants existed; offered as a starting point */
  legacySizes?: string[]
  /** Collaboration products: stock comes from the Main Supply Office (branches always) */
  lockStock?: boolean
  preOrder?: boolean
  /** Live products: stock is locked and structural changes become an edit request */
  status?: string
  /** BAO reviews it (campus organization product, scripts/91). Otherwise live changes save directly */
  reviewed?: boolean
}) {
  const live = status === "approved"
  const liveReviewed = live && reviewed
  const awaitingReview = status === "pending"
  const [reason, setReason] = useState("")
  const [requested, setRequested] = useState(false)
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<VariantDraft[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [validationError, setValidationError] = useState(false)
  const [saved, setSaved] = useState(false)

  async function openEditor() {
    setOpen(true)
    setSaved(false)
    setError(null)
    setValidationError(false)
    setRows(null)
    setReason("")
    setRequested(false)
    const map = await loadVariants(createClient(), [productId])
    if (!map) { setError("Sizes with their own price and stock need scripts/28_product_variants.sql. Ask the admin to run it in Supabase."); setRows([]); return }
    const variants = map.get(productId) ?? []
    setRows(variants.length
      ? variants.map(draftFromVariant)
      : legacySizes.length
        ? legacySizes.map((s) => ({ ...emptyDraft(s), price: String(basePrice) }))
        : [emptyDraft()])
  }

  async function save() {
    if (!rows) return
    const problem = validateDrafts(rows, { lockStock: lockStock || live || module === "cashier", preOrder })
    if (problem) { setValidationError(true); setError(problem); return }
    setSaving(true)
    setValidationError(false)
    setError(null)
    try {
      const inputs = await draftsToInputs(createClient(), storeId, rows)
      const result = unwrap(await saveVariants(productId, module, JSON.stringify(inputs), reason))
      setOpen(false)
      setSaved(true)
      setRequested(!!result.requested)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the sizes.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <button type="button" onClick={() => { void openEditor() }} disabled={awaitingReview}
        className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg border border-primary/20 py-2 text-xs sm:py-1 sm:text-[10px] font-semibold text-primary transition-colors hover:bg-primary/8 disabled:cursor-not-allowed disabled:opacity-50">
        <Ruler className="size-3" />Sizes &amp; Prices
      </button>
      <SavedNotice saved={saved} requested={requested} liveReviewed={liveReviewed} />
      {open && createPortal(
        <div className="fixed inset-0 z-70 flex items-start justify-center overflow-y-auto bg-black/50 px-4 py-8 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={`Sizes for ${productName}`}>
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <ProductThumb src={productImage} alt={productName} size="md" />
                <div className="min-w-0">
                  <h2 className="font-serif text-lg font-semibold text-foreground">Sizes &amp; Prices</h2>
                  <p className="truncate text-xs text-muted-foreground">{productName}</p>
                </div>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted"><X className="size-5" /></button>
            </div>
            <div className="flex flex-col gap-3 p-5">
              <p className="text-xs text-muted-foreground">Each combination has its own stock. Choose optional photos by design and color, and how prices are shared below.</p>
              {liveReviewed && <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">This product is live. Prices and photos save right away and BAO is notified. Stock changes go through Inventory. Adding, removing or renaming variants (or changing SKUs) is sent to BAO as an edit request with your reason.</p>}
              {live && !reviewed && <p className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">This product is live. Supply Office products aren&apos;t reviewed by BAO, so changes save right away. Stock changes go through Inventory.</p>}
              {rows === null ? <Loader2 className="mx-auto my-6 size-6 animate-spin text-primary" /> : <VariantOptionsEditor rows={rows} onChange={(next) => { setRows(next); if (validationError) { setError(null); setValidationError(false) } }} lockStock={lockStock || live || module === "cashier"} preOrder={preOrder} savedPhotos={[...new Set([productImage, ...productImages].filter((url): url is string => !!url))]} />}
              {liveReviewed && (
                <label className="block text-xs font-medium">Reason <span className="font-normal text-muted-foreground">(needed when adding, removing or renaming variants)</span>
                  <textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
                    className="mt-1 w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm" placeholder="e.g. Added size XXL for the new batch" />
                </label>
              )}
              {error && (
                <p role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />{error}
                </p>
              )}
              <div className="flex gap-2 pt-1">
                <Button type="button" variant="outline" className="flex-1" onClick={() => setOpen(false)}>Cancel</Button>
                <Button type="button" className="flex-1 gap-2" disabled={saving || !rows?.length} onClick={() => { void save() }}>
                  {saving && <Loader2 className="size-4 animate-spin" />}Save sizes
                </Button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
