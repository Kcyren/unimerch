import Link from "next/link"
import { notFound } from "next/navigation"
import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DocumentPreview, ProfileDetails } from "@/components/admin/profile-details"
import { DeleteUserButton } from "@/components/admin/delete-user-button"
import { Building2, Crown, History, ClipboardList, ShieldCheck, ShoppingBag, UserX } from "lucide-react"
import { BuyerAccessBadge } from "@/components/management/buyer-access"
import { decideBuyerAccessRequest, setBuyerAccess } from "@/app/buyer-access-actions"
import { cancelDocumentRequest, requestNewerDocuments } from "@/app/admin/document-request-actions"
import { createMissingProfile, updateAccountStatus } from "../../verification-actions"
import { createClient as createServiceClient } from "@supabase/supabase-js"
import { ACTION_LABELS, formatDateTime, profilesById, signedDocUrl } from "@/lib/admin"
import { MODULES, type ModuleKey } from "@/lib/modules"
import { ActionForm } from "@/components/ui/action-form"
import { BackLink } from "@/components/navigation/history-nav"
import { must } from "@/lib/must"
import { firstFilled } from "@/lib/first-filled"
import { lookUp } from "@/lib/look-up"
import { maybe } from "@/lib/maybe"
import type { AdminProfile } from "@/lib/admin"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Fn } from "@/lib/types"

const FIELD_LABELS: Record<string, string> = {
  full_name: "Full name", role: "Role", affiliation: "Affiliation", student_employee_id: "I.D. number",
  department: "Department", campus: "Campus", contact: "Contact number", birthday: "Birthday",
  account_status: "Account status", verification_status: "Verification status", is_identity_verified: "Verified",
}

/** A login with no profile row: show what the login has, and let the admin create the profile (no 404). */
async function MissingProfile({ ctx, id }: { ctx: Awaited<ReturnType<typeof requireDashboard>>; id: string }) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) notFound()
  const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data, error } = await service.auth.admin.getUserById(id)
  if (!data.user) {
    return (
      <ManagementShell ctx={ctx}>
        <BackLink href="/admin/users" className="mb-3 -ml-2 rounded-lg px-2 py-1.5 font-medium text-foreground hover:bg-muted" />
        <PageHeading title="Account not found" description={error ? `The login couldn't be read: ${error.message}. Check that SUPABASE_SERVICE_ROLE_KEY belongs to this Supabase project.` : "This account no longer exists."} />
      </ManagementShell>
    )
  }
  const u = data.user
  const meta = (maybe(u.user_metadata) ?? {}) as Record<string, unknown>
  const name = firstFilled(typeof meta.full_name === "string" && meta.full_name, typeof meta.name === "string" && meta.name, u.email, "Unnamed user")
  return (
    <ManagementShell ctx={ctx}>
      <BackLink href="/admin/users" className="mb-3 -ml-2 rounded-lg px-2 py-1.5 font-medium text-foreground hover:bg-muted" />
      <PageHeading title={name} description="This login has no profile yet, so only its sign-in details are shown." />
      <Card className="mt-5 max-w-lg">
        <CardContent className="space-y-3 pt-5 text-sm">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-muted-foreground">Email</dt><dd className="break-all font-medium">{u.email ?? "—"}</dd>
            <dt className="text-muted-foreground">Signed in with</dt><dd>{(maybe(u.app_metadata)?.providers ?? [maybe(u.app_metadata)?.provider ?? "email"]).join(", ")}</dd>
            <dt className="text-muted-foreground">Created</dt><dd>{formatDateTime(u.created_at)}</dd>
            <dt className="text-muted-foreground">Last sign-in</dt><dd>{u.last_sign_in_at ? formatDateTime(u.last_sign_in_at) : "—"}</dd>
          </dl>
          <ActionForm action={createMissingProfile}>
            <input type="hidden" name="user_id" value={id} />
            <button type="submit" className="h-9 w-full rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">Create profile (as a guest)</button>
          </ActionForm>
          <p className="text-xs text-muted-foreground">Creates a basic guest profile from the sign-up name. The user can then fill in their details, and you can manage the account here.</p>
        </CardContent>
      </Card>
    </ManagementShell>
  )
}

