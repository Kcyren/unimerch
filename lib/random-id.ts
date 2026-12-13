/**
 * A random id that can't be guessed, for file names and list keys. crypto.randomUUID only exists on
 * https and localhost; getRandomValues also works when testing on a phone over http.
 */
export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}
