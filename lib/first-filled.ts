type Empty = "" | 0 | false | null | undefined
type Last<Values extends unknown[]> = Values extends [...unknown[], infer Fallback] ? Fallback : never

/** The first value that isn't missing or blank, or else the last one: unlike `??`, an empty text also counts as missing */
export function firstFilled<const Values extends [unknown, unknown, ...unknown[]]>(...values: Values) {
  return (values.find(Boolean) ?? values.at(-1)) as Exclude<Values[number], Empty> | Last<Values>
}
