"use client"

import { useEffect, useRef, useState } from "react"
import { scanReceipt } from "@/lib/receipt-ocr"
import { mergeReceipts, receiptProblems, peso, showDateTime, shownReceiver, type ReceiptFields } from "@/lib/gcash-receipt"
import { AlertTriangle, CheckCircle2, Loader2, ScanText } from "lucide-react"
import { omit } from "@/lib/omit"
import type { Fn, Nullable } from "@/lib/types"

export type ScannedReceipt = ReceiptFields

function checkReceipt(state: { status: "idle" | "scanning" | "done" | "failed"; fields?: ScannedReceipt; conflict?: string | null }, expected: { amount: number; number: string | null; name: string | null }, mismatchShownElsewhere: boolean) {
  const f = state.fields
  const allProblems = f ? [...(state.conflict ? [state.conflict] : []), ...receiptProblems(f, expected)] : ["The receipt couldn’t be read."]
  const problems = allProblems.filter((p) => !mismatchShownElsewhere || !/^The receipt shows|^The money was sent to|^The receiver/.test(p))
  // A wrong amount or number is shown (and stops the order) by checkout itself: then this box only lists what was read
  const shownElsewhere = allProblems.length > problems.length
  const ok = allProblems.length === 0
  const receiver = f ? shownReceiver(f, expected) : null
  return { f, problems, shownElsewhere, ok, receiver }
}

function ReceiptResult({ ok, expected, shownElsewhere, problems }: { ok: boolean; expected: { amount: number; number: string | null; name: string | null }; shownElsewhere: boolean; problems: string[] }) {
  return (
    ok ? (
      <p className="mt-2 flex items-start gap-2 text-xs text-emerald-800 dark:text-emerald-300">
        <CheckCircle2 className="mt-px size-4 shrink-0" />It matches the {peso(expected.amount)} due and the store’s GCash. The store confirms it from its GCash history.
      </p>
    ) : shownElsewhere && problems.length === 0 ? null : (
      <div className="mt-2 space-y-1 text-xs text-amber-900 dark:text-amber-200" role="alert">
        {problems.map((p) => <p key={p} className="flex items-start gap-2"><AlertTriangle className="mt-px size-3.5 shrink-0" />{p}</p>)}
        <p className="pt-1">Upload a clearer screenshot of the GCash receipt, or send it as it is: the store will check it by hand, so it won’t be confirmed automatically.</p>
      </div>
    )
  )
}

/**
 * Reads the uploaded GCash screenshots on the buyer's phone (one or two: e.g. "Transaction Details"
 * and the "Send Money" receipt; each detail comes from whichever shows it) (nothing to type) and shows what was read
 * next to what is due. A receipt that doesn't fit can still be sent: the store checks it by hand,
 * and it is never marked paid automatically. The store's GCash history always decides.
 */
export function ReceiptScan({ files, expected, onScanned, mismatchShownElsewhere = false }: {
  files: File[]
  /** Checkout shows a wrong amount or number itself (and stops the order): only unreadable parts here */
  mismatchShownElsewhere?: boolean
  /** Due now and the account shown to the buyer */
  expected: { amount: number; number: string | null; name: string | null }
  onScanned: Fn<[fields: Nullable<ScannedReceipt>, scanning: boolean]>
}) {
  const [state, setState] = useState<{ status: "idle" | "scanning" | "done" | "failed"; fields?: ScannedReceipt; conflict?: string | null }>({ status: "idle" })

  // The latest callback, so a new receipt is read once (not again whenever the parent re-renders)
  const report = useRef(onScanned)
  useEffect(() => { report.current = onScanned })

  useEffect(() => {
    let cancelled = false
    const isCancelled = () => cancelled
    void Promise.resolve().then(async () => {
      if (isCancelled()) return
      if (!files.length) { setState({ status: "idle" }); report.current(null, false); return }
      setState({ status: "scanning" })
      report.current(null, true)
      try {
        const read = await Promise.all(files.map(async (f) => omit(await scanReceipt(f), "text")))
        const { fields, conflict } = mergeReceipts(read)
        if (!isCancelled()) { setState({ status: "done", fields, conflict }); report.current(fields, false) }
      } catch {
        if (!isCancelled()) { setState({ status: "failed" }); report.current({ amount: null, ref: null, paidAt: null, toNumber: null, toName: null }, false) }
      }
    })
    return () => { cancelled = true }
  }, [files])

  if (state.status === "idle") return null
  if (state.status === "scanning") {
    return (
      <p role="status" className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
        <Loader2 className="size-4 animate-spin text-primary" />Reading your receipt…
      </p>
    )
  }

  const { f, problems, shownElsewhere, ok, receiver } = checkReceipt(state, expected, mismatchShownElsewhere)
  // The Reference No. and amount are needed; the rest only when the screenshot shows them (scripts/99)
  const row = (label: string, value: string | null, optional = false) => (
    <div className="flex justify-between gap-3 py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={value ? "text-right font-medium tabular-nums" : "text-right italic text-muted-foreground"}>{value ?? (optional ? "not shown (optional)" : "couldn’t read")}</dd>
    </div>
  )

  return (
    <div className={ok ? "rounded-lg border border-emerald-300 bg-emerald-50/60 p-3 dark:border-emerald-500/40 dark:bg-emerald-500/10" : "rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10"}>
      <p className="flex items-center gap-2 text-sm font-semibold">
        <ScanText className="size-4" aria-hidden />What we read from your {files.length > 1 ? "screenshots" : "receipt"}
      </p>
      <dl className="mt-2 divide-y divide-border/60 text-sm">
        {row("Amount", f?.amount != null ? peso(f.amount) : null)}
        {row("Reference no.", f?.ref ? f.ref.replace(/^(\d{4})(\d{3})(\d+)$/, "$1 $2 $3") : null)}
        {row("Date and time", f?.paidAt ? showDateTime(f.paidAt) : null, true)}
        {row("Sent to", f?.toNumber ?? null, true)}
        {receiver?.fromNumber ? (
          <div className="flex justify-between gap-3 py-1">
            <dt className="text-muted-foreground">Receiver</dt>
            <dd className="text-right font-medium">{receiver.name}<span className="block text-xs font-normal text-muted-foreground">GCash name of this number</span></dd>
          </div>
        ) : row("Receiver", receiver?.name ?? null, true)}
      </dl>
      <ReceiptResult ok={ok} expected={expected} shownElsewhere={shownElsewhere} problems={problems} />
    </div>
  )
}