function BuyerAccountControls({ buyerAccess, who, pendingAccess, user }: { buyerAccess: { allowed: boolean; set_by: string | null; set_at: string } | null; who: Fn<[actorId: string | null], string>; pendingAccess: { id: string; want: boolean; reason: string | null; status: string; created_at: string } | null; user: AdminProfile }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <BuyerAccessBadge allowed={buyerAccess?.allowed} />
        {!buyerAccess && <span className="text-xs text-muted-foreground">Not set yet (the older rule applies)</span>}
        {buyerAccess && (
          <span className="text-xs text-muted-foreground">
            Set by {buyerAccess.set_by ? who(buyerAccess.set_by) : "setup"} · {formatDateTime(buyerAccess.set_at)}
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Yes: they also shop and switch between &ldquo;My buyer account&rdquo; and &ldquo;My work&rdquo;. No: work only.
        This one setting counts for every dashboard they&apos;re on.
      </p>
      {pendingAccess && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-700 dark:bg-amber-950/30">
          <p className="font-semibold text-foreground">
            Request: {pendingAccess.want ? "turn on their buyer account" : "make the account work only"}
          </p>
          {pendingAccess.reason && <p className="mt-1 text-muted-foreground">&ldquo;{pendingAccess.reason}&rdquo;</p>}
          <p className="mt-1 text-muted-foreground">{formatDateTime(pendingAccess.created_at)}</p>
          <div className="mt-2 flex gap-2">
            <ActionForm action={decideBuyerAccessRequest} successMessage="Request approved.">
              <input type="hidden" name="request_id" value={pendingAccess.id} />
              <input type="hidden" name="decision" value="approve" />
              <button type="submit" className="h-8 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90">Approve</button>
            </ActionForm>
            <ActionForm action={decideBuyerAccessRequest} successMessage="Request declined." confirmMessage="Decline this request?">
              <input type="hidden" name="request_id" value={pendingAccess.id} />
              <input type="hidden" name="decision" value="decline" />
              <button type="submit" className="h-8 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">Decline</button>
            </ActionForm>
          </div>
        </div>
      )}
      <ActionForm action={setBuyerAccess}
        successMessage={buyerAccess?.allowed ? "Buyer account turned off." : "Buyer account turned on."}
        confirmMessage={buyerAccess?.allowed
          ? `Turn off ${firstFilled(user.full_name, "this person")}'s buyer account? They'll use this account for work only.`
          : `Turn on ${firstFilled(user.full_name, "this person")}'s buyer account? They'll also be able to shop with it.`}>
        <input type="hidden" name="user_id" value={user.id} />
        <input type="hidden" name="allowed" value={buyerAccess?.allowed ? "no" : "yes"} />
        <button type="submit" className="h-8 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">
          {buyerAccess?.allowed ? "Turn off (work only)" : "Turn on buyer account"}
        </button>
      </ActionForm>
    </>
  )
}

async function findUser(supabase: SupabaseClient, id: string) {
  const users = await profilesById(supabase, [id])
  // Other people's profiles may be hidden from the admin's own access: read with the server key
  // (the Verification Admin check above already passed)
  let user = users.get(id)
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const service = url && key ? createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }) : null
  if (!user && service) user = (await profilesById(service, [id])).get(id)
  return user
}

function LastDocumentRequest({ lastAsk }: { lastAsk: DocAsk | null }) {
  return (
    lastAsk?.status === "sent" && lastAsk.request_id && (
      <p className="mt-1 text-xs text-muted-foreground">
        Last request ({askLabel(lastAsk.items)}) was answered {lastAsk.sent_at ? formatDateTime(lastAsk.sent_at) : ""} ·{" "}
        <Link href={`/admin/queue/${lastAsk.request_id}`} className="font-medium text-primary hover:underline">Open their update</Link>
      </p>
    )
  )
}

async function signDocuments(supabase: SupabaseClient, docRequest: { id: string; status: string; claimed_affiliation: string; created_at: string; document_url: string | null; cor_url: string | null } | null) {
  const [idUrl, corUrl] = await Promise.all([
    signedDocUrl(supabase, docRequest?.document_url ?? null),
    signedDocUrl(supabase, docRequest?.cor_url ?? null),
  ])
  return { idUrl, corUrl }
}

