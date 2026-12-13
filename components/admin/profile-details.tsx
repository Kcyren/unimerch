import Image from "@/components/ui/smart-image"
import { VerifiedBadge } from "@/components/verified-badge"
import { AFFILIATION_LABELS, CAMPUS_LABELS } from "@/lib/roles"
import { type AdminProfile, formatDateTime } from "@/lib/admin"
import { Download, FileText } from "lucide-react"
import { DocumentViewer } from "@/components/admin/document-viewer"
import { collegeLabel, programLabel } from "@/lib/campus-catalog"
import { firstFilled } from "@/lib/first-filled"
import { lookUp } from "@/lib/look-up"

/** Full profile information card used on the queue and user detail pages. */
export function ProfileDetails({ profile, email }: { profile: AdminProfile; email?: string | null }) {
  const rows: [string, React.ReactNode][] = [
    ["Full name", firstFilled(profile.full_name, "—")],
    ["Email", firstFilled(email, "—")],
    ["Affiliation", profile.is_identity_verified ? lookUp(AFFILIATION_LABELS, profile.affiliation) ?? "—" : "Guest (unverified)"],
    ["I.D. number", firstFilled(profile.student_employee_id, "—")],
    ["Course / program", firstFilled(programLabel(profile.course), "—")],
    ["College / department", firstFilled(collegeLabel(profile.department), "—")],
    ["Campus", lookUp(CAMPUS_LABELS, profile.campus) ?? profile.campus ?? "—"],
    ["Contact number", firstFilled(profile.contact, "—")],
    ["Birthday", firstFilled(profile.birthday, "—")],
    ["Account status", <span key="s" className="capitalize">{profile.account_status ?? "active"}</span>],
    ["Joined", profile.created_at ? formatDateTime(profile.created_at) : "—"],
  ]

  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-4">
        <div className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-lg font-bold text-primary">
          {profile.avatar_url
            ? <Image src={profile.avatar_url} alt="" fill className="object-cover" sizes="56px" />
            : firstFilled(profile.full_name, "U").split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase()}
        </div>
        <div className="min-w-0">
          <p className="font-serif text-lg font-semibold text-foreground">{firstFilled(profile.full_name, "Unnamed user")}</p>
          <VerifiedBadge verified={profile.is_identity_verified} affiliation={profile.affiliation} className="mt-1" />
        </div>
      </div>
      <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-col border-b border-border/60 pb-2">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/** Inline preview of an uploaded verification document (image / PDF / Word). */
export function DocumentPreview({ label, url, path }: { label: string; url: string | null; path: string | null }) {
  const ext = (path ?? "").split(".").pop()?.toLowerCase() ?? ""
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground"><FileText className="size-4 text-primary" />{label}</p>
      {!path ? (
        <p className="text-sm text-muted-foreground">Not uploaded.</p>
      ) : !url ? (
        <p className="text-sm text-destructive">Could not load this file. Make sure <code>scripts/8_verification_storage.sql</code> has been run.</p>
      ) : ["jpg", "jpeg", "png", "webp", "gif"].includes(ext) || ext === "pdf" ? (
        // Small preview; "View" opens it large (components/admin/document-viewer.tsx)
        <DocumentViewer label={label} url={url} kind={ext === "pdf" ? "pdf" : "image"} />
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">Word document ({ext.toUpperCase()}). Download it to view.</p>
          <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">
            <Download className="size-3.5" aria-hidden />Open / download
          </a>
        </div>
      )}
    </div>
  )
}
