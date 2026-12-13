"use client"

import { useState } from "react"
import { Check, Copy, Download } from "lucide-react"
import { toast } from "@/components/ui/toaster"
import { cn } from "@/lib/utils"

/** The photo's address, only when it's on this website or in our own photo storage */
function ownPhoto(address: string): URL {
  const url = new URL(address, window.location.origin)
  const ours = [window.location.origin, new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? window.location.origin).origin]
  if (!ours.includes(url.origin)) throw new Error("This photo is kept on another website")
  return url
}

/**
 * Under the store's GCash QR at checkout. Someone paying on the same phone can't scan their own
 * screen, so they save the QR and use GCash's "Upload QR", or copy the number and the amount.
 */
export function GcashPayHelp({ qrUrl, number, amount, label }: { qrUrl: string; number?: string | null; amount?: number | null; label: string }) {
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState<"number" | "amount" | null>(null)
  const fileName = `GCash-QR-${(number ?? label).replace(/[^\w-]+/g, "-")}.png`

  async function download() {
    setSaving(true)
    try {
      const blob = await fetch(ownPhoto(qrUrl)).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob() })
      const href = URL.createObjectURL(blob)
      const a = Object.assign(document.createElement("a"), { href, download: fileName })
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(href), 10_000)
      toast({ title: "QR saved", description: "In GCash, tap Pay QR → Upload QR and choose it from your photos.", variant: "success" })
    } catch {
      // The browser blocked the download: open it so it can be saved with a long press
      window.open(qrUrl, "_blank", "noopener")
    } finally { setSaving(false) }
  }

  async function copy(what: "number" | "amount", text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 2000)
    } catch {
      toast({ title: "Couldn't copy", description: text, variant: "error" })
    }
  }

  const btn = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
  const amountText = amount != null ? amount.toFixed(2) : null
  return (
    <div className="flex w-full max-w-xs flex-col gap-2">
      <div className={cn("grid gap-2", number ? "grid-cols-2" : "grid-cols-1")}>
        <button type="button" onClick={() => { void download() }} disabled={saving} className={btn}>
          <Download className="size-3.5" />{saving ? "Saving…" : "Download QR"}
        </button>
        {number && (
          <button type="button" onClick={() => { void copy("number", number.replace(/\s+/g, "")) }} className={btn} aria-label={`Copy GCash number ${number}`}>
            {copied === "number" ? <><Check className="size-3.5 text-emerald-600" />Copied</> : <><Copy className="size-3.5" />Copy number</>}
          </button>
        )}
      </div>
      {amountText && (
        <button type="button" onClick={() => { void copy("amount", amountText) }} className={btn} aria-label={`Copy amount ₱${amountText}`}>
          {copied === "amount" ? <><Check className="size-3.5 text-emerald-600" />Copied ₱{amountText}</> : <><Copy className="size-3.5" />Copy amount ₱{amountText}</>}
        </button>
      )}
      <p className="text-center text-[11px] leading-snug text-muted-foreground">
        Paying on this phone? Download the QR, then in GCash tap <strong>Pay QR → Upload QR</strong>{number ? ", or send to the number" : ""}.
      </p>
    </div>
  )
}
