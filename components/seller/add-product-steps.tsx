"use client"

import { manilaNowInput } from "@/lib/manila-time"
import { FileText, Loader2, Save, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { VariantOptionsEditor } from "@/components/seller/variant-options-editor"
import { type VariantDraft } from "@/components/seller/variant-editor"
import { confirmAction } from "@/components/ui/confirm"
import type { Dispatch } from "react"
import type { SetStateAction } from "react"
import type { RoyaltyResult } from "@/lib/access"
import type { Fn } from "@/lib/types"

export function LogoAndCollab({ module, hasLogo, setHasLogo, canCollab, supplyOfficeCollab, setSupplyOfficeCollab, royaltyEligible, royaltyPercentage, rateError, priceNum, royaltyPreview }: { module: "seller" | "cashier" | "supply_office"; hasLogo: boolean; setHasLogo: Dispatch<SetStateAction<boolean>>; canCollab: boolean; supplyOfficeCollab: boolean; setSupplyOfficeCollab: Dispatch<SetStateAction<boolean>>; royaltyEligible: boolean; royaltyPercentage: number | null; rateError: string | null; priceNum: number; royaltyPreview: RoyaltyResult }) {
  return (
    module === "seller" && <div className="flex flex-col gap-2 rounded-xl border border-gold/30 bg-gold/5 p-3">
      <label className="flex min-h-8 items-center gap-2 text-sm font-medium text-foreground">
        <input type="checkbox" className="size-4 accent-primary" checked={hasLogo} onChange={(e) => setHasLogo(e.target.checked)} />
        Uses the official university logo
      </label>
      {hasLogo && canCollab && (
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-1 size-4 accent-primary" checked={supplyOfficeCollab} onChange={(e) => setSupplyOfficeCollab(e.target.checked)} />
          <span>
            In collaboration with the Main Supply Office
            <span className="block text-xs text-muted-foreground">The Supply Office supplies its stock and is notified when it goes live. New collaboration sales do not carry royalty.</span>
          </span>
        </label>
      )}
      {hasLogo && (
        <p className="text-xs text-muted-foreground">
          {!royaltyEligible || (canCollab && supplyOfficeCollab)
            ? <>No royalty applies to new sales of this product.</>
            : royaltyPercentage === null
              ? (rateError ?? "Loading the BAO royalty rate…")
              : <>A {royaltyPercentage}% BAO royalty applies. Buyers pay ₱{priceNum.toLocaleString()}; ₱{royaltyPreview.royaltyAmount.toLocaleString()} per sale goes to BAO and you receive ₱{royaltyPreview.finalPrice.toLocaleString()}.</>}
        </p>
      )}
    </div>
  )
}

export function OptionsAndPriceStep({ step, isInterest, wantsOptions, hasVariants, setVariantRows, setWantsOptions, price, setPrice, isPreOrder, isBranch, stock, setStock, imageFiles, variantRows, imagePreviews, addGalleryFile, replaceGalleryFile }: { step: number; isInterest: boolean; wantsOptions: boolean | null; hasVariants: boolean; setVariantRows: Dispatch<SetStateAction<VariantDraft[]>>; setWantsOptions: Dispatch<SetStateAction<boolean | null>>; price: string; setPrice: Dispatch<SetStateAction<string>>; isPreOrder: boolean; isBranch: boolean; stock: string; setStock: Dispatch<SetStateAction<string>>; imageFiles: File[]; variantRows: VariantDraft[]; imagePreviews: string[]; addGalleryFile: Fn<[file: File], { file: File; preview: string } | null>; replaceGalleryFile: Fn<[old: File, next: File], { file: File; preview: string } | null> }) {
  return (
    step === 2 && (isInterest ? (
      <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        Interest checks don&apos;t need a price, sizes or stock. Buyers just tap &ldquo;I&apos;m interested&rdquo;. Tap <span className="font-medium text-foreground">Next</span>.
      </p>
    ) : <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Does this item come in different designs, colors or sizes? <span className="text-destructive">*</span></legend>
        <div className="grid grid-cols-2 gap-2 sm:max-w-md" role="radiogroup" aria-label="Has options">
          {([[false, "No, just one kind"], [true, "Yes"]] as const).map(([value, label]) => {
            const on = (wantsOptions ?? (hasVariants ? true : null)) === value
            return (
              <button key={label} id={value ? "p-options-yes" : "p-options-no"} type="button" role="radio" aria-checked={on}
                onClick={() => { void (async () => {
                  if (!value && hasVariants && !(await confirmAction("Remove the designs, colors and sizes you added?"))) return
                  if (!value) setVariantRows([])
                  setWantsOptions(value)
                })() }}
                className={cn("min-h-11 rounded-xl border-2 px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                  on ? "border-primary bg-primary/5 text-foreground" : "border-border text-muted-foreground hover:border-primary/40")}>
                {label}
              </button>
            )
          })}
        </div>
      </fieldset>

      {(wantsOptions === false && !hasVariants) && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="p-price">Price (₱) <span className="text-destructive">*</span></Label>
            <Input id="p-price" type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="p-stock">In stock {isPreOrder ? null : <span className="text-destructive">*</span>}</Label>
            {isBranch
              ? <p className="flex h-9 items-center rounded-lg border border-dashed border-border px-3 text-xs text-muted-foreground">From the Main Supply Office</p>
              : isPreOrder
                ? <p className="flex min-h-9 items-center rounded-lg border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground">None yet: it&apos;s a pre-order. Add the stock when the batch arrives (Orders → Pre-order stock arrived).</p>
                : <Input id="p-stock" type="number" min="0" step="1" inputMode="numeric" placeholder="0" value={stock} onChange={(e) => setStock(e.target.value)} />}
          </div>
        </div>
      )}

      {(wantsOptions === true || hasVariants) && (
        <div className="flex flex-col gap-3 rounded-xl border border-border p-3">
          <ol className="space-y-1 text-xs text-muted-foreground">
            <li><span className="font-semibold text-foreground">1.</span> Tap <span className="font-medium text-foreground">Design</span>, <span className="font-medium text-foreground">Color</span> or <span className="font-medium text-foreground">Size</span>, and type the choices (e.g. S, M, L).</li>
            <li><span className="font-semibold text-foreground">2.</span> Tap each design or color to give it a photo{imageFiles.length > 0 ? ` (from your ${imageFiles.length} photo${imageFiles.length === 1 ? "" : "s"})` : ""}, then fill in the price{isPreOrder ? " (no stock: it's added when the batch arrives)" : " and stock"}.</li>
            <li><span className="font-semibold text-foreground">3.</span> A green ✓ means that one is complete.</li>
          </ol>
          <VariantOptionsEditor rows={variantRows} onChange={setVariantRows} lockStock={isBranch} preOrder={isPreOrder} confirmRemovals={false} gallery={imageFiles.map((file, i) => ({ file, preview: imagePreviews[i] }))} onUploadPhoto={addGalleryFile} onReplacePhoto={replaceGalleryFile} />
        </div>
      )}
    </>)
  )
}

export function EstimateHint({ estMin, estMax }: { estMin: string; estMax: string }) {
  return <p className="text-xs text-muted-foreground">Buyers see &ldquo;Est. ₱{estMin || "120"}{estMax && estMax !== estMin ? " – ₱" + estMax : ""}&rdquo; with this note, so they know it isn&apos;t the final price. Bulk orders from your supplier may cost less once you know how many are interested.</p>
}

export function ClosingDateField({ needsUntil, sellUntil, setSellUntil, isInterest, isPreOrder }: { needsUntil: boolean; sellUntil: string; setSellUntil: Dispatch<SetStateAction<string>>; isInterest: boolean; isPreOrder: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="p-until">{needsUntil ? <>Open until <span className="text-destructive">*</span></> : <>Sell until <span className="font-normal text-muted-foreground">(optional)</span></>}</Label>
      <Input id="p-until" type="datetime-local" min={manilaNowInput()} value={sellUntil} onChange={(e) => setSellUntil(e.target.value)} className="sm:max-w-xs" />
      <p className="text-xs text-muted-foreground">
        {isInterest ? "Buyers see when the interest check closes. After that, they can't tap “I'm interested”."
          : isPreOrder ? "Buyers see when pre-orders close. After that, no new pre-orders are taken."
          : "Leave empty to sell until you remove it. At this date and time it leaves the marketplace."} Philippine time.
      </p>
    </div>
  )
}

export function ReviewSection({ imagePreviews, name, shownPrice, badge, checklist, isInterest, needsReview }: { imagePreviews: string[]; name: string; shownPrice: string; badge: string; checklist: { ok: boolean; text: string }[]; isInterest: boolean; needsReview: boolean }) {
  return (
    <section aria-labelledby="p-review" className="grid gap-4 rounded-xl border border-primary/15 bg-primary/3 p-4 sm:grid-cols-[10rem_1fr]">
      <h4 id="p-review" className="sr-only">Review</h4>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="aspect-square bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {imagePreviews[0] && <img src={imagePreviews[0]} alt="" className="h-full w-full object-cover" />}
        </div>
        <div className="space-y-0.5 p-2">
          <p className="line-clamp-2 text-xs font-medium">{name.trim() || "Product name"}</p>
          <p className="text-sm font-bold text-gold">{shownPrice}</p>
          <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold">{badge}</span>
        </div>
      </div>
      <div>
        <p className="text-sm font-semibold">Before you publish</p>
        <ul className="mt-2 space-y-1.5 text-sm">
          {checklist.map((c) => (
            <li key={c.text} className="flex items-start gap-2">
              <span aria-hidden className={cn("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white", c.ok ? "bg-emerald-600" : "bg-amber-500")}>{c.ok ? "✓" : "!"}</span>
              <span className={c.ok ? "text-foreground" : "font-medium text-amber-700 dark:text-amber-300"}>{c.text}<span className="sr-only">{c.ok ? " (done)" : " (needs attention)"}</span></span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">{isInterest
          ? "An interest check doesn't need BAO review: it goes live as soon as you publish. When you're ready to sell it, change it to Available or Pre-Order and BAO reviews it then."
          : needsReview
            ? "Campus organization products are reviewed by BAO, so publishing sends it to BAO first. A draft stays private and can be changed freely; once live, edits and deletions need BAO's OK."
            : "No BAO review is needed for Supply Office products: publishing puts it on the marketplace right away, and you can edit it any time."}</p>
      </div>
    </section>
  )
}

export function StepButtons({ step, goTo, setOpen, reset, loading, handleSubmit, STEPS }: { step: number; goTo: Fn<[next: number]>; setOpen: Dispatch<SetStateAction<boolean>>; reset: () => void; loading: boolean; handleSubmit: Fn<[e: React.FormEvent, draft: boolean], Promise<void>>; STEPS: string[] }) {
  return (
    <div className="sticky -bottom-6 z-10 -mx-5 -mb-5 mt-auto flex flex-wrap gap-2 border-t border-border bg-card px-5 py-3 sm:-mx-6 sm:-mb-6 sm:px-6">
      {step > 0
        ? <Button type="button" variant="outline" className="min-h-10" onClick={() => goTo(step - 1)}>Back</Button>
        : <Button type="button" variant="outline" className="min-h-10" onClick={() => { setOpen(false); reset() }}>Cancel</Button>}
      <Button type="button" variant="ghost" disabled={loading} className="min-h-10 gap-2" onClick={(e) => { void handleSubmit(e, true) }}>
        {loading ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save draft
      </Button>
      <Button type="submit" disabled={loading} className="ml-auto min-h-10 gap-2 bg-primary px-5 text-primary-foreground hover:bg-primary/90">
        {step < STEPS.length - 1 ? <>Next<ChevronRight className="size-4" /></>
          : loading ? <><Loader2 className="size-4 animate-spin" /> Publishing…</> : <><FileText className="size-4" /> Publish</>}
      </Button>
    </div>
  )
}
