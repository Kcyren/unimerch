"use client"

import { useActionState, useRef } from "react"
import { confirmAction } from "@/components/ui/confirm"
import { toast } from "@/components/ui/toaster"
import { AlertCircle } from "lucide-react"
import type { ActionResult } from "@/lib/action-result"
import { cn } from "@/lib/utils"
import type { Fn, Nullable } from "@/lib/types"

/**
 * A <form> for a server action that returns ActionResult (lib/action-result.ts): submits the same
 * way as <form action={…}>, and shows the action's error message under the form if it fails.
 */
export function ActionForm({
  action,
  className,
  onSubmit,
  confirmMessage,
  successMessage,
  resetOnSuccess,
  children,
}: {
  action: Fn<[formData: FormData], Promise<ActionResult<unknown>>>
  className?: string
  onSubmit?: React.FormEventHandler<HTMLFormElement>
  confirmMessage?: string
  /** Shown as a pop-up when the action works, so the user knows it happened */
  successMessage?: string
  /** Clear the form's fields after it works (e.g. an "add" form) */
  resetOnSuccess?: boolean
  children: React.ReactNode
}) {
  const formRef = useRef<HTMLFormElement>(null)
  const [state, formAction, pending] = useActionState(
    async (_prev: Nullable<ActionResult<unknown>>, formData: FormData) => {
      const result = await action(formData)
      if (result.ok) {
        // An action may return { message } to say something more specific than successMessage
        const own = result.data && typeof result.data === "object" && typeof (result.data as { message?: unknown }).message === "string"
          ? (result.data as { message: string }).message : null
        const title = own ?? successMessage
        if (title) toast({ title })
        if (resetOnSuccess) formRef.current?.reset()
      } else if (successMessage) {
        toast({ title: "That didn't work", description: result.error, variant: "error" })
      }
      return result
    },
    null,
  )
  // Set while re-submitting after the user said yes in the centred confirmation
  const approved = useRef(false)
  return (
    <form ref={formRef} action={formAction} aria-busy={pending || undefined} onSubmit={(event) => {
      if (confirmMessage && !approved.current) {
        event.preventDefault()
        const form = event.currentTarget
        const submitter = (event.nativeEvent).submitter
        void confirmAction(confirmMessage).then((ok) => {
          if (!ok || !form.isConnected) return
          approved.current = true
          try { form.requestSubmit(submitter && form.contains(submitter) ? submitter : undefined) } finally { approved.current = false }
        })
        return
      }
      onSubmit?.(event)
    }} className={cn("[&[aria-busy]_button[type=submit]]:pointer-events-none [&[aria-busy]_button[type=submit]]:opacity-60", className)}>
      {children}
      {state && !state.ok && (
        <p role="alert" className={cn("flex w-full basis-full items-start gap-1.5 text-xs text-destructive")}>
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />{state.error}
        </p>
      )}
    </form>
  )
}
