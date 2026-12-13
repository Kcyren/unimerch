/** Whether two texts the same person typed are equal, e.g. a new password and its repeat */
export function sameText(a: string, b: string): boolean {
  return a.length === b.length && a.startsWith(b)
}
