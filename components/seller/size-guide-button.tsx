"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Plus, Ruler, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import type { SizeGuide } from "@/components/marketplace/product-extras"

type Row = { size: string; chest: string; length: string }
const STARTER: Row[] = ["XS", "S", "M", "L", "XL", "2XL"].map((size) => ({ size, chest: "", length: "" }))

/**
 * Size guide for a product (scripts/84): chest and length per size, shown to buyers on the product
 * page. Information only, so it's saved straight away (no BAO review).
 */
export function SizeGuideButton({ productId, productName, guide }: { productId: string; productName: string; guide: SizeGuide | null }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [unit, setUnit] = useState<"in" | "cm">(guide?.unit === "cm" ? "cm" : "in")
  const [rows, setRows] = useState<Row[]>(guide?.rows?.length ? guide.rows.map((r) => ({ size: r.size, chest: r.chest ?? "", length: r.length ?? "" })) : STARTER)
  const [note, setNote] = useState(guide?.note ?? "")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const set = (i: number, k: keyof Row, v: string) => setRows((cur) => cur.map((r, j) => (j === i ? { ...r, [k]: v } : r)))

  function save(clear = false) {
    setError(null)
    const filled = rows.map((r) => ({ size: r.size.trim(), chest: r.chest.trim(), length: r.length.trim() })).filter((r) => r.size && (r.chest || r.length))
    if (!clear && filled.length === 0) { setError("Fill in the chest or length for at least one size."); return }
    startTransition(async () => {
      const { error: err } = await createClient().rpc("set_size_guide", {
        p_product: productId, p_guide: clear ? null : { unit, rows: filled, note: note.trim() || null },
      })
      if (err) { setError(err.message); return }
      toast({ title: clear ? "Size guide removed" : "Size guide saved. Buyers see it on the product page.", variant: "success" })
      setOpen(false); router.refresh()
    })
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg border border-border py-1 text-[10px] font-semibold text-foreground transition-colors hover:bg-muted">
        <Ruler className="size-3" />{guide?.rows?.length ? "Edit size guide" : "Add size guide"}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Size guide" description={`Measurements for ${productName}. Fewer wrong sizes means fewer returns.`} size="md"
        footer={
          <div className="flex items-center justify-between gap-2">
            {guide?.rows?.length ? <Button type="button" variant="ghost" disabled={pending} onClick={() => save(true)} className="text-destructive">Remove</Button> : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="button" disabled={pending} onClick={() => save()} className="gap-1.5">{pending && <Loader2 className="size-4 animate-spin" />}Save</Button>
            </div>
          </div>
        }>
        <div className="space-y-3 text-sm">
          <div role="radiogroup" aria-label="Unit" className="inline-flex rounded-lg border border-border p-0.5">
            {(["in", "cm"] as const).map((u) => (
              <button key={u} type="button" role="radio" aria-checked={unit === u} onClick={() => setUnit(u)}
                className={cn("rounded-md px-3 py-1 text-xs font-semibold", unit === u ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
                {u === "in" ? "Inches" : "Centimeters"}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 text-xs font-medium text-muted-foreground">
            <span>Size</span><span>Chest ({unit})</span><span>Length ({unit})</span><span className="w-7" />
          </div>
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-2">
              <Input value={r.size} onChange={(e) => set(i, "size", e.target.value)} maxLength={10} aria-label={`Size name, row ${i + 1}`} className="h-9" />
              <Input value={r.chest} onChange={(e) => set(i, "chest", e.target.value)} maxLength={10} inputMode="decimal" aria-label={`Chest for ${r.size || `size ${i + 1}`}`} className="h-9" />
              <Input value={r.length} onChange={(e) => set(i, "length", e.target.value)} maxLength={10} inputMode="decimal" aria-label={`Length for ${r.size || `size ${i + 1}`}`} className="h-9" />
              <button type="button" onClick={() => setRows((cur) => cur.filter((_, j) => j !== i))} aria-label={`Remove ${r.size || "row"}`}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"><X className="size-4" /></button>
            </div>
          ))}
          {rows.length < 12 && (
            <Button type="button" size="sm" variant="outline" onClick={() => setRows((cur) => [...cur, { size: "", chest: "", length: "" }])} className="gap-1">
              <Plus className="size-3.5" />Add size
            </Button>
          )}
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Note (optional), e.g. Measured flat, armpit to armpit" aria-label="Note" />
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
      </Dialog>
    </>
  )
}
