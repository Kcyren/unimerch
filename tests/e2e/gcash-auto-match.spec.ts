import { expect, test, type Browser, type Page } from "@playwright/test"
import { needs, signIn, testPhoto } from "./helpers"
import { env, must, orderIdIn, safeFetch } from "../support/safe.cjs"
import { fillHtml } from "../../lib/html"

// The whole GCash check, clicked through like a person would (scripts/96):
//  1. the store adds its GCash account (registered name, number, QR, monthly limit)
//  2. two buyers pay by GCash: one sends exactly ₱100, one sends only ₱50. They upload their receipt
//     screenshots, which are read on the phone (nothing typed)
//  3. the store imports its GCash Transaction History PDF: the exact one is marked paid, the short one
//     is not, and the store sees why
// The receipt screenshots and the GCash PDF are made by the test itself (fake numbers and names).

const NAME = "Maria Sana Torres"
const MASKED = "MA••A SA•A T."
const NUMBER = "09170000001"

async function service(path: string, init: RequestInit = {}) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY")
  const res = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  return { ok: res.ok, body: await res.json().catch(() => null) }
}

/** Today in the Philippines, and a time later today, as GCash prints them */
function manilaToday() {
  const now = new Date(Date.now() + 8 * 3600_000)
  const ymd = now.toISOString().slice(0, 10)
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  return { ymd, receiptDate: `${months[now.getUTCMonth()]} ${now.getUTCDate()}, ${now.getUTCFullYear()}` }
}
const newRef = () => "0047" + String(Date.now()).slice(-9)

/** A GCash "Sent via GCash" receipt, drawn in the browser and saved as a PNG screenshot */
async function receiptPng(browser: Browser, amount: string, ref: string, when: string) {
  const page = await browser.newPage({ viewport: { width: 540, height: 900 } })
  const spaced = ref.replace(/^(\d{4})(\d{3})(\d+)$/, "$1 $2 $3")
  await page.setContent(fillHtml(`<!doctype html><html><body style="margin:0;background:#0007f5;font-family:Arial,Helvetica,sans-serif">
    <div id="r" style="margin:40px 24px;background:#fff;border-radius:16px;padding:40px 32px;color:#0b2a6f">
      <div style="text-align:center;font-size:30px;font-weight:bold;color:#1f3fb0">{{masked}}</div>
      <div style="text-align:center;font-size:28px;margin-top:12px">+63 917 000 0001</div>
      <div style="text-align:center;font-size:20px;color:#8a94a6;margin-top:8px">Sent via GCash</div>
      <hr style="margin:28px 0;border:0;border-top:1px solid #ccd">
      <div style="display:flex;justify-content:space-between;font-size:26px"><b>Amount</b><span>{{amount}}</span></div>
      <hr style="margin:28px 0;border:0;border-top:1px solid #ccd">
      <div style="display:flex;justify-content:space-between;font-size:26px"><b>Total Amount Sent</b><b>₱{{amount}}</b></div>
      <div style="background:#f3f6fc;margin:28px -32px -40px;padding:28px 32px;text-align:center;font-size:24px">
        <div><span style="color:#6a7a96">Ref No.</span> <b>{{spaced}}</b></div>
        <div style="margin-top:8px">{{when}}</div>
      </div>
    </div></body></html>`, { masked: MASKED, amount, spaced, when }))
  const png = await page.locator("#r").screenshot()
  await page.close()
  return png
}

