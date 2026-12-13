import { expect, test, type Page } from "@playwright/test"
import { db, needs, placeWalkInOrder, signIn } from "./helpers"
import { noop } from "../support/safe.cjs"

/**
 * Orders by product (scripts/104): the orders per size, choosing who gets a message (with the
 * ready-made "Please pick up" reminder), and the buyer list download. Runs on desktop and phone.
 */
test.setTimeout(4 * 60_000)

const PRODUCT = () => process.env.TEST_PRODUCT_ID!

test.beforeEach(async () => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const ready = await db("rpc/product_audience_statuses", { method: "POST", body: JSON.stringify({ p_audience: "ready" }) }).then(() => true, () => false)
  test.skip(!ready, "Run scripts/104_product_orders_tools.sql on the test database first")
})

/** Nothing in the open window is wider than the screen or scrolls the page sideways */
async function fitsScreen(page: Page, where: string) {
  const out = await page.evaluate(() => {
    const vw = window.innerWidth
    const dlg = document.querySelector("[role=dialog]")
    if (!dlg) return "no window"
    const scrolls = (el: Element) => {
      for (let p = el.parentElement; p && p !== dlg; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX
        if (o === "auto" || o === "scroll") return true
      }
      return false
    }
    for (const el of dlg.querySelectorAll("*")) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && (r.right > vw + 1 || r.left < -1) && !scrolls(el)) return `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} goes past the screen`
    }
    return document.documentElement.scrollWidth > vw + 1 ? "the page scrolls sideways" : null
  })
  expect(out, `${where}: ${out}`).toBeNull()
}

test("Orders by product: sizes, message one group with a ready-made reminder, download the buyer list", async ({ browser }, info) => {
  const phone = info.project.name === "phone"
  const start = new Date().toISOString()
  // One order ready for pick-up and one not paid yet
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const readyId = await placeWalkInOrder(buyer)
  const unpaidId = await placeWalkInOrder(buyer)
  await db(`orders?id=eq.${readyId}`, { method: "PATCH", body: JSON.stringify({ status: "paid", amount_paid: 100 }) })
  await db(`orders?id=eq.${readyId}`, { method: "PATCH", body: JSON.stringify({ status: "ready_for_pickup" }) })
  const buyerId = (await db(`orders?id=eq.${readyId}&select=buyer_id`))[0].buyer_id as string
  // A message to the same group within 10 minutes is refused: clear this test's earlier ones
  await db(`product_announcements?product_id=eq.${PRODUCT()}`, { method: "DELETE" })

  try {
    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await seller.goto("/seller/orders")
    await seller.getByRole("button", { name: /orders by product/i }).first().click()
    const dlg = seller.getByRole("dialog", { name: /orders by product/i })
    await dlg.locator("select").first().selectOption(PRODUCT())

    // Orders per size: a table on wider screens, cards on phones
    const sizes = dlg.getByRole("region", { name: /orders per size/i })
    await expect(sizes).toBeVisible({ timeout: 30_000 })
    if (phone) await expect(sizes.locator("[data-size-cards]")).toBeVisible()
    else await expect(sizes.locator("[data-size-table]")).toBeVisible()
    await expect(sizes.getByText(/ready, not picked up yet/i)).toBeVisible()
    await fitsScreen(seller, "Orders by product")

    // Who gets it: the groups show how many buyers each
    const groups = dlg.getByRole("radiogroup", { name: /who gets the message/i })
    // Buyers, and orders too when a buyer has several (one message per buyer)
    await expect(groups.getByRole("radio", { name: /^ready for pick-up \(\d+ buyers?/i })).toBeEnabled()
    await expect(groups.getByRole("radio", { name: /^not paid yet \(\d+ buyers?/i })).toBeEnabled()

    // "Remind who hasn't picked up": picks the group and fills in the message
    await sizes.getByRole("button", { name: /remind who hasn't picked up/i }).click()
    await expect(groups.getByRole("radio", { name: /^ready for pick-up/i })).toHaveAttribute("aria-checked", "true")
    const box = dlg.getByRole("textbox", { name: /message to buyers/i })
    await expect(box).toHaveValue(/is ready\. Please pick it up/i)
    await dlg.getByRole("button", { name: /^send$/i }).click()
    await expect(seller.getByText(/message sent to \d+ buyer/i).first()).toBeVisible({ timeout: 20_000 })

    // The ready buyer got it; the group was logged
    await expect.poll(async () => (await db(`notifications?user_id=eq.${buyerId}&created_at=gte.${start}&body=ilike.*is%20ready.%20Please%20pick*&select=id`)).length, { timeout: 15_000 }).toBeGreaterThan(0)
    const logged = await db(`product_announcements?product_id=eq.${PRODUCT()}&select=audience`)
    expect(logged.map((r: { audience: string }) => r.audience)).toContain("ready")

    // The same group again within 10 minutes is refused
    await box.fill("Second reminder for the same group.")
    await dlg.getByRole("button", { name: /^send$/i }).click()
    await expect(dlg.getByRole("alert")).toContainText(/wait 10 minutes/i)

    // Ready-made messages fill in the box
    await dlg.getByRole("button", { name: /^delayed$/i }).click()
    await expect(box).toHaveValue(/is delayed/i)

    // Download the buyer list
    const [file] = await Promise.all([
      seller.waitForEvent("download", { timeout: 30_000 }),
      dlg.getByRole("button", { name: /download buyer list/i }).click(),
    ])
    expect(file.suggestedFilename()).toMatch(/_buyers\.xlsx$/)
  } finally {
    for (const id of [readyId, unpaidId]) await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) }).catch(noop)
  }
})
