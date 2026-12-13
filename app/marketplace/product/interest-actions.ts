"use server"

import { attempt } from "@/lib/action-result"
import { createClient } from "@/lib/supabase/server"
import { revalidatePath } from "next/cache"

export async function setProductInterest(productId: string, interested: boolean) {
  return await attempt(async () => {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) throw new Error("Please sign in to express interest.")
    const query = supabase.from("product_interests")
    const { error } = interested
      ? await query.upsert({ product_id: productId, user_id: user.id }, { onConflict: "product_id,user_id", ignoreDuplicates: true })
      : await query.delete().eq("product_id", productId).eq("user_id", user.id)
    if (error) throw new Error(`Could not update your interest: ${error.message}`)
    revalidatePath(`/marketplace/product/${productId}`)
    revalidatePath("/seller/products")
    revalidatePath("/supply-office/products")
    revalidatePath("/supply-branch/products")
  })
}
