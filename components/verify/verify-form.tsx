"use client"

import type React from "react"
import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import type { SupabaseClient } from "@supabase/supabase-js"
import { AFFILIATION_LABELS, CAMPUS_LABELS, type Affiliation } from "@/lib/roles"
import { getCollege, getProgram, validateIdentity } from "@/lib/campus-catalog"
import { CampusCollegeProgramFields, type CampusCollegeProgram } from "@/components/forms/campus-college-program"
import { validateFullName } from "@/lib/profile-rules"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Loader2, Upload, FileText, X, AlertCircle } from "lucide-react"
import { confirmAction } from "@/components/ui/confirm"
import { firstFilled } from "@/lib/first-filled"
import type { Fn } from "@/lib/types"

const MEMBER_AFFILIATIONS = (Object.entries(AFFILIATION_LABELS) as [Affiliation, string][]).filter(
  ([v]) => v !== "external",
)

const ACCEPTED = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]
// Some browsers report an empty MIME type for Word files, so the extension is checked too.
const ACCEPTED_EXT = [".jpg", ".jpeg", ".png", ".webp", ".pdf", ".doc", ".docx"]
const MAX_BYTES = 5 * 1024 * 1024 // 5MB

function FixNotice({ fix, previous, canKeep }: { fix: Set<string>; previous: { id: string; documentUrl: string | null; corUrl: string | null; fixItems: string[] } | null; canKeep: Fn<[kind: "id" | "cor"], boolean> }) {
  return (
    fix.size > 0 && (
      <div className="rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
        <p className="font-semibold">Please fix:</p>
        <ul className="mt-1 list-disc pl-5">
          {fix.has("id") && <li>{previous?.documentUrl ? "Your School / employee I.D.: upload a new photo" : "Add your School I.D. now that you have it"}</li>}
          {fix.has("cor") && <li>Your Certificate of Registration (COR): upload a new one</li>}
          {fix.has("details") && <li>Your details: check your name, I.D. number and course</li>}
        </ul>
        {(canKeep("id") || canKeep("cor")) && <p className="mt-1 text-xs">Everything else you sent last time is kept, so you don&apos;t need to upload it again.</p>}
      </div>
    )
  )
}

function FirstYearQuestion({ needsCor, askFirstYear, fix, firstYear, setFirstYear, idOptional }: { needsCor: boolean; askFirstYear: boolean; fix: Set<string>; firstYear: boolean | null; setFirstYear: React.Dispatch<React.SetStateAction<boolean | null>>; idOptional: boolean }) {
  return (
    needsCor && askFirstYear && !fix.has("id") && (
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">Are you a first-year student?</legend>
        <div role="radiogroup" aria-label="First-year student" className="grid grid-cols-2 gap-2">
          {([[true, "Yes, first year"], [false, "No"]] as const).map(([v, l]) => (
            <button key={l} type="button" role="radio" aria-checked={firstYear === v} onClick={() => setFirstYear(v)}
              className={`h-10 rounded-lg border text-sm font-medium transition-colors ${firstYear === v ? "border-primary bg-primary/10 text-foreground" : "border-border hover:bg-muted"}`}>
              {l}
            </button>
          ))}
        </div>
        {idOptional && (
          <p className="rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            No school I.D. yet? You can verify with your <strong>COR only</strong>. Until you add your I.D., your COR is your proof:
            stores see it on your orders, and you show it (printed or on your phone) when you pick up. Add your I.D. any time from Verify.
          </p>
        )}
      </fieldset>
    )
  )
}

/** What is wrong with the typed details, if anything */
function textProblem({ fullName, studentId, affiliation, campus, department, course }: {
  fullName: string; studentId: string; affiliation: Affiliation; campus: string; department: string; course: string
}): string | null {
  const nameError = validateFullName(fullName)
  if (nameError) return nameError
  if (!studentId.trim()) return "Please enter your student / employee ID."
  return campus ? validateIdentity(affiliation, campus, department, course) : "Please select your campus."
}

/** What is missing from the documents, if anything */
function documentProblem({ needsCor, unanswered, hasId, hasCor, confirmed }: { needsCor: boolean; unanswered: boolean; hasId: boolean; hasCor: boolean; confirmed: boolean }): string | null {
  if (needsCor && unanswered) return "Please answer: are you a first-year student?"
  if (!hasId) return "Please attach your school / employee I.D."
  if (needsCor && !hasCor) return "Students must also attach their Certificate of Registration (COR)."
  return confirmed ? null : "Please confirm that your information is true and complete."
}

