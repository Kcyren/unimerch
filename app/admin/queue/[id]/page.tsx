import Link from "next/link"
import { notFound } from "next/navigation"
import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { ProfileDetails, DocumentPreview } from "@/components/admin/profile-details"
import { AlertTriangle } from "lucide-react"
import { decideVerification } from "../../verification-actions"
import { findDuplicateGroups, formatDateTime, profilesById, signedDocUrl, type AdminProfile } from "@/lib/admin"
import { AFFILIATION_LABELS } from "@/lib/roles"
import { ActionForm } from "@/components/ui/action-form"
import { BackLink } from "@/components/navigation/history-nav"
import { collegeLabel, programLabel } from "@/lib/campus-catalog"
import { ConfirmSubmit } from "@/components/ui/confirm"
import { lookUp } from "@/lib/look-up"
import { firstFilled } from "@/lib/first-filled"
import type { DashboardCtx } from "@/lib/modules"
import type { VerificationRequest } from "@/lib/table-rows"
import type { Nullable } from "@/lib/types"

function RequestDetails({ applicant, request, isStudent, previous, sameId, idUrl, sameCor, corUrl }: { applicant: AdminProfile; request: VerificationRequest; isStudent: boolean; previous: Nullable<VerificationRequest>; sameId: boolean; idUrl: string | null; sameCor: boolean; corUrl: string | null }) {
  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-2">
      <div className="space-y-5">
        <ProfileDetails profile={applicant} />
        <div className="rounded-2xl border border-border bg-card p-5 text-sm">
          <p className="mb-2 font-semibold text-foreground">Submitted on this request</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">Name on request</dt><dd>{request.full_name}</dd>
            <dt className="text-muted-foreground">I.D. number</dt><dd>{request.student_employee_id}</dd>
            <dt className="text-muted-foreground">College</dt><dd>{firstFilled(collegeLabel(request.department), "—")}</dd>
            <dt className="text-muted-foreground">Course / program</dt><dd>{firstFilled(programLabel(request.course), "—")}</dd>
            <dt className="text-muted-foreground">Applying as</dt><dd>{lookUp(AFFILIATION_LABELS, request.claimed_affiliation) ?? request.claimed_affiliation}</dd>
            {request.note && (<><dt className="text-muted-foreground">Note</dt><dd className="font-medium text-amber-700 dark:text-amber-300">{request.note}</dd></>)}
            {request.review_reason && (<><dt className="text-muted-foreground">Reviewer note</dt><dd>{request.review_reason}</dd></>)}
          </dl>
        </div>
      </div>

      <div className="space-y-5">
        {!request.document_url && request.cor_url && (
          <p className="rounded-2xl border border-amber-300/60 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <strong>First-year student · COR only (no I.D. yet).</strong> Check the COR: name, I.D. number, college and program. Once approved,
            the COR is their proof on orders until they add their I.D.
          </p>
        )}
        <DocumentPreview label={`${isStudent ? "School I.D." : "School / employee I.D."}${previous ? (sameId ? " · same as last time" : " · new") : ""}`} url={idUrl} path={request.document_url} />
        {(isStudent || request.cor_url) && (
          <DocumentPreview label={`Certificate of Registration (COR)${previous ? (sameCor ? " · same as last time" : " · new") : ""}`} url={corUrl} path={request.cor_url} />
        )}
      </div>
    </div>
  )
}

