import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { getCurrentUser } from "@/lib/auth"
import { profileFromUser } from "@/lib/profile"
import { type Affiliation, type UserRole, type VerificationStatus } from "@/lib/roles"
import { AppHeader } from "@/components/app-header"
import { VerificationStatusBadge } from "@/components/verification-status-badge"
import { VerifyForm } from "@/components/verify/verify-form"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ShieldCheck, Info, BadgeCheck, Clock } from "lucide-react"
import { BackLink } from "@/components/navigation/history-nav"
import { DocumentViewer } from "@/components/admin/document-viewer"
import { firstFilled } from "@/lib/first-filled"
import type { Profile } from "@/lib/profile"
import type { CurrentUser } from "@/lib/auth"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { VerificationRequest } from "@/lib/table-rows"
import type { Nullable, OneOf } from "@/lib/types"

function VerifiedCard({ corOnly, approvedDocs, affiliation }: { corOnly: boolean; approvedDocs: { idUrl: string | null; corUrl: string | null; idPath: string | null; corPath: string | null; when: string | null } | null; affiliation: Affiliation }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 font-serif text-lg">
          <BadgeCheck className="size-5 text-primary" />
          You&apos;re verified
        </CardTitle>
        <CardDescription>Your identity has been confirmed. Restricted items are unlocked.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm font-semibold">Your documents</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <MyDoc label={corOnly ? "School I.D. (not added yet)" : "School I.D."} url={approvedDocs?.idUrl ?? null} path={approvedDocs?.idPath ?? null} />
          {(!!approvedDocs?.corPath || affiliation === "student") && <MyDoc label="Certificate of Registration (COR)" url={approvedDocs?.corUrl ?? null} path={approvedDocs?.corPath ?? null} />}
        </div>
        {approvedDocs?.when && <p className="text-xs text-muted-foreground">Approved {new Date(approvedDocs.when).toLocaleDateString("en-PH", { month: "long", day: "numeric", year: "numeric" })}. Only you, the Verification Admin and shops checking an order can see them.</p>}
      </CardContent>
    </Card>
  )
}

function SubmitCard({ latestRequest, canResubmit, user, affiliation, resolvedProfile, studentEmployeeId, department, campus, course, birthday }: { latestRequest: Nullable<VerificationRequest>; canResubmit: boolean; user: CurrentUser; affiliation: Affiliation; resolvedProfile: OneOf<[Profile, { full_name: string | null; role: UserRole; affiliation: Affiliation; verification_status: VerificationStatus; is_identity_verified: boolean }]>; studentEmployeeId: string | null; department: string | null; campus: string | null; course: string | null; birthday: string | null }) {
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 font-serif text-lg">
          <ShieldCheck className="size-5 text-primary" />
          {latestRequest?.status === "rejected" || latestRequest?.status === "needs_resubmission"
            ? "Resubmit your document"
            : "Submit your document"}
        </CardTitle>
        <CardDescription>
          Uploads are stored privately and only visible to Admin staff reviewing your request.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {latestRequest?.review_reason && (
          <div className="mb-4 flex items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm">
            <Info className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p>
              <span className="font-medium text-destructive">Reviewer note:</span> {latestRequest.review_reason}
            </p>
          </div>
        )}
        {canResubmit && (
          <VerifyForm
            userId={user.id}
            defaultAffiliation={affiliation}
            defaultFullName={resolvedProfile.full_name}
            defaultStudentId={studentEmployeeId}
            defaultDepartment={department}
            defaultCampus={campus}
            defaultCourse={course}
            defaultBirthday={birthday}
            previous={latestRequest && ["rejected", "needs_resubmission"].includes(latestRequest.status) ? {
              id: latestRequest.id,
              documentUrl: latestRequest.document_url,
              corUrl: latestRequest.cor_url,
              fixItems: Array.isArray(latestRequest.fix_items) ? latestRequest.fix_items : [],
            } : null}
          />
        )}
      </CardContent>
    </Card>
  )
}

