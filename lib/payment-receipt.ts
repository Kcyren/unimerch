import type { SupabaseClient } from "@supabase/supabase-js"

export async function uploadPaymentReceipt(supabase: SupabaseClient, receipt: File): Promise<string> {
  const ext = receipt.name.split(".").pop() || "jpg"
  const path = `receipts/${crypto.randomUUID()}.${ext}`
  const bucket = supabase.storage.from("order-receipts")
  const { error } = await bucket.upload(path, receipt)
  if (error) {
    console.error("Could not upload payment receipt", error)
    throw new Error("Your payment receipt could not be uploaded. Please try again.")
  }
  return bucket.getPublicUrl(path).data.publicUrl
}
