"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Info } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * A small ⓘ that explains what a button is for. Tap or click to open, tap again, outside or Escape
 * to close (works on phones, unlike a hover tooltip).
 */
export function InfoTip({ text, label = "What is this?", className, align = "left" }: { text: string; label?: string; className?: string; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const box = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", esc)
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", esc) }
  }, [open])

  return (
    <span ref={box} className={cn("relative inline-flex", className)}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-label={label} aria-expanded={open} aria-describedby={open ? id : undefined}
        className="inline-flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
        <Info className="size-3.5" aria-hidden />
      </button>
      {open && (
        <span id={id} role="tooltip"
          className={cn("absolute top-full z-30 mt-1 w-60 rounded-lg border border-border bg-popover p-2.5 text-xs font-normal leading-snug text-popover-foreground shadow-lg",
            align === "right" ? "right-0" : "left-0")}>
          {text}
        </span>
      )}
    </span>
  )
}
