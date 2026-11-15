import { draftFieldIssues, type VariantDraft } from "@/components/seller/variant-editor"
import { variantName } from "@/lib/variants"

export function VariantIncompleteSummary({ rows, lockStock, preOrder, confirmRemovals }: {
  rows: VariantDraft[]
  lockStock: boolean
  preOrder: boolean
  confirmRemovals: boolean
}) {
  const incomplete = rows.map((row) => ({ row, issues: draftFieldIssues(row, { lockStock, preOrder }) }))
    .filter(({ issues }) => issues.price || issues.stock)
  if (!incomplete.length) return null

  return (
    <section className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs" aria-label="Variants needing details">
      <p className="font-semibold text-destructive">Variants needing details ({incomplete.length})</p>
      <p className="text-muted-foreground">Complete the listed fields before saving sizes or submitting for review.{!confirmRemovals && " You can still save a new product as a draft."}</p>
      <ul className="max-h-40 space-y-1 overflow-y-auto" aria-label="Incomplete variants">
        {incomplete.map(({ row, issues }) => (
          <li key={row.key} className="break-words">
            <span className="font-medium">{variantName(row.size, row.color) || "Unnamed variant"}</span>
            <span className="text-destructive"> — {issues.price && issues.stock ? "Price and stock needed" : issues.price ? "Price needed" : "Valid stock needed"}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
