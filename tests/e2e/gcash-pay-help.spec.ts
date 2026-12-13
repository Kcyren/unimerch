import { expect, test } from "@playwright/test"
import { needs, signIn, testPhoto } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

const url = () => process.env.NEXT_PUBLIC_SUPABASE_URL!
const key = () => process.env.SUPABASE_SERVICE_ROLE_KEY!
const service = (path: string, init: RequestInit = {}) => safeFetch(`${url()}${path}`, {
  ...init, headers: { apikey: key(), Authorization: `Bearer ${key()}`, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers ?? {}) },
})
const NUMBER = "09171234567"

/**
 * GCash at checkout: under the store's QR, the buyer can download the QR (to use GCash's
 * "Upload QR" when paying on the same phone) and copy the number and the amount.
 */
test("checkout's GCash QR can be downloaded and its number copied", async ({ page, context, browserName }) => {
  test.setTimeout(180_000)
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_PRODUCT_ID")
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"])

  // The test store gets a GCash account with a QR in storage, the way the store's screen saves one
  const [product] = await (await service(`/rest/v1/products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`)).json()
  const storeId = product.seller_id as string
  test.skip(!(await service("/rest/v1/store_gcash_accounts?select=id&limit=1")).ok, "Run scripts/96 on the test database first")
  const qrPath = `${storeId}/gcash-qr-e2e-${Date.now()}.png`
  const up = await safeFetch(`${url()}/storage/v1/object/product-images/${qrPath}`, {
    method: "POST", headers: { apikey: key(), Authorization: `Bearer ${key()}`, "Content-Type": "image/png" }, body: new Uint8Array(testPhoto().buffer),
  })
  expect(up.ok, await up.clone().text()).toBe(true)
  const qrUrl = `${url()}/storage/v1/object/public/product-images/${qrPath}`
  await service(`/rest/v1/store_gcash_accounts?store_id=eq.${storeId}`, { method: "DELETE" })
  const made = await service("/rest/v1/store_gcash_accounts", { method: "POST", body: JSON.stringify({ store_id: storeId, number: NUMBER, account_name: "JUAN DELA CRUZ", qr_url: qrUrl, position: 1 }) })
  expect(made.ok, await made.clone().text()).toBe(true)
  try {

  await signIn(page, "BUYER")
  await page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
  // Pick the first size or option on offer, if the product has any
  for (const group of await page.getByRole("radiogroup").all()) {
    const option = group.getByRole("radio").filter({ visible: true }).first()
    if (await option.isEnabled().catch(() => false)) await option.click().catch(() => {})
  }
  await page.getByRole("button", { name: /buy now/i }).click()
  await expect(page).toHaveURL(/\/marketplace\/checkout/)
  const gcash = page.getByText("GCash (QR Code)").first()
  test.skip(!(await gcash.isVisible().catch(() => false)), "This product doesn't take GCash")
  await gcash.click()

  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "GCash Payment" }) })
  const download = section.getByRole("button", { name: "Download QR" }).first()
  await expect(download).toBeVisible({ timeout: 15_000 })

  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 20_000 }), download.click()])
  expect(file.suggestedFilename()).toMatch(/^GCash-QR-.+\.png$/)
  expect((await file.path()) ? true : false).toBe(true)

  const copyNumber = section.getByRole("button", { name: /Copy GCash number/ })
  if (await copyNumber.count()) {
    await copyNumber.click()
    await expect(copyNumber).toContainText("Copied")
    if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(NUMBER)
  }
  const copyAmount = section.getByRole("button", { name: /Copy amount/ })
  await copyAmount.click()
  await expect(copyAmount).toContainText("Copied")
  await section.screenshot({ path: test.info().outputPath("gcash-section.png") })
  } finally {
    await service(`/rest/v1/store_gcash_accounts?store_id=eq.${storeId}`, { method: "DELETE" })
    await safeFetch(`${url()}/storage/v1/object/product-images`, {
      method: "DELETE", headers: { apikey: key(), Authorization: `Bearer ${key()}`, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: [qrPath] }),
    }).catch(() => {})
  }
})
