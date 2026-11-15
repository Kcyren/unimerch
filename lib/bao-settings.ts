import { createClient } from "@/lib/supabase/server"

/** Section 6 — BAO-controlled global royalty rate applied to new logo products. */
export async function getGlobalRoyaltyPercentage(): Promise<number> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("bao_settings")
    .select("global_royalty_percentage")
    .eq("id", 1)
    .maybeSingle()
  if (error) throw new Error(`Could not load the BAO royalty rate: ${error.message}`)
  const rate = data?.global_royalty_percentage == null ? NaN : Number(data.global_royalty_percentage)
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error("The BAO royalty rate is missing or invalid. Contact BAO to correct the settings.")
  return rate
}
