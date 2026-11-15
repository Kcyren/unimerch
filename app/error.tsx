"use client"

import { useEffect } from "react"
import Link from "next/link"
import { AlertTriangle, RotateCcw } from "lucide-react"
import { reportClientError } from "@/lib/report-client-error"

/** Shown when a page breaks: a friendly message, Try again, and the error is reported (Sentry, if set up). */
export default function Error({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error)
    reportClientError(error)
  }, [error])

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-6 text-center">
      <span className="flex size-14 items-center justify-center rounded-full bg-destructive/10"><AlertTriangle className="size-7 text-destructive" /></span>
      <h1 className="mt-4 font-serif text-2xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-muted-foreground">This page couldn&apos;t load. Your data is safe. Try again, or go back home.</p>
      {error.digest && <p className="mt-2 font-mono text-[11px] text-muted-foreground">Error code: {error.digest}</p>}
      <div className="mt-6 flex gap-2">
        <button type="button" onClick={() => retry()}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
          <RotateCcw className="size-4" />Try again
        </button>
        <Link href="/" className="inline-flex h-10 items-center rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted">Go home</Link>
      </div>
    </div>
  )
}
