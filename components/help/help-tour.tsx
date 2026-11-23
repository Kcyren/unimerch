"use client"

import { useEffect, useState } from "react"
import { ChevronLeft, ChevronRight, HelpCircle, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export type TourRole = "buyer" | "seller" | "cashier" | "supply_office" | "bao" | "verification"
type Tip = { title: string; text: string }

const STORE: Tip[] = [
  { title: "Start with To do today", text: "The Dashboard shows what's waiting: orders to prepare, today's pick-ups, refund requests and reviews to reply to. Tap a box to go there." },
  { title: "One main button per order", text: "On Orders, the big button on the right is the next step (for example Picked Up · Complete). Refund and Cancel are the small buttons beside it." },
  { title: "Pick-ups at the counter", text: "Open Pick-ups to scan the buyer's QR, check their I.D. and hand over. Download the list to work offline when the signal is weak." },
  { title: "Products, Refunds and Reviews", text: "Products has tabs (Live, Pending review, Draft…). Refunds keeps every request and refund. Reviews shows each product's rating; reply to buyers there." },
  { title: "GCash payments in one go", text: "On Orders, tap Import GCash history and upload the PDF GCash e-mails you. Payments that match exactly are marked paid; the rest are listed with the reason. Add your GCash accounts (with the registered name) in Storefront → Edit → Payments." },
]
const TIPS: Record<TourRole, Tip[]> = {
  buyer: [
    { title: "Welcome to UniMerch", text: "Buy campus merch and uniforms from SorSU stores. Every order is picked up on campus, so there's no shipping." },
    { title: "Paying by GCash", text: "Send the exact amount shown, to the number shown, then upload the GCash receipt screenshot. Nothing to type: the amount and Ref No. are read from it, and the store confirms it from its GCash history." },
    { title: "Choose your pick-up day", text: "When your order is ready, open it in My Orders, choose a day, and show the pick-up QR with your school I.D." },
    { title: "Can't come?", text: "Use Request reschedule on the order, or Pasalo to let a friend pick it up for you with a PIN." },
    { title: "Rate, or ask for a refund", text: "After pick-up you can rate items with photos. Not happy? Ask for a refund within 7 days, before you rate." },
  ],
  seller: STORE, cashier: STORE, supply_office: STORE,
  bao: [
    { title: "Approve products", text: "Product Approvals lists what stores submitted. Filter by campus or store, open one, then approve or reject with a reason." },
    { title: "Watch the marketplace", text: "Product Monitor shows every listing. Pull out anything that breaks the rules; it disappears until restored." },
    { title: "See which stores need help", text: "Store Scorecard compares ratings, refunds and on-time pick-ups per store. Stores that may need help are listed first." },
    { title: "Money and records", text: "Sales Reports has the sales export, refunds by store, and a full Excel backup for the end of the semester." },
  ],
  verification: [
    { title: "Verify students", text: "Verification Queue lists I.D.s to check. Approve when the name and I.D. match, or ask for a clearer photo." },
    { title: "Reports to decide", text: "Reported Accounts and Reported Reviews come from stores. Review each one, then act or dismiss it with a note." },
    { title: "Everything is logged", text: "Activity Logs records every decision with who, when and why, including hidden and restored reviews." },
  ],
}

const key = (role: TourRole) => `unimerch-tour-${role}`

/**
 * A short first-time walkthrough per role (3–4 tips), placed on each home page. It opens once on the
 * first visit; "Show tips" opens it again any time. Not shown to automated browsers, so it never covers what tests click.
 */
export function HelpTour({ role, className }: { role: TourRole; className?: string }) {
  const tips = TIPS[role]
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState(0)

  useEffect(() => {
    let seen = true
    try { seen = !!localStorage.getItem(key(role)) } catch { /* private window: don't nag */ }
    if (!seen && !navigator.webdriver) {
      const t = setTimeout(() => setOpen(true), 800)
      return () => clearTimeout(t)
    }
  }, [role])

  function close() {
    setOpen(false); setStep(0)
    try { localStorage.setItem(key(role), new Date().toISOString()) } catch { /* ignore */ }
  }

  const tip = tips[step]
  return (
    <>
      <button type="button" onClick={() => { setStep(0); setOpen(true) }}
        className={cn("inline-flex items-center gap-1 py-2 text-xs font-semibold text-primary hover:underline sm:py-0 print:hidden", className)}>
        <HelpCircle className="size-3.5" />Show tips
      </button>
      {open && (
        <section role="dialog" aria-label="Tips" aria-live="polite"
          className="fixed inset-x-4 bottom-24 z-50 mx-auto max-w-sm rounded-2xl border border-border bg-card p-4 shadow-xl lg:inset-x-auto lg:bottom-6 lg:right-6 print:hidden">
          <div className="flex items-start gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Tip {step + 1} of {tips.length}</p>
            <button type="button" onClick={close} aria-label="Close tips" className="ml-auto rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-4" /></button>
          </div>
          <h2 className="mt-1 font-serif text-base font-semibold">{tip.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{tip.text}</p>
          <div className="mt-3 flex items-center gap-2">
            <div className="flex gap-1" aria-hidden>
              {tips.map((_, i) => <span key={i} className={cn("size-1.5 rounded-full", i === step ? "bg-primary" : "bg-muted-foreground/30")} />)}
            </div>
            <div className="ml-auto flex gap-1.5">
              {step > 0 && <Button size="sm" variant="ghost" onClick={() => setStep(step - 1)} className="gap-1"><ChevronLeft className="size-4" />Back</Button>}
              {step < tips.length - 1
                ? <Button size="sm" onClick={() => setStep(step + 1)} className="gap-1">Next<ChevronRight className="size-4" /></Button>
                : <Button size="sm" onClick={close}>Got it</Button>}
            </div>
          </div>
        </section>
      )}
    </>
  )
}
