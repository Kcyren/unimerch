import { expect, test } from "@playwright/test"

// The password-reset email's link, and the installed app's pages when the network is gone.

test("a reset link with a code goes to our own callback page, and an old one offers a new link", async ({ page }) => {
  const callback = page.waitForRequest((r) => new URL(r.url()).pathname === "/auth/callback")
  await page.goto("/auth/reset?code=not-a-real%26code")
  const sent = new URL((await callback).url())
  expect(sent.origin).toBe(new URL(page.url()).origin)
  expect(Object.fromEntries(sent.searchParams)).toEqual({ code: "not-a-real&code", next: "/auth/update-password" })
  await expect(page).toHaveURL(/\/auth\/forgot-password\?expired=1/, { timeout: 15_000 })
})

test("pages open through the service worker, and the offline page shows when the network is gone", async ({ page, context }) => {
  await page.goto("/auth/login")
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 15_000 }).toBe(true)

  await page.goto("/marketplace")
  await expect(page.locator("#main-content").first()).toBeVisible({ timeout: 15_000 })

  await context.setOffline(true)
  await page.goto("/marketplace/categories")
  await expect(page).toHaveTitle(/offline/i)
  await context.setOffline(false)
})
