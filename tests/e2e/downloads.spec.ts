import { expect, test, type Page } from "@playwright/test"
import ExcelJS from "exceljs"
import { asBao, needs, placeWalkInOrder, signIn } from "./helpers"
import { env, must, safeFetch } from "../support/safe.cjs"

/** Click a button that downloads an Excel file, then open the file and return its sheets as text rows */
async function downloadXlsx(page: Page, click: () => Promise<void>) {
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), click()])
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(await download.path())
  const sheets: Record<string, string[][]> = {}
  wb.eachSheet((ws) => {
    const rows: string[][] = []
    ws.eachRow((row) => rows.push((row.values as unknown[]).slice(1).map((v) => (v == null ? "" : String(v)))))
    sheets[ws.name] = rows
  })
  return { name: download.suggestedFilename(), sheets }
}

async function service(path: string, init: RequestInit = {}) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY")
  return await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...init.headers } })
}

// Sellers: quick period + Excel with design/color/size columns + printable PDF
test("seller downloads this month's sales as Excel and PDF", async ({ browser }) => {
  needs("TEST_PRODUCT_ID")
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  await placeWalkInOrder(buyer) // at least one sale this month

  const page = await browser.newPage()
  await signIn(page, "SELLER")
  await page.goto("/seller/reports")
  await page.getByRole("group", { name: "Quick periods" }).getByRole("link", { name: "This month" }).click()
  await expect(page.getByRole("group", { name: "Quick periods" }).getByRole("link", { name: "This month" })).toHaveAttribute("aria-current", "true")

  const file = await downloadXlsx(page, () => page.getByRole("button", { name: "Download Excel" }).click())
  const rows = file.sheets.Sales
  const header = must(rows.find((r) => r.includes("Product")))
  for (const col of ["Date", "Order #", "Product", "Design", "Color", "Size", "Qty", "Unit price", "Total", "Payment", "Status"]) expect(header).toContain(col)
  expect(rows.length).toBeGreaterThan(5)
  expect(rows[rows.length - 1][0]).toBe("Total")

  // Headless browsers "finish printing" at once; keep the print layout up to look at it
  await page.evaluate(() => { window.print = () => undefined })
  await page.getByRole("button", { name: /print \/ save as pdf/i }).click()
  await expect(page.locator("#report-print")).toContainText("UniMerch sales report", { timeout: 15_000 })
})

// BAO: all stores or one store, campus filter, royalty columns, per-store sheet
test("BAO downloads sales for one store and for all stores", async ({ page }) => {
  await signIn(page, "BAO")
  await page.goto("/bao/reports")
  const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Download sales" }) })
  await panel.getByRole("button", { name: "This month" }).click()

  const all = await downloadXlsx(page, () => panel.getByRole("button", { name: "Download Excel" }).click())
  expect(all.name).toContain("All stores")
  const header = must(all.sheets.Sales.find((r) => r.includes("Product")))
  for (const col of ["Store", "Campus", "Design", "Color", "Size"]) expect(header).toContain(col)
  expect(must(all.sheets["By store"]).length).toBeGreaterThan(1)

  // One store
  const store = panel.getByLabel("Store", { exact: true })
  await expect(store.locator("option")).not.toHaveCount(1)
  await store.selectOption({ label: "CICT Student Council (Test)" })
  const one = await downloadXlsx(page, () => panel.getByRole("button", { name: "Download Excel" }).click())
  expect(one.name).toContain("CICT Student Council (Test)")
  const headerAt = one.sheets.Sales.findIndex((r) => r.includes("Store"))
  const storeCol = one.sheets.Sales[headerAt].indexOf("Store")
  const lines = one.sheets.Sales.slice(headerAt + 1, -1)
  expect(lines.length).toBeGreaterThan(0)
  expect(lines.every((r) => r[storeCol] === "CICT Student Council (Test)")).toBe(true)

  // Campus filter narrows the store list
  await panel.getByLabel("Campus", { exact: true }).selectOption({ label: "Magallanes Campus" })
  await expect(store.locator("option", { hasText: "CICT Student Council (Test)" })).toHaveCount(0)
})

// Buyers: a printable receipt from the order page
test("buyer prints a receipt for an order", async ({ page }) => {
  needs("TEST_PRODUCT_ID")
  await signIn(page, "BUYER")
  const orderId = await placeWalkInOrder(page)
  await page.goto(`/marketplace/orders/${orderId}`)
  await page.evaluate(() => { window.print = () => undefined })
  await page.getByRole("button", { name: /receipt \(pdf\)/i }).click()
  const receipt = page.locator("#report-print")
  await expect(receipt).toContainText(`Order #${orderId.slice(0, 8)}`, { timeout: 15_000 })
  await expect(receipt).toContainText("Total")
})

// Sellers: the Orders list as a packing / claim list
test("seller downloads the orders list with a To prepare sheet", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/orders")
  const button = page.getByRole("button", { name: /download this list/i })
  await expect(button).toBeEnabled({ timeout: 15_000 })
  const file = await downloadXlsx(page, () => button.click())
  const header = must(file.sheets.Orders.find((r) => r.includes("Buyer")))
  for (const col of ["Order #", "Buyer", "Product", "Design / color / size", "Qty", "Balance", "Pick-up day"]) expect(header).toContain(col)
  expect(file.sheets["To prepare"].length).toBeGreaterThan(1)
})

// Stores hear when stock runs low (scripts/63)
test("seller is told when a product runs low", async ({ page }) => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY", "TEST_BAO_EMAIL", "TEST_BAO_PASSWORD")
  const ready = await service("rpc/low_stock_threshold", { method: "POST", body: "{}" }).then((r) => r.ok)
  test.skip(!ready, "Run scripts/63_low_stock_alerts.sql on the test database to check low-stock alerts")
  const id = env("TEST_PRODUCT_ID")
  const [before] = await (await service(`products?id=eq.${id}&select=stock,name`)).json()
  try {
    await asBao(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: 10 }) })
    await asBao(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: 2 }) })
    await signIn(page, "SELLER")
    await page.goto("/seller")
    await page.getByRole("button", { name: /notifications/i }).first().click()
    await expect(page.getByText(`Low stock: ${before.name}`).first()).toBeVisible({ timeout: 15_000 })
  } finally {
    await asBao(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: Math.max(before.stock, 50) }) })
  }
})
