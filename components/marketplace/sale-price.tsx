import { BadgePercent } from "lucide-react"
import type { LineQuote } from "@/lib/sales"
import { cn } from "@/lib/utils"

const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`

/** A cart / checkout line's price: the sale total with the normal price crossed out, and which sale */
export function LinePrice({ quote, quantity, className }: { quote: LineQuote; quantity: number; className?: string }) {
  if (!quote.sale) return <span className={cn("font-bold text-gold", className)}>{peso(quote.total)}</span>
  return (
    <span className="flex flex-col items-start leading-tight">
      <span className="flex items-baseline gap-1.5">
        <span className={cn("font-bold text-gold", className)}>{peso(quote.total)}</span>
        <span className="text-xs text-muted-foreground line-through">{peso(quote.original)}</span>
      </span>
      <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-rose-600 dark:text-rose-400">
        <BadgePercent className="size-3" />{quote.sale.name} −{quote.sale.percent_off}%
        {quote.salePieces < quantity && <span className="font-normal text-muted-foreground">· {quote.salePieces} of {quantity} at sale price</span>}
      </span>
    </span>
  )
}

/** "You save ₱50" row for order summaries */
export function SavingsRow({ saved }: { saved: number }) {
  if (saved <= 0) return null
  return (
    <div className="flex justify-between font-medium text-rose-600 dark:text-rose-400">
      <span>Sale savings</span>
      <span>−{peso(saved)}</span>
    </div>
  )
}