function VerifyContent({ resolvedProfile, user, status, verified, corOnly, approvedDocs, affiliation, openAsk, isPendingReview, wantsUpdate, askedLabel, latestRequest, keepFrom, studentEmployeeId, department, campus, course, birthday, canResubmit }: { resolvedProfile: OneOf<[Profile, { full_name: string | null; role: UserRole; affiliation: Affiliation; verification_status: VerificationStatus; is_identity_verified: boolean }]>; user: CurrentUser; status: VerificationStatus; verified: boolean; corOnly: boolean; approvedDocs: { idUrl: string | null; corUrl: string | null; idPath: string | null; corPath: string | null; when: string | null } | null; affiliation: Affiliation; openAsk: { items: string[] | null; reason: string; created_at: string } | null; isPendingReview: boolean; wantsUpdate: boolean; askedLabel: "I.D. and COR" | "COR" | "I.D."; latestRequest: Nullable<VerificationRequest>; keepFrom: { id: string; documentUrl: string | null; corUrl: string | null; fixItems: string[] } | null; studentEmployeeId: string | null; department: string | null; campus: string | null; course: string | null; birthday: string | null; canResubmit: boolean }) {
  return (
    <div className="min-h-screen bg-background">
      <AppHeader fullName={resolvedProfile.full_name ?? null} email={user.email ?? ""} />

      <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
        <BackLink href="/marketplace/settings#verification" className="mb-4 -ml-2 rounded-lg px-2 py-1.5 font-medium text-foreground hover:bg-muted" />

        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-3">
            <h1 className="text-balance font-serif text-3xl font-semibold tracking-tight">Verify your identity</h1>
            <VerificationStatusBadge status={status} />
          </div>
          <p className="text-pretty text-muted-foreground">
            Students submit their I.D. and Certificate of Registration (COR); faculty and staff submit their I.D. only.
            The Verification Admin will confirm your university affiliation. Restricted items unlock once approved.
          </p>
        </div>

        {verified ? (
          <div className="mt-6 space-y-4">
            <VerifiedCard corOnly={corOnly} approvedDocs={approvedDocs} affiliation={affiliation} />

            {corOnly && !openAsk && !isPendingReview && !wantsUpdate && (
              <div role="status" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-700 dark:bg-amber-950/30">
                <Info className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
                <div>
                  <p className="font-semibold text-foreground">Verified with your COR only (no I.D. yet)</p>
                  <p className="mt-1 text-muted-foreground">Until you add your school I.D., your COR is your proof: stores see it on your orders, and you show it (printed or on your phone) when you pick up.</p>
                  <a href="/verify?update=1" className="mt-2 inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
                    <ShieldCheck className="size-4" />Add my I.D.
                  </a>
                </div>
              </div>
            )}

            {openAsk && !isPendingReview && (
              <div id="admin-request" role="status" className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-700 dark:bg-amber-950/30">
                <Info className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
                <div>
                  <p className="font-semibold text-foreground">The Verification Admin asks for a newer {askedLabel}</p>
                  <p className="mt-1 text-muted-foreground">&ldquo;{openAsk.reason}&rdquo;</p>
                  <p className="mt-1 text-muted-foreground">You stay verified meanwhile. Only the {askedLabel} needs to be sent again.</p>
                  {!wantsUpdate && (
                    <a href="/verify?update=1" className="mt-2 inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
                      <ShieldCheck className="size-4" />Send it now
                    </a>
                  )}
                </div>
              </div>
            )}

            {isPendingReview ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 font-serif text-lg"><Clock className="size-5 text-primary" />Your update is being reviewed</CardTitle>
                  <CardDescription>You stay verified meanwhile. Once the Verification Admin approves it, your new documents replace the ones above.</CardDescription>
                </CardHeader>
              </Card>
            ) : wantsUpdate ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 font-serif text-lg"><ShieldCheck className="size-5 text-primary" />Update your I.D. or COR</CardTitle>
                  <CardDescription>For a new semester&apos;s COR or a new I.D. The Verification Admin checks it; you stay verified meanwhile, and if it isn&apos;t approved your current documents stay.</CardDescription>
                </CardHeader>
                <CardContent>
                  {latestRequest?.status === "rejected" && latestRequest.review_reason && (
                    <div className="mb-4 flex items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm">
                      <Info className="mt-0.5 size-4 shrink-0 text-destructive" />
                      <p><span className="font-medium text-destructive">Your last update wasn&apos;t approved:</span> {latestRequest.review_reason}</p>
                    </div>
                  )}
                  <VerifyForm
                    userId={user.id}
                    updating
                    previous={keepFrom}
                    defaultAffiliation={affiliation}
                    defaultFullName={resolvedProfile.full_name}
                    defaultStudentId={studentEmployeeId}
                    defaultDepartment={department}
                    defaultCampus={campus}
                    defaultCourse={course}
                    defaultBirthday={birthday}
                  />
                </CardContent>
              </Card>
            ) : (
              <a href="/verify?update=1" className="inline-flex h-10 items-center gap-2 rounded-lg border border-primary/30 px-4 text-sm font-semibold text-primary hover:bg-primary/5">
                <ShieldCheck className="size-4" />Update my I.D. or COR
              </a>
            )}
          </div>
        ) : isPendingReview ? (
          <Card className="mt-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 font-serif text-lg">
                <Clock className="size-5 text-primary" />
                Submission under review
              </CardTitle>
              <CardDescription>
                The Admin is reviewing your document. You&apos;ll be notified once a decision is made.
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <SubmitCard latestRequest={latestRequest} canResubmit={canResubmit} user={user} affiliation={affiliation} resolvedProfile={resolvedProfile} studentEmployeeId={studentEmployeeId} department={department} campus={campus} course={course} birthday={birthday} />
        )}
      </main>
    </div>
  )
}

