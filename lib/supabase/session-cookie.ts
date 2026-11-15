/**
 * Supabase writes its auth cookies with a 400-day lifetime, which keeps users signed in after the
 * browser is closed. Dropping the expiry turns them into session cookies: they survive page
 * reloads and new tabs, but are cleared when the browser closes. Deletions (maxAge 0) are kept.
 */
export function asSessionCookie<T extends { maxAge?: number; expires?: Date }>(options: T | undefined): T {
  const next = { ...(options ?? {}) } as T
  if (next.maxAge === 0) return next
  delete next.maxAge
  delete next.expires
  return next
}
