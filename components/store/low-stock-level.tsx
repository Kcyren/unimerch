"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Bell, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"

/** "Alert me at N or fewer": the store's own low-stock level (scripts/84). */
export function LowStockLevel({ storeId, level }: { storeId: string; level: number }) {
  const router = useRouter()
  const [value, setValue] = useState(String(level))
  const [pending, startTransition] = useTransition()
  const n = Number.parseInt(value, 10)
  const changed = Number.isFinite(n) && n !== level
  return (
    <form className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm"
      onSubmit={(e) => {
        e.preventDefault()
        if (!Number.isFinite(n) || n < 0 || n > 500) { toast({ title: "Choose a number from 0 to 500", variant: "error" }); return }
        startTransition(async () => {
          const { error } = await createClient().rpc("set_low_stock_level", { p_store: storeId, p_level: n })
          if (error) { toast({ title: "Not saved", description: error.message, variant: "error" }); return }
          toast({ title: `You'll be notified when an item has ${n} or fewer left.`, variant: "success" })
          router.refresh()
        })
      }}>
      <Bell className="size-4 text-amber-600" aria-hidden />
      <label htmlFor="low-stock-level" className="text-muted-foreground">Notify me when an item has</label>
      <Input id="low-stock-level" type="number" min={0} max={500} value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-20 text-center" />
      <span className="text-muted-foreground">or fewer left</span>
      {changed && (
        <Button type="submit" size="sm" disabled={pending} className="h-8 gap-1">{pending && <Loader2 className="size-3.5 animate-spin" />}Save</Button>
      )}
    </form>
  )
}
