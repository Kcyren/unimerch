"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowLeft, CheckCircle2, Headset, Loader2, Mail, MessageCircle, RotateCcw, Send } from "lucide-react"
import { checkSendLimit } from "@/lib/send-limit"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { chatTime } from "@/lib/messages"
import { statusDef } from "@/lib/order-status"
import Link from "next/link"
import { confirmAction } from "@/components/ui/confirm"
import { getSupportNames, getSupportOrder, getSupportUser, type SupportOrder, type SupportUser } from "@/app/admin/support/actions"
import { peso } from "@/lib/order-status"
import { firstFilled } from "@/lib/first-filled"
import type { Fn, Nullable } from "@/lib/types"

export const SUPPORT_EMAIL = "support@unimerch.sorsu.edu.ph"
export const SUPPORT_TOPICS = [
  "Order problem", "Payment / receipt", "Pre-order or pick-up", "Account or verification",
  "Problem with a seller", "Report a bug", "Other",
]

type ThreadRow = { id: string; user_id: string; topic: string; status: "open" | "resolved"; last_message: string | null; last_message_at: string; user_name?: string; order_id?: string | null }
type OrderOption = { id: string; created_at: string; status: string; total: number; first_item: string | null; items: number }

const orderNo = (id: string) => `#${id.slice(0, 8)}`
function orderLabel(o: OrderOption) {
  const when = new Date(o.created_at).toLocaleDateString("en-PH", { month: "short", day: "numeric" })
  const what = o.first_item ? `${o.first_item}${o.items > 1 ? ` +${o.items - 1} more` : ""}` : "Order"
  return `${orderNo(o.id)} · ${when} · ${what} · ${statusDef(o.status).label}`
}

/** The buyer's recent orders, for "Which order?" */
async function myOrders(): Promise<OrderOption[]> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []
  const { data } = await supabase.from("orders").select("id, created_at, status, total, order_items(product_name)")
    .eq("buyer_id", user.id).order("created_at", { ascending: false }).limit(30)
  return ((data ?? []) as { id: string; created_at: string; status: string; total: number; order_items: { product_name: string }[] | null }[])
    .map((o) => ({ id: o.id, created_at: o.created_at, status: o.status, total: Number(o.total), first_item: o.order_items?.[0]?.product_name ?? null, items: o.order_items?.length ?? 0 }))
}
type Msg = { id: string; thread_id: string; sender_id: string; from_admin: boolean; content: string; created_at: string; pending?: boolean }

/** A thread nobody has written in yet (older versions saved one as soon as a topic was picked) */
const isEmpty = (t: ThreadRow) => !t.last_message

function sortThreads(threads: ThreadRow[], activeId: string | null) {
  const current = threads.find((t) => t.status === "open") ?? null // the ongoing chat (may be an old empty one; it's reused)
  const solved = threads.filter((t) => t.status === "resolved" && !isEmpty(t))
  const viewing = activeId && activeId !== current?.id ? threads.find((t) => t.id === activeId) ?? null : null
  return { current, solved, viewing }
}

/**
 * Chat Support: users talk to the Verification Admin inside the system.
 *
 * Users have ONE ongoing chat: coming back opens the same conversation. A chat is only saved when the
 * first message is sent (never just by picking a topic). Once the problem is solved it's marked
 * "Solved" and moves to the history; the next message starts a fresh chat.
 *
 * `asAdmin` shows every user's chats (open first, then solved).
 */
