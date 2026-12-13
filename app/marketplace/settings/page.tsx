import Link from "next/link"
import { EmailChange } from "@/components/account/email-change"
import { redirect } from "next/navigation"
import { BadgeCheck, Bell, ChevronRight, Clock, FileText, IdCard, Info, KeyRound, Moon, Phone, ShieldCheck, Smartphone, UserRound } from "lucide-react"
import { InstallAppRow } from "@/components/pwa/install-app"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ThemeSwitch } from "@/components/theme-select"
import { NotificationPreferences } from "@/components/notifications/notification-preferences"
import { BrowserAlertsToggle } from "@/components/notifications/browser-alerts-toggle"
import { PhoneVerification } from "@/components/account/phone-verification"
import { PasswordChange } from "@/components/account/password-change"
import { SavedId } from "@/components/account/saved-id"
import { createClient } from "@/lib/supabase/server"
import { getCurrentUser } from "@/lib/auth"
import { AFFILIATION_LABELS } from "@/lib/roles"
import { PHONE_OTP_ENABLED } from "@/lib/features"
import { lookUp } from "@/lib/look-up"
import { maybe } from "@/lib/maybe"
import type { CurrentUser } from "@/lib/auth"
import type { PostgrestError } from "@supabase/supabase-js"
import type { Nullable } from "@/lib/types"

function Section({ id, title, icon: Icon, children }: { id: string; title: string; icon: React.ElementType; children: React.ReactNode }) {
  return (
    <Card id={id} className="scroll-mt-24 border-primary/10">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 font-serif text-base"><Icon className="size-4 text-primary" /> {title}</CardTitle>
      </CardHeader>
      <CardContent className="divide-y divide-border">{children}</CardContent>
    </Card>
  )
}

