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
import {
  MAX_COLUMNS, MAX_SIZES, SIZE_GUIDE_KINDS, cleanSizeGuide, presetColumns, readSizeGuide,
  type SizeGuide, type SizeGuideColumn, type SizeGuideKind, type SizeGuideRow,
} from "@/lib/size-guide"
import type { Dispatch } from "react"
import type { SetStateAction } from "react"
import type { Fn, Nullable } from "@/lib/types"

const STARTER_SIZES: Record<SizeGuideKind, string[]> = {
  top: ["XS", "S", "M", "L", "XL", "2XL"],
  bottom: ["26", "28", "30", "32", "34", "36"],
  dress: ["XS", "S", "M", "L", "XL"],
  other: ["S", "M", "L"],
}
const emptyRows = (kind: SizeGuideKind, cols: SizeGuideColumn[]): SizeGuideRow[] =>
  STARTER_SIZES[kind].map((size) => ({ size, values: Object.fromEntries(cols.map((c) => [c.key, ""])) }))

function SizeGuideActions({ saved, pending, save, setOpen, kind }: { saved: Nullable<SizeGuide>; pending: boolean; save: Fn<[clear?: boolean]>; setOpen: Dispatch<SetStateAction<boolean>>; kind: Nullable<SizeGuideKind> }) {
  return (
    <div className="flex items-center justify-between gap-2">
      {saved ? <Button type="button" variant="ghost" disabled={pending} onClick={() => save(true)} className="text-destructive">Remove</Button> : <span />}
      <div className="flex gap-2">
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        <Button type="button" disabled={pending || !kind} onClick={() => save()} className="gap-1.5">{pending && <Loader2 className="size-4 animate-spin" />}Save</Button>
      </div>
    </div>
  )
}

/**
 * Size guide for a product (scripts/84). The store first says what it is (top, bottom, dress or
 * other), because each is measured at different places (lib/size-guide.ts). Information only, so it's
 * saved straight away (no BAO review).
 */
