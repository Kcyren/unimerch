"use client"

import { Suspense, useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { getSavedAccounts, type SavedAccount } from "@/lib/saved-accounts"
import { resetTheme } from "@/lib/theme"
import { safeNext } from "@/lib/legal"
import { SaveLoginPrompt } from "@/components/auth/save-login-prompt"
import { Loader2 } from "lucide-react"
import { maybe } from "@/lib/maybe"
import type { Nullable } from "@/lib/types"

/**
 * After a Google sign-in: ask "Save your login info?" like a password sign-in does, unless this
 * device already keeps this account. Then continue to where the person was going.
 */
function SaveLogin() {
  const router = useRouter()
  const next = safeNext(useSearchParams().get("next"))
  const [account, setAccount] = useState<Nullable<SavedAccount>>(null)

  useEffect(() => {
    let off = false
    const isOff = () => off
    const go = () => { router.replace(next); router.refresh() }
    ;void (async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (isOff()) return
      if (!user?.email) { router.replace("/auth/login"); return }
      resetTheme()
      const email = user.email.toLowerCase()
      if (getSavedAccounts().some((a) => a.email.toLowerCase() === email && a.session)) { go(); return }
      const { data: profile } = await supabase.from("profiles").select("full_name, avatar_url").eq("id", user.id).maybeSingle()
      if (isOff()) return
      const meta = maybe(user.user_metadata) ?? {}
      setAccount({
        email,
        name: (profile?.full_name as string | null) ?? (meta.full_name as string | undefined) ?? (meta.name as string | undefined) ?? "",
        avatarUrl: (profile?.avatar_url as string | null) ?? (meta.avatar_url as string | undefined) ?? (meta.picture as string | undefined) ?? null,
      })
    })()
    return () => { off = true }
  }, [next, router])

  return account
    ? <SaveLoginPrompt account={account} viaGoogle onDone={() => { router.replace(next); router.refresh() }} />
    : <div className="flex justify-center py-10" aria-label="Signing you in"><Loader2 className="size-6 animate-spin text-primary" /></div>
}

export default function SaveLoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-sm">
        <Suspense fallback={null}><SaveLogin /></Suspense>
      </div>
    </main>
  )
}
