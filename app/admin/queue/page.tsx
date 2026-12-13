import Link from "next/link"
import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { AlertTriangle, ChevronRight, FileText, Search, ShieldCheck } from "lucide-react"
import { findDuplicateGroups, formatDateTime } from "@/lib/admin"
import { AFFILIATION_LABELS } from "@/lib/roles"
import { cn } from "@/lib/utils"
import { PagedRows } from "@/components/ui/paged-rows"
import { collegeLabel } from "@/lib/campus-catalog"
import { lookUp } from "@/lib/look-up"
import { firstFilled } from "@/lib/first-filled"

const TABS = [
  { key: "pending",  label: "Pending",  statuses: ["pending", "under_review"] },
  { key: "approved", label: "Approved", statuses: ["approved"] },
  { key: "declined", label: "Declined", statuses: ["rejected", "needs_resubmission"] },
] as const

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  under_review: "bg-primary/10 text-primary",
  approved: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  rejected: "bg-destructive/10 text-destructive",
  needs_resubmission: "bg-muted text-muted-foreground",
}

export default async function VerificationQueuePage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; as?: string }> }) {
  const ctx = await requireDashboard("verification", "queue")
  const { tab = "pending", q: rawQ = "", as: rawAs = "" } = await searchParams
  // Search by name or I.D. number; filter by who they're applying as
  const q = rawQ.trim().replace(/[%,()*\\]/g, " ").replace(/\s+/g, " ").slice(0, 60)
  const as = ["student", "faculty", "staff"].includes(rawAs) ? rawAs : ""
  const qs = (next: Record<string, string>) => {
    const p = new URLSearchParams({ tab, ...(q ? { q } : {}), ...(as ? { as } : {}), ...next })
    for (const [k, v] of [...p]) if (!v) p.delete(k)
    return `/admin/queue?${p.toString()}`
  }
  const active = TABS.find((t) => t.key === tab) ?? TABS[0]
  const supabase = await createClient()

  let query = supabase
    .from("verification_requests")
    .select("*") // previous_request arrives with scripts/49
    .in("status", [...active.statuses])
    .order("created_at", { ascending: active.key === "pending" })
    .limit(200)
  if (q) query = query.or(`full_name.ilike.%${q}%,student_employee_id.ilike.%${q}%`)
  if (as) query = query.eq("claimed_affiliation", as)
  const [{ data, error }, duplicates] = await Promise.all([
    query,
    findDuplicateGroups(supabase).catch(() => []),
  ])
  const requests = data ?? []
  const duplicateIds = new Set(duplicates.map((d) => d.idNumber))
  // Already verified people sending newer documents stay verified; the rest aren't verified yet
  const userIds = [...new Set(requests.map((r) => r.user_id as string))]
  const { data: verifiedRows } = userIds.length
    ? await supabase.from("profiles").select("id").in("id", userIds).eq("is_identity_verified", true)
    : { data: [] as { id: string }[] }
  const verifiedIds = new Set((verifiedRows ?? []).map((p) => p.id as string))

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Verification Queue" description="Click a request to review the user's full profile and uploaded documents, then approve or decline." />

      <div className="mt-5 flex gap-1 rounded-xl border border-border bg-muted/40 p-1">
        {TABS.map((t) => (
          <Link key={t.key} href={qs({ tab: t.key })}
            className={cn("flex-1 rounded-lg py-1.5 text-center text-sm font-medium transition-colors", active.key === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {t.label}
          </Link>
        ))}
      </div>

      <form method="get" action="/admin/queue" className="mt-3 flex flex-wrap gap-2">
        <input type="hidden" name="tab" value={active.key} />
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input name="q" defaultValue={q} type="search" placeholder="Search name or I.D. number" aria-label="Search requests"
            className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm" />
        </div>
        <select name="as" defaultValue={as} aria-label="Applying as" className="h-9 rounded-lg border border-input bg-background px-2 text-sm">
          <option value="">Everyone</option>
          <option value="student">Students</option>
          <option value="faculty">Faculty</option>
          <option value="staff">Staff</option>
        </select>
        <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">Search</button>
        {(q || as) && <Link href={`/admin/queue?tab=${active.key}`} className="flex h-9 items-center px-2 text-sm font-medium text-primary hover:underline">Clear</Link>}
      </form>

      {error && (
        <p className="mt-4 rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 p-3 text-sm text-amber-700 dark:text-amber-300">
          Could not load requests ({error.message}). Run <code>scripts/7_verification_apply.sql</code> in Supabase.
        </p>
      )}

      <div className="mt-4 space-y-2">
        {requests.length === 0 && !error && (
          <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center text-sm text-muted-foreground">
            <ShieldCheck className="mx-auto mb-2 size-8 text-muted-foreground/40" />
            {q || as ? "No requests match your search." : <>No {active.label.toLowerCase()} requests.</>}
          </div>
        )}
        <PagedRows variant="plain" pageSize={8} items={requests.map((r) => (
          <Link key={r.id} href={`/admin/queue/${r.id}`}
            className="flex items-center gap-4 rounded-2xl border border-border bg-card p-4 shadow-sm transition hover:border-primary/30 hover:shadow-md">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
              {r.full_name.split(" ").map((p: string) => p[0]).slice(0, 2).join("").toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                {r.full_name}
                <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize", STATUS_STYLES[r.status])}>{r.status.replace(/_/g, " ")}</span>
                {verifiedIds.has(r.user_id)
                  ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">Verified · document update</span>
                  : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">Not verified yet</span>}
                {r.previous_request && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800 dark:bg-sky-500/15 dark:text-sky-300">Resubmission</span>}
                {duplicateIds.has(r.student_employee_id?.trim()) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold text-destructive">
                    <AlertTriangle className="size-3" /> Duplicate I.D.
                  </span>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {lookUp(AFFILIATION_LABELS, r.claimed_affiliation) ?? r.claimed_affiliation} · I.D. {r.student_employee_id} · {firstFilled(collegeLabel(r.department, { short: true }), "No college")}
              </p>
              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                <FileText className="size-3" />
                {!r.document_url && r.cor_url ? "COR only (first-year, no I.D. yet)" : [r.document_url && "I.D.", r.cor_url && "COR"].filter(Boolean).join(" + ") || "No files"} · Submitted {formatDateTime(r.created_at)}
              </p>
            </div>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground/50" />
          </Link>
        ))} />
      </div>
    </ManagementShell>
  )
}
