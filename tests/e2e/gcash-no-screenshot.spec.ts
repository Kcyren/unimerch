import { expect, test, type Page } from "@playwright/test"
import { db, gcashAmountDue, needs, signIn } from "./helpers"
import { env, noop, orderIdIn, safeFetch } from "../support/safe.cjs"
import { fillHtml } from "../../lib/html"

/**
 * GCash at checkout without a screenshot (paid at a store, couldn't save it): the buyer types the
 * Reference No. and amount; the order is saved with them and the store confirms it by hand. A
 * reference already used for another order is refused. Two screenshots of one payment are accepted.
 */
test.describe.configure({ mode: "serial" })
const NUMBER = "09171234567"

async function toGcashCheckout(page: Page) {
  await page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
  await page.getByRole("button", { name: /buy now/i }).click()
  await expect(page).toHaveURL(/\/marketplace\/checkout/)
  await page.getByText("GCash (QR Code)").first().click()
}
const placeButton = (page: Page) => page.getByRole("button", { name: /place order|pay & order/i }).filter({ visible: true }).first()

test("typed Reference No. and amount instead of a screenshot; a used reference is refused; two screenshots work", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one run is enough")
  test.setTimeout(240_000)
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_PRODUCT_ID")
  const [product] = await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id,price`)
  test.skip(!(await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/store_gcash_accounts?select=id&limit=1`, {
    headers: { apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` } })).ok, "Run scripts/96 first")
  await db(`store_gcash_accounts?store_id=eq.${product.seller_id}`, { method: "DELETE" })
  await db("store_gcash_accounts", { method: "POST", body: JSON.stringify({ store_id: product.seller_id, number: NUMBER, account_name: "JUAN DELA CRUZ", position: 1 }) })
  const ref = "9" + String(Date.now()).slice(-12) // 13 digits, never a real one
  const orders: string[] = []
  try {
    await signIn(page, "BUYER")
    await toGcashCheckout(page)
    await expect(placeButton(page)).toBeDisabled() // nothing yet

    // ── No screenshot: type the Reference No. and amount ──
    await page.getByRole("checkbox", { name: /i can't upload a screenshot/i }).check()
    await page.locator("#gcash-ref").fill("12345")
    await page.locator("#gcash-amount").fill((await gcashAmountDue(page)).toFixed(2))
    await expect(page.getByText(/at least 6 digits/)).toBeVisible()
    await expect(placeButton(page)).toBeDisabled()
    await page.locator("#gcash-ref").fill(`${ref.slice(0, 4)} ${ref.slice(4, 7)} ${ref.slice(7)}`)
    await expect(placeButton(page)).toBeEnabled()
    await placeButton(page).click()
    await page.waitForURL(/order-success\?orders=/, { timeout: 30_000 })
    const typedId = orderIdIn(page.url())
    orders.push(typedId)
    const [typed] = await db(`orders?id=eq.${typedId}&select=receipt_url,receipt_ref,receipt_amount,payment_method,match_status`)
    expect(typed).toMatchObject({ receipt_url: null, receipt_ref: ref, payment_method: "gcash", match_status: "unchecked" })
    expect(Number(typed.receipt_amount)).toBeGreaterThan(0)

    // ── The same reference again is refused ──
    await toGcashCheckout(page)
    await page.getByRole("checkbox", { name: /i can't upload a screenshot/i }).check()
    await page.locator("#gcash-ref").fill(ref)
    await page.locator("#gcash-amount").fill((await gcashAmountDue(page)).toFixed(2))
    await placeButton(page).click()
    await expect(page.getByText(/was already used for order/i).first()).toBeVisible({ timeout: 60_000 })

    // ── Two screenshots of one payment ──
    await page.getByRole("checkbox", { name: /i can't upload a screenshot/i }).uncheck()
    const upload = page.locator('input[type=file][accept="image/*"]').first()
    // Real pictures (screenshots of a small page), so the two can be joined into one
    const shot = async (title: string, amount: string) => {
      const p = await page.context().newPage()
      await p.setContent(fillHtml(`<body style="margin:0;font:20px sans-serif;padding:16px;width:320px">{{title}}<br>{{amount}}</body>`, { title, amount }))
      const buffer = await p.screenshot()
      await p.close()
      return buffer
    }
    await upload.setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: await shot("Sent via GCash", `Amount ${(await gcashAmountDue(page)).toFixed(2)}`) })
    await expect(page.getByText("Receipt uploaded").first()).toBeVisible()
    await upload.setInputFiles({ name: "transaction-details.png", mimeType: "image/png", buffer: await shot("Transaction Details", `Amount -${(await gcashAmountDue(page)).toFixed(2)}`) })
    await expect(page.getByText("2nd screenshot", { exact: true })).toBeVisible()
    await expect(page.getByText(/What we read from your screenshots/)).toBeVisible({ timeout: 60_000 })
    await expect(placeButton(page)).toBeEnabled({ timeout: 60_000 })
    await placeButton(page).click()
    await page.waitForURL(/order-success\?orders=/, { timeout: 30_000 })
    const twoId = orderIdIn(page.url())
    orders.push(twoId)
    const [two] = await db(`orders?id=eq.${twoId}&select=receipt_url`)
    expect(two.receipt_url, "the two screenshots are saved as one receipt").toMatch(/\.jpg$/)
  } finally {
    for (const id of orders) {
      await db(`order_items?order_id=eq.${id}`, { method: "DELETE" }).catch(noop)
      await db(`orders?id=eq.${id}`, { method: "DELETE" }).catch(noop)
    }
    await db(`store_gcash_accounts?store_id=eq.${product.seller_id}`, { method: "DELETE" }).catch(noop)
  }
})
