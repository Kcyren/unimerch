"use server"

import { createClient as createServiceClient } from "@supabase/supabase-js"
import { attempt } from "@/lib/action-result"
import { assertDashboard } from "@/lib/dashboards"
import { logAudit } from "@/lib/admin"

type Unused = { bucket: string; name: string; bytes: number; created_at: string }

/** Product and banner photos nothing uses any more, older than 7 days (scripts/58). Main Admin only. */
async function findUnused() {
  const { supabase, userId } = await assertDashboard("verification", "members")
  const { data, error } = await supabase.rpc("unused_storage_files", { p_min_age: "7 days" })
  if (error) throw new Error(/unused_storage_files/.test(error.message) ? "Photo cleanup needs scripts/58_results_unread_cleanup_push.sql. Run it in Supabase first." : error.message)
  return { supabase, userId, files: (data ?? []) as Unused[] }
}

async function previewUnusedPhotosImpl() {
  const { supabase, files } = await findUnused()
  const url = (f: Unused) => supabase.storage.from(f.bucket).getPublicUrl(f.name).data.publicUrl
  return {
    count: files.length,
    bytes: files.reduce((n, f) => n + Number(f.bytes || 0), 0),
    sample: files.slice(-12).reverse().map((f) => ({ name: f.name, url: url(f) })),
  }
}

/** Deletes exactly the files that are still unused right now (the list is checked again first). */
async function deleteUnusedPhotosImpl() {
  const { supabase, userId, files } = await findUnused()
  if (files.length === 0) return { deleted: 0 }
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Missing service role configuration.")
  const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  let deleted = 0
  for (const bucket of [...new Set(files.map((f) => f.bucket))]) {
    const names = files.filter((f) => f.bucket === bucket).map((f) => f.name)
    for (let i = 0; i < names.length; i += 100) {
      const { data, error } = await service.storage.from(bucket).remove(names.slice(i, i + 100))
      if (error) throw new Error(`Stopped after ${deleted} photos: ${error.message}`)
      deleted += data?.length ?? 0
    }
  }
  await logAudit(supabase, userId, { action: "storage_cleanup", reason: `Deleted ${deleted} unused photos` })
  return { deleted }
}

export async function previewUnusedPhotos() { return await attempt(previewUnusedPhotosImpl) }
export async function deleteUnusedPhotos() { return await attempt(deleteUnusedPhotosImpl) }
