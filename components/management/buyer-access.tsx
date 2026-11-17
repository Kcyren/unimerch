import { ShoppingBag, BriefcaseBusiness } from "lucide-react"

/**
 * The "Buyer account" choice on every form that adds someone to a dashboard (scripts/72). It only
 * counts the first time the person is added anywhere; after that only the Verification Admin changes it.
 */
export function BuyerAccessChoice({ defaultChecked = true, compact = false }: { defaultChecked?: boolean; compact?: boolean }) {
  if (compact) {
    return (
      <label className="flex basis-full items-center gap-2 text-xs text-muted-foreground"
        title="Only counts the first time this person is added to any dashboard. Untick for employees who should only work.">
        <input type="hidden" name="buyer_access_shown" value="1" />
        <input type="checkbox" name="buyer_access" value="yes" defaultChecked={defaultChecked} />
        Keep their buyer account (untick for work only)
      </label>
    )
  }
  return (
    <div className="mt-3 rounded-lg border border-border bg-muted/30 p-3">
      <input type="hidden" name="buyer_access_shown" value="1" />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="buyer_access" value="yes" defaultChecked={defaultChecked} className="mt-0.5" />
        <span>
          <span className="font-medium text-foreground">Keep their buyer account</span>
          <span className="block text-xs text-muted-foreground">
            They can also shop and switch between &ldquo;My buyer account&rdquo; and &ldquo;My work&rdquo;. Untick for
            employees who should only work here. If this person already has a setting from another dashboard, it&rsquo;s
            kept: only the Verification Admin can change it.
          </span>
        </span>
      </label>
    </div>
  )
}

/** "Also a buyer" / "Work only" next to a member's name (nothing when it isn't set yet) */
export function BuyerAccessBadge({ allowed }: { allowed: boolean | null | undefined }) {
  if (typeof allowed !== "boolean") return null
  return allowed ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
      <ShoppingBag className="size-3" aria-hidden /> Also a buyer
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
      <BriefcaseBusiness className="size-3" aria-hidden /> Work only
    </span>
  )
}
