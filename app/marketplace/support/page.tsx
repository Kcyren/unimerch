import { redirect } from "next/navigation"
import { getCurrentUser } from "@/lib/auth"
import { SupportChat } from "@/components/support/support-chat"

export default async function SupportPage({ searchParams }: { searchParams: Promise<{ t?: string; order?: string }> }) {
  const { t, order } = await searchParams
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login")

  return (
    <div className="mx-auto max-w-3xl px-4 py-4 sm:px-6 sm:py-6">
      <h1 className="font-serif text-2xl font-semibold tracking-tight">Chat Support</h1>
      <p className="mt-1 text-sm text-muted-foreground">Tell us what&apos;s wrong and an admin will reply here.</p>
      <div className="mb-4 mt-1.5 h-px bg-linear-to-r from-gold/60 via-gold/20 to-transparent" />
      <SupportChat initialId={t ?? null} initialOrder={order ?? null} />
    </div>
  )
}
