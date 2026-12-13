import { InfoTip } from "@/components/ui/info-tip"
import { estimateLabel, type PriceEstimate } from "@/lib/interest-checks"
import { firstFilled } from "@/lib/first-filled"

const DEFAULT_NOTE = "Estimate only. The final price depends on the supplier and on how many people are interested."

/** An Interest Check's estimated price: "Est. ₱120 – ₱180" with the seller's note behind an ⓘ. Never a price to pay. */
export function PriceEstimateTag({ estimate, compact = false }: { estimate: PriceEstimate; compact?: boolean }) {
  return (
    <span className={compact ? "inline-flex items-center text-xs" : "inline-flex items-center text-sm"}>
      <span className="font-semibold text-foreground">{estimateLabel(estimate)}</span>
      <InfoTip text={firstFilled(estimate.note, DEFAULT_NOTE)} label="About this estimated price" />
    </span>
  )
}
