"use server"

import { createClient as createServiceClient } from "@supabase/supabase-js"
import { attempt } from "@/lib/action-result"
import { createClient } from "@/lib/supabase/server"

/**
 * "Only 10 of your 20 arrived — take them now" (scripts/77). Splitting an order copies order lines,
 * which the checkout checks would refuse for a buyer, so the database function only runs with the
 * server key — after this checks that the signed-in person is the buyer of that offer's order.
 */
async function takePreorderOfferImpl(offerId: string): Promise<string> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")
  // Visible to the buyer only through their own order (row level security). Two plain reads: an offer
  // links to two orders (order_id and the split-off new_order), so an embedded join is ambiguous.
  const { data: offer } = await supabase.from("preorder_offers").select("id, status, order_id").eq("id", offerId).maybeSingle()
  const { data: own } = offer
    ? await supabase.from("orders").select("buyer_id").eq("id", offer.order_id as string).maybeSingle()
    : { data: null }
  if (!offer || own?.buyer_id !== user.id) throw new Error("Offer not found.")
  if (offer.status !== "pending") throw new Error("This offer is no longer open.")

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Missing service role configuration.")
  const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data, error } = await service.rpc("take_preorder_offer", { p_offer: offerId, p_buyer: user.id })
  if (error) throw new Error(error.message)
  return String(data)
}

export async function takePreorderOffer(offerId: string) {
  return await attempt(() => takePreorderOfferImpl(offerId))
}
