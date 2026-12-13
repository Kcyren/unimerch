import { expect, test, type Page } from "@playwright/test"
import { db, gcashAmountDue, needs, signIn } from "./helpers"
import { noop, orderIdIn } from "../support/safe.cjs"
import { fillHtml } from "../../lib/html"

/**
 * GCash checkout stops a payment that doesn't match: a screenshot read clearly with the wrong amount,
 * or a typed wrong amount. "My screenshot was read wrong" sends it anyway for the store to check. A
 * Reference No. already used for another order is refused, typed or read from a screenshot.
 */
test.describe.configure({ mode: "serial" })
const NUMBER = "09171234567"
const placeButton = (page: Page) => page.getByRole("button", { name: /place order|pay & order|pre-order/i }).filter({ visible: true }).first()

async function receiptImage(page: Page, lines: string[]) {
  const p = await page.context().newPage()
  await p.setViewportSize({ width: 600, height: 400 })
  const rows = lines.map((line) => fillHtml("<div>{{line}}</div>", { line })).join("")
  await p.setContent(fillHtml(`<body style="margin:0;background:#fff;font:28px Arial, sans-serif;padding:24px;line-height:1.6">{{{rows}}}</body>`, { rows }))
  const buffer = await p.screenshot()
  await p.close()
  return { name: "receipt.png", mimeType: "image/png", buffer }
}

test("a wrong amount stops the order (with a 'read wrong' override); a used reference is refused", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one run is enough")
  test.setTimeout(300_000)
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_PRODUCT_ID")
  const [product] = await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`)
  let due = 0 // read from the page: a running store sale changes it
  await db(`store_gcash_accounts?store_id=eq.${product.seller_id}`, { method: "DELETE" })
  await db("store_gcash_accounts", { method: "POST", body: JSON.stringify({ store_id: product.seller_id, number: NUMBER, account_name: "JUAN DELA CRUZ", position: 1 }) })
  const orders: string[] = []
  try {
    await signIn(page, "BUYER")
    await page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
    await page.getByRole("button", { name: /buy now/i }).click()
    await page.getByText("GCash (QR Code)").first().click()
    due = await gcashAmountDue(page)
    expect(due).toBeGreaterThan(0)

    // ── A screenshot that clearly shows less than is due ──
    const ref = "8" + String(Date.now()).slice(-12)
    const upload = page.locator('input[type=file][accept="image/*"]').first()
    await upload.setInputFiles(await receiptImage(page, ["Sent via GCash", `Amount ${(due / 2).toFixed(2)}`, `Ref No. ${ref.slice(0, 4)} ${ref.slice(4, 7)} ${ref.slice(7)}`]))
    const blocked = page.getByRole("alert").filter({ hasText: /doesn.t match, so the order can.t be placed/ })
    await expect(blocked).toBeVisible({ timeout: 90_000 })
    await expect(blocked).toContainText(`₱${(due / 2).toFixed(2)}`)
    await expect(placeButton(page)).toBeDisabled()
    // The pay summary sits right under the receipt, with the button
    await expect(page.getByText(/^Pay now · Total/)).toBeVisible()

    // ── "Read wrong": send it anyway for the store to check ──
    await blocked.getByRole("checkbox", { name: /read wrong/i }).check()
    await expect(placeButton(page)).toBeEnabled()
    await placeButton(page).click()
    await page.waitForURL(/order-success\?orders=/, { timeout: 30_000 })
    const firstId = orderIdIn(page.url())
    orders.push(firstId)
    const [first] = await db(`orders?id=eq.${firstId}&select=receipt_ref,status`)
    expect(first).toMatchObject({ receipt_ref: ref, status: "pending" })

    // ── The same payment again (screenshot) is refused ──
    await page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
    await page.getByRole("button", { name: /buy now/i }).click()
    await page.getByText("GCash (QR Code)").first().click()
    due = await gcashAmountDue(page)
    await page.locator('input[type=file][accept="image/*"]').first()
      .setInputFiles(await receiptImage(page, ["Sent via GCash", `Amount ${due.toFixed(2)}`, `Ref No. ${ref.slice(0, 4)} ${ref.slice(4, 7)} ${ref.slice(7)}`]))
    await expect(page.getByText(/What we read from your receipt/)).toBeVisible({ timeout: 90_000 })

    await expect(page.getByText(/It matches the ₱/)).toBeVisible({ timeout: 30_000 })
    await expect(placeButton(page)).toBeEnabled({ timeout: 30_000 })
    await placeButton(page).click()
    await expect(page.getByText(/was already used for order/i).first()).toBeVisible({ timeout: 60_000 })

    // ── Typed: a wrong amount can't be used ──
    await page.getByRole("checkbox", { name: /i can't upload a screenshot/i }).check()
    await page.locator("#gcash-ref").fill("7" + String(Date.now()).slice(-12))
    await page.locator("#gcash-amount").fill((due / 2).toFixed(2))
    await expect(page.getByText(/a different amount can.t be used to order/i)).toBeVisible()
    await expect(placeButton(page)).toBeDisabled()
    await page.locator("#gcash-amount").fill(due.toFixed(2))
    await expect(placeButton(page)).toBeEnabled()
  } finally {
    for (const id of orders) {
      await db(`order_items?order_id=eq.${id}`, { method: "DELETE" }).catch(noop)
      await db(`orders?id=eq.${id}`, { method: "DELETE" }).catch(noop)
    }
    await db(`store_gcash_accounts?store_id=eq.${product.seller_id}`, { method: "DELETE" }).catch(noop)
  }
})
