"use client"

import { useState } from "react"

/** Long descriptions are folded to a few lines so sizes, price and Buy stay close to the top. */
export function ProductDescription({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 280 || text.split("\n").length > 5
  return (
    <div>
      <p className={`whitespace-pre-line wrap-break-word text-sm leading-relaxed text-muted-foreground ${long && !open ? "line-clamp-4" : ""}`}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="mt-1 text-xs font-semibold text-primary hover:underline">
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  )
}
