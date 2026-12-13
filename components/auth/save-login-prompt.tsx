"use client"

import { useState } from "react"
import { currentSession, saveAccount, type SavedAccount } from "@/lib/saved-accounts"
import { Button } from "@/components/ui/button"

/**
 * "Save your login info?" after signing in (password or Google). Yes keeps a sign-in session on this
 * device for one-tap switching; Maybe later saves nothing. The password is never saved.
 * Asked again on another device, or after the account was removed from this one.
 */
export function SaveLoginPrompt({ account, onDone, viaGoogle = false }: { account: SavedAccount; onDone: () => void; viaGoogle?: boolean }) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function remember(yes: boolean) {
    setBusy(true)
    try {
      // Maybe later saves nothing: the account appears on the sign-in page only after "Yes, save"
      if (yes) {
        const session = await currentSession()
        if (!session) throw new Error("Your session is unavailable. Please sign in again.")
        saveAccount({ ...account, session })
      }
      onDone()
    } catch (e) {
      console.error("Could not save account", e)
      setError("Could not save this account on this device. Check your browser storage and try again.")
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 text-center" role="dialog" aria-label="Save login info">
      <div>
        <p className="font-serif text-base font-semibold">Save your login info?</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Next time, tap <span className="font-medium text-foreground">{account.name || account.email}</span> on the sign-in page
          or in Switch account to sign in without typing your password{viaGoogle ? " or choosing your Google account" : ""}. A sign-in session is saved on this device, not your password.
          Anyone using this browser profile could access your account, so only save it on a trusted device. You can remove it from the three dots.
        </p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="flex-1" disabled={busy} onClick={() => { void remember(false) }}>Maybe later</Button>
        <Button type="button" className="flex-1" disabled={busy} onClick={() => { void remember(true) }}>Yes, save</Button>
      </div>
    </div>
  )
}
