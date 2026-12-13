"use client"

import { useActionState } from "react"
import { AlertCircle, CheckCircle2, Loader2, Send } from "lucide-react"
import { submitSalesReport } from "@/app/store-actions"
import type { ActionResult } from "@/lib/action-result"
import type { ModuleKey } from "@/lib/modules"
import type { Nullable } from "@/lib/types"

export function SubmitReportForm({ module, from, to, summary }: {
  module: ModuleKey
  from: string
  to: string
  summary: string
}) {
  const [state, action, pending] = useActionState(
    async (_previous: Nullable<ActionResult<void>>, formData: FormData) => await submitSalesReport(formData),
    null,
  )

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="module" value={module} />
      <input type="hidden" name="from" value={from} />
      <input type="hidden" name="to" value={to} />
      <p className="text-sm text-muted-foreground">
        Period <strong className="text-foreground">{from} → {to}</strong>: {summary}
      </p>
      <textarea name="notes" rows={3} placeholder="Notes for BAO (optional)"
        className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm" />
      <button type="submit" disabled={pending} className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60">
        {pending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
        {pending ? "Submitting…" : "Submit report to BAO"}
      </button>
      {state && (state.ok ? (
        <p role="status" className="flex items-start gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />Report submitted to BAO.
        </p>
      ) : (
        <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />{state.error}
        </p>
      ))}
    </form>
  )
}
