"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle2, XCircle, MessageCircle, Send, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { approveProduct, rejectProduct, sendBaoMessage } from "@/app/bao/approvals/actions"
import { unwrap } from "@/lib/action-result"
import { priceRangeLabel, type Variant } from "@/lib/variants"
import { ApprovalVariantGroups } from "@/components/bao/approval-variant-groups"
import { PhotoPreviewGallery } from "@/components/ui/photo-viewer"

type Product = {
  id: string
  name: string
  description: string | null
  category: string
  price: number
  image_url: string | null
  stock: number
  status: string
  badge: string
  seller_id: string
  created_at: string
}

export function BaoApprovalCard({ product, variants = [], photos }: { product: Product; variants?: Variant[]; photos: string[] }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [showRejectForm, setShowRejectForm] = useState(false)
  const [showChat, setShowChat] = useState(false)
  const [comment, setComment] = useState("")
  const [chatMsg, setChatMsg] = useState("")
  const [isPending, startTransition] = useTransition()

  function handleApprove() {
    setError(null)
    startTransition(async () => {
      try {
        unwrap(await approveProduct(product.id))
        router.push("/bao/approvals")
        router.refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not approve this product.")
      }
    })
  }

  function handleReject(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    fd.set("product_id", product.id)
    setError(null)
    startTransition(async () => {
      try {
        unwrap(await rejectProduct(fd))
        router.push("/bao/approvals")
        router.refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not reject this product.")
      }
    })
  }

  function handleSendMessage(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!chatMsg.trim()) return
    const fd = new FormData()
    fd.set("product_id", product.id)
    fd.set("message", chatMsg.trim())
    setError(null)
    startTransition(async () => {
      try {
        unwrap(await sendBaoMessage(fd))
        setChatMsg("")
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not send your message.")
      }
    })
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-amber-200 bg-card shadow-sm dark:border-amber-500/20">
      {error && <p role="alert" className="border-b border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      <div className="p-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium text-foreground">{product.name}</p>
          <p className="text-xs text-muted-foreground">{product.category} · {priceRangeLabel(Number(product.price), variants)}{variants.length === 0 && ` · Stock: ${product.stock}`}</p>
          <section className="my-2">
            <h2 className="mb-2 text-sm font-semibold">Product and variant photos</h2>
            {photos.length > 0
              ? <PhotoPreviewGallery photos={photos.map((src, index) => ({ src, alt: `${product.name} photo ${index + 1}` }))} />
              : <p className="text-xs text-muted-foreground">No photos added.</p>}
          </section>
          {variants.length > 0 && (
            <ApprovalVariantGroups variants={variants} />
          )}
          <p className="text-xs text-muted-foreground">Badge: {product.badge}</p>
          {product.description && (
            <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{product.description}</p>
          )}
        </div>
      </div>

      {/* Actions */}
      {!showRejectForm ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-4 py-3">
          <Button
            size="sm"
            onClick={handleApprove}
            disabled={isPending}
            className="w-32 gap-1.5 bg-emerald-700 text-white hover:bg-emerald-800"
          >
            {isPending ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
            Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowRejectForm(true)}
            disabled={isPending}
            className="w-32 gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/10"
          >
            <XCircle className="size-3.5" />
            Reject
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowChat((v) => !v)}
            className={cn("gap-1.5", showChat && "bg-primary/10 border-primary/30 text-primary")}
          >
            <MessageCircle className="size-3.5" />
            Chat
          </Button>
        </div>
      ) : (
        <form onSubmit={handleReject} className="max-w-xl border-t border-border bg-destructive/5 px-4 py-3">
          <p className="mb-2 text-xs font-semibold text-destructive">Provide a reason for rejection:</p>
          <input type="hidden" name="product_id" value={product.id} />
          <textarea
            name="comment"
            rows={2}
            required
            placeholder="e.g. Image is unclear, price is missing..."
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            className="w-full rounded-lg border border-destructive/30 bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-destructive/40 resize-none"
          />
          <div className="mt-2 flex gap-2">
            <Button type="button" variant="outline" size="sm" className="w-32" onClick={() => setShowRejectForm(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isPending || !comment.trim()} className="w-32 bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {isPending ? <Loader2 className="size-3.5 animate-spin" /> : <XCircle className="size-3.5" />}
              Confirm Reject
            </Button>
          </div>
        </form>
      )}

      {/* Inline chat with seller */}
      {showChat && (
        <div className="border-t border-border bg-muted/20 px-4 py-3">
          <p className="mb-2 text-xs font-semibold text-foreground">Message the seller about this product:</p>
          <form onSubmit={handleSendMessage} className="flex gap-2">
            <Input
              value={chatMsg}
              onChange={(e) => setChatMsg(e.target.value)}
              placeholder="Type a note or question..."
              className="flex-1 text-sm"
            />
            <Button type="submit" size="sm" disabled={isPending || !chatMsg.trim()} className="gap-1 bg-primary text-primary-foreground hover:bg-primary/90">
              <Send className="size-3.5" />
            </Button>
          </form>
          <p className="mt-1.5 text-[10px] text-muted-foreground">Messages are visible to both you and the seller in the Seller Chat page.</p>
        </div>
      )}
    </div>
  )
}
