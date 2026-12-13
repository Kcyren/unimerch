"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Pencil } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { changeDisplayName } from "@/app/account/actions"
import { unwrap } from "@/lib/action-result"
import { cn } from "@/lib/utils"

/** "Name" with an Edit form, for dashboard accounts (My Account). */
export function NameChange({ currentName }: { currentName: string }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(currentName)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      const fd = new FormData()
      fd.set("full_name", name)
      const saved = unwrap(await changeDisplayName(fd))
      setMsg({ ok: true, text: `Your name is now ${saved}.` })
      setEditing(false)
      router.refresh()
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Couldn't change the name." })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Name</p>
          <p className="font-medium">{currentName || "Not set"}</p>
        </div>
        {!editing && (
          <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => { setName(currentName); setEditing(true); setMsg(null) }}>
            <Pencil className="size-3.5" />Edit name
          </Button>
        )}
      </div>

      {editing && (
        <form onSubmit={(e) => { void save(e) }} className="space-y-3 rounded-xl border border-border bg-muted/30 p-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-name">Name</Label>
            <Input id="new-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoFocus
              placeholder="e.g. Supply Office — Bulan Campus" />
            <p className="text-xs text-muted-foreground">Shown in your dashboard, in chats and on activity logs.</p>
          </div>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => { setEditing(false); setMsg(null) }} disabled={busy}>Cancel</Button>
            <Button type="submit" size="sm" disabled={busy || !name.trim() || name.trim() === currentName} className="gap-1.5">
              {busy && <Loader2 className="size-3.5 animate-spin" />}Save name
            </Button>
          </div>
        </form>
      )}

      {msg && <p className={cn("text-xs", msg.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive")} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </div>
  )
}