/** A GCash Transaction History PDF (same columns and checks as the real one) */
async function historyPdf(browser: Browser, ymd: string, rows: { ref: string; time: string; amount: number }[]) {
  const page = await browser.newPage()
  let bal = 0
  const body = rows.map((r) => {
    bal += r.amount
    return fillHtml(`<tr><td>{{ymd}} {{time}}</td><td>Transfer from 09180000006 to {{number}}</td><td>{{ref}}</td><td class="n"></td><td class="n">{{amount}}</td><td class="n">{{balance}}</td></tr>`, { ymd, time: r.time, number: NUMBER, ref: r.ref, amount: r.amount.toFixed(2), balance: bal.toFixed(2) })
  }).join("")
  const total = rows.reduce((s, r) => s + r.amount, 0)
  await page.setContent(fillHtml(`<!doctype html><html><head><style>
    body{font-family:Arial,Helvetica,sans-serif;font-size:9px} table{border-collapse:collapse;width:100%} td,th{padding:3px 6px;text-align:left;white-space:nowrap} .n{text-align:right}
  </style></head><body>
    <h3 style="text-align:center">GCash Transaction History</h3><p style="text-align:center">{{ymd}} to {{ymd}}</p>
    <table><tr><th>Date and Time</th><th>Description</th><th>Reference No.</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr>
    <tr><td></td><td>STARTING BALANCE</td><td></td><td class="n"></td><td class="n"></td><td class="n">0.00</td></tr>
    {{{body}}}
    <tr><td></td><td>ENDING BALANCE</td><td></td><td class="n"></td><td class="n"></td><td class="n">{{balance}}</td></tr>
    <tr><td></td><td>Total Debit</td><td></td><td class="n">0.00</td><td class="n"></td><td class="n"></td></tr>
    <tr><td></td><td>Total Credit</td><td></td><td class="n"></td><td class="n">{{total}}</td><td class="n"></td></tr>
    </table></body></html>`, { ymd, body, balance: bal.toFixed(2), total: total.toFixed(2) }))
  const pdf = await page.pdf({ format: "A4" })
  await page.close()
  return pdf
}

/** Buyer: Buy Now → GCash → upload the receipt screenshot → place the order. Returns the order id. */
async function payByGcash(page: Page, receipt: Buffer, expectMatch: boolean) {
  await page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
  await page.getByRole("button", { name: /buy now/i }).click()
  await expect(page).toHaveURL(/\/marketplace\/checkout/)
  await expect(page.getByText(`Pay to`).first()).toContainText(NUMBER, { timeout: 15_000 })
  await page.locator('input[type=file][accept="image/*"]').first().setInputFiles({ name: "gcash-receipt.png", mimeType: "image/png", buffer: receipt })
  const scan = page.getByText("What we read from your receipt").locator("..")
  await expect(scan).toBeVisible({ timeout: 90_000 }) // the reader loads the first time (~3 MB)
  if (expectMatch) await expect(page.getByText(/It matches the ₱100\.00 due/)).toBeVisible()
  else {
    // A wrong amount stops the order; "read wrong" sends it anyway, for the store to check by hand
    await expect(page.getByText(/Your screenshot shows ₱50\.00, but ₱100\.00 is due/)).toBeVisible()
    await page.getByRole("checkbox", { name: /read wrong/i }).check()
  }
  await page.getByRole("button", { name: /place order|pay & order/i }).filter({ visible: true }).first().click()
  await page.waitForURL(/order-success\?orders=/, { timeout: 30_000 })
  return orderIdIn(page.url())
}

