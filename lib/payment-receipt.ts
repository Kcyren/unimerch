import type { SupabaseClient } from "@supabase/supabase-js"
import { must } from "@/lib/must"
import { firstFilled } from "@/lib/first-filled"

/**
 * Two screenshots of one payment (e.g. GCash "Transaction Details" + the "Send Money" receipt) joined
 * top to bottom into one picture, so the order keeps a single receipt the store sees whole.
 */
export async function joinScreenshots(files: File[]): Promise<File> {
  if (files.length < 2) return files[0]
  // A picture the browser can't open (unusual format) never blocks the order: the first one is sent
  return await joinOrThrow(files).catch(() => files[0])
}

async function joinOrThrow(files: File[]): Promise<File> {
  const images = await Promise.all(files.map((f) => createImageBitmap(f)))
  const width = Math.min(1080, Math.max(...images.map((i) => i.width)))
  const heights = images.map((i) => Math.round(i.height * (width / i.width)))
  const gap = 16
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = heights.reduce((a, b) => a + b, 0) + gap * (images.length - 1)
  const ctx = must(canvas.getContext("2d"))
  ctx.fillStyle = "#ffffff"
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  let y = 0
  images.forEach((img, i) => { ctx.drawImage(img, 0, y, width, heights[i]); y += heights[i] + gap })
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't join the screenshots."))), "image/jpeg", 0.9))
  return new File([blob], "gcash-receipt.jpg", { type: "image/jpeg" })
}

export async function uploadPaymentReceipt(supabase: SupabaseClient, receipt: File): Promise<string> {
  const ext = firstFilled(receipt.name.split(".").pop(), "jpg")
  const path = `receipts/${crypto.randomUUID()}.${ext}`
  const bucket = supabase.storage.from("order-receipts")
  const { error } = await bucket.upload(path, receipt)
  if (error) {
    console.error("Could not upload payment receipt", error)
    throw new Error("Your payment receipt could not be uploaded. Please try again.")
  }
  return bucket.getPublicUrl(path).data.publicUrl
}
