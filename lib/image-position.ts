/**
 * Where a photo sits inside a frame that crops it (CSS object-position, "x% y%").
 * Used by banner and storefront cover placement (components/store/banner-placer.tsx).
 */
const POSITION = /^(\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%$/

export const CENTER = "50% 50%"
export const clampPercent = (n: number) => Math.min(100, Math.max(0, n))

/** "50% 30%" → [50, 30]; anything unexpected → centred */
export function parsePosition(value: string | null | undefined): [number, number] {
  const m = POSITION.exec(value ?? "")
  return m ? [clampPercent(Number(m[1])), clampPercent(Number(m[2]))] : [50, 50]
}

export const toPosition = (x: number, y: number) => `${Math.round(x * 10) / 10}% ${Math.round(y * 10) / 10}%`

/** A saved position if it's valid, otherwise null (callers fall back to centred) */
export function validPosition(value: unknown): string | null {
  return typeof value === "string" && POSITION.test(value) ? toPosition(...parsePosition(value)) : null
}
