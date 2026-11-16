import Link from "next/link"
import { QrCode } from "lucide-react"
import { createClient } from "@/lib/supabase/server"

/**
 * Dashboard home reminder: a shop with no GCash or bank QR can't be paid online, so buyers who pick
 * GCash at checkout only see a blank placeholder. Hidden once a QR is uploaded.
 */
export async function QrReminder({ storeId, shopHref }: { storeId: string | null | undefined; shopHref: string }) {
  if (!storeId) return null
  const supabase = await createClient()
  const { data } = await supabase.from("seller_profiles").select("gcash_qr_url, bank_qr_url").eq("id", storeId).maybeSingle()
  if (!data || data.gcash_qr_url || data.bank_qr_url) return null
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
      <QrCode className="size-5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1"><span className="font-semibold">Upload your GCash QR so buyers can pay online.</span> Until then, buyers can only pay at the counter.</p>
      <Link href={shopHref} className="shrink-0 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800">Add QR code</Link>
    </div>
  )
}
