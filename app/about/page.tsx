import type { Metadata } from "next"
import Link from "next/link"
import { ArrowLeft, BadgeCheck, MessageCircle, PackageCheck, ShieldCheck, Store, Wallet } from "lucide-react"

export const metadata: Metadata = {
  title: "About · UniMerch",
  description: "UniMerch is the official campus marketplace of Sorsogon State University.",
}

const FEATURES = [
  { icon: Store, title: "One campus marketplace", text: "Student organizations, the University Supply Office and its campus branches sell merchandise, uniforms and supplies in one place." },
  { icon: BadgeCheck, title: "Verified members", text: "Students, faculty and staff can verify their identity so restricted, role-based items go to the right people." },
  { icon: PackageCheck, title: "Pick-up on campus", text: "Order online, then claim your items at the seller's pick-up point." },
  { icon: Wallet, title: "Clear payments", text: "Pay by cash on pick-up or by GCash. Pre-order shops may ask for a 50% downpayment or full payment." },
  { icon: MessageCircle, title: "Chat and support", text: "Message sellers about a product, or open Chat Support to reach an admin." },
  { icon: ShieldCheck, title: "Reviewed and monitored", text: "The Business Affairs Office approves listings and monitors royalties; the Verification Admin reviews identities and reports." },
]

export default function AboutPage() {
  return (
    <main className="min-h-dvh bg-background px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-2xl">
        <Link href="/marketplace" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" />UniMerch
        </Link>
        <h1 className="mt-6 font-serif text-2xl font-semibold tracking-tight">About UniMerch</h1>
        <p className="text-sm text-muted-foreground">Sorsogon State University campus marketplace</p>
        <p className="mt-5 text-sm leading-relaxed text-muted-foreground">
          UniMerch is the official online marketplace of Sorsogon State University (SorSU). It brings accredited student organizations,
          the University Supply Office and its branches into one web app, so the SorSU community can find, order and claim campus goods
          without long lines or scattered group chats.
        </p>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl border border-border bg-card p-4">
              <div className="flex size-9 items-center justify-center rounded-xl bg-primary/10"><Icon className="size-4 text-primary" /></div>
              <h2 className="mt-2 text-sm font-semibold">{title}</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{text}</p>
            </div>
          ))}
        </div>
        <p className="mt-8 border-t border-border pt-4 text-sm text-muted-foreground">
          Need help? Open <Link href="/marketplace/support" className="font-medium text-primary hover:underline">Chat Support</Link>. Read our{" "}
          <Link href="/terms" className="font-medium text-primary hover:underline">Terms</Link> and{" "}
          <Link href="/privacy" className="font-medium text-primary hover:underline">Privacy Policy</Link>.
        </p>
      </div>
    </main>
  )
}
