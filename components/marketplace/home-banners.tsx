import { createClient } from "@/lib/supabase/server"
import { storefrontHref } from "@/lib/storefront-theme"
import { BannerCarousel, type HomeBanner } from "./banner-carousel"
import { firstFilled } from "@/lib/first-filled"

/** Loads banners that are running right now (RLS only returns those inside their start/end window). */
export async function HomeBanners() {
  const supabase = await createClient()
  const query = (columns: string) => supabase.from("store_banners").select(columns).order("ends_at", { ascending: true }).limit(10)
  let { data, error } = await query("id, title, subtitle, image_url, image_position, link_url, seller_id, ends_at")
  // image_position arrives with scripts/51; until then show photos centred
  if (error) ({ data, error } = await query("id, title, subtitle, image_url, link_url, seller_id, ends_at"))
  const rows = (data ?? []) as unknown as { id: string; title: string; subtitle: string | null; image_url: string | null; image_position?: string | null; link_url: string | null; seller_id: string; ends_at: string }[] // empty until scripts/26 runs

  const storeIds = [...new Set(rows.map((b) => b.seller_id))]
  const { data: stores } = storeIds.length
    ? await supabase.from("seller_profiles").select("id, org_name").in("id", storeIds)
    : { data: [] as { id: string; org_name: string }[] }
  const names = new Map((stores ?? []).map((s) => [s.id, s.org_name]))

  const banners: HomeBanner[] = rows.map((b) => ({
    id: b.id,
    title: b.title,
    subtitle: b.subtitle,
    image_url: b.image_url,
    image_position: b.image_position ?? null,
    ends_at: b.ends_at,
    href: firstFilled(b.link_url, storefrontHref(b.seller_id)),
    store: names.get(b.seller_id) ?? null,
  }))
  return <BannerCarousel banners={banners} />
}