export function SupportChat({ asAdmin = false, initialId = null, initialOrder = null }: { asAdmin?: boolean; initialId?: string | null; initialOrder?: string | null }) {
  const [threads, setThreads] = useState<ThreadRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(initialId)

  const load = useCallback(async () => {
    const supabase = createClient()
    const { data, error: err } = await supabase.from("support_threads").select("*").order("last_message_at", { ascending: false }).limit(100)
    if (err) { setError(/support_|schema cache|does not exist/i.test(err.message) ? "Chat Support isn't set up yet. Run scripts/35_support_chat.sql in Supabase." : err.message); setLoading(false); return }
    const rows = data as ThreadRow[]
    if (asAdmin && rows.length) {
      // Read on the server: other people's profiles are private to the admin's browser session
      const res = await getSupportNames(rows.map((r) => r.user_id))
      const names = res.ok ? res.data : {}
      for (const r of rows) r.user_name = names[r.user_id] ?? "User"
    }
    setError(null)
    setThreads(rows)
    setLoading(false)
  }, [asAdmin])

  useEffect(() => {
    void Promise.resolve().then(load)
    const supabase = createClient()
    const channel = supabase.channel(`support-threads-${asAdmin ? "admin" : "me"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "support_threads" }, () => { void load() })
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [load, asAdmin])

  const errorBox = error && <p className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>

  // ---------- Admin: list of requests, open first ----------
  if (asAdmin) {
    const active = threads.find((t) => t.id === activeId) ?? null
    if (active) return <ThreadView key={active.id} thread={active} asAdmin onBack={() => { setActiveId(null); void load() }} onChanged={() => { void load() }} />
    const real = threads.filter((t) => !isEmpty(t))
    const open = real.filter((t) => t.status === "open")
    const solved = real.filter((t) => t.status === "resolved")
    return (
      <div className="space-y-4">
        {errorBox}
        <ThreadList title={`Open requests${open.length ? ` · ${open.length}` : ""}`} empty={loading ? "Loading…" : "No open requests. You're all caught up."} rows={open} asAdmin onOpen={setActiveId} />
        {solved.length > 0 && <ThreadList title="Solved" rows={solved} asAdmin onOpen={setActiveId} limit={10} />}
      </div>
    )
  }

  // ---------- User: one ongoing chat + solved history ----------
  const { current, solved, viewing } = sortThreads(threads, activeId)

  if (viewing) {
    return <ThreadView key={viewing.id} thread={viewing} asAdmin={false} onBack={() => setActiveId(null)} onChanged={() => { void load() }} />
  }

  return (
    <div className="space-y-4">
      {errorBox}
      {loading ? (
        <div className="flex h-60 items-center justify-center rounded-2xl border border-border bg-card"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
      ) : current ? (
        <ThreadView key={current.id} thread={current} asAdmin={false} onChanged={() => { void load() }}
          initialInput={initialOrder && current.order_id !== initialOrder ? `About order ${orderNo(initialOrder)}: ` : ""} />
      ) : (
        <NewChat initialOrder={initialOrder} onCreated={(t) => { setThreads((p) => [t, ...p.filter((x) => x.id !== t.id)]); setActiveId(null); void load() }} />
      )}

      <div className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10"><Mail className="size-4 text-primary" /></span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold">Prefer email?</span>
          <span className="block text-xs text-muted-foreground">Write to {SUPPORT_EMAIL}.</span>
          <span className="mt-2 flex flex-wrap gap-2">
            <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("UniMerch support")}`}
              className="rounded-full border border-border bg-background px-3 py-1 text-xs font-medium hover:border-primary/40 hover:bg-primary/5">Open mail app</a>
            <a href={`https://mail.google.com/mail/?view=cm&fs=1&to=${SUPPORT_EMAIL}&su=${encodeURIComponent("UniMerch support")}`} target="_blank" rel="noopener noreferrer"
              className="rounded-full border border-border bg-background px-3 py-1 text-xs font-medium hover:border-primary/40 hover:bg-primary/5">Open Gmail</a>
          </span>
        </span>
      </div>

      {solved.length > 0 && <ThreadList title="Solved chats" rows={solved} asAdmin={false} onOpen={setActiveId} limit={5} />}
    </div>
  )
}

function ThreadList({ title, rows: allRows, empty, asAdmin, onOpen, limit }: { title: string; rows: ThreadRow[]; empty?: string; asAdmin: boolean; onOpen: Fn<[id: string]>; limit?: number }) {
  // Long histories show the latest few first, so the page doesn't grow without end
  const [all, setAll] = useState(false)
  const rows = limit != null && !all ? allRows.slice(0, limit) : allRows
  return (
    <div className="rounded-2xl border border-border bg-card">
      <p className="border-b border-border px-4 py-2.5 text-sm font-semibold">{title}</p>
      {rows.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">{empty}</p> : (
        <ul className="divide-y divide-border">
          {rows.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => onOpen(t.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50">
                <MessageCircle className="size-5 shrink-0 text-primary/70" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{asAdmin ? `${t.user_name ?? "User"} · ` : ""}{t.topic}</span>
                  <span className="block truncate text-xs text-muted-foreground">{t.last_message}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-[10px] text-muted-foreground">{chatTime(t.last_message_at)}</span>
                  <span className={cn("rounded-full px-1.5 py-px text-[10px] font-semibold", t.status === "resolved" ? "bg-muted text-muted-foreground" : "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300")}>{t.status === "resolved" ? "Solved" : "Open"}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {limit != null && allRows.length > limit && (
        <button type="button" onClick={() => setAll((a) => !a)} aria-expanded={all}
          className="w-full border-t border-border py-2.5 text-xs font-semibold text-primary hover:bg-muted/50">
          {all ? "Show fewer" : `Show all ${allRows.length}`}
        </button>
      )}
    </div>
  )
}

/** Starting a chat: pick a topic (optional) and write. Nothing is saved until the first message is sent. */
function NewChat({ onCreated, initialOrder = null }: { onCreated: Fn<[t: ThreadRow]>; initialOrder?: string | null }) {
  const [topic, setTopic] = useState<string | null>(initialOrder ? "Order problem" : null)
  const [orders, setOrders] = useState<OrderOption[]>([])
  const [orderId, setOrderId] = useState<string>(initialOrder ?? "")
  useEffect(() => { let off = false; void myOrders().then((o) => { if (!off) setOrders(o) }); return () => { off = true } }, [])
  const [input, setInput] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // If the chat was saved but the first message failed, retry into the same chat
  const created = useRef<ThreadRow | null>(null)

  async function send(e: React.FormEvent) {
    e.preventDefault()
    const text = input.trim()
    if (!text || busy) return
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError("Your session expired. Sign in again."); return }
    const wait = checkSendLimit(`support-${user.id}`)
    if (wait) { setError(wait); return }
    setBusy(true)
    setError(null)
    let thread = created.current
    if (!thread) {
      const row = { user_id: user.id, topic: topic ?? "Other", ...(orderId ? { order_id: orderId } : {}) }
      let res = await supabase.from("support_threads").insert(row).select("*").single()
      // Before scripts/62 there's no order column: the order number goes in the message instead
      if (res.error && orderId && /order_id/.test(res.error.message)) res = await supabase.from("support_threads").insert({ user_id: user.id, topic: topic ?? "Other" }).select("*").single()
      if (res.error) { setError(res.error.message); setBusy(false); return }
      thread = created.current = res.data as ThreadRow
    }
    const content = orderId && !thread.order_id ? `About order ${orderNo(orderId)}: ${text}` : text
    const { error: err } = await supabase.from("support_messages").insert({ thread_id: thread.id, sender_id: user.id, from_admin: false, content })
    if (err) { setError(err.message); setBusy(false); return }
    onCreated({ ...thread, last_message: text.slice(0, 120), last_message_at: new Date().toISOString(), status: "open" })
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-center gap-3 border-b border-border px-4 py-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10"><Headset className="size-5 text-primary" /></span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">Chat with the admin</p>
          <p className="text-xs text-muted-foreground">Best for order, payment and account problems. Replies show up right here.</p>
        </div>
      </div>
      <div className="px-4 py-4">
        <p className="text-xs font-medium text-muted-foreground">What is it about? <span className="font-normal">(optional)</span></p>
        <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Topic">
          {SUPPORT_TOPICS.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={topic === t} onClick={() => setTopic(topic === t ? null : t)}
              className={cn("rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                topic === t ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:border-primary/40 hover:bg-primary/5")}>{t}</button>
          ))}
        </div>
        {orders.length > 0 && (
          <div className="mt-4">
            <label htmlFor="support-order" className="text-xs font-medium text-muted-foreground">Which order? <span className="font-normal">(optional)</span></label>
            <select id="support-order" value={orderId} onChange={(e) => setOrderId(e.target.value)}
              className="mt-1.5 h-10 w-full min-w-0 truncate rounded-xl border border-input bg-background px-3 text-sm focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20">
              <option value="">Not about an order</option>
              {orders.map((o) => <option key={o.id} value={o.id}>{orderLabel(o)}</option>)}
            </select>
          </div>
        )}
      </div>
      {error && <p className="border-t border-border bg-destructive/5 px-4 py-2 text-xs text-destructive" role="alert">{error}</p>}
      <form onSubmit={(e) => { void send(e) }} className="flex items-end gap-2 border-t border-border bg-card p-2">
        <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={2} maxLength={2000}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }}
          placeholder="Describe your problem… Include order numbers if you have them." aria-label="Your message"
          className="min-h-10 min-w-0 flex-1 resize-none rounded-xl border border-input bg-background px-3 py-2 text-sm focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20" />
        <button type="submit" disabled={!input.trim() || busy} aria-label="Send" className="inline-flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
        </button>
      </form>
    </div>
  )
}