/** Where a document is saved: last time's file when it's kept, or the new upload (none attached = no path) */
async function storeDocument(supabase: SupabaseClient, { userId, kind, file, kept }: { userId: string; kind: "id" | "cor"; file: File | null; kept: string | null | undefined }): Promise<{ path: string | null; error?: string }> {
  if (kept !== undefined) return { path: kept }
  if (!file) return { path: null }
  // Files are namespaced by user id so storage RLS accepts them.
  const ext = firstFilled(file.name.split(".").pop(), "bin")
  const path = `${userId}/${kind}-${Date.now()}.${ext}`
  const { error } = await supabase.storage.from("verification-docs").upload(path, file, { cacheControl: "3600", upsert: false })
  return error ? { path: null, error: error.message } : { path }
}

/** Uploads the documents, reusing last time's file for the ones being kept */
async function storeDocuments(supabase: SupabaseClient, userId: string, { id, cor }: {
  id: { file: File | null; kept: string | null | undefined; optional: boolean }
  cor: { file: File | null; kept: string | null | undefined; needed: boolean }
}): Promise<{ error: string } | { error: null; idPath: string | null; corPath: string | null }> {
  const idDoc = await storeDocument(supabase, { userId, kind: "id", file: id.file, kept: id.kept })
  const corDoc = cor.needed ? await storeDocument(supabase, { userId, kind: "cor", file: cor.file, kept: cor.kept }) : { path: null }
  // An attached I.D. must upload even when it's optional; none attached is fine only for first-years
  const idFailed = !idDoc.path && (!id.optional || !!id.file)
  if (!idFailed && (!cor.needed || corDoc.path)) return { error: null, idPath: idDoc.path, corPath: corDoc.path }
  const why = corDoc.error ?? idDoc.error
  return { error: `Could not upload your documents${why ? ` (${why})` : ""}. Please try again.` }
}

/** Documents from the last request the person keeps as they are; undefined = they send it again */
function keptDocuments(previous: { documentUrl: string | null; corUrl: string | null } | null, keepId: boolean, keepCor: boolean) {
  return {
    id: keepId ? previous?.documentUrl ?? null : undefined,
    cor: keepCor ? previous?.corUrl ?? null : undefined,
  }
}

/** Saves the request; gives back what went wrong, if anything */
async function sendRequest(supabase: SupabaseClient, row: Record<string, unknown> & { user_id: string }, previousId: string | undefined) {
  // The request belongs to the person's profile. An account whose profile row is missing (its sign-up
  // trigger didn't run) gets one now; users may create their own (scripts/00) and nothing else changes.
  const { data: hasProfile } = await supabase.from("profiles").select("id").eq("id", row.user_id).maybeSingle()
  if (!hasProfile) await supabase.from("profiles").upsert({ id: row.user_id }, { onConflict: "id", ignoreDuplicates: true })
  const { error } = await supabase.from("verification_requests").insert(previousId ? { ...row, previous_request: previousId } : row)
  if (!error?.message.includes("previous_request")) return error
  return (await supabase.from("verification_requests").insert(row)).error // before scripts/49
}