function DocumentsOnFile({ docRequest, idUrl, corUrl }: { docRequest: { id: string; status: string; claimed_affiliation: string; created_at: string; document_url: string | null; cor_url: string | null } | null; idUrl: string | null; corUrl: string | null }) {
  return (
    !docRequest ? <p className="text-sm text-muted-foreground">No I.D. or COR submitted yet. This account is a guest.</p> : (
      <div className="grid gap-3 sm:grid-cols-2">
        <DocumentPreview label="School / employee I.D." url={idUrl} path={docRequest.document_url} />
        {(docRequest.claimed_affiliation === "student" || docRequest.cor_url) && (
          <DocumentPreview label="Certificate of Registration (COR)" url={corUrl} path={docRequest.cor_url} />
        )}
      </div>
    )
  )
}

/** A guest's latest request, and what the admin can do with it */
function LatestRequestNote({ latest }: { latest: { id: string; status: string } }) {
  const explain: Record<string, string> = {
    pending: "To ask for a new I.D. or COR, open the request and choose Ask to resubmit. They stay a guest; what they send next comes back to the queue and is only verified when you approve it.",
    needs_resubmission: "You asked them to resubmit. They stay a guest until they send new documents and you approve them.",
  }
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-700 dark:bg-amber-950/30">
      <p className="font-semibold text-foreground">Not verified yet · latest request: <span className="capitalize">{latest.status.replace(/_/g, " ")}</span></p>
      <p className="mt-1 text-muted-foreground">
        {lookUp(explain, latest.status === "under_review" ? "pending" : latest.status) ?? "They stay a guest. A new request from them will appear in the Verification Queue."}
      </p>
      <Link href={`/admin/queue/${latest.id}`} className="mt-1 inline-block font-medium text-primary hover:underline">Open the request</Link>
    </div>
  )
}

type Membership = { is_main: boolean; permissions: string[] | null; dashboards: { id: string; module: ModuleKey; name: string } | null }
type ProfileChange = { id: string; changed_by: string | null; field: string; old_value: string | null; new_value: string | null; created_at: string }
type FoundUser = NonNullable<Awaited<ReturnType<typeof findUser>>>
type DocumentRequest = NonNullable<Parameters<typeof signDocuments>[1]>
type DocAsk = { id: string; items: string[]; reason: string; status: string; created_at: string; sent_at: string | null; request_id: string | null }
const askLabel = (items: string[]) => items.includes("id") && items.includes("cor") ? "I.D. and COR" : items.includes("cor") ? "COR" : "I.D."

/** Asks a verified person for newer documents; they stay verified meanwhile */
function AskForDocuments({ userId, openAsk, lastAsk }: { userId: string; openAsk: DocAsk | null; lastAsk: DocAsk | null }) {
  return (
    <div id="ask-documents" className="border-t border-border pt-4">
      <p className="text-sm font-semibold text-foreground">Ask for newer documents</p>
      {openAsk ? (
        <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-700 dark:bg-amber-950/30">
          <p className="font-semibold text-foreground">Asked for a newer {askLabel(openAsk.items)} · waiting</p>
          <p className="mt-1 text-muted-foreground">&ldquo;{openAsk.reason}&rdquo; · {formatDateTime(openAsk.created_at)}</p>
          <p className="mt-1 text-muted-foreground">They stay verified. Their update will appear in the Verification Queue.</p>
          <ActionForm action={cancelDocumentRequest} successMessage="Request cancelled." confirmMessage="Cancel this request for newer documents?" className="mt-2">
            <input type="hidden" name="request_id" value={openAsk.id} />
            <button type="submit" className="h-8 rounded-lg border border-border bg-background px-3 text-xs font-semibold hover:bg-muted">Cancel request</button>
          </ActionForm>
        </div>
      ) : (
        <>
          <LastDocumentRequest lastAsk={lastAsk} />
          <ActionForm action={requestNewerDocuments} successMessage="Request sent. They were notified." resetOnSuccess className="mt-2 space-y-2">
            <input type="hidden" name="user_id" value={userId} />
            <p className="text-xs text-muted-foreground">They stay verified. Tick what they should send again; the rest is kept.</p>
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="flex items-center gap-1.5"><input type="checkbox" name="items" value="id" className="size-4 accent-primary" />School / employee I.D.</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" name="items" value="cor" className="size-4 accent-primary" />COR</label>
            </div>
            <input name="reason" required maxLength={500} placeholder={'Reason they will see, e.g. "Please send this semester\'s COR."'}
              className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" />
            <button type="submit" className="h-8 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90">Ask for newer documents</button>
          </ActionForm>
        </>
      )}
    </div>
  )
}

