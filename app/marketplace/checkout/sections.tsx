"use client"
import Link from "next/link"
import { MapPin, QrCode, Banknote, Upload, CheckCircle2, Edit2, AlertCircle, Loader2, ShoppingBag, AlertTriangle, Clock } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { SavingsRow } from "@/components/marketplace/sale-price"
import { collegeLabel, programLabel } from "@/lib/campus-catalog"
import { StorePickupRules } from "@/components/orders/pickup-rules"
import { idPhotoError } from "@/lib/preorder-id"
import { firstFilled } from "@/lib/first-filled"
import type { RefObject } from "react"
import type { Dispatch } from "react"
import type { SetStateAction } from "react"
import type { CartItem } from "@/lib/cart-context"
import { PlaceOrderLabel } from "@/app/marketplace/checkout/gcash-payment"

export const PAYMENT_METHODS = [
  { id: "gcash", label: "GCash (QR Code)", icon: QrCode,    recommended: true },
  { id: "cash",  label: "Cash (Walk-in)",  icon: Banknote },
]

function PreOrderIdStep({ verifiedBuyer, idFile, corOnly, savedIdPath, idRef, setOrderError, setIdFile, setIdPreview, idPreview, saveIdForNext, setSaveIdForNext }: { verifiedBuyer: boolean; idFile: File | null; corOnly: boolean; savedIdPath: string | null; idRef: RefObject<HTMLInputElement | null>; setOrderError: Dispatch<SetStateAction<string | null>>; setIdFile: Dispatch<SetStateAction<File | null>>; setIdPreview: Dispatch<SetStateAction<string | null>>; idPreview: string | null; saveIdForNext: boolean; setSaveIdForNext: Dispatch<SetStateAction<boolean>> }) {
  return (
    verifiedBuyer && !idFile ? (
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
    )
  )
}

export function PreOrderDetails({ hasPreOrder, preOrderShop, verifiedBuyer, savedIdPath, idFile, savedIdUrl, idRef, corOnly, setOrderError, setIdFile, setIdPreview, idPreview, saveIdForNext, setSaveIdForNext }: { hasPreOrder: boolean; preOrderShop: { id: string; name: string; storeHours: string | null; claimDays: number; location: string | null; penalty: number; downpayment: 0 | 50 | 100 } | undefined; verifiedBuyer: boolean; savedIdPath: string | null; idFile: File | null; savedIdUrl: string | null; idRef: RefObject<HTMLInputElement | null>; corOnly: boolean; setOrderError: Dispatch<SetStateAction<string | null>>; setIdFile: Dispatch<SetStateAction<File | null>>; setIdPreview: Dispatch<SetStateAction<string | null>>; idPreview: string | null; saveIdForNext: boolean; setSaveIdForNext: Dispatch<SetStateAction<boolean>> }) {
  return (
    hasPreOrder && (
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
        <PreOrderIdStep verifiedBuyer={verifiedBuyer} idFile={idFile} corOnly={corOnly} savedIdPath={savedIdPath} idRef={idRef} setOrderError={setOrderError} setIdFile={setIdFile} setIdPreview={setIdPreview} idPreview={idPreview} saveIdForNext={saveIdForNext} setSaveIdForNext={setSaveIdForNext} />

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
    )
  )
}

export function BuyerInformation({ buyer, profileProblem, corOnly }: { buyer: { full_name: string; student_employee_id: string; course: string; department: string; contact: string; campus: string; account_status: string } | null; profileProblem: string | null; corOnly: boolean }) {
  return (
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
  )
}

export function PaymentPlanChoice({ hasPreOrder, payOnline, planChoice, paymentPlan, setPaymentPlan, preOrderShop, dueNow }: { hasPreOrder: boolean; payOnline: boolean; planChoice: boolean; paymentPlan: "full" | "half"; setPaymentPlan: Dispatch<SetStateAction<"full" | "half">>; preOrderShop: { id: string; name: string; storeHours: string | null; claimDays: number; location: string | null; penalty: number; downpayment: 0 | 50 | 100 } | undefined; dueNow: number }) {
  return (
    hasPreOrder && payOnline && (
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
    )
  )
}

export function NothingToCheckOut({ buyMode, cartItems, toMarket }: { buyMode: boolean; cartItems: CartItem[]; toMarket: boolean }) {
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

export function WalkInPickupRules({ hasPreOrder, shopCount, items }: { hasPreOrder: boolean; shopCount: number; items: CartItem[] }) {
  return !hasPreOrder && shopCount === 1 && items[0]?.sellerId && <StorePickupRules storeId={items[0].sellerId} open />
}

export function ShortPlaceOrderLabel({ submitting, hasPreOrder, payment }: { submitting: boolean; hasPreOrder: boolean; payment: string }) {
  return submitting ? <Loader2 className="size-4 animate-spin" /> : hasPreOrder ? "Pre-Order" : payment === "gcash" ? "Pay & Order" : "Place Order"
}

export function PaymentSummary({ items, subtotal, saved, payment, halfNow, dueNow, orderError, handlePlaceOrder, canPlace, submitting, hasPreOrder }: { items: CartItem[]; subtotal: number; saved: number; payment: string; halfNow: boolean; dueNow: number; orderError: string | null; handlePlaceOrder: () => Promise<void>; canPlace: boolean; submitting: boolean; hasPreOrder: boolean }) {
  return (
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
            <PlaceOrderLabel submitting={submitting} hasPreOrder={hasPreOrder} payment={payment} />
          </Button>

          <p className="mt-3 text-center text-[11px] text-muted-foreground">
            {hasPreOrder ? "The shop checks your I.D. and payment. You'll choose your pick-up day once it's ready." : "Your order will be reviewed by the seller."}
          </p>
        </div>
      </div>
    </div>
  )
}
