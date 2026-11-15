"use client"

import type React from "react"
import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { createClient } from "@/lib/supabase/client"
import { resetTheme } from "@/lib/theme"
import { currentSession, getSavedAccounts, saveAccount, signInWithSaved, useSavedAccounts, type SavedAccount } from "@/lib/saved-accounts"
import { SavedAccountRow } from "@/components/account/saved-account-row"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { GoogleSignInButton } from "@/components/auth/google-sign-in-button"
import { GoogleOneTap } from "@/components/auth/google-one-tap"
import { Loader2, Eye, EyeOff, AlertCircle } from "lucide-react"

export function LoginForm({ defaultEmail = "", savedSessionExpired = false }: { defaultEmail?: string; savedSessionExpired?: boolean }) {
  const router = useRouter()
  const saved = useSavedAccounts()
  const [askSave, setAskSave] = useState<SavedAccount | null>(null)
  const [email, setEmail] = useState(defaultEmail)
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(savedSessionExpired ? "Your saved sign-in has expired. Enter your password to sign in again." : null)
  const [loading, setLoading] = useState(false)
  const [accountsPage, setAccountsPage] = useState(0)
  const accountsPageSize = 3
  const accountsPages = Math.max(1, Math.ceil(saved.length / accountsPageSize))
  const currentAccountsPage = Math.min(accountsPage, accountsPages - 1)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const supabase = createClient()

    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    })

    if (signInError) {
      // Pass through actionable signals, genericize credential/existence signals.
      const msg = signInError.message.toLowerCase()
      if (msg.includes("email not confirmed")) {
        setError("Please confirm your email first. Check your inbox for the verification link.")
      } else if (msg.includes("rate") || msg.includes("too many")) {
        setError("Too many attempts. Please wait a moment and try again.")
      } else if (msg.includes("invalid")) {
        setError("Invalid email or password.")
      } else {
        setError("Something went wrong while signing in. Please try again.")
      }
      setLoading(false)
      return
    }
    resetTheme()

    // Offer to remember this account on the device (like Messenger); the password is never saved
    const { data: { user } } = await supabase.auth.getUser()
    const account = email.trim().toLowerCase()
    if (user && !getSavedAccounts().some((savedAccount) => savedAccount.email.toLowerCase() === account && savedAccount.session)) {
      const { data: profile } = await supabase.from("profiles").select("full_name, avatar_url").eq("id", user.id).maybeSingle()
      setAskSave({ email: account, name: profile?.full_name ?? "", avatarUrl: profile?.avatar_url ?? null })
      setLoading(false)
      return
    }
    finish()
  }

  function finish() {
    // "/" sends dashboard members (e.g. the Verification Admin) to their dashboard, others to the marketplace.
    router.push("/")
    router.refresh()
  }

  async function rememberAccount(remember: boolean) {
    if (!askSave) return
    try {
      const session = remember ? await currentSession() : null
      if (remember && !session) throw new Error("Your session is unavailable. Please sign in again.")
      saveAccount({ ...askSave, session })
      finish()
    } catch (error) {
      console.error("Could not save account", error)
      setError("Could not save this account on this device. Check your browser storage and try again.")
    }
  }

  if (askSave) {
    return (
      <div className="flex flex-col gap-4 text-center" role="dialog" aria-label="Save login info">
        <div>
          <p className="font-serif text-base font-semibold">Save your login info?</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Next time, tap <span className="font-medium text-foreground">{askSave.name || askSave.email}</span> on the sign-in page
            or in Switch account to sign in without typing your password. A sign-in session is saved on this device, not your password.
            Anyone using this browser profile could access your account, so only save it on a trusted device. You can remove it from the three dots.
          </p>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="flex-1" onClick={() => rememberAccount(false)}>Maybe later</Button>
          <Button type="button" className="flex-1" onClick={() => rememberAccount(true)}>Yes, save</Button>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 sm:gap-5" noValidate>
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {saved.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <Label>Saved accounts</Label>
          <div className="divide-y divide-border rounded-xl border border-border">
            {saved.slice(currentAccountsPage * accountsPageSize, (currentAccountsPage + 1) * accountsPageSize).map((a) => (
              <SavedAccountRow key={a.email} account={a} disabled={loading} onPick={async () => {
                setError(null)
                setLoading(true)
                try {
                  if (await signInWithSaved(a)) {
                    resetTheme()
                    // A fresh document prevents navigation using a cached server response for another account.
                    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                    window.location.assign("/")
                    return
                  }
                  setEmail(a.email)
                  if (a.session) setError("Your saved sign-in has expired. Enter your password to sign in again.")
                  document.getElementById("password")?.focus()
                } catch (err) {
                  console.error("Could not restore saved sign-in", err)
                  setError("Could not restore the saved sign-in. Check your connection and try again.")
                } finally {
                  setLoading(false)
                }
              }} />
            ))}
          </div>
          {accountsPages > 1 && (
            <nav aria-label="Saved accounts pages" className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Page {currentAccountsPage + 1} of {accountsPages}</span>
              <div className="flex gap-2">
                <button type="button" disabled={currentAccountsPage === 0} onClick={() => setAccountsPage(currentAccountsPage - 1)}
                  className="rounded-lg border border-border px-3 py-1.5 hover:bg-muted disabled:opacity-40">Previous</button>
                <button type="button" disabled={currentAccountsPage + 1 === accountsPages} onClick={() => setAccountsPage(currentAccountsPage + 1)}
                  className="rounded-lg bg-primary px-3 py-1.5 text-primary-foreground hover:bg-primary/85 disabled:opacity-40">Next</button>
              </div>
            </nav>
          )}
        </div>
      )}
      {saved.length === 0 && (
        <p className="rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
          No saved accounts on this browser yet. Sign in with email and password, then choose &ldquo;Yes, save&rdquo; to enable one-tap sign-in on this trusted device.
        </p>
      )}

      <div className="flex flex-col gap-2">
        <Label htmlFor="email">University or personal email</Label>
        <Input
          id="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@sorsu.edu.ph"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="password">Password</Label>
          <Link href="/auth/forgot-password" className="text-xs font-medium text-primary hover:underline">
            Forgot password?
          </Link>
        </div>
        <div className="relative">
          <Input
            id="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            placeholder="Enter your password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="pr-10"
          />
          <button
            type="button"
            onClick={() => setShowPassword((s) => !s)}
            className="absolute right-1 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label={showPassword ? "Hide password" : "Show password"}
          >
            {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      </div>

      <Button type="submit" size="lg" disabled={loading} className="mt-1">
        {loading ? (
          <>
            <Loader2 className="size-4 animate-spin" />
            Signing in...
          </>
        ) : (
          "Sign in"
        )}
      </Button>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>

      <GoogleSignInButton />
      <GoogleOneTap />

      <p className="text-center text-sm text-muted-foreground">
        {"Don't have an account? "}
        <Link href="/auth/sign-up" className="font-medium text-primary hover:underline">
          Create one
        </Link>
      </p>
    </form>
  )
}
