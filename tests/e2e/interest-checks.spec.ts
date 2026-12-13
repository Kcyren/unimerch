import { expect, test } from "@playwright/test"
import { asBao, needs, runId, signIn } from "./helpers"
import { noop, safeFetch } from "../support/safe.cjs"

/** Service-key access to the TEST database, only to set up and clean up the example */
async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json()
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}

// Interest Checks: all in one page, no cart, "I'm interested" moves it to "You're interested".
test("buyers find interest checks in one place and say they're interested", async ({ page }) => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY", "TEST_BAO_EMAIL", "TEST_BAO_PASSWORD")
  const [base] = await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id,category,image_url`)
  const name = `Varsity jacket idea ${runId()}`
  const [check] = await db("products", { method: "POST", body: JSON.stringify({
    name, description: "Would you buy this?", price: 650, stock: 0, badge: "Interest Check", status: "approved",
    seller_id: base.seller_id, category: base.category, image_url: base.image_url,
  }) })
  try {
    await signIn(page, "BUYER")
    // Reachable from the home page
    await page.goto("/marketplace")
    await page.locator("#main-content").getByRole("link", { name: "Interest Checks" }).first().click()
    await expect(page).toHaveURL(/\/marketplace\/interest-checks/)
    await expect(page.getByRole("heading", { level: 1, name: /interest checks/i })).toBeVisible()

    const card = page.getByRole("listitem").filter({ hasText: name })
    await expect(card).toBeVisible()
    await expect(card.getByRole("button", { name: /add to cart|buy now/i })).toHaveCount(0)
    await card.getByRole("button", { name: "I'm interested" }).click()
    await expect(card.getByRole("button", { name: "You're interested" })).toBeVisible()

    await page.reload()
    const mine = page.locator("section").filter({ has: page.getByRole("heading", { name: /^You're interested/ }) })
    await expect(mine.getByText(name)).toBeVisible()
    const evaluated = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
    expect(evaluated, "no sideways scrolling").toBe(true)

    // Undo, then interested again
    await mine.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "You're interested" }).click()
    const again = page.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "I'm interested" })
    await expect(again).toBeVisible()
    await again.click()
    await expect(page.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "You're interested" })).toBeVisible()

    // The seller puts it on sale: interested buyers are told (scripts/62)
    const ready = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/product_interests?select=notified_at&limit=1`, {
      headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` },
    }).then((r) => r.ok)
    test.skip(!ready, "Run scripts/62_support_order_interest_alerts.sql on the test database to check the alert")
    await asBao(`products?id=eq.${check.id}`, { method: "PATCH", body: JSON.stringify({ badge: "Available", stock: 5 }) })
    await page.goto("/marketplace/notifications")
    await expect(page.getByText(`Now available: ${name}`).first()).toBeVisible({ timeout: 15_000 })
    // It's buyable now, so it left the Interest Checks page
    await page.goto("/marketplace/interest-checks")
    await expect(page.getByText(name)).toHaveCount(0)
  } finally {
    await asBao(`products?id=eq.${check.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(noop)
    await db(`products?id=eq.${check.id}`, { method: "DELETE" })
  }
})