/** The dashboards this person is on */
function MembershipList({ memberships }: { memberships: Membership[] }) {
  return (
                    <ul className="divide-y divide-border">
      {memberships.map((m) => (
        <li key={must(m.dashboards).id} className="flex items-center justify-between gap-2 py-2 text-xs">
          <span>
            <span className="font-medium text-foreground">{must(m.dashboards).name}</span>
            <span className="text-muted-foreground"> · {MODULES[must(m.dashboards).module].name}</span>
          </span>
          {m.is_main
            ? <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-gold"><Crown className="size-3" />Main Admin</span>
            : <span className="text-muted-foreground">Member · {(m.permissions ?? []).length} page{(m.permissions ?? []).length === 1 ? "" : "s"}</span>}
        </li>
      ))}
    </ul>
  )
}

/** Every profile change; null before scripts/9 adds the history */
function ChangeHistory({ changes, who }: { changes: ProfileChange[] | null; who: Fn<[actorId: string | null], string> }) {
  return (
    !changes ? (
      <p className="text-muted-foreground">Change history is not enabled yet — run <code>scripts/9_admin_modules.sql</code>.</p>
    ) : changes.length === 0 ? (
      <p className="text-muted-foreground">No profile changes recorded.</p>
    ) : (
      <ul className="divide-y divide-border">
        {changes.map((c) => (
          <li key={c.id} className="py-2 text-xs">
            <p><strong className="text-foreground">{lookUp(FIELD_LABELS, c.field) ?? c.field}</strong>: <span className="text-muted-foreground line-through">{firstFilled(c.old_value, "—")}</span> → <span className="text-foreground">{firstFilled(c.new_value, "—")}</span></p>
            <p className="text-muted-foreground">{who(c.changed_by)} · {formatDateTime(c.created_at)}</p>
          </li>
        ))}
      </ul>
    )
  )
}

function RequestHistory({ requests }: { requests: { id: string; status: string; claimed_affiliation: string; created_at: string }[] }) {
  return (
    requests.length === 0 ? <p className="text-muted-foreground">No requests submitted.</p> : (
      <ul className="divide-y divide-border">
        {requests.map((r) => (
          <li key={r.id} className="flex items-center justify-between py-2 text-xs">
            <Link href={`/admin/queue/${r.id}`} className="font-medium text-primary hover:underline capitalize">{r.claimed_affiliation} · {r.status.replace(/_/g, " ")}</Link>
            <span className="text-muted-foreground">{formatDateTime(r.created_at)}</span>
          </li>
        ))}
      </ul>
    )
  )
}

function AdminActions({ logs, who }: { logs: { id: string; actor_id: string | null; action: string; reason: string | null; created_at: string }[]; who: Fn<[actorId: string | null], string> }) {
  return (
    logs.length === 0 ? <p className="text-muted-foreground">No admin actions yet.</p> : (
      <ul className="divide-y divide-border">
        {logs.map((l) => (
          <li key={l.id} className="py-2 text-xs">
            <p className="text-foreground">{lookUp(ACTION_LABELS, l.action) ?? l.action}{l.reason ? ` — ${l.reason}` : ""}</p>
            <p className="text-muted-foreground">{who(l.actor_id)} · {formatDateTime(l.created_at)}</p>
          </li>
        ))}
      </ul>
    )
  )
}

