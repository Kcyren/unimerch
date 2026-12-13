import type { SizeGuide } from "@/lib/size-guide"
import type { Nullable } from "@/lib/types"

// What a row of these tables looks like, for code that reads a whole row (select *).
// A `?` column came with a later script, so an older database may not have it.

/** public.products, as a store reads its own */
export type StoreProduct = {
  id: string
  seller_id: string
  name: string
  description: string | null
  category: string
  price: number
  stock: number
  status: string
  badge: string
  image_url: string | null
  images: string[] | null
  bao_comment: string | null
  is_restricted: boolean | null
  allowed_roles: string[] | null
  created_at: string
  updated_at?: string
  sku?: string | null
  tags?: string[] | null
  variations?: string[] | null
  price_max?: number | null
  sell_until?: string | null
  has_logo?: boolean | null
  supply_office_collab?: boolean | null
  preorder_limit?: number | null
  max_per_buyer?: number | null
  payment_modes?: string[] | null
  size_guide?: Nullable<SizeGuide>
  pulled_reason?: string | null
  is_royalty_product?: boolean | null
  royalty_percentage?: number | null
  final_price?: number | null
}

/** public.verification_requests */
export type VerificationRequest = {
  id: string
  user_id: string
  full_name: string | null
  student_employee_id: string | null
  department: string | null
  course: string | null
  claimed_affiliation: string
  document_url: string | null
  cor_url: string | null
  status: string
  note: string | null
  review_reason: string | null
  created_at: string
  previous_request?: string | null
  fix_items?: string[] | null
}
