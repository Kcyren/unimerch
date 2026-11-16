"use client"

import { useActionState, useRef } from "react"
import { confirmAction } from "@/components/ui/confirm"
import { AlertCircle } from "lucide-react"
import type { ActionResult } from "@/lib/action-result"
import { cn } from "@/lib/utils"

/**
 * A <form> for a server action that returns ActionResult (lib/action-result.ts): submits the same
 * way as <form action={…}>, and shows the action's error message under the form if it fails.
 */
export function ActionForm({
  action,
  className,
  onSubmit,
  confirmMessage,
  children,
}: {
  action: (formData: FormData) => Promise<ActionResult<unknown>>
  className?: string
  onSubmit?: React.FormEventHandler<HTMLFormElement>
  confirmMessage?: string
  children: React.ReactNode
}) {
  const [state, formAction] = useActionState(
    async (_prev: ActionResult<unknown> | null, formData: FormData) => action(formData),
    null,
  )
  // Set while re-submitting after the user said yes in the centred confirmation
  const approved = useRef(false)
  return (
    <form action={formAction} onSubmit={(event) => {
      if (confirmMessage && !approved.current) {
        event.preventDefault()
        const form = event.currentTarget
        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLElement | null
        void confirmAction(confirmMessage).then((ok) => {
          if (!ok || !form.isConnected) return
          approved.current = true
          try { form.requestSubmit(submitter && form.contains(submitter) ? submitter : undefined) } finally { approved.current = false }
        })
        return
      }
      onSubmit?.(event)
    }} className={className}>
      {children}
      {state && !state.ok && (
        <p role="alert" className={cn("flex w-full basis-full items-start gap-1.5 text-xs text-destructive")}>
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />{state.error}
        </p>
      )}
    </form>
  )
}
