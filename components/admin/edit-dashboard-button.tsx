"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Pencil } from "lucide-react"
import { Dialog } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "@/components/ui/toaster"
import { updateDashboardDetails } from "@/app/admin/dashboard-edit-actions"
import { CAMPUS_LABELS } from "@/lib/roles"

const CAMPUSES = ["sorsogon_city_main", "bulan", "castilla", "magallanes", "sorsogon_city_baribag"] as const

/** Verification Admin: fix a dashboard's name, its store name and (branches) campus */
export function EditDashboardButton({ id, name, storeName, campus, withCampus = false }: {
  id: string
  name: string
  /** The store name buyers see; omit for dashboards without a store */
  storeName?: string | null
  campus?: string | null
  withCampus?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const hasStore = storeName !== undefined

  return (
    <>
      <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={() => { setError(null); setOpen(true) }} aria-label={`Edit ${name}`}>
        <Pencil className="size-3.5" />Edit
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Edit details" description="Fix a name or campus that was entered wrong. Members keep their access.">
        <form id={`edit-${id}`} className="space-y-4" onSubmit={(e) => {
          e.preventDefault()
          const fd = new FormData(e.currentTarget)
          setError(null)
          start(async () => {
            const res = await updateDashboardDetails(fd)
            if (!res.ok) { setError(res.error); return }
            setOpen(false)
            toast({ title: "Details saved" })
            router.refresh()
          })
        }}>
          <input type="hidden" name="dashboard_id" value={id} />
          <div>
            <Label htmlFor={`dash-name-${id}`}>Dashboard name</Label>
            <Input id={`dash-name-${id}`} name="name" defaultValue={name} required minLength={3} maxLength={80} className="mt-1.5" />
            <p className="mt-1 text-[11px] text-muted-foreground">Shown in the dashboard menu, e.g. &ldquo;Sorsogon State University – Bulan Campus&rdquo;.</p>
          </div>
          {hasStore && (
            <div>
              <Label htmlFor={`store-name-${id}`}>Store name buyers see</Label>
              <Input id={`store-name-${id}`} name="store_name" defaultValue={storeName ?? ""} minLength={3} maxLength={80} className="mt-1.5" />
              <p className="mt-1 text-[11px] text-muted-foreground">On product cards and the storefront, e.g. &ldquo;SorSU Supply Office – Bulan Campus&rdquo;.</p>
            </div>
          )}
          {withCampus && (
            <div>
              <Label htmlFor={`campus-${id}`}>Campus</Label>
              <select id={`campus-${id}`} name="campus" defaultValue={campus ?? ""} className="mt-1.5 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm">
                {CAMPUSES.map((c) => <option key={c} value={c}>{CAMPUS_LABELS[c]}</option>)}
              </select>
            </div>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="submit" form={`edit-${id}`} disabled={pending} className="gap-1.5">{pending && <Loader2 className="size-4 animate-spin" />}Save</Button>
        </div>
      </Dialog>
    </>
  )
}
