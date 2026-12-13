"use client"

import { startTransition, useCallback, useEffect, useMemo, useState } from "react"
import { EyeOff, Flag, Loader2, MessageSquareReply, MessageSquareText, Pencil, Star, Store, Trash2 } from "lucide-react"
import { Dialog } from "@/components/ui/dialog"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toaster"
import { Stars } from "@/components/reviews/stars"
import { ReviewPhotos } from "@/components/reviews/review-photos"
import { getReviewerNames } from "@/app/review-actions"
import { createClient } from "@/lib/supabase/client"
import { unwrap } from "@/lib/action-result"
import { cn } from "@/lib/utils"
import type { DashboardCtx } from "@/lib/modules"
import { noop } from "@/lib/noop"
import type { Fn } from "@/lib/types"

type Review = {
  id: string; product_id: string; order_id: string; rating: number; comment: string | null; images: string[] | null
  seller_reply: string | null; seller_replied_at: string | null; created_at: string
  hidden_at?: string | null; hidden_reason?: string | null // scripts/83
}
type Product = { id: string; name: string; image_url: string | null }
type Filter = "all" | "reply" | 1 | 2 | 3 | 4 | 5

const REPORT_REASONS = [
  ["abusive", "Abusive or offensive"], ["fake", "Fake (not a real buyer experience)"], ["not_about_item", "Not about the item"],
  ["personal_info", "Shares personal information"], ["other", "Other"],
] as const
const day = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila" })
const avgOf = (list: Review[]) => (list.length ? list.reduce((n, r) => n + r.rating, 0) / list.length : 0)

/**
 * Reviews (scripts/26, 82): each product's rating and every review buyers wrote, with their photos.
 * The store replies here; the reply shows under the review on the product page and the buyer is told.
 */
