"use client"

import { useState, useEffect, useRef } from "react"
import Image from "@/components/ui/smart-image"
import { MessageCircle, Package, Send, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { createClient } from "@/lib/supabase/client"
import { noop } from "@/lib/noop"

type Product = { id: string; name: string; status: string; image_url: string | null }
type Message = { id: string; sender_id: string; message: string; created_at: string }

const STATUS_COLORS: Record<string, string> = {
  pending:  "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  approved: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  rejected: "bg-destructive/10 text-destructive",
}

export function SellerChatPanel({ products, storeId, teamIds }: { products: Product[]; storeId: string; teamIds: string[] }) {
  // Messages from anyone on the store's team are "ours"; the rest come from BAO
  const team = new Set(teamIds)
  // Unread BAO notes per product (scripts/58); opening a product marks its notes read
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(products[0] ?? null)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState("")
  const [sending, setSending] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)

  // The product that opens first is being read already, so it never shows a number
  const firstId = products[0]?.id
  useEffect(() => {
    createClient().rpc("bao_unread_by_product", { p_store: storeId }).then(({ data }) => {
      if (data) setUnread(Object.fromEntries((data as { product_id: string; unread: number }[]).filter((r) => r.product_id !== firstId).map((r) => [r.product_id, Number(r.unread)])))
    })
  }, [storeId, firstId])

  useEffect(() => {
    if (!selectedProduct) return
    const supabase = createClient()
    const productId = selectedProduct.id
    const markRead = () => supabase.rpc("mark_bao_messages_read", { p_product: selectedProduct.id }).then(noop, noop)
    markRead()

    async function loadMessages() {
      const { data } = await supabase
        .from("product_messages")
        .select("id, sender_id, message, created_at")
        .eq("product_id", productId)
        .order("created_at", { ascending: true })
      setMessages(data ?? [])
    }
    void loadMessages()

    // Subscribe to new messages
    const channel = supabase
      .channel(`product-messages-${selectedProduct.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "product_messages", filter: `product_id=eq.${selectedProduct.id}` },
        (payload) => { setMessages((m) => [...m, payload.new as Message]); markRead() }
      )
      .subscribe()

    return () => { void supabase.removeChannel(channel) }
  }, [selectedProduct])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages])

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault()
    if (!input.trim() || !selectedProduct) return
    setSending(true)
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (user) {
      await supabase.from("product_messages").insert({
        product_id: selectedProduct.id,
        sender_id: user.id,
        message: input.trim(),
      })
    }
    setInput("")
    setSending(false)
  }

  if (products.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-muted/30 py-16 text-center">
        <MessageCircle className="size-10 text-muted-foreground/40" />
        <p className="mt-3 text-sm font-medium text-muted-foreground">No products yet</p>
        <p className="text-xs text-muted-foreground/60">Submit a product to start a conversation with BAO.</p>
      </div>
    )
  }

  return (
    <div className="flex h-[calc(100dvh-14rem)] min-h-96 flex-col overflow-hidden rounded-2xl border border-primary/10 shadow-sm md:h-[calc(100dvh-12rem)] md:flex-row">
      {/* Product list: a scrollable strip on phones, a sidebar from md up */}
      <div className="flex shrink-0 overflow-x-auto border-b border-border bg-card md:block md:w-60 md:overflow-y-auto md:border-b-0 md:border-r">
        <p className="hidden px-4 pb-2 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:block">Products</p>
        {products.map((p) => (
          <button
            key={p.id}
            onClick={() => { setSelectedProduct(p); setUnread((u) => ({ ...u, [p.id]: 0 })) }}
            className={cn(
              "flex w-56 shrink-0 items-center gap-3 border-r border-border px-3 py-3 text-left transition-colors hover:bg-muted/40 md:w-full md:border-b md:border-r-0",
              selectedProduct?.id === p.id && "bg-primary/5"
            )}
          >
            <div className="relative size-10 shrink-0 overflow-hidden rounded-lg bg-muted">
              {p.image_url ? (
                <Image src={p.image_url} alt={p.name} fill className="object-cover" sizes="40px" />
              ) : (
                <Package className="m-auto size-5 text-muted-foreground/40" />
              )}
            </div>
            <div className="min-w-0">
              <p className={cn("truncate text-xs text-foreground", unread[p.id] ? "font-bold" : "font-medium")}>{p.name}</p>
              <span className={cn("mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-bold", STATUS_COLORS[p.status] ?? STATUS_COLORS.pending)}>
                {p.status}
              </span>
            </div>
            {unread[p.id] > 0 && <span className="ml-auto min-w-5 shrink-0 rounded-full bg-primary px-1.5 text-center text-[11px] font-bold leading-5 text-primary-foreground" aria-label={`${unread[p.id]} unread from BAO`}>{unread[p.id]}</span>}
          </button>
        ))}
      </div>

      {/* Chat area */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {selectedProduct ? (
          <>
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <MessageCircle className="size-4 text-primary" />
              <p className="min-w-0 truncate text-sm font-medium text-foreground">{selectedProduct.name}</p>
              <span className={cn("ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold", STATUS_COLORS[selectedProduct.status] ?? STATUS_COLORS.pending)}>
                {selectedProduct.status}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 p-4">
              {messages.length === 0 && (
                <p className="text-center text-xs text-muted-foreground">No messages yet. Start the conversation with BAO.</p>
              )}
              {messages.map((m) => (
                <div key={m.id} className={cn("flex", team.has(m.sender_id) ? "justify-end" : "justify-start")}>
                  <div className={cn(
                    "max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed sm:max-w-xs",
                    team.has(m.sender_id)
                      ? "bg-primary text-primary-foreground rounded-br-sm"
                      : "bg-muted text-foreground rounded-bl-sm"
                  )}>
                    {!team.has(m.sender_id) && <p className="mb-0.5 text-[10px] font-bold text-primary/70">BAO Admin</p>}
                    {m.message}
                  </div>
                </div>
              ))}
              <div ref={bottomRef} />
            </div>

            <form onSubmit={(e) => { void sendMessage(e) }} className="flex items-center gap-2 border-t border-border p-3">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Type a message to BAO..."
                aria-label="Message to BAO"
                className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-sm focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
              <Button type="submit" size="icon" disabled={sending || !input.trim()} className="shrink-0 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90">
                {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              </Button>
            </form>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            Select a product to view its conversation.
          </div>
        )}
      </div>
    </div>
  )
}
