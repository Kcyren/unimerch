"use client"

import Image from "@/components/ui/smart-image"
import { QrCode, Upload, CheckCircle2, ChevronRight, AlertCircle, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { halfOf } from "@/lib/gcash-match"
import { ReceiptScan } from "@/components/payments/receipt-scan"
import { gcashMask } from "@/components/store/gcash-accounts"
import { GcashPayHelp } from "@/components/payments/gcash-pay-help"
import type { ReceiptFields } from "@/lib/gcash-receipt"
import type { RefObject } from "react"
import type { Dispatch } from "react"
import type { SetStateAction } from "react"
import type { Fn, Nullable } from "@/lib/types"

function compareReceipt({ gcashAccount, noScreenshot, scanned, dueNow, peso2, halfNow }: { gcashAccount: { id: string; account_name: string | null; number: string; qr_url: string } | null; noScreenshot: boolean; scanned: Nullable<ReceiptFields>; dueNow: number; peso2: Fn<[n: number], string>; halfNow: boolean }) {
  const storeNumber = gcashAccount?.number ?? null
  const receiptMismatch = !noScreenshot && scanned ? [
    scanned.amount != null && Math.abs(scanned.amount - dueNow) > 0.004 ? `Your screenshot shows ${peso2(scanned.amount)}, but ${peso2(dueNow)} is due${halfNow ? " (50% down payment)" : ""}.` : null,
    scanned.toNumber && storeNumber && scanned.toNumber !== storeNumber ? `It was sent to ${scanned.toNumber}, not to the store's GCash ${storeNumber}.` : null,
  ].filter((x): x is string => !!x) : []
  return { storeNumber, receiptMismatch }
}

function comparePayment({ gcashAccount, noScreenshot, scanned, dueNow, peso2, halfNow, subtotal, hasPreOrder, payOnline, planChoice, paymentPlan, typedResult }: { gcashAccount: { id: string; account_name: string | null; number: string; qr_url: string } | null; noScreenshot: boolean; scanned: Nullable<ReceiptFields>; dueNow: number; peso2: Fn<[n: number], string>; halfNow: boolean; subtotal: number; hasPreOrder: boolean; payOnline: boolean; planChoice: boolean; paymentPlan: "full" | "half"; typedResult: { fields: ReceiptFields } | { error: string } | null }) {
  const { storeNumber, receiptMismatch } = compareReceipt({ gcashAccount, noScreenshot, scanned, dueNow, peso2, halfNow })
  // Chose full payment but sent exactly half, and the store lets buyers pick: offer to switch to 50%
  const halfAmount = halfOf(subtotal)
  const paidHalfInstead = hasPreOrder && payOnline && planChoice && paymentPlan === "full"
    && ((!noScreenshot && scanned?.amount != null && Math.abs(scanned.amount - halfAmount) <= 0.004)
      || (noScreenshot && !!typedResult && "fields" in typedResult && typedResult.fields.amount != null && Math.abs(typedResult.fields.amount - halfAmount) <= 0.004))
  return { storeNumber, receiptMismatch, halfAmount, paidHalfInstead }
}

export function checkReadyToPlace({ gcashAccount, noScreenshot, scanned, dueNow, peso2, halfNow, subtotal, hasPreOrder, payOnline, planChoice, paymentPlan, typedResult, receipts, scanning, readWrong, submitting, profileProblem, payment, pricesReady, preOrderReady }: { gcashAccount: { id: string; account_name: string | null; number: string; qr_url: string } | null; noScreenshot: boolean; scanned: Nullable<ReceiptFields>; dueNow: number; peso2: Fn<[n: number], string>; halfNow: boolean; subtotal: number; hasPreOrder: boolean; payOnline: boolean; planChoice: boolean; paymentPlan: "full" | "half"; typedResult: { fields: ReceiptFields } | { error: string } | null; receipts: File[]; scanning: boolean; readWrong: boolean; submitting: boolean; profileProblem: string | null; payment: string; pricesReady: boolean; preOrderReady: boolean }) {
  const { storeNumber, receiptMismatch, halfAmount, paidHalfInstead } = comparePayment({ gcashAccount, noScreenshot, scanned, dueNow, peso2, halfNow, subtotal, hasPreOrder, payOnline, planChoice, paymentPlan, typedResult })
  const typedWrongAmount = !!typedResult && "fields" in typedResult && typedResult.fields.amount != null && Math.abs(typedResult.fields.amount - dueNow) > 0.004
  const gcashReady = noScreenshot
    ? !!typedResult && "fields" in typedResult && !typedWrongAmount
    : receipts.length > 0 && !scanning && (receiptMismatch.length === 0 || readWrong)
  const canPlace = !submitting && !profileProblem && (payment !== "gcash" || (gcashReady && pricesReady)) && preOrderReady
  const placeLabel = hasPreOrder ? "Pre-Order" : payment === "gcash" ? "Send Receipt & Place Order" : "Place Order"
  return { storeNumber, receiptMismatch, halfAmount, paidHalfInstead, gcashReady, canPlace, placeLabel }
}

function TypedReferenceFields({ noScreenshot, typed, setTyped, dueNow, typedResult, paidHalfInstead, peso2, halfAmount, setPaymentPlan, halfNow }: { noScreenshot: boolean; typed: { ref: string; amount: string; paidAt: string }; setTyped: Dispatch<SetStateAction<{ ref: string; amount: string; paidAt: string }>>; dueNow: number; typedResult: { fields: ReceiptFields } | { error: string } | null; paidHalfInstead: boolean; peso2: Fn<[n: number], string>; halfAmount: number; setPaymentPlan: Dispatch<SetStateAction<"full" | "half">>; halfNow: boolean }) {
  return (
    noScreenshot && (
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
    )
  )
}

function ShopGcashQr({ gcashAccount, sellerQrs, pricesReady, dueNow }: { gcashAccount: { id: string; account_name: string | null; number: string; qr_url: string } | null; sellerQrs: { sellerId: string; orgName: string; qrUrl: string }[]; pricesReady: boolean; dueNow: number }) {
  return (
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
  )
}

function ReceiptCheck({ noScreenshot, receipts, dueNow, gcashAccount, setScanned, setScanning, scanning, receiptMismatch, paidHalfInstead, peso2, halfAmount, setPaymentPlan, storeNumber, readWrong, setReadWrong }: { noScreenshot: boolean; receipts: File[]; dueNow: number; gcashAccount: { id: string; account_name: string | null; number: string; qr_url: string } | null; setScanned: Dispatch<SetStateAction<Nullable<ReceiptFields>>>; setScanning: Dispatch<SetStateAction<boolean>>; scanning: boolean; receiptMismatch: string[]; paidHalfInstead: boolean; peso2: Fn<[n: number], string>; halfAmount: number; setPaymentPlan: Dispatch<SetStateAction<"full" | "half">>; storeNumber: string | null; readWrong: boolean; setReadWrong: Dispatch<SetStateAction<boolean>> }) {
  return (
    !noScreenshot && receipts.length > 0 && (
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
    )
  )
}

export function GcashPayment({ payment, gcashAccount, sellerQrs, pricesReady, dueNow, halfNow, fileRef, handleReceiptChange, noScreenshot, receiptPreviews, setReceipts, setReceiptPreviews, receipts, setScanned, setScanning, scanning, receiptMismatch, paidHalfInstead, peso2, halfAmount, setPaymentPlan, storeNumber, readWrong, setReadWrong, setNoScreenshot, typed, setTyped, typedResult, gcashReady, subtotal, handlePlaceOrder, canPlace, submitting, placeLabel, orderError }: { payment: string; gcashAccount: { id: string; account_name: string | null; number: string; qr_url: string } | null; sellerQrs: { sellerId: string; orgName: string; qrUrl: string }[]; pricesReady: boolean; dueNow: number; halfNow: boolean; fileRef: RefObject<HTMLInputElement | null>; handleReceiptChange: Fn<[e: React.ChangeEvent<HTMLInputElement>]>; noScreenshot: boolean; receiptPreviews: string[]; setReceipts: Dispatch<SetStateAction<File[]>>; setReceiptPreviews: Dispatch<SetStateAction<string[]>>; receipts: File[]; setScanned: Dispatch<SetStateAction<Nullable<ReceiptFields>>>; setScanning: Dispatch<SetStateAction<boolean>>; scanning: boolean; receiptMismatch: string[]; paidHalfInstead: boolean; peso2: Fn<[n: number], string>; halfAmount: number; setPaymentPlan: Dispatch<SetStateAction<"full" | "half">>; storeNumber: string | null; readWrong: boolean; setReadWrong: Dispatch<SetStateAction<boolean>>; setNoScreenshot: Dispatch<SetStateAction<boolean>>; typed: { ref: string; amount: string; paidAt: string }; setTyped: Dispatch<SetStateAction<{ ref: string; amount: string; paidAt: string }>>; typedResult: { fields: ReceiptFields } | { error: string } | null; gcashReady: boolean; subtotal: number; handlePlaceOrder: () => Promise<void>; canPlace: boolean; submitting: boolean; placeLabel: string; orderError: string | null }) {
  return (
    payment === "gcash" && (
      <section className="rounded-2xl border border-primary/15 bg-card p-5 shadow-sm">
        <h2 className="font-serif text-sm font-semibold text-foreground sm:text-base">GCash Payment</h2>
        <div className="mt-2 h-px bg-linear-to-r from-gold/40 to-transparent" />

        {/* Seller QR — hidden unless the seller's e-wallet QR is active (Section 8) */}
        <ShopGcashQr gcashAccount={gcashAccount} sellerQrs={sellerQrs} pricesReady={pricesReady} dueNow={dueNow} />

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

        <ReceiptCheck noScreenshot={noScreenshot} receipts={receipts} dueNow={dueNow} gcashAccount={gcashAccount} setScanned={setScanned} setScanning={setScanning} scanning={scanning} receiptMismatch={receiptMismatch} paidHalfInstead={paidHalfInstead} peso2={peso2} halfAmount={halfAmount} setPaymentPlan={setPaymentPlan} storeNumber={storeNumber} readWrong={readWrong} setReadWrong={setReadWrong} />

        {/* No screenshot (paid at a store, or couldn't save it): type the Reference No. and amount */}
        <div className="mt-4 rounded-xl border border-border p-3">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={noScreenshot} onChange={(e) => setNoScreenshot(e.target.checked)} />
            <span><span className="font-medium">I can&apos;t upload a screenshot</span>
              <span className="block text-xs text-muted-foreground">Paid at a store or outlet, or couldn&apos;t save the receipt? Type the Reference No. and amount instead.</span></span>
          </label>
          <TypedReferenceFields noScreenshot={noScreenshot} typed={typed} setTyped={setTyped} dueNow={dueNow} typedResult={typedResult} paidHalfInstead={paidHalfInstead} peso2={peso2} halfAmount={halfAmount} setPaymentPlan={setPaymentPlan} halfNow={halfNow} />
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
    )
  )
}

export function PlaceOrderLabel({ submitting, hasPreOrder, payment }: { submitting: boolean; hasPreOrder: boolean; payment: string }) {
  return submitting ? <><Loader2 className="size-4 animate-spin" /> Placing Order...</> : <>{hasPreOrder ? "Pre-Order" : payment === "gcash" ? "Send Receipt & Place Order" : "Place Order"}<ChevronRight className="size-4" /></>
}
