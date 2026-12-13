"use client"

import Image from "@/components/ui/smart-image"
import Link from "next/link"
import { use, useState, useRef, useEffect, useMemo } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { CreditCard, Banknote, Loader2, AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { lineKey, useCart } from "@/lib/cart-context"
import { clearBuyNowItem, shopKey, useBuyNowItem } from "@/lib/buy-now"
import { PAYMENT_METHOD_MODE, PAYMENT_MODES, commonPaymentModes, parsePaymentModes, type PaymentMode } from "@/lib/product-pricing"
import { submitOrder } from "./actions"
import { useSaleQuote } from "@/lib/use-sale-quote"
import { LinePrice } from "@/components/marketplace/sale-price"
import { validateFullName } from "@/lib/profile-rules"
import { CAMPUS_LABELS } from "@/lib/roles"
import { unwrap } from "@/lib/action-result"
import { joinScreenshots, uploadPaymentReceipt } from "@/lib/payment-receipt"
import { typedReceipt } from "@/lib/gcash-receipt"
import { halfOf } from "@/lib/gcash-match"
import { type ScannedReceipt } from "@/components/payments/receipt-scan"
import { copySavedIdForStore, idPhotoUrl, saveIdToProfile, uploadIdForStore } from "@/lib/preorder-id"
import { lookUp } from "@/lib/look-up"
import { firstFilled } from "@/lib/first-filled"
import type { ReceiptFields } from "@/lib/gcash-receipt"
import type { CartItem } from "@/lib/cart-context"
import { checkReadyToPlace, GcashPayment } from "@/app/marketplace/checkout/gcash-payment"
import { PAYMENT_METHODS, PreOrderDetails, BuyerInformation, PaymentPlanChoice, NothingToCheckOut, WalkInPickupRules, ShortPlaceOrderLabel, PaymentSummary } from "@/app/marketplace/checkout/sections"
import type { Nullable, Nullish } from "@/lib/types"

const BADGE_STYLES: Record<string, string> = {
  "Available":    "bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Pre-Order":    "bg-gold/15 text-amber-800 border border-gold/30 dark:text-gold",
  "Interest Check": "bg-primary/10 text-primary border border-primary/20",
}

function buyerProfileProblem(buyer: { full_name: string; student_employee_id: string; course: string; department: string; contact: string; campus: string; account_status: string } | null) {
  const profileProblem = !buyer ? null
    : buyer.account_status === "suspended" || buyer.account_status === "banned" ? "Your account is restricted and can't place orders."
    : validateFullName(buyer.full_name) ?? (!buyer.contact ? "Add your contact number so the seller can reach you." : null)
  return profileProblem
}

function gcashStoreToPay({ items, gcashAccount, receipts, noScreenshot, typed }: { items: CartItem[]; gcashAccount: { id: string; account_name: string | null; number: string; qr_url: string } | null; receipts: File[]; noScreenshot: boolean; typed: { ref: string; amount: string; paidAt: string } }) {
  const gcashStore = items.find((i) => i.sellerId)?.sellerId ?? null
  // Once the buyer has paid (proof uploaded or a Reference No. typed), the account they were shown stays:
  // switching to 50% or a sale price loading must not show them a different number to pay into
  const accountKept = !!gcashAccount && (receipts.length > 0 || (noScreenshot && typed.ref.trim() !== ""))
  return { gcashStore, accountKept }
}

function allowedPayments(allowedModes: PaymentMode[], paymentChoice: string) {
  const methodAllowed = (id: string) => allowedModes.includes(PAYMENT_METHOD_MODE[id])
  const availableMethods = PAYMENT_METHODS.filter((m) => methodAllowed(m.id))
  const payment = methodAllowed(paymentChoice) ? paymentChoice : availableMethods[0]?.id ?? "cash"
  return { availableMethods, payment }
}

function checkoutSource(buyMode: boolean, heldItem: Nullish<CartItem>, cartLoaded: boolean) {
  const buyItem = buyMode ? heldItem ?? null : null
  const buyLoaded = heldItem !== undefined
  const loaded = buyMode ? buyLoaded : cartLoaded
  return { buyItem, loaded }
}

function isIdReady({ hasPreOrder, verifiedBuyer, idFile, savedIdPath }: { hasPreOrder: boolean; verifiedBuyer: boolean; idFile: File | null; savedIdPath: string | null }) {
  const preOrderReady = !hasPreOrder || verifiedBuyer || !!idFile || !!savedIdPath
  return preOrderReady
}

function amountDue({ payment, hasPreOrder, paymentPlan, subtotal }: { payment: string; hasPreOrder: boolean; paymentPlan: "full" | "half"; subtotal: number }) {
  const payOnline = payment !== "cash"
  const halfNow = hasPreOrder && payOnline && paymentPlan === "half"
  const dueNow = halfNow ? halfOf(subtotal) : subtotal
  return { payOnline, halfNow, dueNow }
}

/** What the receipt says: typed in when there is no screenshot, or read from the screenshot */
function sentReceipt(typed: Nullable<ReturnType<typeof typedReceipt>>, scanned: Nullable<ReceiptFields>): Partial<ReceiptFields> {
  return (typed && "fields" in typed ? typed.fields : scanned) ?? {}
}

/** A pre-order's I.D. photo goes to private storage only this shop's staff can open */
async function sendPreOrderId({ storeId, idFile, savedIdPath, keepForNext }: { storeId: string | undefined; idFile: File | null; savedIdPath: string | null; keepForNext: boolean }): Promise<string | undefined> {
  if (!idFile && !savedIdPath) return undefined
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || !storeId) throw new Error("Please sign in again.")
  if (!idFile) return savedIdPath ? await copySavedIdForStore(supabase, savedIdPath, storeId, user.id) : undefined
  const idPath = await uploadIdForStore(supabase, storeId, user.id, idFile, idFile.name)
  // Keep it for next time (guests); a failure here doesn't stop the order
  if (keepForNext) await saveIdToProfile(supabase, user.id, idFile, idFile.name, savedIdPath).catch(() => null)
  return idPath
}

