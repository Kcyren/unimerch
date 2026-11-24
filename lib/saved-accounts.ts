import { useSyncExternalStore } from "react"
import type { Session } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase/client"
import { resetTheme } from "@/lib/theme"
import { toast } from "@/components/ui/toaster"

/**
 * "Save login info" like Messenger / Facebook. The email, name and photo are remembered on this device.
 * When "remember" is on, the sign-in session token (never the password) is kept too, so switching to
 * the account needs no password. "Remove saved password" deletes just the token.
 */
export type SavedSession = { access_token: string; refresh_token: string }
export type SavedAccount = { email: string; name: string; avatarUrl?: string | null; session?: SavedSession | null }

const KEY = "unimerch-saved-accounts"
const EVENT = "unimerch-saved-accounts"

function readRaw(): string {
  try { return localStorage.getItem(KEY) ?? "" } catch { return "" }
}

function parse(raw: string): SavedAccount[] {
  try {
    const list = JSON.parse(raw || "[]")
    return Array.isArray(list) ? list.filter((a): a is SavedAccount => typeof a?.email === "string") : []
  } catch {
    return []
  }
}

function write(list: SavedAccount[]) {
  localStorage.setItem(KEY, JSON.stringify(list))
  window.dispatchEvent(new CustomEvent(EVENT))
}

export function getSavedAccounts(): SavedAccount[] {
  return parse(readRaw())
}

export function isAccountSaved(email: string): boolean {
  return getSavedAccounts().some((a) => a.email.toLowerCase() === email.toLowerCase())
}

/**
 * Saves or updates an account. An existing account keeps its place in the list, so tapping a saved
 * account on the login page doesn't make it jump while the person is looking at it. New accounts go
 * first. The order is refreshed later by markRecentAccount, once the person is signed in.
 */
export function saveAccount(account: SavedAccount) {
  const all = getSavedAccounts()
  const old = all.find((a) => a.email.toLowerCase() === account.email.toLowerCase())
  const next = { ...account, session: account.session === undefined ? old?.session ?? null : account.session }
  write(old ? all.map((a) => (a === old ? next : a)) : [next, ...all])
}

/** Moves the signed-in account to the top of the saved list. Call only from signed-in pages, never the login page. */
export function markRecentAccount(email: string) {
  const all = getSavedAccounts()
  const i = all.findIndex((a) => a.email.toLowerCase() === email.toLowerCase())
  if (i <= 0) return
  write([all[i], ...all.slice(0, i), ...all.slice(i + 1)])
}

export function forgetPassword(email: string) {
  write(getSavedAccounts().map((a) => (a.email.toLowerCase() === email.toLowerCase() ? { ...a, session: null } : a)))
}

/** The signed-in browser session, to keep with a saved account. */
export async function currentSession(): Promise<SavedSession | null> {
  const { data, error } = await createClient().auth.getSession()
  if (error) throw error
  const s = data.session
  return s ? { access_token: s.access_token, refresh_token: s.refresh_token } : null
}

export function updateSavedSession(session: Session) {
  const email = session.user.email?.toLowerCase()
  if (!email) return
  const account = getSavedAccounts().find((a) => a.email.toLowerCase() === email && a.session)
  if (account) saveAccount({ ...account, session: { access_token: session.access_token, refresh_token: session.refresh_token } })
}

/** Leave a remembered session usable without keeping it active in this browser. */
export async function leaveCurrentAccount() {
  const supabase = createClient()
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  const session = data.session
  const account = session?.user.email && getSavedAccounts().find(
    (a) => a.email.toLowerCase() === session.user.email?.toLowerCase() && a.session,
  )
  if (!session || !account) {
    const result = await supabase.auth.signOut({ scope: "local" })
    if (result.error) throw result.error
    return
  }

  updateSavedSession(session)
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!url) throw new Error("Missing Supabase URL.")
  const key = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`
  supabase.auth.stopAutoRefresh()
  for (const pair of document.cookie.split("; ")) {
    const name = decodeURIComponent(pair.split("=")[0])
    if (name === key || new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.\\d+$`).test(name)) {
      document.cookie = `${encodeURIComponent(name)}=; path=/; max-age=0; samesite=lax`
    }
  }
}

export async function signOutToLogin() {
  try {
    await leaveCurrentAccount()
    resetTheme({ nextPage: true })
    // Drop the browser client and any cached pages after clearing the active session cookie.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/auth/login")
  } catch (error) {
    console.error("Could not sign out", error)
    toast({ variant: "error", title: "Could not sign out", description: "Please try again." })
  }
}

/** Signs in with a saved session, or requests a password if it is no longer valid. */
export async function signInWithSaved(account: SavedAccount): Promise<boolean> {
  if (!account.session) return false
  const { data, error } = await createClient().auth.setSession(account.session)
  if (error) {
    if (error.status === 400 || error.status === 401 || error.status === 403) {
      forgetPassword(account.email)
      return false
    }
    throw error
  }
  if (!data.session) throw new Error("Could not restore the saved session. Please try again.")
  saveAccount({ ...account, session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token } })
  return true
}

export function removeSavedAccount(email: string) {
  write(getSavedAccounts().filter((a) => a.email.toLowerCase() !== email.toLowerCase()))
}

function subscribe(callback: () => void) {
  window.addEventListener(EVENT, callback)
  window.addEventListener("storage", callback)
  return () => {
    window.removeEventListener(EVENT, callback)
    window.removeEventListener("storage", callback)
  }
}

/** Saved accounts of this device; empty on the server and before hydration. */
export function useSavedAccounts(): SavedAccount[] {
  const raw = useSyncExternalStore(subscribe, readRaw, () => "")
  return parse(raw)
}