export function VerifyForm({
  userId,
  defaultAffiliation,
  defaultFullName,
  defaultStudentId,
  defaultDepartment,
  defaultCourse,
  defaultCampus,
  defaultBirthday,
  onSubmitted,
  previous = null,
  updating = false,
}: {
  userId: string
  defaultAffiliation: Affiliation
  defaultFullName?: string | null
  defaultStudentId?: string | null
  defaultDepartment?: string | null
  defaultCourse?: string | null
  defaultCampus?: string | null
  defaultBirthday?: string | null
  /** When set, called after a successful submit instead of redirecting to /verify/submitted. */
  onSubmitted?: () => void
  /**
   * The declined / sent-back request (scripts/49). Documents the reviewer did NOT ask to fix can be
   * kept, so a student told "wrong COR" only uploads a new COR.
   */
  previous?: { id: string; documentUrl: string | null; corUrl: string | null; fixItems: string[] } | null
  /** Already verified, sending newer documents: the account isn't touched until the admin approves */
  updating?: boolean
}) {
  const fix = new Set(previous?.fixItems ?? [])
  // Only when the reviewer said what to fix; an unspecified decline asks for everything again
  const canKeep = (kind: "id" | "cor") => !!previous && fix.size > 0 && !fix.has(kind) && !!(kind === "id" ? previous.documentUrl : previous.corUrl)
  const [keepId, setKeepId] = useState(() => canKeep("id"))
  const [keepCor, setKeepCor] = useState(() => canKeep("cor"))
  const router = useRouter()
    const [affiliation, setAffiliation] = useState<Affiliation>(
    defaultAffiliation === "external" ? "student" : defaultAffiliation,
  )
  const [fullName, setFullName] = useState(defaultFullName ?? "")
  const [studentId, setStudentId] = useState(defaultStudentId ?? "")
  // Campus → college → program from the official catalog. Old free-text values aren't on the list,
  // so they start empty and the person picks the matching entry.
  const [place, setPlace] = useState<CampusCollegeProgram>(() => {
    const campus = defaultCampus && defaultCampus in CAMPUS_LABELS ? defaultCampus : ""
    const college = getCollege(defaultDepartment)?.campus === campus ? defaultDepartment ?? "" : ""
    const program = college && getProgram(defaultCourse)?.college === college ? defaultCourse ?? "" : ""
    return { campus, college, program }
  })
  const { campus, college: department, program: course } = place
  const [birthday, setBirthday] = useState(defaultBirthday ?? "")
  const [confirmed, setConfirmed] = useState(false)
  const [idFile, setIdFile] = useState<File | null>(null)
  const [corFile, setCorFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  function validate(f: File): string | null {
    const ext = f.name.slice(f.name.lastIndexOf(".")).toLowerCase()
    if (!ACCEPTED.includes(f.type) && !ACCEPTED_EXT.includes(ext)) {
      return "Please upload an image (JPG, PNG, WEBP), PDF, or Word document (DOC, DOCX)."
    }
    if (f.size > MAX_BYTES) return "File is too large. Maximum size is 5 MB."
    return null
  }

  const needsCor = affiliation === "student"
  // First-year students often have no school I.D. yet: they may verify with the COR only, and the COR
  // is their proof (stores see it on their orders) until they add their I.D.
  // Asked on a first verification only. Updates keep what's on file: COR-only stays COR-only (until
  // they add the I.D.), and someone verified with an I.D. keeps needing one.
  const askFirstYear = !updating
  const [firstYear, setFirstYear] = useState<boolean | null>(() => (previous && !previous.documentUrl && previous.corUrl ? true : updating ? false : null))
  // …except when this request is for adding (or replacing) the I.D.
  const idOptional = needsCor && firstYear === true && !fix.has("id")

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const missing = textProblem({ fullName, studentId, affiliation, campus, department, course })
      ?? documentProblem({ needsCor, unanswered: askFirstYear && !fix.has("id") && firstYear === null, hasId: !!idFile || keepId || idOptional, hasCor: !!corFile || keepCor, confirmed })
    if (missing) {
      setError(missing)
      return
    }

    setLoading(true)
    const supabase = createClient()

    // One account per I.D. number.
    const { data: taken } = await supabase.rpc("id_number_taken", { p_id: studentId.trim() })
    if (taken === true) {
      setError("This I.D. number is already used by another account. Each person may only have one account.")
      setLoading(false)
      return
    }

    const kept = keptDocuments(previous, keepId, keepCor)
    const documents = await storeDocuments(supabase, userId, {
      id: { file: idFile, kept: kept.id, optional: idOptional },
      cor: { file: corFile, kept: kept.cor, needed: needsCor },
    })
    if (documents.error !== null) {
      setError(documents.error)
      setLoading(false)
      return
    }
    const { idPath, corPath } = documents

    const person = {
      full_name: fullName.trim(), student_employee_id: studentId.trim(),
      department: firstFilled(department.trim(), null), course: firstFilled(course.trim(), null),
    }
    const insertError = await sendRequest(supabase, {
      user_id: userId,
      ...person,
      // "cor": a first-year verified with the COR only (no I.D. yet)
      document_type: idPath ? "school_id" : "cor",
      document_url: idPath,
      cor_url: corPath,
      claimed_affiliation: affiliation,
      status: "pending",
    }, previous?.id)

    if (insertError) {
      setError(`Your documents uploaded but we couldn't submit the request (${insertError.message}). Please try again.`)
      setLoading(false)
      return
    }

    // Keep the profile in sync with the identity info just submitted. A verified person's update
    // changes nothing until the Verification Admin approves it (they stay verified meanwhile).
    if (!updating) await supabase
      .from("profiles")
      .update({
        ...person,
        campus,
        birthday: firstFilled(birthday, null),
        verification_status: "pending",
      })
      .eq("id", userId)

    if (onSubmitted) {
      setLoading(false)
      onSubmitted()
      return
    }
    router.push(updating ? "/verify" : "/verify/submitted")
    router.refresh()
  }

  return (
    <form onSubmit={(e) => { void handleSubmit(e) }} className="flex flex-col gap-6" noValidate>
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <FixNotice fix={fix} previous={previous} canKeep={canKeep} />

      {/* First, because it decides what comes next: students need a program and a COR */}
      <div className="flex flex-col gap-2">
        <Label htmlFor="affiliation">Applying as</Label>
        <Select value={affiliation} onValueChange={(v) => setAffiliation(v as Affiliation)}>
          <SelectTrigger id="affiliation" className="w-full max-md:h-10">
            <SelectValue>
              {(v: string) => MEMBER_AFFILIATIONS.find(([value]) => value === v)?.[1] ?? "Select"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {MEMBER_AFFILIATIONS.map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          This determines which restricted items you can buy (e.g. faculty can buy faculty uniforms).
          Students submit their I.D. and COR (first-years without an I.D. yet: the COR only); faculty and staff submit their I.D. only.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="fullName">Full name</Label>
        <input
          id="fullName"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder="As shown on your ID/COR"
          className="h-9 rounded-lg border border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="studentId">Student / employee ID</Label>
        <input
          id="studentId"
          value={studentId}
          onChange={(e) => setStudentId(e.target.value)}
          placeholder="e.g. 2021-00123"
          className="h-9 rounded-lg border border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </div>

      <div className="flex flex-col gap-2">
        <CampusCollegeProgramFields value={place} onChange={setPlace} affiliation={affiliation} idPrefix="verify" />
        <p className="text-xs text-muted-foreground">Choose exactly as on your COR / School ID.</p>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="birthday">Birthday (optional)</Label>
        <input
          id="birthday"
          type="date"
          value={birthday}
          onChange={(e) => setBirthday(e.target.value)}
          className="h-9 rounded-lg border border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </div>


      <FirstYearQuestion needsCor={needsCor} askFirstYear={askFirstYear} fix={fix} firstYear={firstYear} setFirstYear={setFirstYear} idOptional={idOptional} />

      <DocPicker
        label={affiliation === "student" ? (idOptional ? "School I.D. (optional: add it when you get it)" : "School I.D.") : "School / employee I.D."}
        file={idFile}
        onPick={(f) => { const err = validate(f); setError(err); if (!err) setIdFile(f) }}
        onClear={() => setIdFile(null)}
        mustReplace={fix.has("id")}
        kept={keepId}
        onReplaceKept={() => setKeepId(false)}
        onKeep={canKeep("id") ? () => { setKeepId(true); setIdFile(null) } : undefined}
      />

      {needsCor && (
        <DocPicker
          label="Certificate of Registration (COR)"
          file={corFile}
          onPick={(f) => { const err = validate(f); setError(err); if (!err) setCorFile(f) }}
          onClear={() => setCorFile(null)}
          mustReplace={fix.has("cor")}
          kept={keepCor}
          onReplaceKept={() => setKeepCor(false)}
          onKeep={canKeep("cor") ? () => { setKeepCor(true); setCorFile(null) } : undefined}
        />
      )}

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
          className="mt-0.5"
        />
        <span>I confirm that the information above is true and complete, and the uploaded documents are mine.</span>
      </label>

      <Button type="submit" size="lg" disabled={loading}>
        {loading ? (
          <>
            <Loader2 className="size-4 animate-spin" />
            Submitting...
          </>
        ) : (
          "Submit for verification"
        )}
      </Button>
    </form>
  )
}

function DocPicker({
  label,
  file,
  onPick,
  onClear,
  mustReplace = false,
  kept = false,
  onReplaceKept,
  onKeep,
}: {
  label: string
  file: File | null
  onPick: Fn<[f: File]>
  onClear: () => void
  /** The reviewer asked for a new one */
  mustReplace?: boolean
  /** Using the file sent last time */
  kept?: boolean
  onReplaceKept?: () => void
  /** Go back to last time's file */
  onKeep?: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  if (kept) {
    return (
      <div className="flex flex-col gap-2">
        <Label>{label}</Label>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-300/60 bg-emerald-50 px-4 py-3 dark:border-emerald-500/30 dark:bg-emerald-500/10">
          <div className="flex min-w-0 items-center gap-3">
            <FileText className="size-5 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <p className="text-sm">Using the one you sent last time</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onReplaceKept}>Replace</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <Label>{label}{mustReplace && <span className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">Upload a new one</span>}</Label>
      {onKeep && !file && <button type="button" onClick={onKeep} className="self-start text-xs font-medium text-primary hover:underline">Keep the one I sent last time</button>}
      <input
        ref={inputRef}
        type="file"
        accept={[...ACCEPTED, ...ACCEPTED_EXT].join(",")}
        className="sr-only"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f) }}
      />
      {file ? (
        <div className="flex items-center justify-between rounded-lg border border-border bg-muted/50 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <FileText className="size-5 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{file.name}</p>
              <p className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(0)} KB</p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => { void (async () => { if (await confirmAction("Remove this file?")) { onClear(); if (inputRef.current) inputRef.current.value = "" } })() }}
            aria-label="Remove file"
          >
            <X className="size-4" />
          </Button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 px-6 py-8 text-center transition-colors hover:border-primary/50 hover:bg-muted/60"
        >
          <span className="flex size-11 items-center justify-center rounded-full bg-accent/40 text-accent-foreground">
            <Upload className="size-5" />
          </span>
          <span className="text-sm font-medium">Click to upload</span>
          <span className="text-xs text-muted-foreground">Image, PDF, or Word document up to 5 MB</span>
        </button>
      )}
    </div>
  )
}