/** What to tell the buyer when the order wasn't placed. A dropped connection shows as "fetch failed". */
function orderErrorText(err: unknown): string {
  const message = err instanceof Error ? err.message : ""
  return /fetch failed|network|Failed to fetch|timeout/i.test(message)
    ? "Couldn't reach the server just now, so the order wasn't placed. Check your connection and try again."
    : firstFilled(message, "Failed to place order. Please try again.")
}

export default function CheckoutPage({ searchParams }: { searchParams: Promise<{ buy?: string }> }) {
  const router = useRouter()
  const { items: cartItems, loaded: cartLoaded, removeItems } = useCart()
  // ?buy=1: "Buy" / "Buy Now" on one product — check out only that item, never the cart's
  const buyMode = use(searchParams).buy === "1"
  const heldItem = useBuyNowItem()
  const { buyItem, loaded } = checkoutSource(buyMode, heldItem, cartLoaded)
  // Otherwise only the items ticked in the cart are checked out
  const items = useMemo(
    () => (buyMode ? (buyItem ? [buyItem] : []) : cartItems.filter((i) => i.selected !== false)),
    [buyMode, buyItem, cartItems],
  )
  // One shop per checkout, so the buyer pays one seller one amount
  const shopCount = new Set(items.map(shopKey)).size
  const hasPreOrder = items.some((i) => i.badge === "Pre-Order")
  // Pre-orders are checked out on their own, with an I.D. check; paid online (full or half) or walk-in
  const mixedPreOrder = hasPreOrder && items.some((i) => i.badge !== "Pre-Order")
  const [paymentChoice, setPayment] = useState("gcash")
  // Each product says how it may be paid (walk-in at the counter, online, or both — scripts/27);
  // checkout offers only the methods every item allows.
  const [productModes, setProductModes] = useState<Record<string, PaymentMode[]>>({})
  const productIdsKey = [...new Set(items.map((i) => i.id))].sort().join(",")
  useEffect(() => {
    if (!productIdsKey) return
    const supabase = createClient()
    supabase.from("products").select("id, payment_modes").in("id", productIdsKey.split(",")).then(({ data, error }) => {
      if (error) return // column not created yet: every method stays available
      setProductModes(Object.fromEntries(data.map((p) => [p.id, parsePaymentModes(p.payment_modes)])))
    })
  }, [productIdsKey])
  const allowedModes = commonPaymentModes(items.map((i) => lookUp(productModes, i.id) ?? PAYMENT_MODES))
  const { availableMethods, payment } = allowedPayments(allowedModes, paymentChoice)
  const [preOrderStores, setPreOrderStores] = useState<{ id: string; name: string; storeHours: string | null; claimDays: number; location: string | null; penalty: number; downpayment: 0 | 50 | 100 }[]>([])
  // Pre-order paid online: the full amount or half now (paid pre-orders are served first)
  const [paymentPlan, setPaymentPlan] = useState<"full" | "half">("full") // set by the shop's downpayment, or picked by the buyer
  const [planChoice, setPlanChoice] = useState(false) // the shop lets the buyer choose 50% or full
  const [idFile, setIdFile] = useState<File | null>(null)
  const [idPreview, setIdPreview] = useState<string | null>(null)
  const idRef = useRef<HTMLInputElement>(null)
  // Verified buyers don't upload an I.D.: the shop sees the one the Verification Admin approved
  const [verifiedBuyer, setVerifiedBuyer] = useState(false)
  const [corOnly, setCorOnly] = useState(false)
  // Guests: an I.D. saved in Settings is attached automatically (scripts/50)
  const [savedIdPath, setSavedIdPath] = useState<string | null>(null)
  const [savedIdUrl, setSavedIdUrl] = useState<string | null>(null)
  const [saveIdForNext, setSaveIdForNext] = useState(true)
  useEffect(() => {
    let active = true
    const supabase = createClient()
    void supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return
      const { data } = await supabase.from("profiles").select("is_identity_verified").eq("id", user.id).maybeSingle()
      if (active) setVerifiedBuyer(!!data?.is_identity_verified)
      if (data?.is_identity_verified) {
        // First-years verified with the COR only (no I.D. yet): the COR is their proof
        const { data: approved } = await supabase.from("verification_requests").select("document_url, cor_url")
          .eq("user_id", user.id).eq("status", "approved").order("updated_at", { ascending: false }).limit(1).maybeSingle()
        if (active) setCorOnly(!!approved && !approved.document_url && !!approved.cor_url)
      }
      const { data: saved } = await supabase.from("profiles").select("saved_id_path").eq("id", user.id).maybeSingle() // errors before scripts/50
      const path = (saved?.saved_id_path as string | null) ?? null
      if (!active || !path) return
      setSavedIdPath(path)
      setSavedIdUrl(await idPhotoUrl(supabase, path))
    })
    return () => { active = false }
  }, [])
  // Unpaid penalties with this checkout's shop block ordering from it (scripts/29)
  const [penaltyShops, setPenaltyShops] = useState<{ name: string; amount: number }[]>([])
  // GCash: one or two screenshots (e.g. "Transaction Details" + the "Send Money" receipt), or — when
  // the buyer can't upload one (paid at a store, couldn't save it) — the Reference No. and amount typed in
  const [receipts, setReceipts] = useState<File[]>([])
  const [receiptPreviews, setReceiptPreviews] = useState<string[]>([])
  const [noScreenshot, setNoScreenshot] = useState(false)
  const [typed, setTyped] = useState({ ref: "", amount: "", paidAt: "" })
  const [submitting, setSubmitting] = useState(false)
  const [orderError, setOrderError] = useState<string | null>(null)
  // Set once the order is placed so emptying the cart doesn't flash "Your cart is empty" before the redirect
  const [placed, setPlaced] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [buyer, setBuyer] = useState<{ full_name: string; student_employee_id: string; course: string; department: string; contact: string; campus: string; account_status: string } | null>(null)
  // Orders need a real name, a contact number and an account in good standing.
  const profileProblem = buyerProfileProblem(buyer)
  const [sellerQrs, setSellerQrs] = useState<{ sellerId: string; orgName: string; qrUrl: string }[]>([])
  /** The store's GCash account to pay into (scripts/96: up to 3, moved on near the monthly limit) */
  const [gcashAccount, setGcashAccount] = useState<{ id: string; account_name: string | null; number: string; qr_url: string } | null>(null)
  /** What was read from the receipt screenshot (the buyer types nothing) */
  const [scanned, setScanned] = useState<Nullable<ScannedReceipt>>(null)
  const [scanning, setScanning] = useState(false)
  const typedResult = noScreenshot ? typedReceipt(typed) : null
  // "My screenshot was read wrong": the buyer sends it anyway and the store checks it by hand
  const [readWrong, setReadWrong] = useState(false)

  useEffect(() => {
    const supabase = createClient()
    void supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return
      const { data } = await supabase
        .from("profiles")
        .select("full_name, student_employee_id, course, department, contact, campus, account_status")
        .eq("id", user.id)
        .maybeSingle()
      setBuyer({
        full_name: data?.full_name ?? "",
        student_employee_id: data?.student_employee_id ?? "",
        course: data?.course ?? "",
        department: data?.department ?? "",
        contact: data?.contact ?? "",
        campus: data?.campus ? lookUp(CAMPUS_LABELS, data.campus) ?? data.campus : "",
        account_status: data?.account_status ?? "active",
      })
    })
  }, [])

  // Section 8 — checkout logic: only show a seller's QR when their qr_status is active.
  useEffect(() => {
    const sellerIds = [...new Set(items.map((i) => i.sellerId).filter((id): id is string => !!id))]
    const supabase = createClient()
    let query = supabase
      .from("seller_profiles")
      .select("id, org_name, gcash_qr_url, qr_status")
      .eq("qr_status", "active")
    if (sellerIds.length > 0) query = query.in("id", sellerIds)
    query.then(({ data }) => {
      const rows = sellerIds.length === 0 ? [] : (data ?? [])
      setSellerQrs(
        rows
          .filter((s) => !!s.gcash_qr_url)
          .map((s) => ({ sellerId: s.id, orgName: s.org_name, qrUrl: s.gcash_qr_url as string })),
      )
    })
  }, [items])

  useEffect(() => {
    const ids = [...new Set(items.filter((i) => i.badge === "Pre-Order" && i.sellerId).map((i) => i.sellerId as string))]
    if (ids.length === 0) return
    const supabase = createClient()
    type Row = { id: string; org_name: string | null; pickup_location?: string | null; store_hours?: string | null; claim_window_days?: number | null; preorder_penalty?: number | null; preorder_downpayment?: number | null }
    const load = async (columns: string) => (await supabase.from("seller_profiles").select(columns).in("id", ids)) as unknown as { data: Row[] | null; error: unknown }
    // store_hours / claim_window_days arrive with scripts/22, preorder_penalty with scripts/29, preorder_downpayment with scripts/33
    void load("id, org_name, pickup_location, store_hours, claim_window_days, preorder_penalty, preorder_downpayment").then(async ({ data, error }) => {
      const rows = error
        ? (await load("id, org_name, pickup_location, store_hours, claim_window_days, preorder_penalty")).data ?? (await load("id, org_name, pickup_location, store_hours, claim_window_days")).data ?? (await load("id, org_name")).data
        : data
      setPaymentPlan(rows?.[0]?.preorder_downpayment === 50 ? "half" : "full")
      setPlanChoice(rows?.[0]?.preorder_downpayment === 0)
      setPreOrderStores((rows ?? []).map((s) => ({
        id: s.id,
        name: s.org_name ?? "Campus Seller",
        storeHours: s.store_hours ?? null,
        claimDays: Math.min(7, Math.max(3, s.claim_window_days ?? 7)),
        location: s.pickup_location ?? null,
        penalty: Number(s.preorder_penalty ?? 10),
        downpayment: s.preorder_downpayment === 50 ? 50 : s.preorder_downpayment === 0 ? 0 : 100,
      })))
    })
  }, [items])

  useEffect(() => {
    const ids = [...new Set(items.map((i) => i.sellerId).filter((id): id is string => !!id))]
    if (ids.length === 0) return
    const supabase = createClient()
    void supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return
      const { data, error } = await supabase.from("buyer_penalties").select("store_id, amount, seller_profiles(org_name)")
        .eq("buyer_id", user.id).in("status", ["unpaid", "pending_review"]).in("store_id", ids)
      if (error) return // table arrives with scripts/29
      setPenaltyShops(data.map((p) => {
        const shop = Array.isArray(p.seller_profiles) ? p.seller_profiles[0] : p.seller_profiles
        return { name: (shop as { org_name?: string } | null)?.org_name ?? "this shop", amount: Number(p.amount) }
      }))
    })
  }, [items])

  const preOrderShop = preOrderStores.at(0)
  const preOrderReady = isIdReady({ hasPreOrder, verifiedBuyer, idFile, savedIdPath })

  // Store sales (scripts/53): the same prices the server will charge
  const saleLines = useMemo(() => items.map((i) => ({ productId: i.id, sellerId: i.sellerId, unitPrice: i.price, quantity: i.quantity })), [items])
  const { quotes, total: subtotal, saved, ready: pricesReady } = useSaleQuote(saleLines)
  // What the buyer sends now: half of a pre-order when they chose to pay half online
  const { payOnline, halfNow, dueNow } = amountDue({ payment, hasPreOrder, paymentPlan, subtotal })
  // A screenshot read clearly that shows the wrong amount or another number stops the order (full
  // payment or 50% alike); "read wrong" lets the buyer send it for the store to check by hand
  const peso2 = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const { storeNumber, receiptMismatch, halfAmount, paidHalfInstead, gcashReady, canPlace, placeLabel } = checkReadyToPlace({ gcashAccount, noScreenshot, scanned, dueNow, peso2, halfNow, subtotal, hasPreOrder, payOnline, planChoice, paymentPlan, typedResult, receipts, scanning, readWrong, submitting, profileProblem, payment, pricesReady, preOrderReady })

  // Which GCash account to pay into: the first one still under 90% of its monthly limit (scripts/96).
  // Before that script runs, the store's single QR (sellerQrs) is used.
  const { gcashStore, accountKept } = gcashStoreToPay({ items, gcashAccount, receipts, noScreenshot, typed })
  useEffect(() => {
    if (payment !== "gcash" || !gcashStore || dueNow <= 0 || !pricesReady || accountKept) return
    let cancelled = false
    createClient().rpc("checkout_gcash_account", { p_store: gcashStore, p_amount: dueNow }).then(({ data, error }) => {
      if (cancelled) return
      const row = !error && Array.isArray(data) ? (data[0] as { id: string; account_name: string | null; number: string; qr_url: string } | undefined) : undefined
      setGcashAccount(row ?? null)
    })
    return () => { cancelled = true }
  }, [payment, gcashStore, dueNow, pricesReady, accountKept])

  function handleReceiptChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    // Up to two screenshots of the same payment; a third replaces the second
    setReadWrong(false)
    setReceipts((cur) => [...cur.slice(0, 1), file].slice(-2))
    setReceiptPreviews((cur) => [...cur.slice(0, 1), URL.createObjectURL(file)].slice(-2))
    e.target.value = ""
  }

  async function handlePlaceOrder() {
    const blocked = [payment === "gcash" && !gcashReady, items.length === 0, shopCount > 1, !preOrderReady, penaltyShops.length > 0].some(Boolean)
    if (blocked) return
    setSubmitting(true)
    setOrderError(null)
    try {
      const idPath = hasPreOrder
        ? await sendPreOrderId({ storeId: items[0].sellerId, idFile, savedIdPath: verifiedBuyer ? null : savedIdPath, keepForNext: !verifiedBuyer && saveIdForNext })
        : undefined
      const payGcash = payment === "gcash"
      const receiptUrl = payGcash && !noScreenshot && receipts.length
        ? await uploadPaymentReceipt(createClient(), await joinScreenshots(receipts))
        : undefined
      const { orderIds } = unwrap(await submitOrder({
        items: items.map((i) => ({ id: i.id, sellerId: i.sellerId, name: i.name, seller: i.seller, price: i.price, image: i.image, quantity: i.quantity, variant: i.variant, variantId: i.variantId })),
        paymentMethod: payment, receiptUrl, total: subtotal,
        ...(hasPreOrder ? { idPath, paymentPlan: payOnline ? paymentPlan : undefined } : {}),
        ...(payGcash ? { receipt: { accountId: gcashAccount?.id ?? null, typed: noScreenshot, ...sentReceipt(noScreenshot ? typedResult : null, scanned) } } : {}),
      }))
      setPlaced(true)
      if (buyMode) clearBuyNowItem()
      else removeItems(items.map(lineKey))
      router.replace(`/marketplace/order-success?orders=${orderIds.join(",")}`)
    } catch (err: unknown) {
      setOrderError(orderErrorText(err))
      setSubmitting(false)
    }
  }

  if (placed) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <Loader2 className="mx-auto size-10 animate-spin text-primary" />
        <p className="mt-4 text-sm text-muted-foreground">Order placed! Opening your confirmation…</p>
      </div>
    )
  }

  if (!loaded) {
    return (
      <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
        <div className="h-8 w-56 animate-pulse rounded-lg bg-muted" />
        {[1, 2, 3].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-muted" />)}
      </div>
    )
  }

  if (items.length === 0) {
    const toMarket = buyMode || cartItems.length === 0
    return (
      <NothingToCheckOut buyMode={buyMode} cartItems={cartItems} toMarket={toMarket} />
    )
  }

  if (mixedPreOrder) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <AlertTriangle className="mx-auto size-12 text-amber-500" />
        <p className="mt-4 font-medium text-foreground">Pre-orders are checked out on their own</p>
        <p className="mt-1 text-sm text-muted-foreground">
          A pre-order needs an I.D. check and a pick-up date. Select only the pre-order items in your cart, or only the regular items.
        </p>
        <Button asChild className="mt-4 gap-2 bg-primary text-primary-foreground hover:bg-primary/90">
          <Link href={buyMode ? "/marketplace" : "/marketplace/cart"}>{buyMode ? "Back to Marketplace" : "Back to Cart"}</Link>
        </Button>
      </div>
    )
  }

  if (penaltyShops.length > 0) {
    const total = penaltyShops.reduce((n, p) => n + p.amount, 0)
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <AlertTriangle className="mx-auto size-12 text-destructive" />
        <p className="mt-4 font-medium text-foreground">You have an unpaid penalty with {penaltyShops[0].name}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          A pre-order wasn&apos;t picked up on time, so a ₱{total.toLocaleString()} penalty was added to your account. You can order from this shop again once it&apos;s paid.
        </p>
        <Button asChild className="mt-4 gap-2 bg-primary text-primary-foreground hover:bg-primary/90">
          <Link href="/marketplace/account#penalties">View and pay penalty</Link>
        </Button>
      </div>
    )
  }

  if (availableMethods.length === 0) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <AlertTriangle className="mx-auto size-12 text-amber-500" />
        <p className="mt-4 font-medium text-foreground">These items can&apos;t be paid the same way</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Some selected items are walk-in payment only and others are online only. Check them out separately.
        </p>
        <Button asChild className="mt-4 gap-2 bg-primary text-primary-foreground hover:bg-primary/90">
          <Link href={buyMode ? "/marketplace" : "/marketplace/cart"}>{buyMode ? "Back to Marketplace" : "Back to Cart"}</Link>
        </Button>
      </div>
    )
  }

  if (shopCount > 1) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <AlertTriangle className="mx-auto size-12 text-amber-500" />
        <p className="mt-4 font-medium text-foreground">Check out one shop at a time</p>
        <p className="mt-1 text-sm text-muted-foreground">
          You selected items from {shopCount} shops. Each shop is paid separately, so select items from just one shop in your cart.
        </p>
        <Button asChild className="mt-4 gap-2 bg-primary text-primary-foreground hover:bg-primary/90">
          <Link href="/marketplace/cart">Back to Cart</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl px-4 pb-24 pt-6 sm:px-6 lg:pb-6">
      {/* Header */}
      <div className="mb-6">
        <h1 className="font-serif text-2xl font-semibold tracking-tight text-foreground">Checkout Details</h1>
        <div className="mt-2 h-px bg-linear-to-r from-gold/60 via-gold/20 to-transparent" />
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {/* Left column */}
        <div className="flex-1 space-y-5">
          {/* Buyer info */}
          <BuyerInformation buyer={buyer} profileProblem={profileProblem} corOnly={corOnly} />

          {/* Order summary */}
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <h2 className="font-serif text-sm font-semibold text-foreground sm:text-base">Order Items</h2>
            <div className="mt-2 h-px bg-linear-to-r from-gold/40 to-transparent" />
            <div className="mt-4 space-y-4">
              {/* Order items — from cart context */}
            {items.map((item, index) => (
                <div key={lineKey(item)} className="flex gap-3">
                  <div className="relative size-16 shrink-0 overflow-hidden rounded-lg bg-muted">
                    <Image src={item.image || "/placeholder.jpg"} alt={item.name} fill className="object-cover" sizes="64px" />
                  </div>
                  <div className="flex flex-1 flex-col gap-0.5 min-w-0">
                    <p className="line-clamp-1 text-sm font-medium text-foreground">{item.name}</p>
                    <p className="text-xs text-muted-foreground">{item.seller}</p>
                    <p className="text-xs text-muted-foreground">{item.variant} · Qty: {item.quantity}</p>
                    <div className="mt-1 flex items-center justify-between">
                      <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", lookUp(BADGE_STYLES, item.badge) ?? BADGE_STYLES.Available)}>
                        {item.badge}
                      </span>
                      {quotes[index] ? <LinePrice quote={quotes[index]} quantity={item.quantity} className="text-sm" /> : <span className="text-sm font-bold text-gold">₱{(item.price * item.quantity).toLocaleString()}</span>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Pre-order: pick-up date, I.D. for the shop to check, pay at pick-up, penalty warning */}
          <PreOrderDetails hasPreOrder={hasPreOrder} preOrderShop={preOrderShop} verifiedBuyer={verifiedBuyer} savedIdPath={savedIdPath} idFile={idFile} savedIdUrl={savedIdUrl} idRef={idRef} corOnly={corOnly} setOrderError={setOrderError} setIdFile={setIdFile} setIdPreview={setIdPreview} idPreview={idPreview} saveIdForNext={saveIdForNext} setSaveIdForNext={setSaveIdForNext} />

          {/* In-stock orders: the pick-up window and penalty, before paying (pre-orders explain it above) */}
          <WalkInPickupRules hasPreOrder={hasPreOrder} shopCount={shopCount} items={items} />

          {/* Payment method */}
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <h2 className="flex items-center gap-2 font-serif text-sm font-semibold text-foreground sm:text-base">
              <CreditCard className="size-4 text-primary" />
              Payment Method
            </h2>
            <div className="mt-2 h-px bg-linear-to-r from-gold/40 to-transparent" />
            <div className="mt-4 space-y-2.5">
              {availableMethods.map(({ id, label, icon: Icon, recommended }) => (
                <label
                  key={id}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-xl border p-3.5 transition-all",
                    payment === id
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-primary/30 hover:bg-muted/50",
                  )}
                >
                  <div className={cn(
                    "flex size-4 shrink-0 items-center justify-center rounded-full border-2",
                    payment === id ? "border-gold" : "border-muted-foreground/40",
                  )}>
                    {payment === id && <div className="size-2 rounded-full bg-gold" />}
                  </div>
                  <input type="radio" name="payment" value={id} checked={payment === id} onChange={() => setPayment(id)} className="sr-only" />
                  <Icon className={cn("size-4 shrink-0", payment === id ? "text-primary" : "text-muted-foreground")} />
                  <span className={cn("flex-1 text-sm font-medium", payment === id ? "text-foreground" : "text-muted-foreground")}>
                    {label}
                  </span>
                  {recommended && availableMethods.length > 1 && (
                    <span className="rounded-full bg-gold/20 px-2 py-0.5 text-[10px] font-semibold text-gold">Recommended</span>
                  )}
                </label>
              ))}
            </div>
            {!allowedModes.includes("online") && (
              <p className="mt-3 text-xs text-muted-foreground">This store accepts walk-in payment only for these items.</p>
            )}
            {/* Pre-order paid online: the shop decides how much is paid now */}
            <PaymentPlanChoice hasPreOrder={hasPreOrder} payOnline={payOnline} planChoice={planChoice} paymentPlan={paymentPlan} setPaymentPlan={setPaymentPlan} preOrderShop={preOrderShop} dueNow={dueNow} />
            {payment === "cash" && (
              <p className="mt-3 flex items-start gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
                <Banknote className="mt-0.5 size-4 shrink-0 text-primary" />
                <span>{hasPreOrder
                  ? "Pay in cash at the store's counter, any time before you pick it up. Paid pre-orders are served first."
                  : "Your order is reserved. Pay in cash at the store's counter, and the staff will mark it paid and hand over your items. Bring your I.D. and order number."}</span>
              </p>
            )}
          </section>

          {/* GCash QR + receipt upload */}
          <GcashPayment payment={payment} gcashAccount={gcashAccount} sellerQrs={sellerQrs} pricesReady={pricesReady} dueNow={dueNow} halfNow={halfNow} fileRef={fileRef} handleReceiptChange={handleReceiptChange} noScreenshot={noScreenshot} receiptPreviews={receiptPreviews} setReceipts={setReceipts} setReceiptPreviews={setReceiptPreviews} receipts={receipts} setScanned={setScanned} setScanning={setScanning} scanning={scanning} receiptMismatch={receiptMismatch} paidHalfInstead={paidHalfInstead} peso2={peso2} halfAmount={halfAmount} setPaymentPlan={setPaymentPlan} storeNumber={storeNumber} readWrong={readWrong} setReadWrong={setReadWrong} setNoScreenshot={setNoScreenshot} typed={typed} setTyped={setTyped} typedResult={typedResult} gcashReady={gcashReady} subtotal={subtotal} handlePlaceOrder={handlePlaceOrder} canPlace={canPlace} submitting={submitting} placeLabel={placeLabel} orderError={orderError} />
        </div>

        {/* Right — summary */}
        <PaymentSummary items={items} subtotal={subtotal} saved={saved} payment={payment} halfNow={halfNow} dueNow={dueNow} orderError={orderError} handlePlaceOrder={handlePlaceOrder} canPlace={canPlace} submitting={submitting} hasPreOrder={hasPreOrder} />
      </div>

      {/* Mobile sticky bottom bar */}
      <div className="fixed bottom-16 inset-x-0 z-30 border-t border-border bg-primary px-4 py-3 shadow-lg lg:hidden">
        <div className="mx-auto flex max-w-lg items-center justify-between">
          <div>
            <p className="text-xs text-primary-foreground/70">{halfNow ? `Pay now (50%) · Total ${peso2(subtotal)}` : "Total"}</p>
            <p className="text-lg font-bold text-gold">{peso2(dueNow)}</p>
          </div>
          <Button
            onClick={() => { void handlePlaceOrder() }}
            disabled={!canPlace}
            className="rounded-full bg-gold px-6 font-semibold text-primary hover:bg-gold/80"
          >
            <ShortPlaceOrderLabel submitting={submitting} hasPreOrder={hasPreOrder} payment={payment} />
          </Button>
        </div>
      </div>
    </div>
  )
}
