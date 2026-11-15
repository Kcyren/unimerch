"use client"

import { useState, type ReactNode } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"

const SIZES = [10, 25, 50]

/** 1 … 4 5 6 … 12 — always the first and last page plus a window around the current one. */
function pageNumbers(current: number, pages: number): (number | "gap")[] {
  const keep = new Set([1, pages, current - 1, current, current + 1].filter((n) => n >= 1 && n <= pages))
  const out: (number | "gap")[] = []
  let last = 0
  for (const n of [...keep].sort((a, b) => a - b)) {
    if (n - last > 1) out.push("gap")
    out.push(n)
    last = n
  }
  return out
}

/**
 * Shows server-rendered rows a page at a time. `table` wraps the rows in a table with `head`; `list`
 * wraps them in a divided list. The pager shows page numbers, a "Showing x–y of n" counter and (with
 * `sizes`) a rows-per-page choice. Nothing is shown below the list when everything fits on one page.
 */
export function PagedRows({ items, head, variant = "table", pageSize = 10, sizes = false, tableClassName, empty }: {
  items: ReactNode[]
  head?: ReactNode
  variant?: "table" | "list" | "plain"
  pageSize?: number
  sizes?: boolean
  tableClassName?: string
  empty?: ReactNode
}) {
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(pageSize)
  const pages = Math.max(1, Math.ceil(items.length / size))
  const current = Math.min(page, pages)
  const visible = items.slice((current - 1) * size, current * size)
  const go = (n: number) => setPage(Math.min(pages, Math.max(1, n)))

  const pager = items.length > Math.min(size, pageSize) && (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
      <span>Showing {(current - 1) * size + 1}–{Math.min(current * size, items.length)} of {items.length}</span>
      <div className="flex items-center gap-2">
        {sizes && (
          <label className="flex items-center gap-1">
            Rows
            <select value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(1) }} className="h-7 rounded-lg border border-border bg-background px-1.5">
              {[...new Set([pageSize, ...SIZES])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => go(current - 1)} disabled={current <= 1} aria-label="Previous page"
            className="rounded-lg border border-primary/40 p-1.5 text-primary hover:bg-primary/10 disabled:border-border disabled:text-muted-foreground disabled:opacity-50"><ChevronLeft className="size-4" /></button>
          <span className="px-2 tabular-nums sm:hidden">{current}/{pages}</span>
          <span className="hidden items-center gap-1 sm:flex">
            {pageNumbers(current, pages).map((n, i) => n === "gap"
              ? <span key={`g${i}`} className="px-1">…</span>
              : <button key={n} type="button" onClick={() => go(n)} aria-current={n === current ? "page" : undefined}
                  className={cn("min-w-7 rounded-lg border px-2 py-1 tabular-nums", n === current ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>{n}</button>)}
          </span>
          <button type="button" onClick={() => go(current + 1)} disabled={current >= pages} aria-label="Next page"
            className="rounded-lg border border-primary bg-primary p-1.5 text-primary-foreground shadow-sm hover:bg-primary/85 disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-60 disabled:shadow-none"><ChevronRight className="size-4" /></button>
        </div>
      </div>
    </div>
  )

  if (items.length === 0 && empty) return <>{empty}</>
  return (
    <>
      {variant === "table" ? (
        <table className={cn("w-full text-sm", tableClassName)}>
          {head}
          <tbody>{visible}</tbody>
        </table>
      ) : variant === "plain" ? (
        <div className="space-y-3">{visible}</div>
      ) : (
        <ul className="divide-y divide-border">{visible}</ul>
      )}
      {pager}
    </>
  )
}
