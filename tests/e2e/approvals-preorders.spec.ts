import { expect, test, type Page } from "@playwright/test"
import { runId, signIn, testPhoto } from "./helpers"
import { orderIdIn } from "../support/safe.cjs"

// Several pages and accounts per test; the shared test database is slower after many runs
test.setTimeout(3 * 60_000)

/** Seller publishes a product with the 4 steps; returns its name */
async function publishProduct(page: Page, { preOrder = false } = {}) {
  await page.goto("/seller/products")
  await page.getByRole("button", { name: /add product/i }).click()
  const dialog = page.getByRole("dialog", { name: /add a product/i })
  const name = `${preOrder ? "Pre-order jacket" : "Lanyard"} ${runId()}`
  await dialog.locator("input[type=file]").first().setInputFiles(testPhoto())
  await dialog.locator("#p-name").fill(name)
  await dialog.locator("#p-category").click()
  await page.getByRole("option", { name: "Merch & Souvenirs" }).click()
  await dialog.getByRole("button", { name: /^next/i }).click()
  if (preOrder) {
    await dialog.getByRole("radio", { name: /pre-order/i }).click()
    const until = new Date(Date.now() + 14 * 86_400_000 + 8 * 3_600_000).toISOString().slice(0, 16) // Manila time, 2 weeks ahead
    await dialog.locator("#p-until").fill(until)
  }
  await dialog.getByRole("button", { name: /^next/i }).click()
  await dialog.getByRole("radio", { name: /no, just one kind/i }).click()
  await dialog.locator("#p-price").fill("250")
  if (!preOrder) await dialog.locator("#p-stock").fill("30")
  await dialog.getByRole("button", { name: /^next/i }).click()
  // Official logo = royalty: BAO reviews it first (scripts/88); other products go live at once
  await dialog.getByRole("checkbox", { name: /uses the official university logo/i }).check()
  await dialog.getByRole("button", { name: /^publish/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  return name
}

/** BAO approves a pending product by name */
async function approve(page: Page, name: string) {
  // The queue shows 8 per page, oldest first; products left by earlier runs can push this one further back
  // Each product is a compact row that opens in place (Show / Hide)
  const row = page.locator("details[data-approval]").filter({ hasText: name }).first()
  for (let p = 1; p <= 20; p++) {
    await page.goto(`/bao/approvals?page=${p}`)
    await expect(page.locator("main h1")).toBeVisible({ timeout: 15_000 }) // the list, not the loading screen
    if (await row.count()) break
    if (!(await page.getByRole("link", { name: /^next$/i }).count())) break
  }
  await row.locator("summary").click()
  await page.getByRole("button", { name: /^approve$/i }).click()
  await expect(page.getByRole("button", { name: /^approve$/i })).toHaveCount(0, { timeout: 15_000 })
}

// New products wait for BAO; once approved they're on the marketplace.
test("BAO approves a new product and it goes live", async ({ browser }) => {
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const name = await publishProduct(seller)

  const bao = await browser.newPage()
  await signIn(bao, "BAO")
  await approve(bao, name)

  const visitor = await browser.newPage()
  await visitor.goto(`/marketplace/search?q=${encodeURIComponent(name)}`)
  await expect(visitor.getByText(name).first()).toBeVisible({ timeout: 15_000 })
})

// Pre-order by a guest (not verified): uploads an I.D.; the shop checks and approves it.
test("guest pre-orders with an I.D. and the shop approves the I.D.", async ({ browser }) => {
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const name = await publishProduct(seller, { preOrder: true })
  const bao = await browser.newPage()
  await signIn(bao, "BAO")
  await approve(bao, name)

  const guest = await browser.newPage()
  await signIn(guest, "GUEST")
  await guest.goto(`/marketplace/search?q=${encodeURIComponent(name)}`)
  // Guests are invited to verify: answer "later" so the prompt doesn't cover the page
  const later = guest.getByRole("button", { name: "Remind me tomorrow", exact: true })
  if (await later.isVisible().catch(() => false)) await later.click()
  await guest.locator('a[href^="/marketplace/product/"]').filter({ hasText: name }).first().click()
  await guest.getByRole("button", { name: /buy now/i }).click()
  await expect(guest).toHaveURL(/\/marketplace\/checkout/)
  await guest.getByText("Cash (Walk-in)").first().click()
  // The I.D. photo (a fresh upload, or the saved one if the guest has it)
  const idInput = guest.locator('input[type=file][accept*="image/jpeg"]').first()
  if (await idInput.count()) await idInput.setInputFiles(testPhoto("id.png"))
  await guest.getByRole("button", { name: /^pre-order/i }).filter({ visible: true }).first().click()
  await guest.waitForURL(/order-success\?orders=/, { timeout: 30_000 })
  const orderId = orderIdIn(guest.url())

  await seller.goto("/seller/orders")
  await seller.getByPlaceholder(/find an order/i).fill(orderId.slice(0, 8))
  // The shop must open the I.D. before it can approve it
  await seller.getByRole("button", { name: /view i\.d\./i }).first().click()
  await seller.keyboard.press("Escape")
  await seller.getByRole("button", { name: /approve i\.d\./i }).first().click()
  await expect(seller.getByText(/i\.d\. approved/i).first()).toBeVisible({ timeout: 15_000 })
})
