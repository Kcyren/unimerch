import { expect, test } from "@playwright/test"
import { needs, runId, signIn } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * scripts/84: saved items, back-in-stock alerts, size guides, the store's low-stock level, Buy again,
 * this week's sales, the BAO store scorecard, refunds in the activity log, the Excel backup, and the
 * demo reset button (shown only on the test database; not pressed here, other tests need their orders).
 */
test.setTimeout(3 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
const P = () => process.env.TEST_PRODUCT_ID!

test.beforeEach(async () => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const ok = await db("saved_products?select=product_id&limit=1").then(() => true, () => false)
  test.skip(!ok, "Run scripts/84_buyer_store_tools.sql on the test database")
})

test("a buyer saves a product and finds it in Saved items", async ({ page }) => {
  await signIn(page, "BUYER")
  const name = (await db(`products?id=eq.${P()}&select=name`))[0].name as string
  await page.goto(`/marketplace/product/${P()}`)
  const save = page.getByRole("button", { name: /^save(d)?$/i })
  if ((await save.getAttribute("aria-pressed")) === "true") await save.click() // start unsaved
  await page.getByRole("button", { name: /^save$/i }).click()
  await expect(page.getByRole("button", { name: /^saved$/i })).toBeVisible({ timeout: 15_000 })
  await page.goto("/marketplace/saved")
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 15_000 })
  await page.goto(`/marketplace/product/${P()}`)
  await page.getByRole("button", { name: /^saved$/i }).click()
  await expect(page.getByRole("button", { name: /^save$/i })).toBeVisible()
})

