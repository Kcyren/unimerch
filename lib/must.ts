/** The value, or a clear error when it's missing: for values the code around it already makes sure of */
export function must<T>(value: T | null | undefined, what = "A needed value"): T {
  if (value === null || value === undefined) throw new Error(`${what} is missing.`)
  return value
}
