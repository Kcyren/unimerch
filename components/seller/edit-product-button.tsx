"use client"

import { toManilaInput } from "@/lib/manila-time"
import { useRef, useState } from "react"
import { createPortal } from "react-dom"
import Image from "@/components/ui/smart-image"
import { useRouter } from "next/navigation"
import { AlertCircle, AlertTriangle, ImagePlus, Loader2, Pencil, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { createClient } from "@/lib/supabase/client"
import { cancelProductEdit, updateProduct } from "@/app/seller/products/actions"
import { unwrap } from "@/lib/action-result"
import { compressImage } from "@/lib/image-compress"
import type { ModuleKey } from "@/lib/modules"
import type { PaymentMode } from "@/lib/product-pricing"
import { cn } from "@/lib/utils"
import { AlsoShowIn, cleanExtraCategories } from "@/components/seller/also-show-in"
import { BADGES, BADGE_HINTS, CATEGORIES, MAX_CATEGORY_LENGTH, MAX_IMAGES, PAYMENT_CHOICES, resolveCategory } from "@/components/seller/add-product-modal"
import { RestrictionPicker } from "@/components/seller/restriction-picker"
import { parseAllowed } from "@/lib/campus-catalog"
import { confirmAction } from "@/components/ui/confirm"
import { randomId } from "@/lib/random-id"
import { firstFilled } from "@/lib/first-filled"

/** The product row as the store's Products page loads it (select *) */
export type EditableProduct = {
  id: string
  name: string
  description: string | null
  category: string
  price: number
  badge: string
  status: string
  image_url: string | null
  images?: string[] | null
  sku?: string | null
  tags?: string[] | null
  /** "Also show in" categories (scripts/95) */
  extra_categories?: string[] | null
  sell_until?: string | null
  payment_modes?: string[] | null
  is_restricted?: boolean | null
  allowed_roles?: string[] | null
  has_logo?: boolean | null
  supply_office_collab?: boolean | null
  variations?: unknown
  /** Stop taking pre-orders after this many items (scripts/48) */
  preorder_limit?: number | null
  max_per_buyer?: number | null
}

/** A live product's edit request that BAO hasn't decided yet */
export type PendingEdit = { reason: string; createdAt: string } | null

type Photo = { url: string; file?: File }

const fieldClass = "mt-1.5 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"

/**
 * "Edit product" on a store's product card.
 *  • Draft: edit freely.  • Rejected / pulled: saving resubmits to BAO.  • Pending: locked until reviewed.
 *  • Live: photos and price save directly (BAO is notified); any other change needs a reason and is sent
 *    to BAO as an edit request — the listing stays as it is until BAO approves.
 */
export function EditProductButton({ product, storeId, module, royaltyEligible = module === "seller", pendingEdit = null }: { product: EditableProduct; storeId: string; module: ModuleKey; royaltyEligible?: boolean; pendingEdit?: PendingEdit }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const initialPhotos = (): Photo[] =>
    (product.images?.length ? product.images : product.image_url ? [product.image_url] : []).map((url) => ({ url }))
  const initialPayment = () => {
    const modes = [...(product.payment_modes ?? ["walk_in", "online"])].sort().join(",")
    return PAYMENT_CHOICES.find((c) => [...c.modes].sort().join(",") === modes)?.value ?? "both"
  }

  const [name, setName] = useState(product.name)
  const [description, setDescription] = useState(product.description ?? "")
  // Categories outside the list are "Other" + the typed name
  const knownCategory = (c: string) => CATEGORIES.includes(c) && c !== "Other"
  const [category, setCategory] = useState(knownCategory(product.category) ? product.category : "Other")
  const [customCategory, setCustomCategory] = useState(knownCategory(product.category) || product.category === "Other" ? "" : product.category)
  const [extraCategories, setExtraCategories] = useState<string[]>(product.extra_categories ?? [])
  const [reason, setReason] = useState("")
  const [preorderLimit, setPreorderLimit] = useState(product.preorder_limit ? String(product.preorder_limit) : "")
  const [maxPerBuyer, setMaxPerBuyer] = useState(product.max_per_buyer ? String(product.max_per_buyer) : "")
  const [cancelling, setCancelling] = useState(false)
  const [price, setPrice] = useState(String(product.price))
  const [badge, setBadge] = useState(product.badge)
  const [sku, setSku] = useState(product.sku ?? "")
  const [tags, setTags] = useState((product.tags ?? []).join(", "))
  const [sellUntil, setSellUntil] = useState(toManilaInput(product.sell_until))
  const [payment, setPayment] = useState(initialPayment)
  const [photos, setPhotos] = useState<Photo[]>(initialPhotos)
  const [isRestricted, setIsRestricted] = useState(!!product.is_restricted)
  const [allowedRoles, setAllowedRoles] = useState<string[]>(product.allowed_roles ?? [])
  const [hasLogo, setHasLogo] = useState(!!product.has_logo)
  const [collab, setCollab] = useState(!!product.supply_office_collab)

  const hasSizes = Array.isArray(product.variations) && product.variations.length > 0
  const canCollab = module === "seller"
  // A live interest check isn't reviewed by BAO (it sells nothing): it edits freely, and only turning it
  // into an Available / Pre-Order product sends it to BAO
  const liveInterest = product.status === "approved" && product.badge === "Interest Check"
  const live = product.status === "approved" && !liveInterest
  const awaitingReview = product.status === "pending"
  const resubmits = product.status === "rejected" || product.status === "pulled" || (liveInterest && badge !== "Interest Check")
  const finalCategory = resolveCategory(category, customCategory)

  // Would saving a live product need BAO's approval? (same fields the server checks; photos and price don't)
  const sameList = (a: string[], b: string[]) => [...a].sort().join("|") === [...b].sort().join("|")
  const initialUntil = toManilaInput(product.sell_until)
  const reviewedChange =
    name.trim() !== product.name || description.trim() !== (product.description ?? "") || finalCategory !== product.category
    || badge !== product.badge || sku.trim() !== (product.sku ?? "") || !sameList(tags.split(",").map((t) => t.trim()).filter(Boolean), product.tags ?? [])
    || sellUntil !== initialUntil || payment !== initialPayment()
    || hasLogo !== !!product.has_logo || (canCollab && hasLogo && collab) !== !!product.supply_office_collab
    || isRestricted !== !!product.is_restricted || !sameList(isRestricted ? parseAllowed(allowedRoles) : [], product.is_restricted ? product.allowed_roles ?? [] : [])
  // BAO reviews every campus organization product (scripts/91); the Supply Office edits directly
  const reviewedAfter = royaltyEligible
  const bao = royaltyEligible
  const needsRequest = live && bao && reviewedChange

  function openForm() {
    // Start from the saved product every time
    setName(product.name); setDescription(product.description ?? "")
    setCategory(knownCategory(product.category) ? product.category : "Other"); setCustomCategory(knownCategory(product.category) || product.category === "Other" ? "" : product.category); setExtraCategories(product.extra_categories ?? []); setReason(""); setPreorderLimit(product.preorder_limit ? String(product.preorder_limit) : ""); setMaxPerBuyer(product.max_per_buyer ? String(product.max_per_buyer) : "")
    setPrice(String(product.price)); setBadge(product.badge); setSku(product.sku ?? ""); setTags((product.tags ?? []).join(", "))
    setPayment(initialPayment()); setPhotos(initialPhotos()); setIsRestricted(!!product.is_restricted)
    setAllowedRoles(product.allowed_roles ?? []); setHasLogo(!!product.has_logo); setCollab(!!product.supply_office_collab)
    setError(null); setNotice(null); setOpen(true)
  }

  function addPhotos(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ""
    const room = MAX_IMAGES - photos.length
    if (room <= 0) { setError(`You can have up to ${MAX_IMAGES} photos.`); return }
    for (const f of files) {
      if (!f.type.startsWith("image/")) { setError("Please select image files only."); return }
      if (f.size > 5 * 1024 * 1024) { setError("Each image must be under 5 MB."); return }
    }
    setError(null)
    setPhotos((prev) => [...prev, ...files.slice(0, room).map((file) => ({ url: URL.createObjectURL(file), file }))])
  }

  async function save() {
    setError(null)
    if (!name.trim()) { setError("Product name is required."); return }
    if (photos.length === 0) { setError("Keep at least one photo."); return }
    if (isRestricted && !parseAllowed(allowedRoles).some((t) => !t.includes(":"))) { setError("Select who can buy this restricted product."); return }
    if (!hasSizes && (isNaN(parseFloat(price)) || parseFloat(price) < 0)) { setError("Enter a valid price."); return }
    if (badge === "Pre-Order" && preorderLimit.trim() && !/^[1-9]\d*$/.test(preorderLimit.trim())) { setError("The pre-order limit must be a whole number of 1 or more."); return }
    if (badge !== "Interest Check" && maxPerBuyer.trim() && !/^[1-9]\d*$/.test(maxPerBuyer.trim())) { setError("Max per buyer must be a whole number of 1 or more."); return }
    // Same rule as the server: a live item listed before closing dates were required isn't forced
    if ((badge === "Interest Check" || badge === "Pre-Order") && !sellUntil && (!live || badge !== product.badge || !!product.sell_until)) { setError(`Set until when this ${badge === "Interest Check" ? "interest check" : "pre-order"} is open (date and time).`); return }
    if (needsRequest && reason.trim().length < 3) { setError("This product is live. Tell BAO why you're changing it."); return }
    setSaving(true)
    try {
      // Upload new photos; keep the order the store arranged
      const supabase = createClient()
      const urls: string[] = []
      for (const p of photos) {
        if (!p.file) { urls.push(p.url); continue }
        const file = await compressImage(p.file)
        const ext = firstFilled(file.name.split(".").pop(), "jpg")
        const path = `${storeId}/${Date.now()}-${randomId()}.${ext}`
        const { error: upErr } = await supabase.storage.from("product-images").upload(path, file, { cacheControl: "3600", upsert: false })
        if (upErr) throw new Error("A photo couldn't be uploaded. Please try again.")
        urls.push(supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl)
      }

      const fd = new FormData()
      fd.set("module", module)
      fd.set("product_id", product.id)
      fd.set("name", name.trim())
      fd.set("description", description.trim())
      fd.set("category", finalCategory)
      // Only once the database has the column (scripts/95)
      if ("extra_categories" in product) { fd.set("extra_categories_sent", "1"); for (const c of cleanExtraCategories(extraCategories, finalCategory)) fd.append("extra_categories", c) }
      if (needsRequest) fd.set("reason", reason.trim())
      fd.set("preorder_limit", badge === "Pre-Order" ? preorderLimit.trim() : "")
      // Only sent once the database has the column (scripts/55), so older setups keep working
      if ("max_per_buyer" in product) fd.set("max_per_buyer", badge === "Interest Check" ? "" : maxPerBuyer.trim())
      if (!hasSizes) fd.set("price", price)
      fd.set("badge", badge)
      fd.set("sku", sku.trim())
      fd.set("tags", tags)
    fd.set("sell_until", sellUntil)
      fd.set("payment_modes", JSON.stringify(PAYMENT_CHOICES.find((c) => c.value === payment)?.modes ?? (["walk_in", "online"] as PaymentMode[])))
      fd.set("images", urls.join(","))
      fd.set("is_restricted", String(isRestricted))
      if (isRestricted) fd.set("allowed_roles", JSON.stringify(parseAllowed(allowedRoles)))
      fd.set("has_logo", String(module === "seller" && hasLogo))
      fd.set("supply_office_collab", String(canCollab && hasLogo && collab))

      const result = unwrap(await updateProduct(fd))
      router.refresh()
      if (result.requested) {
        setNotice("Edit request sent to BAO. Your product stays on the marketplace as it is until BAO approves the changes." )
      } else if (result.sentForReview) {
        setNotice("Saved and sent to BAO for review. It will be on the marketplace once approved.")
      } else {
        setOpen(false)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the product.")
    } finally {
      setSaving(false)
    }
  }

  const badges = BADGES.includes(product.badge) ? BADGES : [...BADGES, product.badge]

  return (
    <>
      <button type="button" onClick={openForm} disabled={awaitingReview} title={awaitingReview ? "Waiting for BAO review" : undefined}
        className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg bg-primary py-1.5 text-[11px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50">
        <Pencil className="size-3" />{awaitingReview ? "Waiting for BAO review" : live && bao ? "Edit / request edit" : "Edit product"}
      </button>
      {pendingEdit && (
        <div className="mt-1 rounded-md bg-sky-100/80 p-1.5 text-[10px] text-sky-900 dark:bg-sky-500/15 dark:text-sky-200">
          <p className="font-semibold">Edit request waiting for BAO</p>
          <p className="line-clamp-2">Reason: {pendingEdit.reason}</p>
          <button type="button" disabled={cancelling} className="mt-0.5 font-semibold underline disabled:opacity-60" onClick={() => { void (async () => {
            if (!(await confirmAction("Cancel this edit request?"))) return
            setCancelling(true)
            const res = await cancelProductEdit(product.id, module)
            setCancelling(false)
            if (!res.ok) window.alert(res.error)
            router.refresh()
          })() }}>{cancelling ? "Cancelling…" : "Cancel request"}</button>
        </div>
      )}
      {open && createPortal(
        <div className="fixed inset-0 z-70 flex items-start justify-center overflow-y-auto bg-black/50 px-4 py-8 backdrop-blur-sm"
          role="dialog" aria-modal="true" aria-labelledby={`edit-${product.id}`}>
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
              <div className="min-w-0">
                <h2 id={`edit-${product.id}`} className="font-serif text-lg font-semibold">Edit product</h2>
                <p className="truncate text-xs text-muted-foreground">{product.name}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-2 text-muted-foreground hover:bg-muted"><X className="size-5" /></button>
            </div>

            {notice ? (
              <div className="space-y-4 p-5">
                <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{notice}</p>
                <Button type="button" className="w-full" onClick={() => setOpen(false)}>Done</Button>
              </div>
            ) : (
              <div className="space-y-5 p-5">
                {/* Live product: say up front what needs BAO */}
                {live && !needsRequest && (
                  <p className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
                    {bao
                      ? "This product is live. Photos and price save right away and BAO is notified. Any other change is sent to BAO as an edit request with your reason."
                      : "This product is live. Supply Office products aren't reviewed by BAO, so every change saves right away."}
                  </p>
                )}
                {needsRequest && (
                  <p className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    You changed details BAO reviews. They&apos;re sent to BAO as an edit request; the live listing stays as it is until BAO approves. Photo and price changes still save right away.
                  </p>
                )}
                {live && pendingEdit && (
                  <p className="rounded-lg bg-sky-50 p-3 text-xs text-sky-900 dark:bg-sky-500/10 dark:text-sky-200">An edit request is already waiting for BAO. Cancel it first to send different changes; photos and price can still be saved.</p>
                )}
                {resubmits && (
                  <p className="rounded-lg bg-primary/5 p-3 text-xs text-foreground">
                    {!reviewedAfter
                      ? "No BAO review is needed for Supply Office products: saving puts it on the marketplace right away."
                      : liveInterest
                        ? "It will be sold now, so saving sends it to BAO for review. It leaves the marketplace until BAO approves it."
                        : "Saving resubmits this product to BAO for review."}
                  </p>
                )}
                {liveInterest && !resubmits && (
                  <p className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">Interest checks don&apos;t need BAO review: changes save right away.</p>
                )}

                <div>
                  <Label htmlFor={`name-${product.id}`}>Product name</Label>
                  <Input id={`name-${product.id}`} className="mt-1.5" value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div>
                  <Label htmlFor={`desc-${product.id}`}>Description</Label>
                  <textarea id={`desc-${product.id}`} rows={3} className={cn(fieldClass, "resize-none")} value={description} onChange={(e) => setDescription(e.target.value)} />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor={`cat-${product.id}`}>Category</Label>
                    <select id={`cat-${product.id}`} className={cn(fieldClass, "h-10")} value={category} onChange={(e) => setCategory(e.target.value)}>
                      {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    {category === "Other" && (
                      <Input className="mt-1.5" aria-label="Type the category" placeholder="Type the category (optional)" maxLength={MAX_CATEGORY_LENGTH}
                        value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} />
                    )}
                    {"extra_categories" in product && (
                      <div className="mt-3"><AlsoShowIn categories={CATEGORIES} main={finalCategory} value={extraCategories} onChange={setExtraCategories} /></div>
                    )}
                  </div>
                  <div>
                    <Label htmlFor={`badge-${product.id}`}>Availability</Label>
                    <select id={`badge-${product.id}`} className={cn(fieldClass, "h-10")} value={badge} onChange={(e) => setBadge(e.target.value)}>
                      {badges.map((b) => <option key={b} value={b}>{b}</option>)}
                    </select>
                    <p className="mt-1 text-[11px] text-muted-foreground">{BADGE_HINTS[badge]}</p>
                    {badge === "Pre-Order" && (
                      <label className="mt-2 block text-xs font-medium">Pre-order limit <span className="font-normal text-muted-foreground">(optional)</span>
                        <Input type="number" min="1" step="1" inputMode="numeric" placeholder="No limit" value={preorderLimit} onChange={(e) => setPreorderLimit(e.target.value)} className="mt-1 w-32" />
                        <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">Total for everyone: stops new pre-orders after this many items.{live ? " Saves right away." : ""}</span>
                      </label>
                    )}
                    {badge !== "Interest Check" && (
                      <label className="mt-2 block text-xs font-medium">Max per buyer <span className="font-normal text-muted-foreground">(optional)</span>
                        <Input type="number" min="1" step="1" inputMode="numeric" placeholder="No limit" value={maxPerBuyer} onChange={(e) => setMaxPerBuyer(e.target.value)} className="mt-1 w-32" />
                        <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">How many one person can get, e.g. 2.{live ? " Saves right away." : ""}</span>
                      </label>
                    )}
                  </div>
                </div>

                <div>
                  <Label htmlFor={`price-${product.id}`}>Price (₱)</Label>
                  {hasSizes ? (
                    <p className="mt-1.5 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">This product has sizes — set each size&apos;s price and stock with <strong className="text-foreground">Sizes &amp; Prices</strong>.</p>
                  ) : (
                    <Input id={`price-${product.id}`} type="number" min="0" step="0.01" inputMode="decimal" className="mt-1.5 w-40" value={price} onChange={(e) => setPrice(e.target.value)} />
                  )}
                  <p className="mt-1.5 text-xs text-muted-foreground">Stock is changed on the Inventory page, so every change is recorded{live ? " and BAO is notified" : ""}.</p>
                </div>

                {/* Photos */}
                <div>
                  <p className="text-sm font-medium">Photos <span className="font-normal text-muted-foreground">({photos.length}/{MAX_IMAGES} · the first is the cover)</span></p>
                  <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-5">
                    {photos.map((p, i) => (
                      <div key={p.url} className="relative aspect-square overflow-hidden rounded-lg border border-border bg-muted">
                        <Image src={p.url} alt={`Photo ${i + 1}`} fill className="object-cover" sizes="96px" unoptimized={!!p.file} />
                        {i === 0 && <span className="absolute inset-x-0 bottom-0 bg-black/55 py-0.5 text-center text-[10px] font-semibold text-white">Cover</span>}
                        <button type="button" onClick={() => { void (async () => { if (await confirmAction("Remove this product photo?")) setPhotos((prev) => prev.filter((_, j) => j !== i)) })() }} aria-label={`Remove photo ${i + 1}`}
                          className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"><X className="size-3.5" /></button>
                      </div>
                    ))}
                    {photos.length < MAX_IMAGES && (
                      <button type="button" onClick={() => fileRef.current?.click()}
                        className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border text-[11px] font-medium text-muted-foreground hover:border-primary/50">
                        <ImagePlus className="size-5" />Add
                      </button>
                    )}
                  </div>
                  <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1} onChange={addPhotos} />
                </div>

                <fieldset>
                  <legend className="text-sm font-medium">How buyers pay</legend>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {PAYMENT_CHOICES.map((c) => (
                      <button key={c.value} type="button" onClick={() => setPayment(c.value)} aria-pressed={payment === c.value}
                        className={cn("rounded-lg border px-2 py-2 text-xs font-medium", payment === c.value ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted")}>
                        {c.label}
                      </button>
                    ))}
                  </div>
                </fieldset>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor={`sku-${product.id}`}>SKU <span className="font-normal text-muted-foreground">(optional)</span></Label>
                    <Input id={`sku-${product.id}`} className="mt-1.5" value={sku} onChange={(e) => setSku(e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor={`tags-${product.id}`}>Tags <span className="font-normal text-muted-foreground">(comma-separated)</span></Label>
                    <Input id={`tags-${product.id}`} className="mt-1.5" value={tags} onChange={(e) => setTags(e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor={`until-${product.id}`}>{badge === "Interest Check" || badge === "Pre-Order" ? <>Open until <span className="text-destructive">*</span></> : <>Sell until <span className="font-normal text-muted-foreground">(optional)</span></>}</Label>
                    <Input id={`until-${product.id}`} type="datetime-local" className="mt-1.5" value={sellUntil} onChange={(e) => setSellUntil(e.target.value)} required={(badge === "Interest Check" || badge === "Pre-Order") && (!live || badge !== product.badge || !!product.sell_until)} />
                    <p className="mt-1 text-xs text-muted-foreground">Date and time, Philippine time. Buyers see it.</p>
                  </div>
                </div>

                {/* Restriction: roles + campus / college / program */}
                <RestrictionPicker restricted={isRestricted} onRestrictedChange={setIsRestricted} tokens={allowedRoles} onChange={setAllowedRoles} />

                {/* Logo royalty: only campus organizations pay royalty (not the Supply Office or its branches) */}
                {module === "seller" && <div className="space-y-2 rounded-xl border border-gold/30 bg-gold/5 p-3">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" className="size-4 accent-primary" checked={hasLogo} onChange={(e) => setHasLogo(e.target.checked)} />
                    Uses official university logo
                  </label>
                  {hasLogo && canCollab && (
                    <label className="flex items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={collab} onChange={(e) => setCollab(e.target.checked)} />
                      <span>In collaboration with the Main Supply Office <span className="block text-xs text-muted-foreground">New collaboration sales do not carry royalty.</span></span>
                    </label>
                  )}
                  {hasLogo && <p className="text-xs text-muted-foreground">{royaltyEligible && !(canCollab && collab) ? "A BAO royalty applies to each new sale at the current rate." : "No royalty applies to new sales of this product."}</p>}
                </div>}

                {needsRequest && (
                  <div>
                    <Label htmlFor={`reason-${product.id}`}>Reason for the change <span className="text-destructive">*</span></Label>
                    <textarea id={`reason-${product.id}`} rows={2} maxLength={500} className={cn(fieldClass, "resize-none")} value={reason}
                      onChange={(e) => setReason(e.target.value)} placeholder="e.g. Fixed a typo in the name; added the new design to the description" />
                  </div>
                )}

                {error && (
                  <p role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" />{error}
                  </p>
                )}

                <div className="flex gap-2">
                  <Button type="button" variant="outline" className="flex-1" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
                  <Button type="button" className="flex-1 gap-2" onClick={() => { void save() }} disabled={saving || (needsRequest && !!pendingEdit)}>
                    {saving && <Loader2 className="size-4 animate-spin" />}
                    {needsRequest ? "Send edit request" : resubmits ? "Save & send to BAO" : "Save changes"}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