test("Notify me when back in stock: one notification when the store restocks", async ({ page }) => {
  const seller = (await db(`products?id=eq.${P()}&select=seller_id`))[0].seller_id
  const name = `E2E restock ${runId()}`
  const [p] = await db("products", { method: "POST", body: JSON.stringify({
    seller_id: seller, name, category: "Merch & Souvenirs", price: 50, stock: 0, badge: "Available", status: "approved",
    image_url: "/placeholder.jpg", images: ["/placeholder.jpg"],
  }) })
  try {
    await signIn(page, "BUYER")
    await page.goto(`/marketplace/product/${p.id}`)
    await page.getByRole("button", { name: /notify me when back in stock/i }).click()
    await expect(page.getByRole("button", { name: /we'll notify you/i })).toBeVisible({ timeout: 15_000 })
    await db(`products?id=eq.${p.id}`, { method: "PATCH", body: JSON.stringify({ stock: 5 }) })
    const notes = await db(`notifications?href=eq.${encodeURIComponent(`/marketplace/product/${p.id}`)}&select=title`)
    expect(notes.length).toBe(1)
    expect(notes[0].title).toContain("Back in stock")
    expect((await db(`stock_alerts?product_id=eq.${p.id}&select=id`)).length).toBe(0)
  } finally {
    await db(`notifications?href=eq.${encodeURIComponent(`/marketplace/product/${p.id}`)}`, { method: "DELETE" }).catch(() => {})
    await db(`products?id=eq.${p.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
    await db(`products?id=eq.${p.id}`, { method: "DELETE" }).catch(() => {})
  }
})

test("the store adds a size guide and buyers see it on the product page", async ({ browser }) => {
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const name = (await db(`products?id=eq.${P()}&select=name`))[0].name as string
  try {
    // The store search narrows the page to this one product
    await seller.goto(`/seller/products?q=${encodeURIComponent(name)}`)
    await expect(seller.getByText(name).first()).toBeVisible({ timeout: 15_000 })
    await seller.getByRole("button", { name: /size guide/i }).first().click()
    const dialog = seller.getByRole("dialog", { name: "Size guide" })
    // First: what kind of item (a shirt is a Top: chest, length, shoulder, sleeve)
    await dialog.getByRole("radio", { name: /^Top/ }).click()
    await dialog.getByRole("textbox", { name: "Chest for M", exact: true }).fill("40")
    await dialog.getByRole("textbox", { name: "Length for M", exact: true }).fill("28")
    await dialog.getByRole("button", { name: /^save$/i }).click()
    await expect.poll(async () => (await db(`products?id=eq.${P()}&select=size_guide`))[0].size_guide?.rows?.length, { timeout: 15_000 }).toBe(1)
    const saved = (await db(`products?id=eq.${P()}&select=size_guide`))[0].size_guide
    expect(saved).toMatchObject({ kind: "top" })
    expect(saved.rows[0]).toMatchObject({ size: "M", values: { chest: "40", length: "28" } })

    const buyer = await browser.newPage()
    await buyer.goto(`/marketplace/product/${P()}`)
    await buyer.locator("summary", { hasText: "Size guide" }).click()
    await expect(buyer.getByRole("cell", { name: "40" })).toBeVisible()
  } finally {
    await db(`products?id=eq.${P()}`, { method: "PATCH", body: JSON.stringify({ size_guide: null }) }).catch(() => {})
  }
})

test("the store sets its own low-stock level on Inventory", async ({ page }) => {
  const store = (await db(`products?id=eq.${P()}&select=seller_id`))[0].seller_id
  try {
    await signIn(page, "SELLER")
    await page.goto("/seller/inventory")
    await page.getByRole("spinbutton").first().fill("7")
    await page.getByRole("button", { name: /^save$/i }).click()
    await expect.poll(async () => (await db(`seller_profiles?id=eq.${store}&select=low_stock_at`))[0].low_stock_at, { timeout: 15_000 }).toBe(7)
    await expect(page.getByText("7 or fewer left").first()).toBeVisible()
  } finally {
    await db(`seller_profiles?id=eq.${store}`, { method: "PATCH", body: JSON.stringify({ low_stock_at: 3 }) }).catch(() => {})
  }
})

test("Home shows Buy again; the store dashboard shows this week's sales", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const done = await db("orders?status=eq.completed&select=id&limit=1")
  test.skip(done.length === 0, "No completed orders yet")
  await buyer.goto("/marketplace")
  await expect(buyer.getByRole("region", { name: "Buy again" })).toBeVisible({ timeout: 20_000 })
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  await seller.goto("/seller")
  await expect(seller.getByRole("region", { name: "Sales this week" })).toBeVisible({ timeout: 15_000 })
  await expect(seller.getByRole("list", { name: "Sales per day this week" }).getByRole("listitem")).toHaveCount(7)
})

test("BAO: store scorecard, refunds in the logs, and the Excel backup", async ({ page }) => {
  needs("TEST_BAO_EMAIL")
  const store = (await db(`products?id=eq.${P()}&select=seller_id`))[0].seller_id
  const shop = (await db(`seller_profiles?id=eq.${store}&select=org_name`))[0].org_name as string
  await signIn(page, "BAO")
  await page.goto("/bao/scorecard")
  await expect(page.getByRole("link", { name: shop }).first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/doing well|needs help/i).first()).toBeVisible()

  // Refunds recorded since scripts/84 are in the log
  const logged = await db("activity_log?kind=eq.refund&select=id&limit=1")
  if (logged.length) {
    await page.goto("/bao/logs?source=refunds")
    await expect(page.getByText(/refunded ₱/i).first()).toBeVisible({ timeout: 15_000 })
  }

  await page.goto("/bao/reports")
  const panel = page.getByRole("region", { name: "Backup" })
  const download = page.waitForEvent("download", { timeout: 60_000 })
  await panel.getByRole("button", { name: /download backup/i }).click()
  expect((await download).suggestedFilename()).toMatch(/^UniMerch backup .*\.xlsx$/)
})

test("the admin sees review moderation in Activity Logs and the demo reset on the test database", async ({ page }) => {
  needs("TEST_ADMIN_EMAIL")
  await signIn(page, "ADMIN")
  await page.goto("/admin/logs?type=reviews")
  await expect(page.getByRole("link", { name: "Review Moderation" })).toBeVisible({ timeout: 15_000 })
  await page.goto("/admin")
  await expect(page.getByRole("region", { name: "Demo reset" })).toBeVisible({ timeout: 15_000 })
})