function compareWithPrevious({ previous, request, ctx, alreadyVerified, others, prevFix, sameId, isStudent, applicant, idUrl, corUrl, isOpen }: { previous: Nullable<VerificationRequest>; request: VerificationRequest; ctx: DashboardCtx; alreadyVerified: boolean; others: { userId: string; name: string | null; source: "profile" | "request"; status: string; verified: boolean }[]; prevFix: string[]; sameId: boolean; isStudent: boolean; applicant: AdminProfile; idUrl: string | null; corUrl: string | null; isOpen: boolean }) {
  const sameCor = !!previous && !!request.cor_url && previous.cor_url === request.cor_url
  const FIX_LABELS: Record<string, string> = { id: "School I.D.", cor: "COR", details: "Name / I.D. number / course" }

  return (
    <ManagementShell ctx={ctx}>
      <BackLink href="/admin/queue" className="mb-3 -ml-2 rounded-lg px-2 py-1.5 font-medium text-foreground hover:bg-muted" />
      <PageHeading
        title={`Verification request — ${request.full_name}`}
        description={`Applying as ${lookUp(AFFILIATION_LABELS, request.claimed_affiliation) ?? request.claimed_affiliation} · submitted ${formatDateTime(request.created_at)} · status: ${request.status.replace(/_/g, " ")}`}
      />

      <div className={`mt-4 rounded-xl border p-3 text-sm ${alreadyVerified
        ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
        : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"}`}>
        {alreadyVerified ? (
          <>
            <p className="font-semibold">Already verified · this is a document update</p>
            <p className="mt-0.5">They stay verified whatever you choose. <b>Approve</b> replaces their documents on file. <b>Ask to resubmit</b> or <b>Decline</b> keeps their current documents, and they stay verified.</p>
          </>
        ) : (
          <>
            <p className="font-semibold">Not verified yet</p>
            <p className="mt-0.5">They stay a guest until you approve. <b>Ask to resubmit</b> sends it back with your reason: what they send next comes back to this queue as pending, and is not verified until you approve it.</p>
          </>
        )}
      </div>

      {others.length > 0 && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div>
            I.D. number <strong>{request.student_employee_id}</strong> is also used by{" "}
            {others.map((o, i) => (
              <span key={o.userId}>{i > 0 && ", "}<Link href={`/admin/users/${o.userId}`} className="underline">{o.name ?? "another account"}</Link>{o.verified && " (verified)"}</span>
            ))}
            . Only one account per I.D. number can be verified.
          </div>
        </div>
      )}

      {previous && (
        <div className="mt-4 rounded-xl border border-sky-300/50 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200">
          <p className="font-semibold">Resubmission</p>
          <p className="mt-0.5">
            Last time: <span className="capitalize">{String(previous.status).replace(/_/g, " ")}</span>
            {previous.review_reason ? <> · &ldquo;{previous.review_reason}&rdquo;</> : null}
            {prevFix.length > 0 && <> · asked to fix {prevFix.map((f) => FIX_LABELS[f] ?? f).join(", ")}</>}
          </p>
          <p className="mt-0.5 text-xs">
            I.D.: <strong>{sameId ? "same as last time" : "new"}</strong>
            {(isStudent || request.cor_url) && <> · COR: <strong>{sameCor ? "same as last time" : "new"}</strong></>}
            {" · "}<Link href={`/admin/queue/${previous.id}`} className="underline">Previous request</Link>
          </p>
        </div>
      )}

      <RequestDetails applicant={applicant} request={request} isStudent={isStudent} previous={previous} sameId={sameId} idUrl={idUrl} sameCor={sameCor} corUrl={corUrl} />

      {isOpen && (
        <ActionForm action={decideVerification} className="sticky bottom-20 mt-6 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-4 shadow-lg lg:bottom-4">
          <input type="hidden" name="request_id" value={request.id} />
          <input type="hidden" name="return_to" value="/admin/queue" />
          <fieldset className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <legend className="mb-1 font-semibold text-foreground">If declining or asking to resubmit, what needs fixing?</legend>
            <label className="flex items-center gap-1.5"><input type="checkbox" name="fix_items" value="id" className="size-4 accent-primary" />School I.D.</label>
            {(isStudent || request.cor_url) && <label className="flex items-center gap-1.5"><input type="checkbox" name="fix_items" value="cor" className="size-4 accent-primary" />COR</label>}
            <label className="flex items-center gap-1.5"><input type="checkbox" name="fix_items" value="details" className="size-4 accent-primary" />Name / I.D. number / course</label>
            <span className="text-muted-foreground">Unticked documents can be kept by the user.</span>
          </fieldset>
          <input
            type="text"
            name="reason"
            placeholder="Reason / note to the user (required to decline or ask to resubmit)"
            className="h-9 min-w-48 flex-1 rounded-lg border border-input bg-background px-3 text-sm"
          />
          <button name="decision" value="approved" className="h-9 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700">
            Approve
          </button>
          <ConfirmSubmit name="decision" value="rejected" confirm={alreadyVerified
            ? { title: "Decline this update?", message: "They stay verified with their current documents, and see your reason.", confirmLabel: "Decline update" }
            : { title: "Decline this verification?", message: "The user stays unverified and sees your reason.", confirmLabel: "Decline" }}
            className="h-9 rounded-lg bg-destructive px-4 text-sm font-semibold text-destructive-foreground hover:bg-destructive/90">
            Decline
          </ConfirmSubmit>
          <button name="decision" value="needs_resubmission" className="h-9 rounded-lg border border-input bg-background px-4 text-sm font-semibold hover:bg-muted">
            Ask to resubmit
          </button>
        </ActionForm>
      )}
    </ManagementShell>
  )
}

export default async function VerificationRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireDashboard("verification", "queue")
  const supabase = await createClient()

  const { data: request } = await supabase
    .from("verification_requests")
    .select("*")
    .eq("id", id)
    .maybeSingle()
  if (!request) notFound()

  const [people, idUrl, corUrl, duplicates] = await Promise.all([
    profilesById(supabase, [request.user_id]),
    signedDocUrl(supabase, request.document_url),
    signedDocUrl(supabase, request.cor_url),
    findDuplicateGroups(supabase).catch(() => []),
  ])
  const applicant: AdminProfile = people.get(request.user_id) ?? {
    id: request.user_id, full_name: request.full_name, role: "buyer", affiliation: null, student_employee_id: request.student_employee_id,
    department: request.department, campus: null, contact: null, birthday: null, account_status: null,
    is_identity_verified: false, verification_status: request.status, avatar_url: null, created_at: null,
  }
  const duplicate = duplicates.find((d) => d.idNumber === request.student_employee_id?.trim())
  const others = duplicate?.accounts.filter((a) => a.userId !== request.user_id) ?? []
  const isOpen = ["pending", "under_review"].includes(request.status)
  const isStudent = request.claimed_affiliation === "student"
  // Two different cases: an already verified person updating documents stays verified whatever the
  // decision; someone not verified yet stays a guest until approved, and a resubmission comes back here
  const alreadyVerified = !!applicant.is_identity_verified
  // A resubmission (scripts/49): what the reviewer asked to fix last time, and what's new
  const { data: previous } = request.previous_request
    ? await supabase.from("verification_requests").select("*").eq("id", request.previous_request).maybeSingle()
    : { data: null }
  const prevFix: string[] = Array.isArray(previous?.fix_items) ? previous.fix_items : []
  const sameId = !!previous && previous.document_url === request.document_url
  return compareWithPrevious({ previous, request, ctx, alreadyVerified, others, prevFix, sameId, isStudent, applicant, idUrl, corUrl, isOpen })
}
