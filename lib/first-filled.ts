type Empty = "" | 0 | false | null | undefined

/** The value, or the fallback when the value is missing or blank: unlike `??`, an empty text also counts as missing */
export function firstFilled<A, B>(value: A, fallback: B): Exclude<A, Empty> | B
export function firstFilled<A, B, C>(value: A, next: B, fallback: C): Exclude<A | B, Empty> | C
export function firstFilled<A, B, C, D>(value: A, next: B, then: C, fallback: D): Exclude<A | B | C, Empty> | D
export function firstFilled(...values: unknown[]): unknown {
  return values.find(Boolean) ?? values.at(-1)
}
