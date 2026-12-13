"use client"

import { useEffect, useId, useRef, useSyncExternalStore, type ComponentProps } from "react"
import { createPortal } from "react-dom"
import { AlertTriangle, HelpCircle } from "lucide-react"
import { cn } from "@/lib/utils"
import type { Fn, With } from "@/lib/types"

/**
 * Centred "Are you sure?" pop-up for actions that are hard to undo (deleting, cancelling an order,
 * suspending an account…). Replaces the browser's own confirm(), which shows at the top of the page.
 *
 *   if (!(await confirmAction("Delete this banner?"))) return
 *   if (await confirmAction({ title: "Cancel order?", message: "The buyer is notified.", confirmLabel: "Cancel order" })) …
 *
 * <ConfirmHost /> is mounted once in the root layout. For a plain <form action={serverAction}>
 * (e.g. in a server component), use <ConfirmSubmit message="…">Delete</ConfirmSubmit> as the button.
 */

export type ConfirmOptions = {
  /** Short question, e.g. "Delete this product?" */
  title?: string
  /** What will happen */
  message?: string
  /** Label of the confirm button. Default: "Yes, continue" (or "Delete" for a danger prompt whose title starts with Delete) */
  confirmLabel?: string
  cancelLabel?: string
  /** "danger" colours the button red; "default" uses the brand colour. If left out, it's red only when the title starts with Delete, Remove, Cancel, Suspend… */
  tone?: "danger" | "default"
}

type Pending = ConfirmOptions & { id: number; resolve: Fn<[ok: boolean]> }

let current: Pending | null = null
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }

/** Split a one-line prompt into a title (first sentence) and message (the rest). */
function fromText(text: string): ConfirmOptions {
  const [first, ...rest] = text.split(/\n+/)
  const m = /^(.+?[?.!])\s+(.+)$/.exec(first)
  const title = m ? m[1] : first
  const message = [m?.[2], ...rest].filter(Boolean).join("\n")
  return { title, message: message || undefined }
}

export function confirmAction(input: string | ConfirmOptions): Promise<boolean> {
  const opts = typeof input === "string" ? fromText(input) : input
  // Without a browser (or if the host isn't mounted), fall back to the built-in prompt
  if (typeof window === "undefined") return Promise.resolve(false)
  if (listeners.size === 0) return Promise.resolve(window.confirm([opts.title, opts.message].filter(Boolean).join("\n\n")))
  current?.resolve(false)
  return new Promise((resolve) => {
    current = { ...opts, id: nextId++, resolve }
    emit()
  })
}

function settle(ok: boolean) {
  const p = current
  current = null
  emit()
  p?.resolve(ok)
}

function defaultLabel(o: ConfirmOptions) {
  const verb = /^(delete|remove|cancel|end|suspend|ban|reject|pull out|withdraw|discard|clear|mark)\b/i.exec(o.title ?? "")?.[1]
  if (!verb) return "Yes, continue"
  if (/^cancel$/i.test(verb)) return "Yes, cancel"
  if (/^mark$/i.test(verb)) return "Yes, continue"
  return verb[0].toUpperCase() + verb.slice(1).toLowerCase()
}

/** Red button only for prompts that lose something; "Mark as picked up?" and the like stay maroon. */
const DESTRUCTIVE = /^(permanently|delete|remove|cancel|end|suspend|ban|reject|decline|pull out|withdraw|discard|clear|replace|make .+ unavailable|unfollow)/i
const isDanger = (o: ConfirmOptions) => (o.tone ? o.tone === "danger" : DESTRUCTIVE.test(o.title ?? ""))

export function ConfirmHost() {
  const pending = useSyncExternalStore(subscribe, () => current, () => null)
  const titleId = useId()
  const descId = useId()
  const confirmBtn = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!pending) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); settle(false) }
    }
    document.addEventListener("keydown", onKey, true)
    const t = setTimeout(() => confirmBtn.current?.focus(), 20)
    return () => { document.removeEventListener("keydown", onKey, true); clearTimeout(t); if (opener?.isConnected) opener.focus() }
  }, [pending])

  if (!pending || typeof document === "undefined") return null
  const danger = isDanger(pending)
  const Icon = danger ? AlertTriangle : HelpCircle
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" role="presentation">
      <div className="absolute inset-0 bg-black/45 backdrop-blur-[3px] animate-in fade-in-0" onClick={() => settle(false)} aria-hidden />
      <div role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={pending.message ? descId : undefined}
        className="relative w-full max-w-sm rounded-2xl border border-border bg-card p-5 text-center shadow-2xl animate-in fade-in-0 zoom-in-95">
        <span className={cn("mx-auto flex size-12 items-center justify-center rounded-full", danger ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary")}>
          <Icon className="size-6" aria-hidden />
        </span>
        <h2 id={titleId} className="mt-3 font-serif text-lg font-semibold leading-snug">{pending.title ?? "Are you sure?"}</h2>
        {pending.message && <p id={descId} className="mt-1.5 whitespace-pre-line text-sm text-muted-foreground">{pending.message}</p>}
        {/* Stacked on phones: full-height, easy-to-tap buttons (flex-1 only side by side, or it squashes them) */}
        <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row">
          <button type="button" onClick={() => settle(false)}
            className="h-12 w-full shrink-0 rounded-xl border border-border bg-background text-base font-medium hover:bg-muted sm:h-10 sm:flex-1 sm:text-sm">
            {pending.cancelLabel ?? "No, go back"}
          </button>
          <button ref={confirmBtn} type="button" onClick={() => settle(true)}
            className={cn("h-12 w-full shrink-0 rounded-xl text-base font-semibold shadow-sm sm:h-10 sm:flex-1 sm:text-sm",
              danger ? "bg-destructive text-white hover:bg-destructive/90" : "bg-primary text-primary-foreground hover:bg-primary/90")}>
            {pending.confirmLabel ?? defaultLabel(pending)}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/**
 * A submit button that asks first. Works inside any <form>, including server-component forms with a
 * server action: the form is submitted (with this button's name/value) only after "yes".
 */
export function ConfirmSubmit({ message, confirm, onClick, ...props }: With<ComponentProps<"button">, {
  /** Simple prompt text */
  message?: string
  /** Or full options */
  confirm?: ConfirmOptions
}>) {
  const approved = useRef(false)
  return (
    <button type="submit" {...props} onClick={(e) => {
      onClick?.(e)
      if (e.defaultPrevented) return
      if (approved.current) { approved.current = false; return }
      e.preventDefault()
      const button = e.currentTarget
      // Missing required fields: show the browser's hint first instead of asking
      if (button.form && !button.form.checkValidity()) { button.form.reportValidity(); return }
      void confirmAction(confirm ?? message ?? "Are you sure?").then((ok) => {
        if (!ok || !button.isConnected) return
        approved.current = true
        button.click()
      })
    }} />
  )
}
