'use client'

import { useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { leaveCurrentAccount, markRecentAccount, updateSavedSession } from '@/lib/saved-accounts'
import { toast } from '@/components/ui/toaster'

const KEY = 'um_last_seen'
// How long the site may stay closed (all tabs) before the next visit needs a fresh login.
const GRACE_MS = 5 * 60 * 1000
const BEAT_MS = 15 * 1000

/**
 * Signs the user out when they come back after every tab was closed for longer than GRACE_MS.
 * An open tab keeps refreshing the timestamp, so being idle in a tab never logs anyone out, and
 * quick reloads or new tabs while another tab is open are unaffected.
 */
export function SessionGuard() {
  useEffect(() => {
    const beat = () => {
      try { localStorage.setItem(KEY, String(Date.now())) } catch { /* storage is blocked (private window): carry on without it */ }
    }

    let last = 0
    try { last = Number(localStorage.getItem(KEY)) || 0 } catch { /* storage is blocked (private window): carry on without it */ }

    const supabase = createClient()
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) return
      try {
        updateSavedSession(session)
        // Signed in and inside the app: this account becomes the first saved one. Never on the
        // login page, so a tapped account doesn't jump while the person is still looking at the list.
        if (session.user.email && !window.location.pathname.startsWith('/auth')) markRecentAccount(session.user.email)
      } catch (error) {
        console.error('Could not update saved sign-in', error)
        toast({ variant: 'error', title: 'Could not update saved sign-in', description: 'Check your browser storage settings.' })
      }
    })
    const stale = last > 0 && Date.now() - last > GRACE_MS
    if (stale) {
      leaveCurrentAccount().then(() => {
        beat()
        window.location.reload()
      }).catch((error: unknown) => {
        console.error('Could not end inactive session', error)
        toast({ variant: 'error', title: 'Could not end inactive session', description: 'Please sign out manually.' })
      })
    } else {
      beat()
    }

    const id = window.setInterval(beat, BEAT_MS)
    window.addEventListener('pagehide', beat)
    document.addEventListener('visibilitychange', beat)
    return () => {
      window.clearInterval(id)
      subscription.unsubscribe()
      window.removeEventListener('pagehide', beat)
      document.removeEventListener('visibilitychange', beat)
    }
  }, [])

  return null
}