async function loadVerifyProfile(supabase: SupabaseClient, user: CurrentUser) {
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("full_name, role, affiliation, verification_status, is_identity_verified, student_employee_id, department, course, campus, birthday")
    .eq("id", user.id)
    .maybeSingle()

  const resolvedProfile = error || !profile ? profileFromUser(user) : {
    full_name: profile.full_name ?? null,
    role: (profile.role ?? "buyer") as UserRole,
    affiliation: (profile.affiliation ?? "external") as Affiliation,
    verification_status: (profile.verification_status ?? "unverified") as VerificationStatus,
    is_identity_verified: profile.is_identity_verified ?? false,
  }
  const studentEmployeeId = firstFilled(!error && profile?.student_employee_id, null)
  const department = firstFilled(!error && profile?.department, null)
  const campus = firstFilled(!error && profile?.campus, null)
  const course = firstFilled(!error && profile?.course, null)
  const birthday = firstFilled(!error && profile?.birthday, null)
  return { resolvedProfile, studentEmployeeId, department, campus, course, birthday }
}

async function describeRequest({ openAsk, approvedDocs, supabase, user, resolvedProfile, latestRequest, verified, wantsUpdate, studentEmployeeId, department, campus, course, birthday }: { openAsk: { items: string[] | null; reason: string; created_at: string } | null; approvedDocs: { idUrl: string | null; corUrl: string | null; idPath: string | null; corPath: string | null; when: string | null } | null; supabase: SupabaseClient; user: CurrentUser; resolvedProfile: OneOf<[Profile, { full_name: string | null; role: UserRole; affiliation: Affiliation; verification_status: VerificationStatus; is_identity_verified: boolean }]>; latestRequest: Nullable<VerificationRequest>; verified: boolean; wantsUpdate: boolean; studentEmployeeId: string | null; department: string | null; campus: string | null; course: string | null; birthday: string | null }) {
  const asked = (openAsk?.items as string[] | undefined) ?? []
  const askedLabel = asked.includes("id") && asked.includes("cor") ? "I.D. and COR" : asked.includes("cor") ? "COR" : "I.D."
  // While answering it, documents the admin didn't ask for can be kept
  // First-years verified with the COR only (no I.D. yet) add their I.D. the same way, keeping the COR
  const corOnly = !!approvedDocs && !approvedDocs.idPath && !!approvedDocs.corPath
  const canKeep = !!openAsk || corOnly
  const { data: approvedRow } = canKeep
    ? await supabase.from("verification_requests").select("id, document_url, cor_url")
        .eq("user_id", user.id).eq("status", "approved").order("updated_at", { ascending: false }).limit(1).maybeSingle()
    : { data: null }
  const keepFrom = canKeep && approvedRow ? {
    id: approvedRow.id as string, documentUrl: (approvedRow.document_url as string | null) ?? null,
    corUrl: (approvedRow.cor_url as string | null) ?? null, fixItems: openAsk ? asked : ["id"],
  } : null
  const affiliation = resolvedProfile.affiliation
  const status = resolvedProfile.verification_status
  const canResubmit = !latestRequest || ["rejected", "needs_resubmission"].includes(latestRequest.status)
  const isPendingReview = !!latestRequest && ["pending", "under_review"].includes(latestRequest.status)

  return (
    <VerifyContent resolvedProfile={resolvedProfile} user={user} status={status} verified={verified} corOnly={corOnly} approvedDocs={approvedDocs} affiliation={affiliation} openAsk={openAsk} isPendingReview={isPendingReview} wantsUpdate={wantsUpdate} askedLabel={askedLabel} latestRequest={latestRequest} keepFrom={keepFrom} studentEmployeeId={studentEmployeeId} department={department} campus={campus} course={course} birthday={birthday} canResubmit={canResubmit} />
  )
}

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ update?: string }> }) {
  const wantsUpdate = (await searchParams).update === "1"
  const supabase = await createClient()
  const user = await getCurrentUser()

  if (!user) redirect("/auth/login")

  const { resolvedProfile, studentEmployeeId, department, campus, course, birthday } = await loadVerifyProfile(supabase, user)

  const { data: latestRequest } = await supabase
    .from("verification_requests")
    .select("*") // fix_items arrives with scripts/49
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  // Verified: the documents that were approved, to view (private files, short-lived links)
  const verified = resolvedProfile.is_identity_verified === true || resolvedProfile.verification_status === "approved"
  let approvedDocs: { idUrl: string | null; corUrl: string | null; idPath: string | null; corPath: string | null; when: string | null } | null = null
  if (verified) {
    const { data: approved } = await supabase.from("verification_requests").select("document_url, cor_url, updated_at")
      .eq("user_id", user.id).eq("status", "approved").order("updated_at", { ascending: false }).limit(1).maybeSingle()
    const sign = async (path: string | null) => path ? (await supabase.storage.from("verification-docs").createSignedUrl(path, 600)).data?.signedUrl ?? null : null
    approvedDocs = {
      idPath: (approved?.document_url as string | null) ?? null, corPath: (approved?.cor_url as string | null) ?? null,
      idUrl: await sign((approved?.document_url as string | null) ?? null), corUrl: await sign((approved?.cor_url as string | null) ?? null),
      when: (approved?.updated_at as string | null) ?? null,
    }
  }
  // The Verification Admin asked for newer documents (scripts/73); missing table = nothing asked
  const { data: openAsk } = verified
    ? await supabase.from("verification_doc_requests").select("items, reason, created_at")
        .eq("user_id", user.id).eq("status", "open").maybeSingle()
    : { data: null }
  return await describeRequest({ openAsk, approvedDocs, supabase, user, resolvedProfile, latestRequest, verified, wantsUpdate, studentEmployeeId, department, campus, course, birthday })
}

/** One of the person's own approved documents: a photo, a PDF, or an Open link */
function MyDoc({ label, url, path }: { label: string; url: string | null; path: string | null }) {
  const ext = (path ?? "").split(".").pop()?.toLowerCase() ?? ""
  return (
    <div className="rounded-xl border border-border p-3">
      <p className="mb-2 text-xs font-semibold">{label}</p>
      {!path ? (
        <p className="text-xs text-muted-foreground">Not on file.</p>
      ) : !url ? (
        <p className="text-xs text-destructive">Couldn&apos;t load it. Refresh the page to try again.</p>
      ) : ["jpg", "jpeg", "png", "webp", "gif", "pdf"].includes(ext) ? (
        <DocumentViewer label={label} url={url} kind={ext === "pdf" ? "pdf" : "image"} />
      ) : (
        <p className="text-xs text-muted-foreground">Document: <a href={url} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">open or download it</a>.</p>
      )}
    </div>
  )
}