test("GCash: receipts are read, the GCash history marks only the exact payment paid", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "one run is enough (desktop)")
  test.setTimeout(300_000)
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY", "TEST_SELLER_EMAIL", "TEST_BUYER_EMAIL")
  const ready = (await service("store_gcash_accounts?select=id&limit=1")).ok
  test.skip(!ready, "Run scripts/96_gcash_auto_match.sql on the test database first")

  const [product] = (await service(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=price,seller_id`)).body
  test.skip(Number(product.price) !== 100, "the test shirt should cost ₱100")
  const storeId = product.seller_id as string
  await service(`store_gcash_accounts?store_id=eq.${storeId}`, { method: "DELETE" })
  const orders: string[] = []

  try {
    // ── 1. The store adds its GCash account ──
    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await seller.goto("/seller/shop")
    await seller.getByRole("link", { name: /edit storefront/i }).or(seller.getByRole("button", { name: /edit storefront/i })).first().click()
    await seller.getByRole("button", { name: /add a gcash account/i }).click()
    const card = seller.locator("div.rounded-xl").filter({ hasText: "GCash account 1" }).last()
    await card.getByLabel("Full name as registered in GCash").fill(NAME)
    await expect(card.getByText(MASKED)).toBeVisible() // how receipts show it
    await card.getByLabel("GCash number").fill(NUMBER)
    await card.getByLabel("Monthly limit (₱)").fill("100000")
    await card.locator('input[type=file]').setInputFiles(testPhoto("gcash-qr.png"))
    await expect(card.getByRole("img", { name: /QR code of GCash/ })).toBeVisible({ timeout: 15_000 })
    await card.getByRole("button", { name: /save account/i }).click()
    await expect(card.getByText("Saved.")).toBeVisible({ timeout: 15_000 })

    // ── 2. Two buyers pay by GCash (the same test buyer, two orders) ──
    const { ymd, receiptDate } = manilaToday()
    const refExact = newRef()
    await new Promise((r) => setTimeout(r, 5))
    const refShort = "7047" + String(Date.now() + 7).slice(-9)
    const buyer = await browser.newPage()
    await signIn(buyer, "BUYER")
    const exactId = await payByGcash(buyer, await receiptPng(browser, "100.00", refExact, `${receiptDate} 5:53 PM`), true)
    orders.push(exactId)
    const shortId = await payByGcash(buyer, await receiptPng(browser, "50.00", refShort, `${receiptDate} 6:10 PM`), false)
    orders.push(shortId)

    // What the receipts said was saved with the orders (read from the screenshots, not typed)
    const saved = (await service(`orders?id=in.(${exactId},${shortId})&select=id,receipt_ref,receipt_amount,receipt_to_number,match_status`)).body as { id: string; receipt_ref: string; receipt_amount: number; receipt_to_number: string; match_status: string }[]
    const exact = must(saved.find((o) => o.id === exactId)), short = must(saved.find((o) => o.id === shortId))
    expect(exact).toMatchObject({ receipt_ref: refExact, receipt_to_number: NUMBER, match_status: "unchecked" })
    expect(Number(exact.receipt_amount)).toBe(100)
    expect(short.match_status).toBe("mismatch") // flagged at checkout already

    // ── 3. The store imports its GCash history ──
    await seller.goto("/seller/orders")
    await seller.getByRole("button", { name: /import gcash history/i }).click()
    const dialog = seller.getByRole("dialog")
    await dialog.locator('input[type=file]').setInputFiles({ name: "gcash-history.pdf", mimeType: "application/pdf",
      buffer: await historyPdf(browser, ymd, [{ ref: refExact, time: "05:53 PM", amount: 100 }, { ref: refShort, time: "06:10 PM", amount: 50 }]) })
    await dialog.getByPlaceholder(/last name \+ /).fill("delacruz0001")
    await dialog.getByRole("button", { name: /open and read the file/i }).click()
    await expect(dialog.getByText(/File read completely; every balance adds up/)).toBeVisible({ timeout: 30_000 })
    await expect(dialog.getByText(/2 payments from buyers \(₱150\.00\)/)).toBeVisible()
    await dialog.getByRole("button", { name: /check 2 payments/i }).click()
    await expect(dialog.getByRole("tab", { name: /paid automatically/i })).toBeVisible({ timeout: 30_000 })

    // The ₱50 one is listed with the reason
    await dialog.getByRole("tab", { name: /needs checking/i }).click()
    await expect(dialog.getByText(`#${shortId.slice(0, 8).toUpperCase()}`)).toBeVisible()
    await expect(dialog.getByText(/Short by ₱50\.00: GCash received ₱50\.00, but the full payment is ₱100\.00\./)).toBeVisible()
    await dialog.getByRole("tab", { name: /paid automatically/i }).click()
    await expect(dialog.getByText(`#${exactId.slice(0, 8).toUpperCase()}`)).toBeVisible()

    // The database agrees: only the exact payment is paid
    const after = (await service(`orders?id=in.(${exactId},${shortId})&select=id,status,amount_paid,match_status`)).body as { id: string; status: string; amount_paid: number; match_status: string }[]
    expect(after.find((o) => o.id === exactId)).toMatchObject({ status: "paid", match_status: "matched" })
    expect(Number(must(after.find((o) => o.id === exactId)).amount_paid)).toBe(100)
    expect(after.find((o) => o.id === shortId)).toMatchObject({ status: "pending", match_status: "mismatch" })

    // Wrong password / not a PDF: clear messages, nothing imported
    await dialog.getByRole("button", { name: /import another file/i }).click()
    await dialog.locator('input[type=file]').setInputFiles(testPhoto("not-a-pdf.png"))
    await expect(dialog.getByText(/Choose a PDF file/)).toBeVisible()
  } finally {
    if (orders.length) await service(`orders?id=in.(${orders.join(",")})`, { method: "DELETE" })
    await service(`store_gcash_accounts?store_id=eq.${storeId}`, { method: "DELETE" })
  }
})
