"use client"
import { useState, useRef, useEffect } from "react"
import { Plus, X, Upload, AlertCircle, Store, Smartphone } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { createClient } from "@/lib/supabase/client"
import { addProduct } from "@/app/seller/products/actions"
import { computeRoyalty } from "@/lib/access"
import type { PaymentMode } from "@/lib/product-pricing"
import { cn } from "@/lib/utils"
import { unwrap } from "@/lib/action-result"
import { variantSummary } from "@/components/seller/variant-options-editor"
import { draftsToInputs, type VariantDraft } from "@/components/seller/variant-editor"
import { RestrictionPicker } from "@/components/seller/restriction-picker"
import { parseAllowed } from "@/lib/campus-catalog"
import { photoUploadText, prepareProduct, productStepProblem, toFormData, uploadProductPhoto, type NewProduct } from "@/components/seller/product-form"
import { toast } from "@/components/ui/toaster"
import { AlsoShowIn, cleanExtraCategories } from "@/components/seller/also-show-in"

export { CATEGORIES } from "@/lib/categories"
import { CATEGORIES } from "@/lib/categories"
import { must } from "@/lib/must"
import { firstFilled } from "@/lib/first-filled"
import { LogoAndCollab, OptionsAndPriceStep, EstimateHint, ClosingDateField, ReviewSection, StepButtons } from "@/components/seller/add-product-steps"
import type { Fn } from "@/lib/types"
export const BADGES = ["Available", "Pre-Order", "Interest Check"]
/** What each listing type means, shown under the Listing Type picker */
export const BADGE_HINTS: Record<string, string> = {
  "Available": "Buyers order and pay now.",
  "Pre-Order": "Buyers pay half or in full now and join your Pre-order Form waitlist until the stock arrives.",
  "Interest Check": "No payment: buyers just tap \"I'm interested\" so you can gauge demand before producing. No price, sizes or stock needed.",
  "Sold Out": "Shown on the marketplace but can't be bought.",
}
export const MAX_CATEGORY_LENGTH = 40
/** "Other" + typed text → the saved category (blank stays "Other") */
export function resolveCategory(category: string, custom: string) {
  if (category !== "Other") return category
  return custom.trim().replace(/\s+/g, " ").slice(0, MAX_CATEGORY_LENGTH) || "Other"
}
export const MAX_IMAGES = 10
/** An interest check's estimated price, sent only when one was typed */
const estimateFields = (min: string, max: string, note: string) =>
  (min || max ? { est_price_min: min, est_price_max: max, est_price_note: note } : undefined)

/** The message shown after a product is added */
function savedText(saved: { draft: boolean; live: boolean }): { title: string; description?: string } {
  if (saved.draft) return { title: "Saved as a draft", description: "Only your store can see it until you publish." }
  if (saved.live) return { title: "Posted: it's on the marketplace now" }
  return { title: "Sent to BAO for review", description: "It goes live once BAO approves it." }
}
/** Read only from button handlers (Next / Publish), never while drawing */
const clockNow = () => Date.now()
// How buyers may pay. Supply Office branches and the Main Supply Office are walk-in counters first; online is optional.
export const PAYMENT_CHOICES: { value: string; modes: PaymentMode[]; label: string; hint: string }[] = [
  { value: "walk_in", modes: ["walk_in"],           label: "Walk-in only", hint: "Buyer pays at your counter" },
  { value: "online",  modes: ["online"],            label: "Online only",  hint: "GCash QR" },
  { value: "both",    modes: ["walk_in", "online"], label: "Both",         hint: "Buyer chooses at checkout" },
]

function optionsSummary({ hasVariants, variantRows, summary, isBranch, isPreOrder, shownPrice, stock }: { hasVariants: boolean; variantRows: VariantDraft[]; summary: { price: string; stock: number }; isBranch: boolean; isPreOrder: boolean; shownPrice: string; stock: string }) {
  return hasVariants ? `${variantRows.length} option${variantRows.length === 1 ? "" : "s"} · ${summary.price} · ${isBranch ? "stock from Main Supply Office" : isPreOrder ? "no stock yet (pre-order)" : `${summary.stock} in stock`}` : `${shownPrice}${isBranch ? "" : isPreOrder ? " · no stock yet (pre-order)" : ` · ${stock || 0} in stock`}`
}

