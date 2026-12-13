import { createClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'
import { safeNext } from '@/lib/legal'
import { maybe } from "@/lib/maybe"

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const code = searchParams.get('code')
  // Only same-site paths: "?next=@evil.com" would otherwise send people to another site
  // A plain sign-in (Google, or confirming a new account) asks "Save your login info?" first, like
  // a password sign-in does. Password resets and email changes pass their own next.
  const next = safeNext(searchParams.get('next'), '/auth/save-login')

  if (code) {
    const supabase = await createClient()
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      const user = maybe(data.user)
      if (user) {
        // OAuth sign-ins (e.g. Google) don't go through the sign-up form, so make sure a
        // profile row exists. Defaults to buyer/external via the table's column defaults.
        // ignoreDuplicates means this never overwrites an already-provisioned profile.
        const meta = maybe(user.user_metadata) ?? {}
        const fullName = (meta.full_name as string) || (meta.name as string) || null
        const avatarUrl = (meta.avatar_url as string) || (meta.picture as string) || null
        await supabase
          .from('profiles')
          .upsert({ id: user.id, full_name: fullName, avatar_url: avatarUrl }, { onConflict: 'id', ignoreDuplicates: true })
      }
      return NextResponse.redirect(`${origin}${next}`)
    }
  }

  // A password-reset link that no longer works: offer a new one right away
  if (next === '/auth/update-password') return NextResponse.redirect(`${origin}/auth/forgot-password?expired=1`)
  return NextResponse.redirect(`${origin}/auth/error`)
}
