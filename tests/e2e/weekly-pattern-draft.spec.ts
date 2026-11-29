import { expect, test } from "@playwright/test"
import { db, needs, signIn } from "./helpers"

/**
 * Pick-ups → Weekly pattern: a day chosen in the form but not added is a draft. "Create sessions"
 * asks before leaving it out (Add it, then create / Create without it / Go back).
 */
test.setTimeout(3 * 60_000)

test("Create sessions asks before leaving out a day that was chosen but not added", async ({ page }) => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const store = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`))[0].seller_id as string
  const ready = await db("pickup_weekly_pattern?select=id&limit=1").then(() => true, () => false)
  test.skip(!ready, "Run scripts/97_pickup_schedule.sql on the test database first")
  const start = new Date().toISOString()
  const before = (await db(`pickup_weekly_pattern?store_id=eq.${store}&select=id`)).map((r: { id: string }) => r.id)
  // A saved Monday, like the store in the report
  const [mon] = await db("pickup_weekly_pattern", { method: "POST", body: JSON.stringify({ store_id: store, weekday: 1, starts: "07:00", ends: "07:30", capacity: 2, location: "Social Hall" }) })

  try {
    await signIn(page, "SELLER")
    await page.goto("/seller/pickups")
    const days = page.getByRole("group", { name: "Days of the week" })
    await expect(days).toBeVisible({ timeout: 30_000 })
    // Choose only Wednesday, 7:00–7:30 (an hour no other test uses)
    for (const d of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
      const b = days.getByRole("button", { name: d, exact: true })
      const on = (await b.getAttribute("aria-pressed")) === "true"
      if (on !== (d === "Wed")) await b.click()
    }
    const form = days.locator("xpath=ancestor::div[1]")
    await form.getByLabel("From").fill("07:00")
    await form.getByLabel("Until").fill("07:30")
    await form.getByLabel("How many people").fill("3")
    await expect(page.getByText(/not added yet: wed 7:00 am/i)).toBeVisible()

    // Create sessions doesn't silently leave Wednesday out
    await page.getByRole("button", { name: /^create sessions$/i }).click()
    const ask = page.getByRole("alertdialog", { name: /add the chosen day first/i })
    await expect(ask).toContainText(/add wed 7:00 am/i)
    await ask.getByRole("button", { name: /go back/i }).click()
    await expect(ask).toBeHidden()

    // Add it, then create: Wednesday is saved, and the sessions are made
    await page.getByRole("button", { name: /^create sessions$/i }).click()
    await ask.getByRole("button", { name: /add it, then create/i }).click()
    await expect.poll(async () => (await db(`pickup_weekly_pattern?store_id=eq.${store}&weekday=eq.3&starts=eq.07:00:00&select=id`)).length, { timeout: 15_000 }).toBe(1)
    await expect(page.getByText(/sessions? created|no new sessions/i).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/not added yet/i)).toHaveCount(0)
  } finally {
    const rows = await db(`pickup_weekly_pattern?store_id=eq.${store}&select=id`).catch(() => [])
    for (const r of rows as { id: string }[]) if (!before.includes(r.id)) await db(`pickup_weekly_pattern?id=eq.${r.id}`, { method: "DELETE" }).catch(() => {})
    if (mon) await db(`pickup_weekly_pattern?id=eq.${mon.id}`, { method: "DELETE" }).catch(() => {})
    // Every 7:00–7:30 session (this test's hour), even from a run that stopped halfway: left over, they give
    // buyers free seats and other tests expect none
    await db(`pickup_sessions?store_id=eq.${store}&starts=eq.07:00:00&ends=eq.07:30:00`, { method: "DELETE" }).catch(() => {})
  }
})
