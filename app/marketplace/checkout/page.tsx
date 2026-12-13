"use client"

import Image from "@/components/ui/smart-image"
import Link from "next/link"
import { use, useState, useRef, useEffect, useMemo } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import {
  MapPin,
  CreditCard,
  QrCode,
  Banknote,
  Upload,
  CheckCircle2,
  ChevronRight,
  Edit2,
  AlertCircle,
  Loader2,
  ShoppingBag,
  AlertTriangle,
  Clock,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { lineKey, useCart } from "@/lib/cart-context"
import { clearBuyNowItem, shopKey, useBuyNowItem } from "@/lib/buy-now"
import { PAYMENT_METHOD_MODE, PAYMENT_MODES, commonPaymentModes, parsePaymentModes, type PaymentMode } from "@/lib/product-pricing"
import { submitOrder } from "./actions"
import { useSaleQuote } from "@/lib/use-sale-quote"
import { LinePrice, SavingsRow } from "@/components/marketplace/sale-price"
import { validateFullName } from "@/lib/profile-rules"
import { CAMPUS_LABELS } from "@/lib/roles"
import { unwrap } from "@/lib/action-result"
import { collegeLabel, programLabel } from "@/lib/campus-catalog"
import { joinScreenshots, uploadPaymentReceipt } from "@/lib/payment-receipt"
import { typedReceipt } from "@/lib/gcash-receipt"
import { halfOf } from "@/lib/gcash-match"
import { ReceiptScan, type ScannedReceipt } from "@/components/payments/receipt-scan"
import { gcashMask } from "@/components/store/gcash-accounts"
import { GcashPayHelp } from "@/components/payments/gcash-pay-help"
import { StorePickupRules } from "@/components/orders/pickup-rules"
import { copySavedIdForStore, idPhotoError, idPhotoUrl, saveIdToProfile, uploadIdForStore } from "@/lib/preorder-id"
import { lookUp } from "@/lib/look-up"
import { firstFilled } from "@/lib/first-filled"

const BADGE_STYLES: Record<string, string> = {
  "Available":    "bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Pre-Order":    "bg-gold/15 text-amber-800 border border-gold/30 dark:text-gold",
  "Interest Check": "bg-primary/10 text-primary border border-primary/20",
}

const PAYMENT_METHODS = [
  { id: "gcash", label: "GCash (QR Code)", icon: QrCode,    recommended: true },
  { id: "cash",  label: "Cash (Walk-in)",  icon: Banknote },
]

export default function CheckoutPage({ searchParams }: { searchParams: Promise<{ buy?: string }> }) {
  const router = useRouter()
  const { items: cartItems, loaded: cartLoaded, removeItems } = useCart()
  // ?buy=1: "Buy" / "Buy Now" on one product — check out only that item, never the cart's
  const buyMode = use(searchParams).buy === "1"
  const heldItem = useBuyNowItem()
  const buyItem = buyMode ? heldItem ?? null : null
  const buyLoaded = heldItem !== undefined
  const loaded = buyMode ? buyLoaded : cartLoaded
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
  const allowedModes = commonPaymentModes(items.map((i) => productModes[i.id] ?? PAYMENT_MODES))
  const methodAllowed = (id: string) => allowedModes.includes(PAYMENT_METHOD_MODE[id])
  const availableMethods = PAYMENT_METHODS.filter((m) => methodAllowed(m.id))
  const payment = methodAllowed(paymentChoice) ? paymentChoice : availableMethods[0]?.id ?? "cash"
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
  const profileProblem = !buyer ? null
    : buyer.account_status === "suspended" || buyer.account_status === "banned" ? "Your account is restricted and can't place orders."
    : validateFullName(buyer.full_name) ?? (!buyer.contact ? "Add your contact number so the seller can reach you." : null)
  const [sellerQrs, setSellerQrs] = useState<{ sellerId: string; orgName: string; qrUrl: string }[]>([])
  /** The store's GCash account to pay into (scripts/96: up to 3, moved on near the monthly limit) */
  const [gcashAccount, setGcashAccount] = useState<{ id: string; account_name: string | null; number: string; qr_url: string } | null>(null)
  /** What was read from the receipt screenshot (the buyer types nothing) */
  const [scanned, setScanned] = useState<ScannedReceipt | null>(null)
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
  const preOrderReady = !hasPreOrder || verifiedBuyer || !!idFile || !!savedIdPath

  // Store sales (scripts/53): the same prices the server will charge
  const saleLines = useMemo(() => items.map((i) => ({ productId: i.id, sellerId: i.sellerId, unitPrice: i.price, quantity: i.quantity })), [items])
  const { quotes, total: subtotal, saved, ready: pricesReady } = useSaleQuote(saleLines)
  // What the buyer sends now: half of a pre-order when they chose to pay half online
  const payOnline = payment !== "cash"
  const halfNow = hasPreOrder && payOnline && paymentPlan === "half"
  const dueNow = halfNow ? halfOf(subtotal) : subtotal
  // A screenshot read clearly that shows the wrong amount or another number stops the order (full
  // payment or 50% alike); "read wrong" lets the buyer send it for the store to check by hand
  const peso2 = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const storeNumber = gcashAccount?.number ?? null
  const receiptMismatch = !noScreenshot && scanned ? [
    scanned.amount != null && Math.abs(scanned.amount - dueNow) > 0.004 ? `Your screenshot shows ${peso2(scanned.amount)}, but ${peso2(dueNow)} is due${halfNow ? " (50% down payment)" : ""}.` : null,
    scanned.toNumber && storeNumber && scanned.toNumber !== storeNumber ? `It was sent to ${scanned.toNumber}, not to the store's GCash ${storeNumber}.` : null,
  ].filter((x): x is string => !!x) : []
  // Chose full payment but sent exactly half, and the store lets buyers pick: offer to switch to 50%
  const halfAmount = halfOf(subtotal)
  const paidHalfInstead = hasPreOrder && payOnline && planChoice && paymentPlan === "full"
    && ((!noScreenshot && scanned?.amount != null && Math.abs(scanned.amount - halfAmount) <= 0.004)
      || (noScreenshot && !!typedResult && "fields" in typedResult && typedResult.fields.amount != null && Math.abs(typedResult.fields.amount - halfAmount) <= 0.004))
  const typedWrongAmount = !!typedResult && "fields" in typedResult && typedResult.fields.amount != null && Math.abs(typedResult.fields.amount - dueNow) > 0.004
  const gcashReady = noScreenshot
    ? !!typedResult && "fields" in typedResult && !typedWrongAmount
    : receipts.length > 0 && !scanning && (receiptMismatch.length === 0 || readWrong)
  const canPlace = !submitting && !profileProblem && (payment !== "gcash" || (gcashReady && pricesReady)) && preOrderReady
  const placeLabel = hasPreOrder ? "Pre-Order" : payment === "gcash" ? "Send Receipt & Place Order" : "Place Order"

  // Which GCash account to pay into: the first one still under 90% of its monthly limit (scripts/96).
  // Before that script runs, the store's single QR (sellerQrs) is used.
  const gcashStore = items.find((i) => i.sellerId)?.sellerId ?? null
  // Once the buyer has paid (proof uploaded or a Reference No. typed), the account they were shown stays:
  // switching to 50% or a sale price loading must not show them a different number to pay into
  const accountKept = !!gcashAccount && (receipts.length > 0 || (noScreenshot && typed.ref.trim() !== ""))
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
    if (payment === "gcash" && !gcashReady) return
    if (items.length === 0 || shopCount > 1 || !preOrderReady || penaltyShops.length > 0) return
    setSubmitting(true)
    setOrderError(null)
    try {
      // Pre-order: the I.D. photo goes to private storage only this shop's staff can open
      let idPath: string | undefined
      if (hasPreOrder && (idFile || (savedIdPath && !verifiedBuyer))) {
        const supabase = createClient()
        const { data: { user } } = await supabase.auth.getUser()
        const storeId = items[0].sellerId
        if (!user || !storeId) throw new Error("Please sign in again.")
        if (idFile) {
          idPath = await uploadIdForStore(supabase, storeId, user.id, idFile, idFile.name)
          // Keep it for next time (guests); a failure here doesn't stop the order
          if (!verifiedBuyer && saveIdForNext) await saveIdToProfile(supabase, user.id, idFile, idFile.name, savedIdPath).catch(() => null)
        } else if (savedIdPath) {
          idPath = await copySavedIdForStore(supabase, savedIdPath, storeId, user.id)
        }
      }
      let receiptUrl: string | undefined
      if (payment === "gcash" && !noScreenshot && receipts.length) {
        receiptUrl = await uploadPaymentReceipt(createClient(), await joinScreenshots(receipts))
      }
      const receiptFields = noScreenshot && typedResult && "fields" in typedResult ? typedResult.fields : scanned
      const { orderIds } = unwrap(await submitOrder({ items: items.map((i) => ({ id: i.id, sellerId: i.sellerId, name: i.name, seller: i.seller, price: i.price, image: i.image, quantity: i.quantity, variant: i.variant, variantId: i.variantId })), paymentMethod: payment, receiptUrl, total: subtotal, ...(hasPreOrder ? { idPath, paymentPlan: payOnline ? paymentPlan : undefined } : {}),
        ...(payment === "gcash" ? { receipt: { accountId: gcashAccount?.id ?? null, typed: noScreenshot, ...(receiptFields ?? {}) } } : {}) }))
      setPlaced(true)
      if (buyMode) clearBuyNowItem()
      else removeItems(items.map(lineKey))
      router.replace(`/marketplace/order-success?orders=${orderIds.join(",")}`)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : ""
      // A dropped connection shows as "fetch failed": say what happened, the order wasn't placed
      setOrderError(/fetch failed|network|Failed to fetch|timeout/i.test(message)
        ? "Couldn't reach the server just now, so the order wasn't placed. Check your connection and try again."
        : message || "Failed to place order. Please try again.")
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
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <ShoppingBag className="mx-auto size-12 text-muted-foreground/40" />
        <p className="mt-4 text-sm text-muted-foreground">
          {buyMode ? "Nothing to check out. Tap Buy on a product to start." : cartItems.length === 0 ? "Your cart is empty." : "No items selected for checkout."}
        </p>
        <Button asChild className="mt-4 gap-2 bg-primary text-primary-foreground hover:bg-primary/90">
          <Link href={toMarket ? "/marketplace" : "/marketplace/cart"}>{toMarket ? "Browse Marketplace" : "Back to Cart"}</Link>
        </Button>
      </div>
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
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-serif text-sm font-semibold text-foreground sm:text-base">
                <MapPin className="size-4 text-primary" />
                Buyer Information
              </h2>
              <Link href="/marketplace/account" className="flex items-center gap-1 text-xs font-medium text-gold hover:underline">
                <Edit2 className="size-3.5" />Edit
              </Link>
            </div>
            <div className="mt-3 h-px bg-linear-to-r from-gold/40 to-transparent" />
            <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              {[
                ["Full Name", buyer?.full_name],
                ["I.D. Number", buyer?.student_employee_id],
                ["Course", programLabel(buyer?.course)],
                ["College", collegeLabel(buyer?.department)],
                ["Contact", buyer?.contact],
                ["Campus", buyer?.campus],
                ["Pickup Method", "Walk-in (SSU Campus)"],
              ].map(([k, v]) => (
                <div key={k}>
                  <p className="text-xs text-muted-foreground">{k}</p>
                  <p className={v ? "font-medium text-foreground" : buyer ? "font-medium text-amber-700 dark:text-amber-300" : "text-muted-foreground"}>
                    {buyer ? firstFilled(v, "Not set") : "Loading…"}
                  </p>
                </div>
              ))}
            </div>
            {profileProblem && (
              <p className="mt-4 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>{profileProblem} <Link href="/marketplace/account" className="font-semibold underline">Update your profile</Link></span>
              </p>
            )}
            {corOnly && (
              <p className="mt-4 flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>You&apos;re verified with your <strong>COR only</strong> (no I.D. yet). The shop sees your COR; bring it, printed or on your phone, when you pick up.
                  {" "}<Link href="/verify?update=1" className="font-semibold underline">Add your I.D.</Link></span>
              </p>
            )}
          </section>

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
                      <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", BADGE_STYLES[item.badge] ?? BADGE_STYLES.Available)}>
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
          {hasPreOrder && (
            <section className="rounded-2xl border border-gold/30 bg-gold/8 p-5 shadow-sm">
              <h2 className="flex items-center gap-2 font-serif text-sm font-semibold text-foreground sm:text-base">
                <Clock className="size-4 text-gold" />
                Pre-Order Details
              </h2>
              <div className="mt-2 h-px bg-linear-to-r from-gold/40 to-transparent" />

              {preOrderShop && (
                <dl className="mt-4 space-y-1 rounded-xl border border-border bg-card p-3 text-xs">
                  <div className="flex gap-2"><dt className="w-24 shrink-0 text-muted-foreground">Shop</dt><dd className="font-semibold text-foreground">{preOrderShop.name}</dd></div>
                  <div className="flex gap-2"><dt className="w-24 shrink-0 text-muted-foreground">Store hours</dt>
                    <dd className="whitespace-pre-line text-foreground">{firstFilled(preOrderShop.storeHours, "Not posted yet. Message the seller before visiting.")}</dd></div>
                  {preOrderShop.location && <div className="flex gap-2"><dt className="w-24 shrink-0 text-muted-foreground">Pick up at</dt><dd className="whitespace-pre-line text-foreground">{preOrderShop.location}</dd></div>}
                </dl>
              )}

              {/* 1. I.D. (verified buyers: already on file; guests: their saved I.D.) */}
              {!verifiedBuyer && savedIdPath && !idFile ? (
                <div className="mt-4">
                  <p className="text-sm font-medium text-foreground">Your I.D.</p>
                  <div className="mt-2 flex items-center gap-3 rounded-xl border border-border p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {savedIdUrl && <img src={savedIdUrl} alt="Your saved I.D." className="h-14 w-24 rounded-lg border border-border object-cover" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">Using your saved I.D.</p>
                      <p className="text-xs text-muted-foreground">Only this shop sees it. Change it anytime in Settings.</p>
                    </div>
                    <button type="button" onClick={() => idRef.current?.click()} className="shrink-0 text-xs font-medium text-primary hover:underline">Use a different photo</button>
                  </div>
                </div>
              ) : null}
              {verifiedBuyer && !idFile ? (
                <div className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-300/60 bg-emerald-50 p-3 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                  {corOnly
                    ? <p><span className="font-semibold">Your verified COR is shared with the shop</span> (you have no I.D. on file yet). Bring your COR, printed or on your phone, when you pick up.</p>
                    : <p><span className="font-semibold">Your verified I.D. is shared with the shop.</span> No need to upload one again.</p>}
                </div>
              ) : (
              <div className={cn("mt-4", !verifiedBuyer && savedIdPath && !idFile && "hidden")}>
                <p className="text-sm font-medium text-foreground">Your I.D. *</p>
                <p className="text-xs text-muted-foreground">A clear photo of your School ID or any valid I.D. The shop checks it before confirming your pre-order. Only this shop can see it.</p>
                <input ref={idRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    const problem = idPhotoError(file)
                    if (problem) { setOrderError(problem); return }
                    setIdFile(file)
                    setIdPreview(URL.createObjectURL(file))
                  }} />
                {idPreview ? (
                  <div className="mt-2 flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={idPreview} alt="Your I.D." className="h-20 w-32 rounded-lg border border-border object-cover" />
                    <button type="button" onClick={() => idRef.current?.click()} className="text-xs font-medium text-primary hover:underline">Replace photo</button>
                  </div>
                ) : (
                  <button type="button" onClick={() => idRef.current?.click()}
                    className="mt-2 flex w-full flex-col items-center gap-1.5 rounded-xl border-2 border-dashed border-gold/40 py-5 transition-colors hover:border-gold/70 hover:bg-gold/5">
                    <Upload className="size-6 text-gold/60" />
                    <span className="text-sm font-medium text-foreground">Upload a photo of your I.D.</span>
                    <span className="text-xs text-muted-foreground">JPG, PNG or WEBP, up to 5 MB</span>
                  </button>
                )}
                {idFile && !verifiedBuyer && (
                  <label className="mt-2 flex items-center gap-2 text-xs">
                    <input type="checkbox" className="size-4 accent-primary" checked={saveIdForNext} onChange={(e) => setSaveIdForNext(e.target.checked)} />
                    Save this I.D. for next time
                  </label>
                )}
                {!verifiedBuyer && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    <Link href="/verify" className="font-medium text-primary hover:underline">Get verified</Link> and you won&apos;t need to send an I.D. at all.
                  </p>
                )}
              </div>
              )}

              {/* 2. How it works + penalty warning */}
              <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
                <li>Pay the <span className="font-medium text-foreground">full amount or half</span> online now, or pay at the shop&apos;s counter (walk-in).{" "}
                  <span className="font-medium text-foreground">Paid pre-orders are served first</span>, in the order they were placed.</li>
                <li>The shop checks your I.D. and confirms your payment.</li>
                <li>When your items arrive, the shop marks your pre-order <span className="font-medium text-foreground">Ready for Pick Up</span> and you&apos;re notified to choose your pick-up day: today or within {preOrderShop?.claimDays ?? 7} days.</li>
                <li>Settle any balance before you claim it. Bring the same I.D. and your order number.</li>
              </ol>
              <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>
                  Paying at the counter? If you don&apos;t pick it up by the end of the pick-up day you choose, the pre-order is <span className="font-semibold">cancelled</span> and a{" "}
                  <span className="font-semibold">₱{(preOrderShop?.penalty ?? 10).toLocaleString()} penalty</span> is added to your account. You won&apos;t be able to buy from {preOrderShop?.name ?? "this shop"} until it&apos;s paid.
                </span>
              </p>
            </section>
          )}

          {/* In-stock orders: the pick-up window and penalty, before paying (pre-orders explain it above) */}
          {!hasPreOrder && shopCount === 1 && items[0]?.sellerId && <StorePickupRules storeId={items[0].sellerId} open />}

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
            {hasPreOrder && payOnline && (
              <div className="mt-4 rounded-xl border border-primary bg-primary/5 p-3">
                {planChoice ? (
                  <div role="radiogroup" aria-label="Pre-order payment" className="mb-2 grid grid-cols-2 gap-2">
                    {([["half", "50% downpayment"], ["full", "Full payment"]] as const).map(([v, l]) => (
                      <button key={v} type="button" role="radio" aria-checked={paymentPlan === v} onClick={() => setPaymentPlan(v)}
                        className={cn("rounded-lg border px-3 py-2 text-xs font-medium", paymentPlan === v ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted")}>{l}</button>
                    ))}
                  </div>
                ) : (
                  <span className="block text-sm font-medium text-foreground">{paymentPlan === "half" ? "50% downpayment" : "Full payment"} (set by {preOrderShop?.name ?? "the shop"})</span>
                )}
                <span className="block font-serif text-lg font-bold text-gold">₱{dueNow.toLocaleString()}</span>
                <span className="block text-[11px] text-muted-foreground">{paymentPlan === "half" ? "Pay the balance before you claim it" : "Nothing left to pay on pick-up"}</span>
              </div>
            )}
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
          {payment === "gcash" && (
            <section className="rounded-2xl border border-primary/15 bg-card p-5 shadow-sm">
              <h2 className="font-serif text-sm font-semibold text-foreground sm:text-base">GCash Payment</h2>
              <div className="mt-2 h-px bg-linear-to-r from-gold/40 to-transparent" />

              {/* Seller QR — hidden unless the seller's e-wallet QR is active (Section 8) */}
              <div className="mt-4 flex flex-col items-center gap-3">
                {gcashAccount ? (
                  <div className="flex flex-col items-center gap-2">
                    <div className="relative size-44 overflow-hidden rounded-2xl border border-border bg-muted/40">
                      <Image src={gcashAccount.qr_url} alt={`GCash QR of ${gcashAccount.number}`} fill className="object-contain" sizes="176px" unoptimized />
                    </div>
                    <p className="text-center text-xs text-muted-foreground">
                      Pay to <span className="font-mono font-semibold text-foreground">{gcashAccount.number}</span>
                      {gcashAccount.account_name && <> · <span className="font-mono">{gcashMask(gcashAccount.account_name)}</span></>}
                    </p>
                  </div>
                ) : sellerQrs.length > 0 ? (
                  sellerQrs.map((s) => (
                    <div key={s.sellerId} className="flex flex-col items-center gap-2">
                      <div className="relative size-44 overflow-hidden rounded-2xl border border-border bg-muted/40">
                        <Image src={s.qrUrl} alt={`${s.orgName} GCash QR`} fill className="object-contain" sizes="176px" unoptimized />
                      </div>
                      <p className="text-xs font-medium text-muted-foreground">{s.orgName}</p>
                    </div>
                  ))
                ) : (
                  <div className="flex size-44 items-center justify-center rounded-2xl border-2 border-dashed border-primary/30 bg-muted/40">
                    <div className="text-center">
                      <QrCode className="mx-auto size-16 text-primary/30" />
                      <p className="mt-1 text-[10px] font-medium text-muted-foreground">QR Code Placeholder</p>
                      <p className="text-[10px] text-muted-foreground">Seller hasn&apos;t uploaded an e-wallet QR yet</p>
                      <p className="mt-1 px-2 text-[10px] font-medium text-foreground">Choose Cash (Walk-in) to pay at the counter, or message the shop for their GCash number.</p>
                    </div>
                  </div>
                )}
                <p className="text-sm font-semibold text-foreground">Scan to Pay via GCash</p>
                {gcashAccount ? (
                  <GcashPayHelp qrUrl={gcashAccount.qr_url} number={gcashAccount.number} amount={pricesReady ? dueNow : null} label={gcashAccount.number} />
                ) : sellerQrs.map((s) => (
                  <GcashPayHelp key={s.sellerId} qrUrl={s.qrUrl} amount={sellerQrs.length === 1 && pricesReady ? dueNow : null} label={s.orgName} />
                ))}
              </div>

              {/* Instructions */}
              <ol className="mt-5 space-y-2">
                {[
                  "Open GCash on your phone",
                  gcashAccount ? `Scan the QR code above, or send to ${gcashAccount.number}` : 'Tap "Pay QR" and scan the code above',
                  pricesReady
                    ? `Send exactly ₱${dueNow.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${halfNow ? " (half of your pre-order)" : ""}: not more, not less`
                    : "Checking sale prices… the exact amount to send shows in a moment",
                  "Take a screenshot of the GCash receipt or the Transaction Details (the screen with the Ref No.). You can add both",
                  "Upload it below. Nothing to type: we read the Ref No. and amount (and the date and time when shown)",
                ].map((step, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm text-muted-foreground">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">{i + 1}</span>
                    {step}
                  </li>
                ))}
              </ol>

              {/* Upload receipt: one or two screenshots of the same payment */}
              <input ref={fileRef} type="file" accept="image/*" onChange={handleReceiptChange} className="hidden" />
              {!noScreenshot && (
                <div className="mt-5">
                  {receiptPreviews.length ? (
                    <div className="space-y-2">
                      <div className={cn("grid gap-2", receiptPreviews.length > 1 && "grid-cols-2")}>
                        {receiptPreviews.map((src, i) => (
                          <div key={src} className="relative">
                            <Image src={src} alt={`Payment screenshot ${i + 1}`} width={400} height={200} className="max-h-72 w-full rounded-xl border border-border object-contain" />
                            <div className="absolute right-2 top-2 flex items-center gap-1.5 rounded-full bg-emerald-500 px-2.5 py-1">
                              <CheckCircle2 className="size-3.5 text-white" />
                              <span className="text-[11px] font-semibold text-white">{i === 0 ? "Receipt uploaded" : "2nd screenshot"}</span>
                            </div>
                            <button type="button" aria-label={`Remove screenshot ${i + 1}`}
                              onClick={() => { setReceipts((cur) => cur.filter((_, j) => j !== i)); setReceiptPreviews((cur) => cur.filter((_, j) => j !== i)) }}
                              className="absolute left-2 top-2 flex size-7 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80">
                              <X className="size-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                      <button type="button" onClick={() => fileRef.current?.click()}
                        className="w-full rounded-xl border border-border py-2 text-xs text-muted-foreground hover:bg-muted">
                        {receiptPreviews.length < 2 ? "+ Add a 2nd screenshot (optional, e.g. Transaction Details)" : "Replace the 2nd screenshot"}
                      </button>
                    </div>
                  ) : (
                    <button type="button" onClick={() => fileRef.current?.click()}
                      className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-gold/40 py-8 transition-colors hover:border-gold/70 hover:bg-gold/5">
                      <Upload className="size-7 text-gold/60" />
                      <span className="text-sm font-medium text-foreground">Upload payment receipt</span>
                      <span className="text-xs text-muted-foreground">JPG, PNG — tap to browse. You can add 2 (receipt + Transaction Details)</span>
                    </button>
                  )}
                </div>
              )}

              {!noScreenshot && receipts.length > 0 && (
                <div className="mt-3">
                  <ReceiptScan files={receipts} mismatchShownElsewhere
                    expected={{ amount: dueNow, number: gcashAccount?.number ?? null, name: gcashAccount?.account_name ?? null }}
                    onScanned={(fields, busy) => { setScanned(fields); setScanning(busy) }} />
                  {!scanning && receiptMismatch.length > 0 && (
                    <div role="alert" className="mt-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs">
                      <p className="font-semibold text-destructive">This payment doesn&apos;t match, so the order can&apos;t be placed yet</p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-destructive">{receiptMismatch.map((m) => <li key={m}>{m}</li>)}</ul>
                      {paidHalfInstead ? (
                        <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
                          <p>You sent exactly 50% ({peso2(halfAmount)}). This shop also takes a 50% down payment: pay the rest before you claim it.</p>
                          <button type="button" onClick={() => setPaymentPlan("half")}
                            className="mt-2 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90">Switch to 50% down payment</button>
                        </div>
                      ) : <p className="mt-1.5 text-muted-foreground">Send exactly {peso2(dueNow)} to {storeNumber ?? "the store's GCash"} and upload that receipt.</p>}
                      <label className="mt-2 flex items-start gap-2 text-foreground">
                        <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={readWrong} onChange={(e) => setReadWrong(e.target.checked)} />
                        <span>My screenshot was read wrong: send it and let the store check it by hand</span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {/* No screenshot (paid at a store, or couldn't save it): type the Reference No. and amount */}
              <div className="mt-4 rounded-xl border border-border p-3">
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={noScreenshot} onChange={(e) => setNoScreenshot(e.target.checked)} />
                  <span><span className="font-medium">I can&apos;t upload a screenshot</span>
                    <span className="block text-xs text-muted-foreground">Paid at a store or outlet, or couldn&apos;t save the receipt? Type the Reference No. and amount instead.</span></span>
                </label>
                {noScreenshot && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label htmlFor="gcash-ref" className="text-xs font-medium">Reference No. *</label>
                      <Input id="gcash-ref" inputMode="numeric" autoComplete="off" placeholder="e.g. 0047 485 355295" maxLength={20}
                        value={typed.ref} onChange={(e) => setTyped((t) => ({ ...t, ref: e.target.value }))} className="mt-1" />
                    </div>
                    <div>
                      <label htmlFor="gcash-amount" className="text-xs font-medium">Amount sent (₱) *</label>
                      <Input id="gcash-amount" inputMode="decimal" placeholder={dueNow.toFixed(2)}
                        value={typed.amount} onChange={(e) => setTyped((t) => ({ ...t, amount: e.target.value }))} className="mt-1" />
                    </div>
                    <div>
                      <label htmlFor="gcash-at" className="text-xs font-medium">Date and time paid (optional)</label>
                      <Input id="gcash-at" type="datetime-local" value={typed.paidAt} onChange={(e) => setTyped((t) => ({ ...t, paidAt: e.target.value }))} className="mt-1" />
                    </div>
                    {typedResult && "error" in typedResult && (typed.ref || typed.amount) && (
                      <p role="alert" className="text-xs text-destructive sm:col-span-2">{typedResult.error}</p>
                    )}
                    {paidHalfInstead && (
                      <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200 sm:col-span-2">
                        You sent exactly 50% ({peso2(halfAmount)}). This shop also takes a 50% down payment.{" "}
                        <button type="button" onClick={() => setPaymentPlan("half")} className="font-semibold underline">Switch to 50% down payment</button>
                      </div>
                    )}
                    {!paidHalfInstead && typedResult && "fields" in typedResult && typedResult.fields.amount != null && Math.abs(typedResult.fields.amount - dueNow) > 0.004 && (
                      <p role="alert" className="text-xs text-amber-800 dark:text-amber-300 sm:col-span-2">₱{dueNow.toFixed(2)} is due{halfNow ? " (50% down payment)" : ""}. Type the exact amount you sent; a different amount can&apos;t be used to order.</p>
                    )}
                    <p className="text-xs text-muted-foreground sm:col-span-2">It&apos;s confirmed when the store loads its GCash history and finds this Reference No. with the exact amount. Paid from a bank? Type the GCash Reference No. if you have it; otherwise the store checks it by hand.</p>
                  </div>
                )}
              </div>

              {!gcashReady && !scanning && !noScreenshot && (
                <div className="mt-3 flex items-start gap-2 rounded-lg bg-destructive/5 p-3 text-xs text-destructive">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                  Please upload your GCash receipt before placing the order.
                </div>
              )}

              {/* Pay here, without scrolling back up: what's due and the order button (phones have the bottom bar) */}
              <div className="mt-5 hidden items-center justify-between gap-4 rounded-xl border border-border bg-muted/30 p-3 lg:flex">
                <div className="text-sm">
                  <p className="text-muted-foreground">{halfNow ? "Pay now (50% down payment)" : "Pay now"} · Total {peso2(subtotal)}</p>
                  <p className="text-xl font-bold text-gold">{peso2(dueNow)}</p>
                </div>
                <Button onClick={() => { void handlePlaceOrder() }} size="lg" disabled={!canPlace} className="gap-2 bg-primary text-primary-foreground hover:bg-primary/90">
                  {submitting ? <><Loader2 className="size-4 animate-spin" /> Placing Order...</> : <>{placeLabel}<ChevronRight className="size-4" /></>}
                </Button>
              </div>
              {orderError && (
                <div className="mt-3 hidden items-start gap-2 rounded-lg bg-destructive/10 p-3 text-xs text-destructive lg:flex">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />{orderError}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right — summary */}
        <div className="lg:w-72 xl:w-80">
          <div className="sticky top-24 space-y-4">
            <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
              <h2 className="font-serif text-sm font-semibold text-foreground sm:text-base">Payment Summary</h2>
              <div className="mt-2 h-px bg-linear-to-r from-gold/40 to-transparent" />
              <div className="mt-4 space-y-2.5 text-sm">
                <div className="flex justify-between text-muted-foreground">
                  <span>Subtotal ({items.reduce((s, i) => s + i.quantity, 0)} items)</span>
                  <span>₱{subtotal.toLocaleString()}</span>
                </div>
                <SavingsRow saved={saved} />
                <div className="flex justify-between text-muted-foreground">
                  <span>Shipping</span>
                  <span className="text-emerald-700 dark:text-emerald-400">Free</span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Payment Method</span>
                  <span className="font-medium text-foreground capitalize">
                    {PAYMENT_METHODS.find(p => p.id === payment)?.label.split(" ")[0]}
                  </span>
                </div>
                <div className="border-t border-dashed border-border pt-3">
                  <div className="flex justify-between">
                    <span className="font-bold text-foreground">Total</span>
                    <span className="text-xl font-bold text-gold">₱{subtotal.toLocaleString()}</span>
                  </div>
                  {halfNow && (
                    <div className="mt-1.5 flex justify-between text-xs">
                      <span className="text-muted-foreground">Pay now (half)</span>
                      <span className="font-semibold text-foreground">₱{dueNow.toLocaleString()}</span>
                    </div>
                  )}
                </div>
              </div>

              {orderError && (
                <div className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />{orderError}
                </div>
              )}

              <Button
                onClick={() => { void handlePlaceOrder() }}
                size="lg"
                className="mt-5 w-full gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
                disabled={!canPlace}
              >
                {submitting ? <><Loader2 className="size-4 animate-spin" /> Placing Order...</> : <>{hasPreOrder ? "Pre-Order" : payment === "gcash" ? "Send Receipt & Place Order" : "Place Order"}<ChevronRight className="size-4" /></>}
              </Button>

              <p className="mt-3 text-center text-[11px] text-muted-foreground">
                {hasPreOrder ? "The shop checks your I.D. and payment. You'll choose your pick-up day once it's ready." : "Your order will be reviewed by the seller."}
              </p>
            </div>
          </div>
        </div>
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
            {submitting ? <Loader2 className="size-4 animate-spin" /> : hasPreOrder ? "Pre-Order" : payment === "gcash" ? "Pay & Order" : "Place Order"}
          </Button>
        </div>
      </div>
    </div>
  )
}