export function SizeGuideButton({ productId, productName, guide: raw }: { productId: string; productName: string; guide: unknown }) {
  const router = useRouter()
  const saved = readSizeGuide(raw)
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<Nullable<SizeGuideKind>>(saved?.kind ?? null)
  const [unit, setUnit] = useState<"in" | "cm">(saved?.unit ?? "in")
  const [columns, setColumns] = useState<SizeGuideColumn[]>(saved?.columns ?? [])
  const [rows, setRows] = useState<SizeGuideRow[]>(saved?.rows ?? [])
  const [note, setNote] = useState(saved?.note ?? "")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function chooseKind(k: SizeGuideKind) {
    const hasValues = rows.some((r) => Object.values(r.values).some((v) => v.trim()))
    const cols = presetColumns(k)
    setKind(k); setColumns(cols); setError(null)
    // Keep the sizes typed so far; measurements of another kind of item don't carry over
    setRows(hasValues || rows.length ? rows.map((r) => ({ size: r.size, values: Object.fromEntries(cols.map((c) => [c.key, ""])) })) : emptyRows(k, cols))
    if (!rows.length) setRows(emptyRows(k, cols))
  }
  const setValue = (i: number, key: string, v: string) => setRows((cur) => cur.map((r, j) => (j === i ? { ...r, values: { ...r.values, [key]: v } } : r)))
  const setSize = (i: number, v: string) => setRows((cur) => cur.map((r, j) => (j === i ? { ...r, size: v } : r)))
  const renameColumn = (key: string, label: string) => setColumns((cur) => cur.map((c) => (c.key === key ? { ...c, label } : c)))
  function addColumn() {
    const key = `m${Date.now().toString(36)}`
    setColumns((cur) => [...cur, { key, label: "" }])
    setRows((cur) => cur.map((r) => ({ ...r, values: { ...r.values, [key]: "" } })))
  }
  const removeColumn = (key: string) => setColumns((cur) => cur.filter((c) => c.key !== key))

  function save(clear = false) {
    setError(null)
    let payload: Nullable<SizeGuide> = null
    if (!clear) {
      if (!kind) { setError("Choose what kind of item it is first."); return }
      const result = cleanSizeGuide({ kind, unit, columns, rows, note })
      if ("error" in result) { setError(result.error); return }
      payload = result.guide
    }
    startTransition(async () => {
      const { error: err } = await createClient().rpc("set_size_guide", { p_product: productId, p_guide: payload })
      if (err) { setError(err.message); return }
      toast({ title: clear ? "Size guide removed" : "Size guide saved. Buyers see it on the product page.", variant: "success" })
      setOpen(false); router.refresh()
    })
  }

  const grid = { gridTemplateColumns: `minmax(3.5rem,1fr) repeat(${columns.length}, minmax(4rem,1fr)) auto` }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-lg border border-border py-2 text-xs sm:py-1 sm:text-[10px] font-semibold text-foreground transition-colors hover:bg-muted">
        <Ruler className="size-3" />{saved ? "Edit size guide" : "Add size guide"}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Size guide" description={`Measurements for ${productName}. Fewer wrong sizes means fewer returns.`} size="lg"
        footer={
          <SizeGuideActions saved={saved} pending={pending} save={save} setOpen={setOpen} kind={kind} />
        }>
        <div className="space-y-3 text-sm">
          <fieldset>
            <legend className="text-xs font-semibold">What kind of item is it?</legend>
            <div role="radiogroup" aria-label="Kind of item" className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {SIZE_GUIDE_KINDS.map((k) => (
                <button key={k.kind} type="button" role="radio" aria-checked={kind === k.kind} onClick={() => chooseKind(k.kind)}
                  className={cn("rounded-xl border p-2 text-left transition-colors", kind === k.kind ? "border-primary bg-primary/10" : "border-border hover:bg-muted")}>
                  <span className="block text-sm font-semibold">{k.label}</span>
                  <span className="block text-[11px] leading-tight text-muted-foreground">{k.hint}</span>
                </button>
              ))}
            </div>
          </fieldset>

          {kind && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="radiogroup" aria-label="Unit" className="inline-flex rounded-lg border border-border p-0.5">
                {(["in", "cm"] as const).map((u) => (
                  <button key={u} type="button" role="radio" aria-checked={unit === u} onClick={() => setUnit(u)}
                    className={cn("rounded-md px-3 py-1 text-xs font-semibold", unit === u ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
                    {u === "in" ? "Inches" : "Centimeters"}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">Leave a measurement empty to hide it from buyers.</p>
            </div>

            <div className="overflow-x-auto">
              <div className="min-w-max space-y-2">
                <div className="grid items-end gap-2 text-xs font-medium text-muted-foreground" style={grid}>
                  <span>Size</span>
                  {columns.map((c) => kind === "other"
                    ? <span key={c.key} className="flex items-center gap-1">
                        <Input value={c.label} onChange={(e) => renameColumn(c.key, e.target.value)} maxLength={24} placeholder="e.g. Head size" aria-label="Measurement name" className="h-8 text-xs" />
                        {columns.length > 1 && <button type="button" onClick={() => removeColumn(c.key)} aria-label={`Remove ${c.label || "measurement"}`} className="rounded p-0.5 hover:text-destructive"><X className="size-3.5" /></button>}
                      </span>
                    : <span key={c.key}>{c.label} ({unit})</span>)}
                  <span className="w-7" />
                </div>
                {rows.map((r, i) => (
                  <div key={i} className="grid items-center gap-2" style={grid}>
                    <Input value={r.size} onChange={(e) => setSize(i, e.target.value)} maxLength={10} aria-label={`Size name, row ${i + 1}`} className="h-9" />
                    {columns.map((c) => (
                      <Input key={c.key} value={r.values[c.key] ?? ""} onChange={(e) => setValue(i, c.key, e.target.value)} maxLength={10} inputMode="decimal"
                        aria-label={`${c.label || "Measurement"} for ${r.size || `size ${i + 1}`}`} className="h-9" />
                    ))}
                    <button type="button" onClick={() => setRows((cur) => cur.filter((_, j) => j !== i))} aria-label={`Remove ${r.size || "row"}`}
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"><X className="size-4" /></button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {rows.length < MAX_SIZES && (
                <Button type="button" size="sm" variant="outline" onClick={() => setRows((cur) => [...cur, { size: "", values: Object.fromEntries(columns.map((c) => [c.key, ""])) }])} className="gap-1">
                  <Plus className="size-3.5" />Add size
                </Button>
              )}
              {kind === "other" && columns.length < MAX_COLUMNS && (
                <Button type="button" size="sm" variant="outline" onClick={addColumn} className="gap-1"><Plus className="size-3.5" />Add measurement</Button>
              )}
            </div>
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200}
              placeholder={kind === "bottom" ? "Note (optional), e.g. Waist measured flat, doubled" : "Note (optional), e.g. Measured flat, armpit to armpit"} aria-label="Note" />
          </>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
      </Dialog>
    </>
  )
}
