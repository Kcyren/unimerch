import { expect, test, type Page } from "@playwright/test"
import { noSideScroll, signIn, signInAs } from "./helpers"
import { noop } from "../support/safe.cjs"

/**
 * Every main page of every account, with the test database's real volume of data (dozens of
 * products, orders, chats and notifications from earlier runs): each page must load without an
 * error screen, show its heading, and fit the screen on desktop and phone.
 */
const PAGES = {
  GUEST: ["/marketplace", "/marketplace/categories", "/marketplace/interest-checks", "/marketplace/stores", "/marketplace/search?q=shirt", "/marketplace/help"],
  BUYER: ["/marketplace", "/marketplace/cart", "/marketplace/orders", "/marketplace/messages", "/marketplace/notifications", "/marketplace/support",
    "/marketplace/account", "/marketplace/settings", "/marketplace/interest-checks", "/marketplace/stores", "/marketplace/saved", "/marketplace/orders?tab=to-pay&pay=partial"],
  SELLER: ["/seller", "/seller/products", "/seller/orders", "/seller/inventory", "/seller/sales", "/seller/reports", "/seller/royalty", "/seller/shop",
    "/seller/messages", "/seller/members", "/seller/analytics", "/seller/supply-requests", "/seller/size-requests", "/seller/refunds", "/seller/reviews", "/seller/pickups"],
  BAO: ["/bao", "/bao/approvals", "/bao/marketplace", "/bao/browse", "/bao/scorecard", "/bao/sellers", "/bao/remittances", "/bao/royalty", "/bao/reports", "/bao/analytics", "/bao/logs", "/bao/settings"],
  ADMIN: ["/admin", "/admin/queue", "/admin/users", "/admin/reports", "/admin/duplicates", "/admin/sellers", "/admin/branches", "/admin/dashboards",
    "/admin/support", "/admin/logs", "/admin/members"],
  SUPPLY: ["/supply-office", "/supply-office/orders", "/supply-office/pickups", "/supply-office/refunds", "/supply-office/size-requests",
    "/supply-office/messages", "/supply-office/products", "/supply-office/inventory", "/supply-office/branch-inventory", "/supply-office/disposal",
    "/supply-office/special-orders", "/supply-office/restricted", "/supply-office/sales", "/supply-office/reviews", "/supply-office/shop",
    "/supply-office/banners", "/supply-office/reports"],
  BRANCH: ["/supply-branch", "/supply-branch/orders", "/supply-branch/pickups", "/supply-branch/refunds", "/supply-branch/size-requests",
    "/supply-branch/messages", "/supply-branch/products", "/supply-branch/inventory", "/supply-branch/supply-requests", "/supply-branch/restricted",
    "/supply-branch/sales", "/supply-branch/reviews", "/supply-branch/shop", "/supply-branch/banners", "/supply-branch/payments", "/supply-branch/reports"],
} as const
/** The Main Supply Office and a branch: fixed test logins (docs/TESTING.md) */
const OFFICE_LOGINS = { SUPPLY: "test-supply@example.com", BRANCH: "test-branch@example.com" } as const
/** UI_REVIEW=1 also saves a screenshot of every page (test-results/ui-review) to look over */
const REVIEW = process.env.UI_REVIEW === "1"

async function check(page: Page, path: string) {
  const res = await page.goto(path)
  expect(res?.status() ?? 200, `${path} answered ${res?.status()}`).toBeLessThan(400)
  await expect(page.locator("h1").first(), `${path} has a heading`).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/something went wrong|application error|unhandled runtime error/i), `${path} shows an error`).toHaveCount(0)
  await page.waitForLoadState("networkidle").catch(noop)
  await noSideScroll(page, path)
  if (REVIEW) {
    const slug = path.replace(/^\//, "").replace(/[^a-z0-9]+/gi, "-") || "home"
    await page.screenshot({ path: `test-results/ui-review/${test.info().project.name}/${slug}.png`, fullPage: true })
  }
}

for (const who of Object.keys(PAGES) as (keyof typeof PAGES)[]) {
  test(`every ${who.toLowerCase()} page loads and fits the screen`, async ({ page }) => {
    test.setTimeout(240_000)
    if (who === "SUPPLY" || who === "BRANCH") await signInAs(page, OFFICE_LOGINS[who], "UniTest#2026")
    else if (who !== "GUEST") await signIn(page, who)
    for (const path of PAGES[who]) await check(page, path)
  })
}