/** Documents on file, and asking for newer ones (asks is null before scripts/73) */
function DocumentsCard({ user, requests, asks, docRequest, idUrl, corUrl }: {
  user: FoundUser; requests: { id: string; status: string }[]; asks: DocAsk[] | null; docRequest: DocumentRequest | null; idUrl: string | null; corUrl: string | null
}) {
  const latest = requests.at(0)
  const openAsk = asks?.find((a) => a.status === "open") ?? null
  const lastAsk = asks?.at(0) ?? null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 font-serif text-base"><ShieldCheck className="size-4 text-primary" />Documents on file</CardTitle>
        {docRequest && (
          <p className="text-xs text-muted-foreground">
            From the {docRequest.status === "approved" ? "approved" : "latest"} request · <span className="capitalize">{docRequest.status.replace(/_/g, " ")}</span> · {formatDateTime(docRequest.created_at)}{" · "}
            <Link href={`/admin/queue/${docRequest.id}`} className="font-medium text-primary hover:underline">Open request</Link>
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        <DocumentsOnFile docRequest={docRequest} idUrl={idUrl} corUrl={corUrl} />
        {!user.is_identity_verified && latest && <LatestRequestNote latest={latest} />}
        {user.is_identity_verified && asks && (
          <AskForDocuments userId={user.id} openAsk={openAsk} lastAsk={lastAsk} />
        )}
      </CardContent>
    </Card>
  )
}

function BuyerAccountCard({ buyerAccess, who, pendingAccess, user, missingTable }: Parameters<typeof BuyerAccountControls>[0] & { missingTable: boolean }) {
  return (
    <Card id="buyer-account">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 font-serif text-base"><ShoppingBag className="size-4 text-primary" />Buyer account</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {missingTable ? (
          <p className="text-muted-foreground">Run <code>scripts/72_buyer_access.sql</code> to manage buyer accounts.</p>
        ) : (
          <BuyerAccountControls buyerAccess={buyerAccess} who={who} pendingAccess={pendingAccess} user={user} />
        )}
      </CardContent>
    </Card>
  )
}

/** Everything on file about this person: changes, requests, dashboards, buyer account */
async function loadAccount(supabase: SupabaseClient, id: string) {
  const [changes, logs, requests, memberships, access, accessRequests, docAsk] = await Promise.all([
    supabase.from("profile_change_log").select("id, changed_by, field, old_value, new_value, created_at").eq("user_id", id).order("created_at", { ascending: false }).limit(100),
    supabase.from("verification_audit_log").select("id, actor_id, action, reason, created_at").eq("user_id", id).order("created_at", { ascending: false }).limit(50),
    supabase.from("verification_requests").select("id, status, claimed_affiliation, created_at, document_url, cor_url").eq("user_id", id).order("created_at", { ascending: false }),
    supabase.from("dashboard_members").select("is_main, permissions, dashboards(id, module, name)").eq("user_id", id),
    supabase.from("buyer_access").select("allowed, set_by, set_at").eq("user_id", id).maybeSingle(),
    supabase.from("buyer_access_requests").select("id, want, reason, status, created_at").eq("user_id", id).order("created_at", { ascending: false }).limit(5),
    // The Verification Admin's own requests for newer documents (scripts/73)
    supabase.from("verification_doc_requests").select("id, items, reason, status, created_at, sent_at, request_id").eq("user_id", id).order("created_at", { ascending: false }).limit(3),
  ])
  const buyerAccess = access.error ? null : (access.data)
  const pendingAccess = ((accessRequests.data ?? []) as { id: string; want: boolean; reason: string | null; status: string; created_at: string }[])
    .find((r) => r.status === "pending") ?? null
  const dashboardsOfUser = ((memberships.data ?? []) as unknown as Membership[])
    .filter((m) => m.dashboards)
  const people = await profilesById(supabase, [
    ...(buyerAccess?.set_by ? [buyerAccess.set_by] : []),
    ...(changes.data ?? []).map((c) => c.changed_by),
    ...(logs.data ?? []).map((l) => l.actor_id),
  ])
  // Documents on file: the approved request, or the latest one when none was approved
  const docRequest = (requests.data ?? []).find((r) => r.status === "approved") ?? (requests.data ?? []).at(0) ?? null
  return { changes, logs, requests, access, docAsk, buyerAccess, pendingAccess, dashboardsOfUser, people, docRequest }
}

