"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { BadgeCheck, ShieldCheck, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toaster"
import type { VerificationState } from "@/components/verify/verification-nav"

const REMIND_AFTER_MS = 24 * 60 * 60 * 1000
const remindKey = (userId: string) => `unimerch-verify-remind-${userId}`
const lastStateKey = (userId: string) => `unimerch-verify-state-${userId}`

/** Pages where someone is paying or has just ordered: never interrupt them there */
const BUYING = /^\/marketplace\/(cart|checkout|order-success)(\/|$)/

const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* storage is blocked (private window): carry on without it */ } }

/**
 * For buyers who haven't applied for verification: a non-blocking side card inviting them to verify
 * ("Verify now" / "Remind me tomorrow"). There is no "don't remind me again" — guests are asked again after a day.
 * When someone's verification is approved, a one-time
 * toast tells them restricted items are unlocked.
 */
export function VerificationPrompt({ userId, state }: { userId: string; state: VerificationState }) {
  const router = useRouter()
  const pathname = usePathname()
  const buying = BUYING.test(pathname ?? "")
  const [open, setOpen] = useState(false)
  const applyRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    // Toast only when this browser saw them unverified before (not for people verified long ago)
    const last = read(lastStateKey(userId))
    write(lastStateKey(userId), state)
    if (state === "verified") {
      if (last && last !== "verified") toast({ title: "You're verified!", description: "Restricted items for your role are now unlocked." })
      return
    }
    if (state !== "none" || buying) return
    const until = Number(read(remindKey(userId)) ?? 0)
    if (Date.now() < until) return
    // A moment after the page appears, so it doesn't feel like it's blocking the page
    const t = setTimeout(() => setOpen(true), 900)
    return () => clearTimeout(t)
  }, [state, userId, buying])

  useEffect(() => {
    if (!open) return
    applyRef.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") remindLater() }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- remindLater only uses stable values
  }, [open])

  function remindLater() {
    write(remindKey(userId), String(Date.now() + REMIND_AFTER_MS))
    setOpen(false)
    toast({ variant: "info", title: "We'll remind you tomorrow", description: "You can apply anytime in Settings → Verification." })
  }

  function applyNow() {
    // Asked again later if they leave the form without applying
    write(remindKey(userId), String(Date.now() + REMIND_AFTER_MS))
    setOpen(false)
    router.push("/verify")
  }

  if (!open || buying) return null
  return (
    <aside role="dialog" aria-labelledby="verify-prompt-title" aria-describedby="verify-prompt-desc"
      className="fixed bottom-20 right-3 z-70 w-[calc(100%-1.5rem)] max-w-sm rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-2xl animate-in fade-in slide-in-from-right-6 sm:right-5 lg:bottom-5">
      <button type="button" onClick={remindLater} aria-label="Close — remind me tomorrow"
        className="absolute right-2.5 top-2.5 flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
      <div className="flex items-start gap-3 pr-6">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gold/15">
          <ShieldCheck className="size-5 text-primary dark:text-gold" />
        </div>
        <div>
          <h2 id="verify-prompt-title" className="font-serif text-base font-semibold">Want to verify your account?</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">You&apos;re currently browsing as a <strong className="text-foreground">guest</strong>.</p>
        </div>
      </div>
      <div id="verify-prompt-desc" className="mt-3 space-y-2 text-xs text-muted-foreground">
        <p>
          You&apos;re currently a guest. You can buy unrestricted items; verify your university affiliation to access eligible restricted items. Submit your details and School ID
          (and COR for students) — <strong className="text-foreground">now or later</strong>.
        </p>
        <p>
          Not ready? Verify later anytime from <strong className="text-foreground">Settings → Verification</strong> or
          {" "}<Link href="/verify" className="font-medium text-primary hover:underline">unimerch/verify</Link>.
          You may also be asked to send an ID when an item or a pre-order needs one.
        </p>
      </div>
      <ul className="mt-3 space-y-1 text-xs">
        {["Buy restricted, role-based items", "Show a Verified badge to sellers", "Reviewed by the Verification Admin"].map((t) => (
          <li key={t} className="flex items-center gap-2"><BadgeCheck className="size-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />{t}</li>
        ))}
      </ul>
      <div className="mt-4 flex gap-2">
        <Button type="button" variant="outline" size="sm" className="flex-1" onClick={remindLater}>Remind me tomorrow</Button>
        <Button ref={applyRef} type="button" size="sm" className="flex-1" onClick={applyNow}>Verify now</Button>
      </div>
    </aside>
  )
}
