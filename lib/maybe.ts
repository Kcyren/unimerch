/**
 * Marks a value that can be missing even though its type says it's always there: a browser feature older
 * phones don't have, or data typed by hand. The check that follows is then a real one.
 */
export function maybe<T>(value: T): T | undefined {
  return value
}
