import { expect, test, type Page } from "@playwright/test"
import { noSideScroll, signIn } from "./helpers"

/**
 * Every main page of every account, with the test database's real volume of data (dozens of
 * products, orders, chats and notifications from earlier runs): each page must load without an
 * error screen, show its heading, and fit the screen on desktop and phone.
 */
const PAGES = {
  GUEST: ["/marketplace", "/marketplace/categories", "/marketplace/interest-checks", "/marketplace/stores", "/marketplace/search?q=shirt", "/marketplace/help"],
  BUYER: ["/marketplace", "/marketplace/cart", "/marketplace/orders", "/marketplace/messages", "/marketplace/notifications", "/marketplace/support",
    "/marketplace/account", "/marketplace/settings", "/marketplace/interest-checks", "/marketplace/stores", "/marketplace/saved", "/marketplace/orders?tab=partial&type=preorder"],
  SELLER: ["/seller", "/seller/products", "/seller/orders", "/seller/inventory", "/seller/sales", "/seller/reports", "/seller/royalty", "/seller/shop",
    "/seller/messages", "/seller/members", "/seller/analytics", "/seller/supply-requests", "/seller/size-requests", "/seller/refunds", "/seller/reviews", "/seller/pickups"],
  BAO: ["/bao", "/bao/approvals", "/bao/marketplace", "/bao/browse", "/bao/scorecard", "/bao/sellers", "/bao/remittances", "/bao/royalty", "/bao/reports", "/bao/analytics", "/bao/logs", "/bao/settings"],
  ADMIN: ["/admin", "/admin/queue", "/admin/users", "/admin/reports", "/admin/duplicates", "/admin/sellers", "/admin/branches", "/admin/dashboards",
    "/admin/support", "/admin/logs", "/admin/members"],
} as const

async function check(page: Page, path: string) {
  const res = await page.goto(path)
  expect(res?.status() ?? 200, `${path} answered ${res?.status()}`).toBeLessThan(400)
  await expect(page.locator("h1").first(), `${path} has a heading`).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/something went wrong|application error|unhandled runtime error/i), `${path} shows an error`).toHaveCount(0)
  await page.waitForLoadState("networkidle").catch(() => {})
  await noSideScroll(page, path)
}

for (const who of Object.keys(PAGES) as (keyof typeof PAGES)[]) {
  test(`every ${who.toLowerCase()} page loads and fits the screen`, async ({ page }) => {
    test.setTimeout(240_000)
    if (who !== "GUEST") await signIn(page, who)
    for (const path of PAGES[who]) await check(page, path)
  })
}