function Row({ icon: Icon, label, desc, children }: { icon?: React.ElementType; label: string; desc?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="flex min-w-0 items-center gap-3">
        {Icon && <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/8"><Icon className="size-4 text-primary" /></div>}
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{label}</p>
          {desc && <p className="text-xs text-muted-foreground">{desc}</p>}
        </div>
      </div>
      {children}
    </div>
  )
}

async function loadSettings() {
  const supabase = await createClient()
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login")

  const [{ data: profile }, { data: request }] = await Promise.all([
    supabase.from("profiles").select("affiliation, is_identity_verified").eq("id", user.id).maybeSingle(),
    supabase.from("verification_requests").select("status, review_reason").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ])
  const verified = !!profile?.is_identity_verified
  // Saved I.D. for pre-orders (scripts/50); asked separately so Settings still loads before the script
  const { data: savedId, error: savedIdError } = await supabase.from("profiles").select("saved_id_path").eq("id", user.id).maybeSingle()
  const pending = request?.status === "pending" || request?.status === "under_review"
  return { user, profile, request, verified, savedId, savedIdError, pending }
}

function accountLabels(profile: { affiliation: string | null; is_identity_verified: boolean } | null, user: CurrentUser) {
  const affiliation = lookUp(AFFILIATION_LABELS, profile?.affiliation ?? "external") ?? "Guest"
  const signInMethod = (maybe(user.app_metadata)?.providers as string[] | undefined)?.includes("google") ? "Google" : "Email & password"
  return { affiliation, signInMethod }
}

function SavedIdSection({ verified, savedIdError, user, savedId }: { verified: boolean; savedIdError: Nullable<PostgrestError>; user: CurrentUser; savedId: { saved_id_path: string | null } | null }) {
  return (
    !verified && !savedIdError && (
      <Section id="my-id" title="My I.D. for pre-orders" icon={IdCard}>
        <SavedId userId={user.id} initialPath={(savedId?.saved_id_path as string | null) ?? null} />
        <p className="py-3 text-xs text-muted-foreground">
          Get <Link href="/verify" className="font-medium text-primary hover:underline">verified</Link> and you won&apos;t need to send an I.D. at all: shops see the one the admin approved.
        </p>
      </Section>
    )
  )
}

export default async function SettingsPage() {
  const { user, profile, request, verified, savedId, savedIdError, pending } = await loadSettings()
  const redo = request?.status === "rejected" || request?.status === "needs_resubmission"
  const { affiliation, signInMethod } = accountLabels(profile, user)

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">
      <div className="mb-6">
        <h1 className="font-serif text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Account security, verification, notifications and appearance.</p>
        <div className="mt-3 h-px bg-linear-to-r from-gold/60 via-gold/20 to-transparent" />
      </div>

      <nav aria-label="Settings sections" className="scrollbar-none mb-4 flex gap-2 overflow-x-auto pb-1 text-xs">
        {[["#security", "Account & Security"], ["#verification", "Verification"], ["#notifications", "Notifications"], ["#appearance", "Appearance"], ["#app", "App"], ["#legal", "About & Legal"]].map(([href, label]) => (
          <a key={href} href={href} className="shrink-0 rounded-full border border-border bg-card px-3 py-1 font-medium text-muted-foreground hover:border-primary/30 hover:text-foreground">{label}</a>
        ))}
      </nav>

      <div className="space-y-4">
        <Section id="security" title="Account & Security" icon={KeyRound}>
          <div className="py-3">
            <EmailChange currentEmail={user.email ?? ""} instant={false} googleSignIn={signInMethod === "Google"} />
            <p className="mt-2 text-xs text-muted-foreground">Sign-in: {signInMethod}</p>
          </div>
          <div className="py-3">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-medium"><Phone className="size-4 text-primary" />Phone number</p>
            <p className="mb-3 text-xs text-muted-foreground">
              Sellers use it to reach you about orders.{PHONE_OTP_ENABLED ? " Adding or changing it requires a 6-digit code sent by SMS." : ""}
            </p>
            <PhoneVerification />
          </div>
          <div className="py-3">
            <p className="mb-3 flex items-center gap-1.5 text-sm font-medium"><KeyRound className="size-4 text-primary" />Change password</p>
            <PasswordChange />
          </div>
          <Row icon={UserRound} label="Profile details" desc="Name, I.D. number, course, campus">
            <Link href="/marketplace/account" className="flex items-center gap-1 text-xs font-medium text-primary hover:underline">Edit profile<ChevronRight className="size-3.5" /></Link>
          </Row>
        </Section>

        <Section id="verification" title="Verification" icon={ShieldCheck}>
          <Row
            icon={verified ? BadgeCheck : pending ? Clock : ShieldCheck}
            label={verified ? `Verified ${affiliation}` : pending ? "Verification under review" : redo ? "Verification not approved" : "Not verified"}
            desc={verified
              ? "Your affiliation is confirmed. Restricted items for your role are unlocked."
              : pending ? "The Verification Admin is reviewing your documents."
              : redo ? (request.review_reason ? `Reviewer note: ${request.review_reason}` : "You can reapply with updated documents.")
              : "Students: upload your I.D. and COR. Faculty & staff: upload your I.D. to unlock restricted items."}
          >
            {!verified && !pending && (
              <Button asChild size="sm"><Link href="/verify">{redo ? "Fix & resend" : "Apply for verification"}</Link></Button>
            )}
            {verified && <Button asChild size="sm" variant="outline"><Link href="/verify">My I.D. &amp; COR</Link></Button>}
          </Row>
        </Section>

        <SavedIdSection verified={verified} savedIdError={savedIdError} user={user} savedId={savedId} />

        <Section id="notifications" title="Notifications" icon={Bell}>
          <NotificationPreferences />
          <BrowserAlertsToggle />
          <Row label="Notification inbox" desc="Every order, message and account alert">
            <Link href="/marketplace/notifications" className="flex items-center gap-1 text-xs font-medium text-primary hover:underline">Open<ChevronRight className="size-3.5" /></Link>
          </Row>
        </Section>

        <Section id="appearance" title="Appearance" icon={Moon}>
          <Row label="Dark mode" desc="UniMerch opens in light mode each time you sign in. Turn this on to switch to dark.">
            <ThemeSwitch />
          </Row>
        </Section>

        <Section id="app" title="App" icon={Smartphone}>
          <InstallAppRow />
        </Section>

        <Section id="legal" title="About & Legal" icon={FileText}>
          <Row icon={Info} label="About UniMerch" desc="What UniMerch is and who uses it">
            <Link href="/about" className="text-sm font-medium text-primary hover:underline">View</Link>
          </Row>
          <Row icon={FileText} label="Terms and Conditions" desc="The rules for buying and selling on UniMerch">
            <Link href="/terms" className="text-sm font-medium text-primary hover:underline">View</Link>
          </Row>
          <Row icon={ShieldCheck} label="Privacy Policy" desc="What we collect, why, and your rights">
            <Link href="/privacy" className="text-sm font-medium text-primary hover:underline">View</Link>
          </Row>
        </Section>
      </div>
    </div>
  )
}