function UserPanel({ who, thread, order }: { who: Nullable<SupportUser>; thread: ThreadRow; order: Nullable<SupportOrder> }) {
  return (
    <aside className="h-fit rounded-2xl border border-border bg-card p-4 text-sm shadow-sm">
      {!who ? (
        <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading user…</div>
      ) : (
        <>
          <div className="flex items-center gap-3">
            {who.avatarUrl
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={who.avatarUrl} alt="" className="size-12 shrink-0 rounded-full object-cover" />
              : <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">{who.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}</span>}
            <div className="min-w-0">
              <p className="truncate font-semibold">{who.name}</p>
              <p className="truncate text-xs text-muted-foreground">{who.email ?? "Email unavailable"}</p>
            </div>
          </div>
          {who.profileMissing && (
            <p className="mt-3 rounded-lg bg-amber-50 p-2 text-[11px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">This login has no profile yet, so course, campus and contact are empty. It fills in once the user completes their profile.</p>
          )}
          {who.lookupError && <p role="alert" className="mt-2 rounded-lg bg-destructive/10 p-2 text-[11px] text-destructive">{who.lookupError}</p>}
          <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
            <span className={cn("rounded-full px-2 py-0.5 font-semibold", who.verified ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
              {who.verified ? "Verified" : who.verification === "unverified" ? "Guest" : who.verification.replace(/_/g, " ")}
            </span>
            {who.accountStatus && who.accountStatus !== "active" && <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-semibold capitalize text-destructive">{who.accountStatus}</span>}
          </div>
          <dl className="mt-3 space-y-1.5 text-xs">
            {[["Affiliation", who.affiliation], ["Course", who.course], ["Campus", who.campus], ["Contact", who.contact],
              ["Joined", who.joinedAt ? new Date(who.joinedAt).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" }) : null],
              ["Topic", thread.topic]].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 truncate text-right font-medium">{firstFilled(v, "—")}</dd></div>
            ))}
          </dl>
          {order && (
            <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs">
              <p className="font-semibold text-foreground">About order {orderNo(order.id)}</p>
              <p className="mt-0.5 text-muted-foreground">{order.store ?? "Store"} · {statusDef(order.status).label} · {peso(order.total)}</p>
              <p className="text-muted-foreground">{new Date(order.createdAt).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>
              {order.items.length > 0 && <ul className="mt-1.5 space-y-0.5">{order.items.slice(0, 5).map((i, n) => <li key={n} className="truncate">{i}</li>)}</ul>}
            </div>
          )}
          <Link href={`/admin/users/${who.id}`} className="mt-4 block rounded-lg border border-border py-1.5 text-center text-xs font-semibold text-primary hover:bg-muted">View full account →</Link>
        </>
      )}
    </aside>
  )
}

function ThreadHeader({ onBack, asAdmin, who, thread, status, setResolved, messages }: { onBack: (() => void) | undefined; asAdmin: boolean; who: Nullable<SupportUser>; thread: ThreadRow; status: "open" | "resolved"; setResolved: Fn<[resolved: boolean], Promise<void>>; messages: Msg[] }) {
  return (
    <div className="flex items-center gap-3 border-b border-border px-3 py-2.5">
      {onBack
        ? <button type="button" onClick={onBack} aria-label="Back" className="rounded-lg p-1.5 hover:bg-muted"><ArrowLeft className="size-4" /></button>
        : <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10"><Headset className="size-4 text-primary" /></span>}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{asAdmin ? `${who?.name ?? thread.user_name ?? "User"} · ` : "Support · "}{thread.topic}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
          <span>{status === "resolved" ? "Solved" : asAdmin ? "Open request" : "An admin will reply here"}</span>
          {thread.order_id && (asAdmin
            ? <span className="rounded-full bg-primary/10 px-1.5 font-semibold text-primary">Order {orderNo(thread.order_id)}</span>
            : <Link href={`/marketplace/orders/${thread.order_id}`} className="rounded-full bg-primary/10 px-1.5 font-semibold text-primary hover:underline">Order {orderNo(thread.order_id)}</Link>)}
        </p>
      </div>
      {status === "resolved" ? (
        asAdmin && (
          <button type="button" onClick={() => { void setResolved(false) }}
            className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted">
            <RotateCcw className="size-3.5" />Reopen
          </button>
        )
      ) : messages.length > 0 && (
        <button type="button" onClick={() => { void setResolved(true) }}
          className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted">
          <CheckCircle2 className="size-3.5" />Mark as solved
        </button>
      )}
    </div>
  )
}

function ThreadView({ thread, asAdmin, onBack, onChanged, initialInput = "" }: { thread: ThreadRow; asAdmin: boolean; onBack?: () => void; onChanged: () => void; initialInput?: string }) {
  const [messages, setMessages] = useState<Msg[]>([])
  const [loading, setLoading] = useState(true)
  const [input, setInput] = useState(initialInput)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState(thread.status)
  // Follow changes made elsewhere (e.g. the admin marks it solved while the user has it open)
  const [seenStatus, setSeenStatus] = useState(thread.status)
  if (seenStatus !== thread.status) { setSeenStatus(thread.status); setStatus(thread.status) }
  const listRef = useRef<HTMLDivElement>(null)
  // Admin: who is asking for help
  const [who, setWho] = useState<Nullable<SupportUser>>(null)
  useEffect(() => {
    if (!asAdmin) return
    let cancelled = false
    void getSupportUser(thread.user_id).then((res) => { if (!cancelled && res.ok) setWho(res.data) })
    return () => { cancelled = true }
  }, [asAdmin, thread.user_id])
  // Admin: the order this chat is about
  const [order, setOrder] = useState<Nullable<SupportOrder>>(null)
  useEffect(() => {
    if (!asAdmin || !thread.order_id) return
    let cancelled = false
    void getSupportOrder(thread.order_id).then((res) => { if (!cancelled && res.ok) setOrder(res.data) })
    return () => { cancelled = true }
  }, [asAdmin, thread.order_id])

  useEffect(() => {
    const supabase = createClient()
    let cancelled = false
    supabase.from("support_messages").select("*").eq("thread_id", thread.id).order("created_at").limit(500).then(({ data, error: err }) => {
      if (cancelled) return
      if (err) setError(err.message)
      // Merge so a message sent while this loads is never dropped
      setMessages((prev) => {
        const rows = (data ?? []) as Msg[]
        const ids = new Set(rows.map((r) => r.id))
        return [...rows, ...prev.filter((m) => !ids.has(m.id))]
      })
      setLoading(false)
    })
    const channel = supabase.channel(`support-${thread.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "support_messages", filter: `thread_id=eq.${thread.id}` }, (payload) => {
        const m = payload.new as Msg
        setMessages((prev) => prev.some((p) => p.id === m.id) ? prev : [...prev.filter((p) => !(p.pending && p.content === m.content && p.from_admin === m.from_admin)), m])
        setStatus("open")
      })
      .subscribe()
    return () => { cancelled = true; void supabase.removeChannel(channel) }
  }, [thread.id])

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }) }, [messages.length])

  // A solved chat is history for the user: they start a new one instead of writing here
  const closedForUser = !asAdmin && status === "resolved"

  async function send(e: React.FormEvent) {
    e.preventDefault()
    const text = input.trim()
    if (!text || closedForUser) return
    setInput("")
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError("Your session expired. Sign in again."); setInput(text); return }
    if (!asAdmin) {
      const wait = checkSendLimit(`support-${user.id}`)
      if (wait) { setError(wait); setInput(text); return }
    }
    const tempId = crypto.randomUUID()
    setMessages((p) => [...p, { id: tempId, thread_id: thread.id, sender_id: user.id, from_admin: asAdmin, content: text, created_at: new Date().toISOString(), pending: true }])
    const { error: err } = await supabase.from("support_messages")
      .insert({ id: tempId, thread_id: thread.id, sender_id: user.id, from_admin: asAdmin, content: text })
    if (err) {
      setMessages((p) => p.filter((m) => m.id !== tempId))
      setInput(text)
      setError(err.message)
      return
    }
    setError(null)
    setStatus("open")
    setMessages((p) => p.map((m) => (m.id === tempId ? { ...m, pending: false } : m)))
    onChanged()
  }

  async function setResolved(resolved: boolean) {
    if (resolved && !(await confirmAction({
      title: "Mark this chat as solved?",
      message: asAdmin ? "The chat moves to Solved. If the user writes again, it reopens." : "The chat moves to Solved chats. If you need help again later, just send a new message.",
      confirmLabel: "Mark as solved", tone: "default",
    }))) return
    const { error: err } = await createClient().from("support_threads").update({ status: resolved ? "resolved" : "open" }).eq("id", thread.id)
    if (err) { setError(err.message); return }
    setStatus(resolved ? "resolved" : "open")
    onChanged()
  }

  const chat = (
    <div className="flex h-[min(36rem,calc(100dvh-14rem))] min-h-96 min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <ThreadHeader onBack={onBack} asAdmin={asAdmin} who={who} thread={thread} status={status} setResolved={setResolved} messages={messages} />
      <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-4" aria-live="polite">
        {loading ? <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" /> : messages.length === 0 && (
          <p className="py-8 text-center text-sm text-muted-foreground">{asAdmin ? "No messages yet." : `Tell us what's wrong with “${thread.topic}”. Include order numbers if you have them.`}</p>
        )}
        {messages.map((m) => {
          const mine = m.from_admin === asAdmin
          return (
            <div key={m.id} className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
              <div className={cn("max-w-[80%] whitespace-pre-line wrap-break-word rounded-2xl px-3.5 py-2 text-sm",
                mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-muted text-foreground", m.pending && "opacity-70")}>{m.content}</div>
              <span className="mt-0.5 text-[10px] text-muted-foreground">{m.pending ? "Sending…" : chatTime(m.created_at)}</span>
            </div>
          )
        })}
        {status === "resolved" && messages.length > 0 && (
          <p className="mx-auto mt-3 flex w-fit items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
            <CheckCircle2 className="size-3.5" />Marked as solved
          </p>
        )}
      </div>
      {error && <p className="border-t border-border bg-destructive/5 px-4 py-2 text-xs text-destructive" role="alert">{error}</p>}
      {closedForUser ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
          <span>This chat is closed. Need more help?</span>
          {onBack
            ? <button type="button" onClick={onBack} className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground hover:bg-primary/90">Back to support</button>
            : <button type="button" onClick={onChanged} className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground hover:bg-primary/90">Start a new chat</button>}
        </div>
      ) : (
        <form onSubmit={(e) => { void send(e) }} className="flex items-end gap-2 border-t border-border bg-card p-2">
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={asAdmin ? "Reply to the user…" : "Write a message…"} maxLength={2000} aria-label="Message"
            className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-sm focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20" />
          <button type="submit" disabled={!input.trim()} aria-label="Send" className="inline-flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50"><Send className="size-4" /></button>
        </form>
      )}
    </div>
  )

  if (!asAdmin) return chat
  // Admin: who is asking on the left, the conversation on the right
  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <UserPanel who={who} thread={thread} order={order} />
      {chat}
    </div>
  )
}