export function ReviewsPage({ ctx }: { ctx: DashboardCtx }) {
  const storeId = ctx.storeId ?? ""
  const [reviews, setReviews] = useState<Review[] | null>(null)
  const [products, setProducts] = useState<Map<string, Product>>(new Map())
  const [names, setNames] = useState<Record<string, string>>({})
  const [product, setProduct] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>("all")
  const [showAllProducts, setShowAllProducts] = useState(false)
  const [missing, setMissing] = useState<string | null>(null)
  // Reviews this store reported, waiting for the Verification Admin (scripts/83; null = not set up)
  const [reported, setReported] = useState<Set<string> | null>(null)

  const load = useCallback(async () => {
    const supabase = createClient()
    const cols = "id, product_id, order_id, rating, comment, images, seller_reply, seller_replied_at, created_at"
    const q = (c: string) => supabase.from("product_reviews").select(c).eq("seller_id", storeId).order("created_at", { ascending: false }).limit(1000)
    let { data, error } = await q(`${cols}, hidden_at, hidden_reason`)
    if (error && /hidden_/.test(error.message)) ({ data, error } = await q(cols))
    const { data: reps, error: repErr } = await supabase.from("review_reports").select("review_id").eq("store_id", storeId).eq("status", "open")
    setReported(repErr ? null : new Set((reps as { review_id: string }[]).map((r) => r.review_id)))
    if (error) { setMissing(/seller_reply|images/.test(error.message) ? "Run scripts/82_reviews_refund_rules.sql in Supabase to turn on review photos and replies." : error.message); setReviews([]); return }
    const rows = (data ?? []) as unknown as Review[]
    setReviews(rows)
    const ids = [...new Set(rows.map((r) => r.product_id))]
    if (ids.length) {
      const { data: ps } = await supabase.from("products").select("id, name, image_url").in("id", ids)
      setProducts(new Map(((ps ?? []) as Product[]).map((p) => [p.id, p])))
    }
    getReviewerNames(ctx.module, rows.map((r) => r.id)).then(unwrap).then(setNames).catch(noop)
  }, [storeId, ctx.module])
  useEffect(() => { startTransition(() => { void load() }) }, [load])

  // Hidden reviews (by the admin) are listed but don't count in the averages
  const all = useMemo(() => (reviews ?? []).filter((r) => !r.hidden_at), [reviews])
  const listed = useMemo(() => reviews ?? [], [reviews])
  const byProduct = useMemo(() => {
    const m = new Map<string, Review[]>()
    for (const r of all) m.set(r.product_id, [...(m.get(r.product_id) ?? []), r])
    return [...m.entries()]
      .map(([id, list]) => ({ id, list, avg: avgOf(list), waiting: list.filter((r) => !r.seller_reply).length }))
      .sort((a, b) => b.waiting - a.waiting || b.list.length - a.list.length)
  }, [all])
  const scoped = product ? listed.filter((r) => r.product_id === product) : listed
  const shown = scoped.filter((r) => filter === "all" ? true : filter === "reply" ? !r.seller_reply && !r.hidden_at : r.rating === filter)
  const waiting = scoped.filter((r) => !r.seller_reply && !r.hidden_at).length
  const productRows = showAllProducts ? byProduct : byProduct.slice(0, 6)

  function replaced(id: string, reply: string | null) {
    setReviews((list) => (list ?? []).map((r) => r.id === id ? { ...r, seller_reply: reply, seller_replied_at: reply ? new Date().toISOString() : null } : r))
  }

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Reviews" description="What buyers say about your products. Your reply shows under the review on the product page." />

      {reviews === null ? (
        <div className="flex justify-center py-10"><Loader2 className="size-5 animate-spin text-primary" /></div>
      ) : missing ? (
        <p className="mt-6 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{missing}</p>
      ) : listed.length === 0 ? (
        <div className="mt-6 flex items-center gap-3 rounded-2xl border border-dashed border-border bg-card p-6 text-sm text-muted-foreground">
          <MessageSquareText className="size-5 shrink-0 text-muted-foreground/50" />
          No reviews yet. Buyers can rate an item after they pick up their order.
        </div>
      ) : (
        <>
          {/* The store at a glance */}
          <dl className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
            <div className="rounded-xl border border-border bg-card p-3">
              <dt className="text-[11px] font-medium text-muted-foreground sm:text-xs">Average rating</dt>
              <dd className="mt-0.5 flex items-center gap-1 text-lg font-semibold sm:text-xl"><Star className="size-4 fill-amber-500 text-amber-500" />{avgOf(all).toFixed(1)}</dd>
            </div>
            <div className="rounded-xl border border-border bg-card p-3">
              <dt className="text-[11px] font-medium text-muted-foreground sm:text-xs">Reviews</dt>
              <dd className="mt-0.5 text-lg font-semibold sm:text-xl">{all.length}</dd>
            </div>
            <div className={cn("rounded-xl border bg-card p-3", all.some((r) => !r.seller_reply) ? "border-amber-300 dark:border-amber-500/40" : "border-border")}>
              <dt className="text-[11px] font-medium text-muted-foreground sm:text-xs">Need a reply</dt>
              <dd className="mt-0.5 text-lg font-semibold sm:text-xl">{all.filter((r) => !r.seller_reply).length}</dd>
            </div>
          </dl>

          {/* Rating of each product: tap one to see only its reviews */}
          <section aria-label="Rating by product" className="mt-4 rounded-2xl border border-border bg-card">
            <h2 className="border-b border-border px-4 py-2.5 text-sm font-semibold">Rating by product</h2>
            <ul className="divide-y divide-border">
              {productRows.map((p) => {
                const info = products.get(p.id)
                const active = product === p.id
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => { setProduct(active ? null : p.id); setFilter("all") }} aria-pressed={active}
                      className={cn("flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted/50", active && "bg-primary/5")}>
                      <span className="size-9 shrink-0 overflow-hidden rounded-md bg-muted">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {info?.image_url && <img src={info.image_url} alt="" className="size-full object-cover" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{info?.name ?? "Product"}</span>
                        <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Stars value={p.avg} size="xs" />{p.avg.toFixed(1)} · {p.list.length} review{p.list.length === 1 ? "" : "s"}</span>
                      </span>
                      {p.waiting > 0 && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">{p.waiting} to reply</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
            {byProduct.length > 6 && (
              <button type="button" onClick={() => setShowAllProducts(!showAllProducts)} className="w-full border-t border-border px-4 py-2 text-xs font-semibold text-primary hover:bg-muted/50">
                {showAllProducts ? "Show fewer" : `Show all ${byProduct.length} products`}
              </button>
            )}
          </section>

          {/* The reviews */}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <h2 className="mr-1 text-sm font-semibold">{product ? products.get(product)?.name ?? "This product" : "All reviews"}</h2>
            {product && <button type="button" onClick={() => setProduct(null)} className="text-xs font-semibold text-primary underline underline-offset-2">Show all products</button>}
          </div>
          <div role="group" aria-label="Filter reviews" className="mt-2 flex flex-wrap gap-1.5">
            {([["all", `All (${scoped.length})`], ["reply", `Needs reply (${waiting})`], ...[5, 4, 3, 2, 1].map((n) => [n, `${n}★ (${scoped.filter((r) => r.rating === n).length})`])] as [Filter, string][]).map(([f, label]) => (
              <button key={String(f)} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
                className={cn("rounded-full border px-3 py-1 text-xs font-semibold transition",
                  filter === f ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted")}>{label}</button>
            ))}
          </div>

          {shown.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              {filter === "reply" ? "Every review here has a reply." : "No reviews match."}
            </p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {shown.map((r) => (
                <ReviewCard key={r.id} review={r} name={names[r.id] ?? "Buyer"} productName={product ? null : products.get(r.product_id)?.name ?? null}
                  storeName={ctx.dashboardName} onSaved={replaced}
                  report={reported === null ? null : reported.has(r.id) ? "open" : "none"}
                  onReported={() => setReported((cur) => new Set(cur ?? []).add(r.id))} />
              ))}
            </ul>
          )}
        </>
      )}
    </ManagementShell>
  )
}

function ReviewCard({ review: r, name, productName, storeName, onSaved, report, onReported }: {
  review: Review; name: string; productName: string | null; storeName: string; onSaved: Fn<[id: string, reply: string | null]>
  report: "none" | "open" | null; onReported: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(r.seller_reply ?? "")
  const [busy, setBusy] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [reason, setReason] = useState<string>("")
  const [details, setDetails] = useState("")
  const [reportError, setReportError] = useState<string | null>(null)
  async function sendReport() {
    setReportError(null)
    if (!reason) { setReportError("Choose a reason."); return }
    setBusy(true)
    const { error } = await createClient().rpc("report_review", { p_review: r.id, p_reason: reason, p_details: details.trim() || null })
    setBusy(false)
    if (error) { setReportError(error.message); return }
    setReporting(false); onReported()
    toast({ title: "Review reported", description: "The admin will check it. You'll be notified of the decision.", variant: "success" })
  }

  async function save(reply: string) {
    setBusy(true)
    const { error } = await createClient().rpc("reply_to_review", { p_review: r.id, p_reply: reply })
    setBusy(false)
    if (error) { toast({ title: "Reply not saved", description: error.message, variant: "error" }); return }
    const clean = reply.trim() || null
    onSaved(r.id, clean)
    setEditing(false)
    toast({ title: clean ? "Reply posted. The buyer was notified." : "Reply removed.", variant: "success" })
  }

  return (
    <li className="rounded-xl border border-border bg-card p-3.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Stars value={r.rating} size="xs" />
        <span className="font-medium">{name}</span>
        <span className="text-xs text-muted-foreground">· {day(r.created_at)} · Order #{r.order_id.slice(0, 8).toUpperCase()}</span>
        {r.hidden_at ? <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground"><EyeOff className="size-3" />Hidden by admin</span>
          : report === "open" ? <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground"><Flag className="size-3" />Reported · waiting for admin</span>
          : !r.seller_reply && <span className="ml-auto rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">Needs reply</span>}
      </div>
      {productName && <p className="mt-0.5 text-xs text-muted-foreground">{productName}</p>}
      {r.comment ? <p className="mt-1.5 whitespace-pre-line">{r.comment}</p> : <p className="mt-1.5 text-xs italic text-muted-foreground">No comment, stars only.</p>}
      <ReviewPhotos urls={r.images ?? []} alt={`${name}'s photo`} className="mt-2" />
      {r.hidden_at && <p className="mt-2 text-xs text-muted-foreground">Not shown to buyers and not counted in your rating. Reason: {r.hidden_reason ?? "—"}</p>}

      {editing ? (
        <div className="mt-3 space-y-2">
          <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={500} rows={3} aria-label="Your reply"
            placeholder={r.rating >= 4 ? "Thank the buyer (e.g. Salamat! Enjoy your shirt.)" : "Say sorry and how you'll fix it (e.g. Message us and we'll exchange the size.)"}
            className="w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20" />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={busy || text.trim().length < 2} onClick={() => { void save(text) }} className="gap-1.5">
              {busy && <Loader2 className="size-3.5 animate-spin" />}Post reply
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setText(r.seller_reply ?? "") }}>Cancel</Button>
            <span className="ml-auto text-[11px] text-muted-foreground">{text.length}/500 · shown publicly</span>
          </div>
        </div>
      ) : r.seller_reply ? (
        <div className="mt-3 rounded-lg border-l-2 border-primary/40 bg-muted/40 px-3 py-2">
          <div className="flex items-center gap-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold"><Store className="size-3.5 text-primary" />Reply from {storeName}</p>
            <button type="button" onClick={() => setEditing(true)} className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"><Pencil className="size-3" />Edit</button>
            <button type="button" disabled={busy} onClick={() => { void save("") }} className="inline-flex items-center gap-1 text-xs font-medium text-destructive hover:underline"><Trash2 className="size-3" />Remove</button>
          </div>
          <p className="mt-0.5 whitespace-pre-line text-muted-foreground">{r.seller_reply}</p>
        </div>
      ) : r.hidden_at ? null : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setEditing(true)} className="gap-1.5"><MessageSquareReply className="size-3.5" />Reply</Button>
          {report === "none" && (
            <Button size="sm" variant="ghost" onClick={() => setReporting(true)} className="ml-auto h-8 gap-1 px-2.5 text-xs text-muted-foreground hover:text-destructive"
              title="Abusive, fake or not about the item? The admin checks and decides.">
              <Flag className="size-3.5" />Report
            </Button>
          )}
        </div>
      )}
      {reporting && (
        <Dialog open onClose={() => setReporting(false)} title="Report this review"
          description="Only for reviews that break the rules. Honest bad reviews stay up. The Verification Admin checks it and decides." size="sm"
          footer={
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setReporting(false)}>Cancel</Button>
              <Button type="button" disabled={busy} onClick={() => { void sendReport() }} className="gap-1.5">{busy && <Loader2 className="size-4 animate-spin" />}Send report</Button>
            </div>
          }>
          <fieldset className="space-y-1.5 text-sm">
            <legend className="mb-1 text-xs font-semibold">What&apos;s wrong with it?</legend>
            {REPORT_REASONS.map(([v, label]) => (
              <label key={v} className="flex cursor-pointer items-center gap-2">
                <input type="radio" name={`report-${r.id}`} checked={reason === v} onChange={() => setReason(v)} className="size-4" />{label}
              </label>
            ))}
          </fieldset>
          <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={300} rows={2} aria-label="Details"
            placeholder="Details for the admin (optional)"
            className="mt-3 w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20" />
          {reportError && <p role="alert" className="mt-2 text-xs text-destructive">{reportError}</p>}
        </Dialog>
      )}
    </li>
  )
}
