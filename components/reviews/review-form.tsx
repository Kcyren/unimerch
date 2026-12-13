"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { BadgeCheck, Camera, Clock, EyeOff, Loader2, Pencil, Star, Store, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { compressImage } from "@/lib/image-compress"
import { Stars } from "./stars"
import { ReviewPhotos } from "./review-photos"
import { noop } from "@/lib/noop"

const LABELS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"]
const MAX_PHOTOS = 3
type Review = { id: string; rating: number; comment: string | null; images?: string[] | null; seller_reply?: string | null; hidden_at?: string | null; hidden_reason?: string | null }

/**
 * Rate one item of a completed order, with up to 3 photos as proof (scripts/26, 82). Only verified
 * buyers pass the database check. While a refund request on the order is waiting, rating waits too.
 */
export function ReviewForm({ orderId, productId, sellerId, productName, refundPending = false }: {
  orderId: string; productId: string; sellerId: string; productName: string; refundPending?: boolean
}) {
  const router = useRouter()
  const [existing, setExisting] = useState<Review | null | undefined>(undefined)
  const [editing, setEditing] = useState(false)
  const [rating, setRating] = useState(0)
  const [hover, setHover] = useState(0)
  const [comment, setComment] = useState("")
  const [photos, setPhotos] = useState<string[]>([])       // already uploaded (public URLs)
  const [files, setFiles] = useState<{ file: File; url: string }[]>([]) // new, uploaded on save (url = preview)
  const [photosOn, setPhotosOn] = useState(true)            // false before scripts/82
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const supabase = createClient()
    const q = (cols: string) => supabase.from("product_reviews").select(cols).eq("order_id", orderId).eq("product_id", productId).maybeSingle()
    q("id, rating, comment, images, seller_reply").then(async (res) => {
      let { data, error: err } = res as unknown as { data: Review | null; error: { message: string } | null }
      if (err && /images|seller_reply/.test(err.message)) {
        setPhotosOn(false)
        ;({ data, error: err } = (await q("id, rating, comment")) as unknown as { data: Review | null; error: { message: string } | null })
      }
      if (err) { setError(err.message.includes("product_reviews") ? "Reviews aren't set up yet. Run scripts/26_reviews_banners_cart.sql." : err.message); setExisting(null); return }
      setExisting(data)
      // Hidden by the admin (scripts/83): the buyer is told why
      if (data) supabase.from("product_reviews").select("hidden_at, hidden_reason").eq("id", data.id).maybeSingle()
        .then(({ data: h }) => { if (h?.hidden_at) setExisting((cur) => cur && { ...cur, hidden_at: h.hidden_at as string, hidden_reason: (h.hidden_reason as string | null) ?? null }) }, noop)
      if (data) { setRating(data.rating); setComment(data.comment ?? ""); setPhotos(data.images ?? []) }
    })
  }, [orderId, productId])

  function addFiles(list: FileList | null) {
    setError(null)
    const picked = [...(list ?? [])]
    const bad = picked.find((f) => !/^image\/(jpeg|png|webp)$/.test(f.type) || f.size > 5 * 1024 * 1024)
    if (bad) { setError("Photos must be JPG, PNG or WebP, 5 MB or smaller."); return }
    const room = Math.max(0, MAX_PHOTOS - photos.length - files.length)
    setFiles((cur) => [...cur, ...picked.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }))])
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!rating) { setError("Choose a star rating."); return }
    setBusy(true)
    setError(null)
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setBusy(false); return }
    const uploaded: string[] = []
    for (const { file: original } of files) {
      const f = await compressImage(original, { maxSide: 1280 })
      const path = `${user.id}/${orderId}-${crypto.randomUUID()}.${f.type.split("/")[1].replace("jpeg", "jpg")}`
      const { error: up } = await supabase.storage.from("review-images").upload(path, f, { contentType: f.type })
      if (up) { setBusy(false); setError(`Photo not uploaded: ${up.message}`); return }
      uploaded.push(supabase.storage.from("review-images").getPublicUrl(path).data.publicUrl)
    }
    const body: Record<string, unknown> = { rating, comment: comment.trim() || null }
    if (photosOn) body.images = [...photos, ...uploaded].slice(0, MAX_PHOTOS)
    const cols = photosOn ? "id, rating, comment, images, seller_reply" : "id, rating, comment"
    const { data, error: err } = existing
      ? await supabase.from("product_reviews").update(body).eq("id", existing.id).select(cols).single()
      : await supabase.from("product_reviews").insert({ ...body, order_id: orderId, product_id: productId, seller_id: sellerId, buyer_id: user.id }).select(cols).single()
    setBusy(false)
    if (err) { setError(err.message.includes("row-level security") ? "This item can't be rated right now." : err.message); return }
    const saved = data as unknown as Review
    setExisting(saved); setPhotos(saved.images ?? []); setFiles([])
    setEditing(false)
    router.refresh() // rating closes "Request refund" on the order page
  }

  if (existing === undefined) return <div className="h-8 w-40 animate-pulse rounded-lg bg-muted" />

  if (existing && !editing) {
    return (
      <div className="rounded-xl bg-muted/40 p-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2"><Stars value={existing.rating} /><span className="flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400"><BadgeCheck className="size-3.5" />Your review</span></span>
          <button type="button" onClick={() => setEditing(true)} className="flex items-center gap-1 text-xs font-medium text-primary hover:underline"><Pencil className="size-3" />Edit</button>
        </div>
        {existing.comment && <p className="mt-1.5 whitespace-pre-line text-muted-foreground">{existing.comment}</p>}
        <ReviewPhotos urls={existing.images ?? []} alt={`Your photo of ${productName}`} className="mt-2" />
        {existing.hidden_at && (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <EyeOff className="mt-0.5 size-3.5 shrink-0" />Hidden by the admin: {existing.hidden_reason ?? "it breaks the review rules"}. Only you can see it.
          </p>
        )}
        {existing.seller_reply && (
          <div className="mt-2 rounded-lg border-l-2 border-primary/40 bg-card px-3 py-2 text-xs">
            <p className="flex items-center gap-1 font-semibold"><Store className="size-3.5 text-primary" />Shop&apos;s reply</p>
            <p className="mt-0.5 whitespace-pre-line text-muted-foreground">{existing.seller_reply}</p>
          </div>
        )}
      </div>
    )
  }

  if (!existing && refundPending) {
    return (
      <p className="flex items-start gap-2 rounded-xl bg-muted/40 p-3 text-xs text-muted-foreground">
        <Clock className="mt-0.5 size-3.5 shrink-0" />You asked for a refund on this order. You can rate this item after the shop answers.
      </p>
    )
  }

  const shown = hover || rating
  const room = MAX_PHOTOS - photos.length - files.length
  return (
    <form onSubmit={(e) => { void save(e) }} className="space-y-2 rounded-xl border border-gold/30 bg-gold/5 p-3">
      <fieldset>
        <legend className="mb-1 text-xs font-medium">Rate {productName}</legend>
        <div className="flex items-center gap-1" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((i) => (
            <button key={i} type="button" onClick={() => setRating(i)} onMouseEnter={() => setHover(i)}
              aria-label={`${i} star${i === 1 ? "" : "s"} — ${LABELS[i]}`} aria-pressed={rating === i}
              className="rounded p-0.5 focus-visible:outline-2 focus-visible:outline-primary">
              <Star className={cn("size-6 transition-colors", i <= shown ? "fill-amber-500 text-amber-500" : "text-muted-foreground/40")} />
            </button>
          ))}
          <span className="ml-2 text-xs text-muted-foreground" aria-live="polite">{LABELS[shown]}</span>
        </div>
      </fieldset>
      <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} rows={2} aria-label="Review comment (optional)"
        placeholder="How was the quality, fit and pickup? (optional)"
        className="w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20" />

      {photosOn && (
        <div className="flex flex-wrap items-center gap-2">
          {[...photos.map((src, i) => ({ src, remove: () => setPhotos((p) => p.filter((_, j) => j !== i)) })),
            ...files.map(({ url }, i) => ({ src: url, remove: () => { URL.revokeObjectURL(url); setFiles((f) => f.filter((_, j) => j !== i)) } }))].map((p, i) => (
            <span key={p.src} className="relative size-14 overflow-hidden rounded-lg border border-border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.src} alt={`Photo ${i + 1}`} className="size-full object-cover" />
              <button type="button" onClick={p.remove} aria-label={`Remove photo ${i + 1}`}
                className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80"><X className="size-3" /></button>
            </span>
          ))}
          {room > 0 && (
            <button type="button" onClick={() => picker.current?.click()}
              className="flex h-14 items-center gap-1.5 rounded-lg border border-dashed border-border px-3 text-xs font-medium text-muted-foreground hover:border-primary/40 hover:text-foreground">
              <Camera className="size-4" />Add photo<span className="text-[10px]">({photos.length + files.length}/{MAX_PHOTOS})</span>
            </button>
          )}
          <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden aria-label="Add review photos"
            onChange={(e) => { addFiles(e.target.files); e.target.value = "" }} />
        </div>
      )}

      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="size-3.5 animate-spin" />}{existing ? "Update review" : "Submit review"}</Button>
        {existing && <Button type="button" size="sm" variant="ghost" onClick={() => { setEditing(false); setRating(existing.rating); setComment(existing.comment ?? ""); setPhotos(existing.images ?? []); setFiles([]) }}>Cancel</Button>}
      </div>
    </form>
  )
}
