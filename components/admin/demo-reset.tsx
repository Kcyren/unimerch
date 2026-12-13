"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2, RefreshCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { confirmAction } from "@/components/ui/confirm"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"

/**
 * Demo reset (scripts/84): shown only on the TEST database. Removes the sample accounts' orders and
 * everything automated tests left behind, so a demo starts clean. The database itself refuses on the
 * real one.
 */
export function DemoReset() {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  return (
    <section aria-label="Demo reset" className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-amber-300 bg-amber-50/60 p-4 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Demo reset <span className="ml-1 rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">Test database</span></p>
        <p className="text-xs text-muted-foreground">Clears the sample accounts&apos; orders, notifications and test leftovers so the next demo starts fresh. Sample accounts, stores and products stay.</p>
      </div>
      <Button type="button" variant="outline" disabled={pending} className="gap-1.5"
        onClick={() => { void (async () => {
          if (!(await confirmAction({ title: "Reset the demo?", message: "All orders by the sample accounts are deleted. This only works on the test database.", confirmLabel: "Reset demo", cancelLabel: "Keep" }))) return
          startTransition(async () => {
            const { data, error } = await createClient().rpc("demo_reset")
            if (error) { toast({ title: "Not reset", description: error.message, variant: "error" }); return }
            toast({ title: "Demo reset", description: String(data ?? "Done."), variant: "success" })
            router.refresh()
          })
        })() }}>
        {pending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCcw className="size-4" />}Reset demo
      </Button>
    </section>
  )
}
