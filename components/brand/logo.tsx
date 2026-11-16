import { cn } from "@/lib/utils"

/**
 * The UniMerch Cart, from the official logo kit (unimerch-logo-kit, Nov 2026): a continuous-line cart
 * whose basket is the letter U, on two wheels over a Campus Gold ground line.
 * "maroon" on light backgrounds, "cream" (reverse) on maroon or dark ones.
 */
export const BRAND = {
  maroon: "#7A1717", deepMaroon: "#5E1010", gold: "#D9A419", goldTint: "#E9B949", ink: "#241C19",
  cream: "#F5EFE4", taglineLight: "#8A5A22", taglineDark: "#EBD9AE",
}
export const TAGLINE = "A Centralized Merchandise Management System"

type Tone = "maroon" | "cream"

export function CartMark({ tone = "maroon", animated = false, className, label }: {
  tone?: Tone
  /** Roll, spin and pulse (off automatically for reduced motion) */
  animated?: boolean
  className?: string
  /** Accessible name; leave out when "UniMerch" is written next to it */
  label?: string
}) {
  const ink = tone === "maroon" ? BRAND.maroon : BRAND.cream
  const ground = tone === "maroon" ? BRAND.gold : BRAND.goldTint
  const notch = tone === "maroon" ? "#FFFFFF" : BRAND.maroon
  return (
    // The loader's wider box leaves room for the cart to roll
    <svg viewBox={animated ? "-16 0 152 132" : "0 0 120 120"} className={cn("shrink-0", animated && "um-animated", className)}
      role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      <g className="um-cart">
        <path d="M8 30 Q16 36 30 36" fill="none" stroke={ink} strokeWidth="9" strokeLinecap="round" />
        <path d="M30 36 V62 A28 28 0 0 0 86 62 V34" fill="none" stroke={ink} strokeWidth="9" strokeLinecap="round" />
        <g className="um-wheel"><circle cx="44" cy="102" r="7" fill={ink} />{animated && <circle cx="48.5" cy="99" r="2.2" fill={notch} />}</g>
        <g className="um-wheel"><circle cx="74" cy="102" r="7" fill={ink} />{animated && <circle cx="78.5" cy="99" r="2.2" fill={notch} />}</g>
      </g>
      <path className="um-ground" d="M14 116 H106" fill="none" stroke={ground} strokeWidth="6" strokeLinecap="round" />
    </svg>
  )
}

/** "UniMerch": Uni in maroon (white on dark), Merch in Campus Gold, in Poppins */
export function Wordmark({ tone = "maroon", tagline = false, className, size = "md" }: {
  tone?: Tone
  tagline?: boolean
  className?: string
  size?: "sm" | "md" | "lg" | "xl"
}) {
  const text = { sm: "text-lg", md: "text-2xl", lg: "text-3xl", xl: "text-5xl" }[size]
  const tag = { sm: "text-[6.5px] tracking-[0.12em]", md: "text-[8px] tracking-[0.14em]", lg: "text-[9.5px] tracking-[0.16em]", xl: "text-[11px] tracking-[0.18em]" }[size]
  return (
    <span className={cn("inline-flex flex-col leading-none", className)}>
      <span className={cn("font-brand font-semibold tracking-tight", text)} style={{ color: tone === "maroon" ? BRAND.maroon : "#FFFFFF" }}>
        Uni<span style={{ color: tone === "maroon" ? BRAND.gold : BRAND.goldTint }}>Merch</span>
      </span>
      {tagline && (
        <span className={cn("mt-1.5 font-brand font-medium uppercase", tag)} style={{ color: tone === "maroon" ? BRAND.taglineLight : BRAND.taglineDark }}>
          {TAGLINE}
        </span>
      )}
    </span>
  )
}

/** Primary lockup: cart on the left, UniMerch (and tagline) on the right */
export function Logo({ tone = "maroon", tagline = false, size = "md", className, animated = false }: {
  tone?: Tone
  tagline?: boolean
  size?: "sm" | "md" | "lg" | "xl"
  className?: string
  animated?: boolean
}) {
  const mark = { sm: "h-8", md: "h-11", lg: "h-14", xl: "h-24" }[size]
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)} aria-label="UniMerch" role="img">
      <CartMark tone={tone} animated={animated} className={cn(mark, "w-auto")} />
      <Wordmark tone={tone} tagline={tagline} size={size} />
    </span>
  )
}

/** Inline loader: the cart rolls in place while something opens */
export function LoaderLight({ label = "Loading", className, tone = "maroon" }: { label?: string; className?: string; tone?: Tone }) {
  return (
    <div role="status" aria-live="polite" className={cn("flex flex-col items-center justify-center gap-2", className)}>
      <CartMark tone={tone} animated className="h-14 w-auto" />
      <span className="sr-only">{label}</span>
    </div>
  )
}

/** The cart in maroon on light mode and cream on dark mode */
export function AdaptiveMark({ className, label, animated = false }: { className?: string; label?: string; animated?: boolean }) {
  return <>
    <CartMark className={cn(className, "dark:hidden")} label={label} animated={animated} />
    <CartMark tone="cream" className={cn(className, "hidden dark:block")} label={label} animated={animated} />
  </>
}
