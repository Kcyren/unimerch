"use client"

import { useEffect, useRef, useState } from "react"
import { KeyRound, MoreHorizontal, Trash2 } from "lucide-react"
import Image from "@/components/ui/smart-image"
import { forgetPassword, removeSavedAccount, type SavedAccount } from "@/lib/saved-accounts"
import { toast } from "@/components/ui/toaster"
import { confirmAction } from "@/components/ui/confirm"

/** A saved account: tap to sign in / pre-fill, three dots to remove the saved password or the account. */
export function SavedAccountRow({ account, onPick, compact = false, disabled = false }: { account: SavedAccount; onPick: () => void; compact?: boolean; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  function removeSaved(remove: () => void) {
    try { remove(); setOpen(false) } catch (error) {
      console.error("Could not update saved account", error)
      toast({ variant: "error", title: "Could not update saved account", description: "Check your browser storage settings." })
    }
  }
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | TouchEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener("mousedown", close)
    document.addEventListener("touchstart", close)
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("touchstart", close) }
  }, [open])

  return (
    <div ref={ref} className="relative flex items-center gap-1 pr-1">
      <button type="button" onClick={onPick} disabled={disabled} className="flex min-w-0 flex-1 items-center gap-2.5 p-2 text-left hover:opacity-90 disabled:opacity-50">
        <span className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
          {account.avatarUrl ? <Image src={account.avatarUrl} alt="" fill sizes="32px" className="rounded-full object-cover" /> : (account.name || account.email).at(0)?.toUpperCase()}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{account.name || account.email}</span>
          <span className="block truncate text-[11px] text-muted-foreground">
            {account.session ? "One-tap sign-in enabled" : compact ? account.email : `${account.email} · password needed`}
          </span>
        </span>
      </button>
      <button type="button" disabled={disabled} aria-label={`Options for ${account.email}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><MoreHorizontal className="size-4" /></button>
      {open && (
        <div role="menu" className="absolute right-1 top-full z-50 mt-1 w-52 overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-xl">
          {account.session && (
            <button type="button" role="menuitem" onClick={() => { void (async () => { if (await confirmAction(`Remove the saved sign-in for ${account.email}? You will need to sign in again.`)) removeSaved(() => forgetPassword(account.email)) })() }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"><KeyRound className="size-4 text-muted-foreground" />Remove saved password</button>
          )}
          <button type="button" role="menuitem" onClick={() => { void (async () => { if (await confirmAction(`Remove ${account.email} from saved accounts on this device?`)) removeSaved(() => removeSavedAccount(account.email)) })() }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-destructive hover:bg-destructive/5"><Trash2 className="size-4" />Remove account</button>
        </div>
      )}
    </div>
  )
}
