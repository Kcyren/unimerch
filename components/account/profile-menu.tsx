"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ChevronDown, LifeBuoy, LogOut, Moon, Plus, Repeat, Settings, Sun, UserRound } from "lucide-react"
import { ThemeSwitch, useTheme } from "@/components/theme-select"
import { getSavedAccounts, leaveCurrentAccount, signInWithSaved, signOutToLogin, updateSavedSession, useSavedAccounts, type SavedAccount } from "@/lib/saved-accounts"
import { SavedAccountRow } from "@/components/account/saved-account-row"
import Image from "@/components/ui/smart-image"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { toast } from "@/components/ui/toaster"
import { firstFilled } from "@/lib/first-filled"

type Item = { label: string; href: string; icon?: "profile" | "settings" | "support" }

/** Tappable avatar that opens a small menu: profile / settings links and Sign out. */
export function ProfileMenu({ name, email, subtitle, avatarUrl, initials, items, children, buttonClassName, showName = false }: {
  name?: string | null
  email?: string | null
  /** Account type line under the name, e.g. "Verified student" */
  subtitle?: string | null
  avatarUrl?: string | null
  initials?: string
  items: Item[]
  /** Avatar content (initials, badge…) */
  children: React.ReactNode
  buttonClassName?: string
  showName?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [switchBusy, setSwitchBusy] = useState(false)
  const dark = useTheme() === "dark"
  const saved = useSavedAccounts().filter((a) => a.email.toLowerCase() !== (email ?? "").toLowerCase())
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent | TouchEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("touchstart", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("touchstart", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])

  // Leaves this account (keeping it in the list) and moves to another saved one, or to the login page
  async function switchTo(target?: SavedAccount) {
    if (switchBusy) return
    setSwitchBusy(true)
    try {
      const supabase = createClient()
      const { data, error } = await supabase.auth.getSession()
      if (error) throw error
      const me = email ? getSavedAccounts().find((a) => a.email.toLowerCase() === email.toLowerCase()) : undefined
      // Only accounts the person chose to save are kept; switching never adds the current one
      if (data.session && me?.session) updateSavedSession(data.session)

      if (target?.session) {
        if (!me?.session) {
          const result = await supabase.auth.signOut({ scope: "local" })
          if (result.error) throw result.error
        }
        if (await signInWithSaved(target)) {
          // The other account opens in the same light / dark mode, with no flash on the way.
          // A fresh document prevents navigation using a cached server response for another account.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign("/")
          return
        }
      }
      await leaveCurrentAccount()
      window.location.assign(target ? `/auth/login?email=${encodeURIComponent(target.email)}${target.session ? "&expired=1" : ""}` : "/auth/login")
    } catch (error) {
      console.error("Could not switch accounts", error)
      toast({ variant: "error", title: "Could not switch accounts", description: "Please check your connection and try again." })
    } finally {
      setSwitchBusy(false)
    }
  }

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}
        className={cn("flex items-center gap-2.5 rounded-full", buttonClassName)}>
        <span className="sr-only">Account menu: </span>
        {children}
        {showName && <span className="hidden text-sm font-medium lg:block">{firstFilled(name?.split(" ")[0], "User")}</span>}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-60 rounded-xl border border-border bg-card text-foreground shadow-xl">
          <div className="flex items-center gap-3 border-b border-border px-3 py-3">
            {(!!avatarUrl || !!initials) && (
              <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
                {avatarUrl ? <Image src={avatarUrl} alt="" fill sizes="40px" className="rounded-full object-cover" /> : initials}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{firstFilled(name, "Account")}</p>
              {subtitle && <p className="truncate text-xs font-medium text-primary">{subtitle}</p>}
              {email && <p className="truncate text-xs text-muted-foreground">{email}</p>}
            </div>
          </div>
          {items.map((it) => {
            const Icon = it.icon === "settings" ? Settings : it.icon === "support" ? LifeBuoy : UserRound
            return (
              <Link key={it.label} href={it.href} role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-2.5 px-3 py-2.5 text-sm hover:bg-muted">
                <Icon className="size-4 text-muted-foreground" />{it.label}
              </Link>
            )
          })}
          <div className="flex items-center gap-2.5 border-t border-border px-3 py-2.5 text-sm">
            {dark ? <Moon className="size-4 text-muted-foreground" /> : <Sun className="size-4 text-muted-foreground" />}
            <span className="flex-1">Dark mode</span>
            <ThemeSwitch />
          </div>
          <button type="button" role="menuitem" aria-expanded={switching} onClick={() => setSwitching((s) => !s)}
            className="flex w-full items-center gap-2.5 border-t border-border px-3 py-2.5 text-left text-sm hover:bg-muted">
            <Repeat className="size-4 text-muted-foreground" />
            <span className="flex-1">Switch account</span>
            <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", switching && "rotate-180")} />
          </button>
          {switching && (
            <div className="border-t border-border bg-muted/30">
              {saved.map((a) => <SavedAccountRow key={a.email} account={a} compact disabled={switchBusy} onPick={() => { void switchTo(a) }} />)}
              <button type="button" role="menuitem" disabled={switchBusy} onClick={() => { void switchTo() }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-primary hover:bg-muted">
                <Plus className="size-4" />Use another account
              </button>
            </div>
          )}
          <button type="button" role="menuitem" onClick={() => { void signOutToLogin() }}
            className="flex w-full items-center gap-2.5 border-t border-border px-3 py-2.5 text-left text-sm font-medium text-destructive hover:bg-destructive/5">
            <LogOut className="size-4" />Sign out
          </button>
        </div>
      )}
    </div>
  )
}
