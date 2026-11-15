"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowLeft, CheckCircle2, Headset, Loader2, Mail, MessageCircle, Send } from "lucide-react"
import { checkSendLimit } from "@/lib/send-limit"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { chatTime } from "@/lib/messages"
import Link from "next/link"
import { getSupportNames, getSupportUser, type SupportUser } from "@/app/admin/support/actions"

export const SUPPORT_EMAIL = "support@unimerch.sorsu.edu.ph"
export const SUPPORT_TOPICS = [
  "Order problem", "Payment / receipt", "Pre-order or pick-up", "Account or verification",
  "Problem with a seller", "Report a bug", "Other",
]

type ThreadRow = { id: string; user_id: string; topic: string; status: "open" | "resolved"; last_message: string | null; last_message_at: string; user_name?: string }
type Msg = { id: string; thread_id: string; sender_id: string; from_admin: boolean; content: string; created_at: string; pending?: boolean }

/** Chat Support: users talk to the Verification Admin inside the system. `asAdmin` shows every user's threads. */
export function SupportChat({ asAdmin = false, initialId = null }: { asAdmin?: boolean; initialId?: string | null }) {
  const [threads, setThreads] = useState<ThreadRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(initialId)
  const [mode, setMode] = useState<"home" | "topics">("home")

  const load = useCallback(async () => {
    const supabase = createClient()
    const { data, error: err } = await supabase.from("support_threads").select("*").order("last_message_at", { ascending: false }).limit(100)
    if (err) { setError(/support_|schema cache|does not exist/i.test(err.message) ? "Chat Support isn't set up yet. Run scripts/35_support_chat.sql in Supabase." : err.message); setLoading(false); return }
    const rows = (data ?? []) as ThreadRow[]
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
      .on("postgres_changes", { event: "*", schema: "public", table: "support_threads" }, () => load())
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [load, asAdmin])

  async function startThread(topic: string) {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setError("Your session expired. Sign in again."); return }
    const { data, error: err } = await supabase.from("support_threads").insert({ user_id: user.id, topic }).select("*").single()
    if (err) { setError(err.message); return }
    setThreads((p) => [data as ThreadRow, ...p])
    setMode("home")
    setActiveId(data.id)
  }

  const active = threads.find((t) => t.id === activeId) ?? null

  if (active) {
    return <ThreadView key={active.id} thread={active} asAdmin={asAdmin} onBack={() => { setActiveId(null); load() }} onChanged={load} />
  }

  return (
    <div className="space-y-4">
      {error && <p className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}

      {!asAdmin && mode === "home" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <button type="button" onClick={() => setMode("topics")}
            className="flex items-start gap-3 rounded-2xl border border-primary/15 bg-card p-4 text-left shadow-sm transition hover:border-primary/35 hover:shadow-md">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10"><Headset className="size-5 text-primary" /></span>
            <span><span className="block text-sm font-semibold">Chat Support</span>
              <span className="text-xs text-muted-foreground">Chat with the admin here in UniMerch. Best for order, payment and account problems.</span></span>
          </button>
          <div className="flex items-start gap-3 rounded-2xl border border-primary/15 bg-card p-4 shadow-sm">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gold/15"><Mail className="size-5 text-amber-700 dark:text-gold" /></span>
            <span>
              <span className="block text-sm font-semibold">Email / Gmail</span>
              <span className="block text-xs text-muted-foreground">Prefer email? Write to {SUPPORT_EMAIL}.</span>
              <span className="mt-2 flex flex-wrap gap-2">
                <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("UniMerch support")}`}
                  className="rounded-full border border-border bg-background px-3 py-1 text-xs font-medium hover:border-primary/40 hover:bg-primary/5">Open mail app</a>
                <a href={`https://mail.google.com/mail/?view=cm&fs=1&to=${SUPPORT_EMAIL}&su=${encodeURIComponent("UniMerch support")}`} target="_blank" rel="noopener noreferrer"
                  className="rounded-full border border-border bg-background px-3 py-1 text-xs font-medium hover:border-primary/40 hover:bg-primary/5">Open Gmail</a>
              </span>
            </span>
          </div>
        </div>
      )}

      {!asAdmin && mode === "topics" && (
        <div className="rounded-2xl border border-border bg-card p-4">
          <button type="button" onClick={() => setMode("home")} className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" />Back</button>
          <p className="text-sm font-semibold">What do you need help with?</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {SUPPORT_TOPICS.map((t) => (
              <button key={t} type="button" onClick={() => startThread(t)}
                className="rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium hover:border-primary/40 hover:bg-primary/5">{t}</button>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card">
        <p className="border-b border-border px-4 py-2.5 text-sm font-semibold">{asAdmin ? "Support requests" : "Your support chats"}</p>
        {loading ? <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>
          : threads.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">{asAdmin ? "No support requests yet." : "No support chats yet."}</p>
          : (
            <ul className="divide-y divide-border">
              {threads.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => setActiveId(t.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50">
                    <MessageCircle className="size-5 shrink-0 text-primary/70" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{asAdmin ? `${t.user_name ?? "User"} · ` : ""}{t.topic}</span>
                      <span className="block truncate text-xs text-muted-foreground">{t.last_message ?? "No messages yet"}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[10px] text-muted-foreground">{chatTime(t.last_message_at)}</span>
                      <span className={cn("rounded-full px-1.5 py-px text-[10px] font-semibold", t.status === "resolved" ? "bg-muted text-muted-foreground" : "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300")}>{t.status === "resolved" ? "Resolved" : "Open"}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  )
}

function ThreadView({ thread, asAdmin, onBack, onChanged }: { thread: ThreadRow; asAdmin: boolean; onBack: () => void; onChanged: () => void }) {
  const [messages, setMessages] = useState<Msg[]>([])
  const [loading, setLoading] = useState(true)
  const [input, setInput] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState(thread.status)
  const listRef = useRef<HTMLDivElement>(null)
  // Admin: who is asking for help
  const [who, setWho] = useState<SupportUser | null>(null)
  useEffect(() => {
    if (!asAdmin) return
    let cancelled = false
    getSupportUser(thread.user_id).then((res) => { if (!cancelled && res.ok) setWho(res.data) })
    return () => { cancelled = true }
  }, [asAdmin, thread.user_id])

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
    return () => { cancelled = true; supabase.removeChannel(channel) }
  }, [thread.id])

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }) }, [messages.length])

  async function send(e: React.FormEvent) {
    e.preventDefault()
    const text = input.trim()
    if (!text) return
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
    const { error: err } = await createClient().from("support_threads").update({ status: resolved ? "resolved" : "open" }).eq("id", thread.id)
    if (err) { setError(err.message); return }
    setStatus(resolved ? "resolved" : "open")
    onChanged()
  }

  const chat = (
    <div className="flex h-[min(36rem,calc(100dvh-14rem))] min-h-96 min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-center gap-3 border-b border-border px-3 py-2.5">
        <button type="button" onClick={onBack} aria-label="Back" className="rounded-lg p-1.5 hover:bg-muted"><ArrowLeft className="size-4" /></button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{asAdmin ? `${who?.name ?? thread.user_name ?? "User"} · ` : "Support · "}{thread.topic}</p>
          <p className="text-[11px] text-muted-foreground">{status === "resolved" ? "Resolved" : asAdmin ? "Open request" : "An admin will reply here"}</p>
        </div>
        <button type="button" onClick={() => setResolved(status !== "resolved")}
          className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted">
          <CheckCircle2 className="size-3.5" />{status === "resolved" ? "Reopen" : "Mark resolved"}
        </button>
      </div>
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
      </div>
      {error && <p className="border-t border-border bg-destructive/5 px-4 py-2 text-xs text-destructive" role="alert">{error}</p>}
      <form onSubmit={send} className="flex items-end gap-2 border-t border-border bg-card p-2">
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={asAdmin ? "Reply to the user…" : "Describe your problem…"} maxLength={2000}
          className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-sm focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/20" />
        <button type="submit" disabled={!input.trim()} aria-label="Send" className="inline-flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50"><Send className="size-4" /></button>
      </form>
    </div>
  )

  if (!asAdmin) return chat
  // Admin: who is asking on the left, the conversation on the right
  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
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
                <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 truncate text-right font-medium">{v || "—"}</dd></div>
              ))}
            </dl>
            <Link href={`/admin/users/${who.id}`} className="mt-4 block rounded-lg border border-border py-1.5 text-center text-xs font-semibold text-primary hover:bg-muted">View full account →</Link>
          </>
        )}
      </aside>
      {chat}
    </div>
  )
}