export default async function UserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const ctx = await requireDashboard("verification", "users")
  const supabase = await createClient()

  const user = await findUser(supabase, id)
  if (!user) return <MissingProfile ctx={ctx} id={id} />

  const { changes, logs, requests, access, docAsk, buyerAccess, pendingAccess, dashboardsOfUser, people, docRequest } = await loadAccount(supabase, id)
  const { idUrl, corUrl } = await signDocuments(supabase, docRequest)
  const who = (actorId: string | null) =>
    !actorId ? "System" : actorId === id ? "User" : people.get(actorId)?.full_name ?? "Admin"

  return (
    <ManagementShell ctx={ctx}>
      <BackLink href="/admin/users" className="mb-3 -ml-2 rounded-lg px-2 py-1.5 font-medium text-foreground hover:bg-muted" />
      <PageHeading title={firstFilled(user.full_name, "Unnamed user")} description="Full profile, account standing, dashboard memberships and change history." />

      <div className="mt-5 grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <div className="space-y-5">
          <ProfileDetails profile={user} />
          <DocumentsCard user={user} requests={requests.data ?? []} asks={docAsk.error ? null : docAsk.data} docRequest={docRequest} idUrl={idUrl} corUrl={corUrl} />
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle className="font-serif text-base">Account controls</CardTitle></CardHeader>
            <CardContent className="space-y-4 text-sm">
              <ActionForm action={updateAccountStatus} className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="user_id" value={user.id} />
                <label className="w-28 text-muted-foreground" htmlFor="status">Account</label>
                <select id="status" name="status" defaultValue={user.account_status ?? "active"} className="h-8 flex-1 rounded-lg border border-input bg-background px-2 text-xs">
                  <option value="active">Active</option>
                  <option value="flagged">Flagged</option>
                  <option value="suspended">Suspended</option>
                  <option value="banned">Banned</option>
                </select>
                <input name="reason" placeholder="Reason" className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs sm:w-auto sm:flex-1" />
                <button type="submit" className="inline-flex h-8 items-center gap-1 rounded-lg border border-destructive/30 px-3 text-xs font-semibold text-destructive hover:bg-destructive/10">
                  <UserX className="size-3" /> Apply
                </button>
              </ActionForm>
              {user.id !== ctx.userId && (
                <div className="border-t border-border pt-4">
                  <p className="mb-2 text-xs text-muted-foreground">
                    <strong className="text-destructive">Delete account</strong> — permanently erases this user&apos;s login and all their data. This cannot be undone.
                  </p>
                  <DeleteUserButton userId={user.id} name={firstFilled(user.full_name, "this user")} withReason />
                </div>
              )}
            </CardContent>
          </Card>

          {(dashboardsOfUser.length > 0 || !!buyerAccess || !!pendingAccess) && (
            <BuyerAccountCard missingTable={!!access.error} buyerAccess={buyerAccess} who={who} pendingAccess={pendingAccess} user={user} />
          )}

          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2 font-serif text-base"><Building2 className="size-4 text-primary" />Dashboard memberships</CardTitle></CardHeader>
            <CardContent className="text-sm">
              {dashboardsOfUser.length === 0 ? (
                <p className="text-muted-foreground">Regular user — not assigned to any management dashboard.</p>
              ) : (
                <MembershipList memberships={dashboardsOfUser} />
              )}
              <p className="mt-2 text-[11px] text-muted-foreground">Main Admins manage members on their dashboard&apos;s Members page. Appoint Main Admins under Dashboards or Organizations.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2 font-serif text-base"><ShieldCheck className="size-4 text-primary" />Verification requests</CardTitle></CardHeader>
            <CardContent className="text-sm">
              <RequestHistory requests={requests.data ?? []} />
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 font-serif text-base"><History className="size-4 text-primary" />Profile change history</CardTitle></CardHeader>
          <CardContent className="text-sm">
            <ChangeHistory changes={changes.data} who={who} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 font-serif text-base"><ClipboardList className="size-4 text-primary" />Admin actions on this account</CardTitle></CardHeader>
          <CardContent className="text-sm">
            <AdminActions logs={logs.data ?? []} who={who} />
          </CardContent>
        </Card>
      </div>
    </ManagementShell>
  )
}