function reviewChecklist({ variantRows, isInterest, hasVariants, price, imageFiles, name, category, customCategory, badge, needsUntil, sellUntil, stepProblem, isBranch, isPreOrder, stock, maxPerBuyer, isRestricted }: { variantRows: VariantDraft[]; isInterest: boolean; hasVariants: boolean; price: string; imageFiles: File[]; name: string; category: string; customCategory: string; badge: string; needsUntil: boolean; sellUntil: string; stepProblem: Fn<[i: number, now?: number], { message: string; field?: string } | null>; isBranch: boolean; isPreOrder: boolean; stock: string; maxPerBuyer: string; isRestricted: boolean }) {
  const summary = variantSummary(variantRows)
  const shownPrice = isInterest ? "No price (interest check)" : hasVariants ? summary.price : parseFloat(price) >= 0.01 ? `₱${parseFloat(price).toLocaleString()}` : "—"
  const checklist = [
    { ok: imageFiles.length > 0, text: `${imageFiles.length} photo${imageFiles.length === 1 ? "" : "s"}` },
    { ok: !!name.trim() && !!category, text: name.trim() ? `${name.trim()} · ${category ? resolveCategory(category, customCategory) : "no category"}` : "Name and category" },
    { ok: true, text: badge === "Available" ? "Available now" : badge },
    ...(needsUntil || sellUntil ? [{ ok: !!sellUntil, text: sellUntil ? `Open until ${new Date(`${sellUntil}:00+08:00`).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Closing date and time" }] : []),
    ...(isInterest ? [] : [{ ok: !stepProblem(2), text: optionsSummary({ hasVariants, variantRows, summary, isBranch, isPreOrder, shownPrice, stock }) }]),
    ...(maxPerBuyer.trim() ? [{ ok: true, text: `Max ${maxPerBuyer.trim()} per buyer` }] : []),
    { ok: !stepProblem(3), text: isRestricted ? "Only some buyers can buy it" : "Anyone can buy it" },
  ]
  return { shownPrice, checklist }
}

function priceAndSteps({ hasVariants, variantRows, price, hasLogo, royaltyPercentage, isInterest, isPreOrder }: { hasVariants: boolean; variantRows: VariantDraft[]; price: string; hasLogo: boolean; royaltyPercentage: number | null; isInterest: boolean; isPreOrder: boolean }) {
  const priceNum = hasVariants && variantRows.length > 0
    ? Math.min(...variantRows.map((r) => parseFloat(r.price) || 0))
    : parseFloat(price) || 0
  const royaltyPreview = computeRoyalty(priceNum, hasLogo, royaltyPercentage ?? 0)

  // ── Steps ───────────────────────────────────────────────────────────────
  const STEPS = ["Photos & basics", "Type & timing", isInterest ? "Prices (none needed)" : "Options & prices", "Payment & review"]
  const needsUntil = isInterest || isPreOrder
  return { priceNum, royaltyPreview, STEPS, needsUntil }
}

function stockSource(module: "seller" | "cashier" | "supply_office", hasLogo: boolean, supplyOfficeCollab: boolean) {
  const canCollab = module === "seller"
  // Supply Office branches and collaboration products: stock comes from the Main Supply Office
  const isBranch = module === "cashier" || (canCollab && hasLogo && supplyOfficeCollab)
  return { canCollab, isBranch }
}

export function AddProductModal({ sellerId, module = "seller", royaltyEligible = module === "seller" }: { sellerId: string; module?: "seller" | "cashier" | "supply_office"; royaltyEligible?: boolean }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [imageFiles, setImageFiles] = useState<File[]>([])
  const [imagePreviews, setImagePreviews] = useState<string[]>([])
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [category, setCategory] = useState("")
  const [customCategory, setCustomCategory] = useState("")
  const [extraCategories, setExtraCategories] = useState<string[]>([])
  const [price, setPrice] = useState("")
  const [stock, setStock] = useState("")
  const [badge, setBadge] = useState("Available")
  const [sku, setSku] = useState("")
  const [tags, setTags] = useState("")
  const [sellUntil, setSellUntil] = useState("")
  const [preorderLimit, setPreorderLimit] = useState("")
  const [maxPerBuyer, setMaxPerBuyer] = useState("")
  // Interest Check: an estimated price range (scripts/81), clearly not a price
  const [estMin, setEstMin] = useState("")
  const [estMax, setEstMax] = useState("")
  const [estNote, setEstNote] = useState("Estimate only. The final price depends on the supplier and on how many people are interested (bulk orders cost less).")
  // Sizes: each is its own variant with its own price, stock, SKU and optional image
  const [variantRows, setVariantRows] = useState<VariantDraft[]>([])
  const hasVariants = variantRows.length > 0
  const defaultPayment = module === "seller" ? "both" : "walk_in"
  const [payment, setPayment] = useState(defaultPayment)
  const [isRestricted, setIsRestricted] = useState(false)
  const [allowedRoles, setAllowedRoles] = useState<string[]>([])
  const [hasLogo, setHasLogo] = useState(false)
  // Collaboration products receive stock from the Main Supply Office.
  const [supplyOfficeCollab, setSupplyOfficeCollab] = useState(false)
  const { canCollab, isBranch } = stockSource(module, hasLogo, supplyOfficeCollab)
  const [royaltyPercentage, setRoyaltyPercentage] = useState<number | null>(null)
  const [rateError, setRateError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  // Guided steps (0 Photos & basics · 1 Type & timing · 2 Options & prices · 3 Payment & review)
  const [step, setStep] = useState(0)
  /** "Does it come in different designs, colors or sizes?" (null = not answered yet) */
  const [wantsOptions, setWantsOptions] = useState<boolean | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (!open) return
    const supabase = createClient()
    let active = true
    async function loadRate() {
      try {
        const { data, error } = await supabase.from("bao_settings").select("global_royalty_percentage").eq("id", 1).maybeSingle()
        if (error) throw new Error(`Could not load the royalty rate: ${error.message}`)
        const rate = data?.global_royalty_percentage == null ? NaN : Number(data.global_royalty_percentage)
        if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error("The BAO royalty rate is missing or invalid.")
        if (active) setRoyaltyPercentage(rate)
      } catch (err) {
        if (active) setRateError(err instanceof Error ? err.message : "Could not load the royalty rate.")
      }
    }
    void loadRate()
    return () => { active = false }
  }, [open])

  function reset() {
    setName(""); setDescription(""); setCategory(""); setCustomCategory(""); setExtraCategories([]);setPrice(""); setStock(""); setBadge("Available")
    setSku(""); setTags(""); setSellUntil(""); setPreorderLimit(""); setMaxPerBuyer(""); setVariantRows([]); setPayment(defaultPayment)
    setStep(0); setWantsOptions(null)
    setImageFiles([]); setImagePreviews([]); setError(null)
    setIsRestricted(false); setAllowedRoles([]); setHasLogo(false); setSupplyOfficeCollab(false)
    setRoyaltyPercentage(null); setRateError(null)
  }

  function handleImageChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    if (files.length === 0) return
    const room = MAX_IMAGES - imageFiles.length
    if (room <= 0) { setError(`You can upload up to ${MAX_IMAGES} images.`); return }
    const accepted = files.slice(0, room)
    for (const file of accepted) {
      if (file.size > 5 * 1024 * 1024) { setError("Each image must be under 5 MB."); return }
      if (!file.type.startsWith("image/")) { setError("Please select image files only."); return }
    }
    setImageFiles((prev) => [...prev, ...accepted])
    setImagePreviews((prev) => [...prev, ...accepted.map((f) => URL.createObjectURL(f))])
    setError(null)
  }

  function removeImage(index: number) {
    const gone = imageFiles[index]
    setImageFiles((prev) => prev.filter((_, i) => i !== index))
    setImagePreviews((prev) => prev.filter((_, i) => i !== index))
    // Variants tied to the removed photo become photo-less again
    setVariantRows((prev) => prev.map((r) => (r.imageFile === gone ? { ...r, imageFile: null, preview: null } : r)))
  }

  // A variant's photo upload joins the gallery (when there is room) and is linked to that variant
  function addGalleryFile(file: File): { file: File; preview: string } | null {
    if (imageFiles.length >= MAX_IMAGES) { setError(`You can upload up to ${MAX_IMAGES} images; pick one that is already in the gallery.`); return null }
    if (file.size > 5 * 1024 * 1024) { setError("Each image must be under 5 MB."); return null }
    if (!file.type.startsWith("image/")) { setError("Please select image files only."); return null }
    const preview = URL.createObjectURL(file)
    setImageFiles((prev) => [...prev, file])
    setImagePreviews((prev) => [...prev, preview])
    setError(null)
    return { file, preview }
  }

  // A cropped copy takes the original's place in the gallery and on every variant that used it
  function replaceGalleryFile(old: File, next: File): { file: File; preview: string } | null {
    const i = imageFiles.indexOf(old)
    if (i < 0) return addGalleryFile(next)
    const preview = URL.createObjectURL(next)
    setImageFiles((prev) => prev.map((f) => (f === old ? next : f)))
    setImagePreviews((prev) => prev.map((p, j) => (j === i ? preview : p)))
    setVariantRows((prev) => prev.map((r) => (r.imageFile === old ? { ...r, imageFile: next, preview } : r)))
    return { file: next, preview }
  }

  // Pre-orders (scripts/29): the buyer uploads an I.D. and pays half or in full, then waits in line on Orders
  const isPreOrder = badge === "Pre-Order"
  // Interest checks only collect "I'm interested": no price, stock, sizes or payment
  const isInterest = badge === "Interest Check"
  // BAO reviews every campus organization product (scripts/91); the Supply Office posts directly
  const needsReview = !isInterest && royaltyEligible
  const paymentModes: PaymentMode[] = must(PAYMENT_CHOICES.find((c) => c.value === payment)).modes
  const effectiveModes: PaymentMode[] = paymentModes

  const typed: NewProduct = {
    name, category, badge, isInterest, isPreOrder, isBranch, imageFiles, variantRows, wantsOptions,
    price, stock, sellUntil, preorderLimit, maxPerBuyer, isRestricted, allowedRoles,
  }

  async function handleSubmit(e: React.FormEvent, draft: boolean) {
    e.preventDefault()
    setError(null)
    const checked = prepareProduct(typed, draft, clockNow())
    if (checked.problem) {
      setError(checked.problem.message)
      if (checked.problem.field) document.getElementById(checked.problem.field)?.focus()
      return
    }
    const { rows, price: priceNum, stock: stockNum } = checked.product

    setLoading(true)
    try {
      const supabase = createClient()
      const uploadedByFile = new Map<File, string>()
      const imageUrls: string[] = []
      for (const original of imageFiles) {
        const uploaded = await uploadProductPhoto(supabase, sellerId, original)
        if (uploaded.error !== null) { setError(photoUploadText(uploaded.error)); return }
        imageUrls.push(uploaded.url)
        uploadedByFile.set(original, uploaded.url)
      }
      // Variants point at gallery photos, so they reuse the uploaded URL instead of uploading again
      const linkedRows = rows.map((r) => {
        const url = r.imageFile ? uploadedByFile.get(r.imageFile) : undefined
        return url ? { ...r, imageFile: null, imageUrl: url } : r
      })
      const savedCategory = category ? resolveCategory(category, customCategory) : "General"
      const formData = toFormData({
        module, name: name.trim(), description: description.trim(), category: savedCategory,
        price: String(Number.isFinite(priceNum) ? priceNum : 0),
        stock: String(Number.isFinite(stockNum) ? stockNum : 0),
        badge,
        sku: firstFilled(sku.trim(), null),
        tags: firstFilled(tags.trim(), null),
        sell_until: firstFilled(sellUntil, null),
        preorder_limit: isPreOrder ? firstFilled(preorderLimit.trim(), null) : null,
        max_per_buyer: isInterest ? null : firstFilled(maxPerBuyer.trim(), null),
        ...(isInterest ? estimateFields(estMin.trim(), estMax.trim(), estNote.trim()) : {}),
        variants: rows.length ? JSON.stringify(await draftsToInputs(supabase, sellerId, linkedRows)) : null,
        payment_modes: JSON.stringify(effectiveModes),
        images: imageUrls.join(","),
        draft: String(draft),
        is_restricted: String(isRestricted),
        allowed_roles: isRestricted ? JSON.stringify(parseAllowed(allowedRoles)) : null,
        has_logo: String(module === "seller" && hasLogo),
        supply_office_collab: String(canCollab && hasLogo && supplyOfficeCollab),
      })
      for (const c of cleanExtraCategories(extraCategories, resolveCategory(category, customCategory))) formData.append("extra_categories", c)

      toast({ ...savedText(unwrap(await addProduct(formData))), variant: "success" })
      reset()
      setOpen(false)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Something went wrong.")
    } finally {
      setLoading(false)
    }
  }

  if (!open) {
    return (
      <Button onClick={() => setOpen(true)} size="lg" className="shrink-0 gap-2 bg-primary px-4 text-primary-foreground hover:bg-primary/90">
        <Plus className="size-4" /> Add Product
      </Button>
    )
  }

  const { priceNum, royaltyPreview, STEPS, needsUntil } = priceAndSteps({ hasVariants, variantRows, price, hasLogo, royaltyPercentage, isInterest, isPreOrder })

  /** What's missing on a step (null = ready). Next checks only the step you're on. */
  /** `now` is passed from Next / Publish; while drawing the review, the clock isn't checked */
  const stepProblem = (i: number, now?: number) => productStepProblem(typed, i, now)
  function showProblem(p: { message: string; field?: string }) {
    setError(p.message)
    formRef.current?.scrollTo({ top: 0, behavior: "smooth" })
    const { field } = p
    if (field) setTimeout(() => document.getElementById(field)?.focus(), 50)
  }
  function goTo(next: number) {
    // Moving forward checks every step on the way; going back is always allowed
    const now = clockNow()
    for (let i = step; i < next; i++) {
      const p = stepProblem(i, now)
      if (p) { setStep(i); showProblem(p); return }
    }
    setError(null)
    setStep(next)
    formRef.current?.scrollTo({ top: 0 })
    setTimeout(() => headingRef.current?.focus(), 50)
  }

  // Review checklist (last step)
  const { shownPrice, checklist } = reviewChecklist({ variantRows, isInterest, hasVariants, price, imageFiles, name, category, customCategory, badge, needsUntil, sellUntil, stepProblem, isBranch, isPreOrder, stock, maxPerBuyer, isRestricted })

  const field = "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 backdrop-blur-sm sm:items-center sm:px-4 sm:py-6">
      <div role="dialog" aria-modal="true" aria-labelledby="add-product-title" className="flex max-h-dvh w-full max-w-2xl flex-col border-border bg-card shadow-2xl sm:max-h-[calc(100dvh-3rem)] sm:rounded-2xl sm:border">
        {/* Header + step bar */}
        <div className="shrink-0 border-b border-border px-5 pb-3 pt-4 sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="add-product-title" className="font-serif text-lg font-semibold text-foreground">Add a product</h2>
              <p className="text-xs text-muted-foreground">Step {step + 1} of {STEPS.length} · {STEPS[step]}</p>
            </div>
            <button type="button" onClick={() => { setOpen(false); reset() }} aria-label="Close" className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              <X className="size-5" />
            </button>
          </div>
          <ol className="mt-3 grid grid-cols-4 gap-1.5" aria-label="Steps">
            {STEPS.map((label, i) => (
              <li key={label}>
                <button type="button" onClick={() => goTo(i)} aria-current={i === step ? "step" : undefined}
                  className="group flex w-full flex-col items-start gap-1 text-left">
                  <span className={cn("h-1.5 w-full rounded-full transition-colors", i < step ? "bg-primary" : i === step ? "bg-primary" : "bg-muted")} />
                  <span className={cn("hidden text-[11px] font-medium sm:block", i === step ? "text-foreground" : "text-muted-foreground group-hover:text-foreground")}>
                    {i < step ? "✓ " : `${i + 1}. `}{label}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>

        <form ref={formRef} onSubmit={(e) => { e.preventDefault(); if (step < STEPS.length - 1) goTo(step + 1); else void handleSubmit(e, false) }}
          className="flex min-h-0 flex-1 scroll-pb-24 flex-col gap-5 overflow-y-auto p-5 sm:p-6" noValidate>
          <h3 ref={headingRef} tabIndex={-1} className="font-serif text-base font-semibold outline-none">{STEPS[step]}</h3>
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertCircle className="size-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {/* ── 1. Photos & basics ── */}
          {step === 0 && <>
            <div className="flex flex-col gap-2">
              <Label htmlFor="p-photos">Photos <span className="text-destructive">*</span> <span className="font-normal text-muted-foreground">({imagePreviews.length}/{MAX_IMAGES})</span></Label>
              <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" onChange={handleImageChange} tabIndex={-1} />
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {imagePreviews.map((src, i) => (
                  <div key={src} className="relative aspect-square overflow-hidden rounded-xl border border-border bg-muted">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
                    {i === 0 && <span className="absolute left-1 top-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">Cover</span>}
                    <button type="button" onClick={() => removeImage(i)} aria-label={`Remove photo ${i + 1}`}
                      className="absolute right-1 top-1 rounded-full bg-black/60 p-1.5 text-white hover:bg-black/80">
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
                {imagePreviews.length < MAX_IMAGES && (
                  <button id="p-photos" type="button" onClick={() => fileRef.current?.click()}
                    className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-primary/30 bg-primary/5 text-primary transition-colors hover:border-primary/60 hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary">
                    <Upload className="size-6" />
                    <span className="text-xs font-medium">Add photos</span>
                  </button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">The first photo is the cover. Add one photo per design, so you can link them in step 3. JPG, PNG or WEBP, up to 5 MB each.</p>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="p-name">Product name <span className="text-destructive">*</span></Label>
              <Input id="p-name" placeholder="e.g. CICT Department Shirt 2026" value={name} onChange={(e) => setName(e.target.value)} />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="p-category">Category <span className="text-destructive">*</span></Label>
                <Select value={category} onValueChange={(value) => setCategory(value ?? "")}>
                  <SelectTrigger id="p-category"><SelectValue placeholder="Choose a category" /></SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
                {category === "Other" && (
                  <Input aria-label="Type the category" placeholder="Type the category (optional)" maxLength={MAX_CATEGORY_LENGTH}
                    value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} />
                )}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="p-tags">Search words <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="p-tags" placeholder="e.g. shirt, uniform, CICT" value={tags} onChange={(e) => setTags(e.target.value)} />
              </div>
            </div>
            {category && <AlsoShowIn categories={CATEGORIES} main={resolveCategory(category, customCategory)} value={extraCategories} onChange={setExtraCategories} />}

            <div className="flex flex-col gap-2">
              <Label htmlFor="p-desc">Description <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <textarea id="p-desc" rows={3} placeholder="What is it, what's it made of, how does it fit?" value={description} onChange={(e) => setDescription(e.target.value)} className={cn(field, "resize-none")} />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="p-sku">Item code <span className="font-normal text-muted-foreground">(optional, for your records)</span></Label>
              <Input id="p-sku" placeholder="e.g. CICT-SHIRT-2026" value={sku} onChange={(e) => setSku(e.target.value)} className="sm:max-w-xs" />
            </div>
          </>}

          {/* ── 2. Type & timing ── */}
          {step === 1 && <>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">How will buyers get it? <span className="text-destructive">*</span></legend>
              <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Listing type">
                {BADGES.map((b) => (
                  <button key={b} type="button" role="radio" aria-checked={badge === b} onClick={() => setBadge(b)}
                    className={cn("flex min-h-24 flex-col items-start gap-1 rounded-xl border-2 p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                      badge === b ? "border-primary bg-primary/5" : "border-border hover:border-primary/40")}>
                    <span className="flex w-full items-center justify-between text-sm font-semibold">
                      {b === "Available" ? "Available now" : b}
                      <span className={cn("size-4 rounded-full border-2", badge === b ? "border-primary bg-primary ring-2 ring-inset ring-card" : "border-muted-foreground/40")} aria-hidden />
                    </span>
                    <span className="text-xs leading-snug text-muted-foreground">{BADGE_HINTS[b]}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <ClosingDateField needsUntil={needsUntil} sellUntil={sellUntil} setSellUntil={setSellUntil} isInterest={isInterest} isPreOrder={isPreOrder} />

            {isInterest && (
              <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
                <Label>Estimated price <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">₱</span>
                  <Input id="p-est-min" type="number" min="0" step="0.01" inputMode="decimal" placeholder="120" value={estMin} onChange={(e) => setEstMin(e.target.value)} aria-label="Lowest estimate" className="w-28" />
                  <span className="text-sm text-muted-foreground">to ₱</span>
                  <Input id="p-est-max" type="number" min="0" step="0.01" inputMode="decimal" placeholder="180" value={estMax} onChange={(e) => setEstMax(e.target.value)} aria-label="Highest estimate" className="w-28" />
                </div>
                <Input value={estNote} onChange={(e) => setEstNote(e.target.value)} maxLength={200} aria-label="Note about the estimate" className="text-xs" />
                <EstimateHint estMin={estMin} estMax={estMax} />
              </div>
            )}

            {!isInterest && (
              <div className="grid gap-4 sm:grid-cols-2">
                {isPreOrder && (
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="p-limit">Pre-order limit <span className="font-normal text-muted-foreground">(optional)</span></Label>
                    <Input id="p-limit" type="number" min="1" step="1" inputMode="numeric" placeholder="No limit" value={preorderLimit} onChange={(e) => setPreorderLimit(e.target.value)} />
                    <p className="text-xs text-muted-foreground">Total for everyone, e.g. 200. Then pre-orders close.</p>
                  </div>
                )}
                <div className="flex flex-col gap-2">
                  <Label htmlFor="p-max">Max per buyer <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Input id="p-max" type="number" min="1" step="1" inputMode="numeric" placeholder="No limit" value={maxPerBuyer} onChange={(e) => setMaxPerBuyer(e.target.value)} />
                  <p className="text-xs text-muted-foreground">How many one person can get, e.g. 2.</p>
                </div>
              </div>
            )}
            {isPreOrder && (
              <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">Pre-order buyers upload an I.D. and pay in full or half. They join your Pre-order Form waitlist; mark them ready when the stock arrives.</p>
            )}
          </>}

          {/* ── 3. Options & prices ── */}
          <OptionsAndPriceStep step={step} isInterest={isInterest} wantsOptions={wantsOptions} hasVariants={hasVariants} setVariantRows={setVariantRows} setWantsOptions={setWantsOptions} price={price} setPrice={setPrice} isPreOrder={isPreOrder} isBranch={isBranch} stock={stock} setStock={setStock} imageFiles={imageFiles} variantRows={variantRows} imagePreviews={imagePreviews} addGalleryFile={addGalleryFile} replaceGalleryFile={replaceGalleryFile} />

          {/* ── 4. Payment & review ── */}
          {step === 3 && <>
            {!isInterest && (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium">How can buyers pay?</legend>
                <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Mode of payment">
                  {PAYMENT_CHOICES.map((c) => (
                    <button key={c.value} type="button" role="radio" aria-checked={payment === c.value} onClick={() => setPayment(c.value)}
                      className={cn("flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-2 py-2 text-center transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                        payment === c.value ? "border-primary bg-primary/5 text-foreground" : "border-border text-muted-foreground hover:border-primary/40")}>
                      <span className="flex items-center gap-1 text-xs font-semibold">
                        {c.modes.includes("walk_in") && <Store className="size-3.5" />}{c.modes.includes("online") && <Smartphone className="size-3.5" />}
                        {c.label}
                      </span>
                      <span className="text-[11px] leading-tight">{c.hint}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
            )}

            {/* Restricted access: roles + campus / college / program */}
            <RestrictionPicker restricted={isRestricted} onRestrictedChange={setIsRestricted} tokens={allowedRoles} onChange={setAllowedRoles} />

            {/* Logo royalty: only campus organizations pay royalty, so the Supply Office and its
                branches don't see this (their products are always saved without it) */}
            <LogoAndCollab module={module} hasLogo={hasLogo} setHasLogo={setHasLogo} canCollab={canCollab} supplyOfficeCollab={supplyOfficeCollab} setSupplyOfficeCollab={setSupplyOfficeCollab} royaltyEligible={royaltyEligible} royaltyPercentage={royaltyPercentage} rateError={rateError} priceNum={priceNum} royaltyPreview={royaltyPreview} />

            {/* Review: what buyers will see + what's still missing */}
            <ReviewSection imagePreviews={imagePreviews} name={name} shownPrice={shownPrice} badge={badge} checklist={checklist} isInterest={isInterest} needsReview={needsReview} />
          </>}

          {/* Footer: always visible */}
          <StepButtons step={step} goTo={goTo} setOpen={setOpen} reset={reset} loading={loading} handleSubmit={handleSubmit} STEPS={STEPS} />
        </form>
      </div>
    </div>
  )
}
