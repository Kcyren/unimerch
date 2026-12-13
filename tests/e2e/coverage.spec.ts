import { expect, test, type Page } from "@playwright/test"
import { needs, placeWalkInOrder, runId, signIn, openDetails } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * More of each account, checked by what people SEE: photos open, stock moves between the Main
 * Supply Office and a branch, the admin creates stores and branches with new logins, buyers and
 * shops talk on an order, and buyers review what they bought. Everything made is removed again.
 */
test.setTimeout(5 * 60_000)

const URL_ = () => process.env.NEXT_PUBLIC_SUPABASE_URL!
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY!
const H = () => ({ apikey: KEY(), Authorization: `Bearer ${KEY()}`, "Content-Type": "application/json" })
async function db(path: string, init: RequestInit = {}) {
  const res = await safeFetch(`${URL_()}/rest/v1/${path}`, { ...init, headers: { ...H(), Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
async function deleteLogin(email: string) {
  for (let page = 1; page <= 20; page++) {
    const res = await safeFetch(`${URL_()}/auth/v1/admin/users?page=${page}&per_page=200`, { headers: H() })
    const { users } = await res.json() as { users: { id: string; email: string }[] }
    const hit = users.find((u) => u.email?.toLowerCase() === email.toLowerCase())
    if (hit) { await safeFetch(`${URL_()}/auth/v1/admin/users/${hit.id}`, { method: "DELETE", headers: H() }); return }
    if (users.length < 200) return
  }
}
/** Removes a store, its dashboard and everything in them (TEST database only) */
async function removeStore(storeId: string) {
  const tidy = async (run: () => Promise<unknown>) => { try { await run() } catch { /* already gone */ } }
  const dashboards = await db(`dashboards?store_id=eq.${storeId}&select=id`).catch(() => []) as { id: string }[]
  for (const d of dashboards) {
    await tidy(() => db(`dashboard_members?dashboard_id=eq.${d.id}`, { method: "DELETE" }))
    await tidy(() => db(`dashboards?id=eq.${d.id}`, { method: "DELETE" }))
  }
  await tidy(() => db(`seller_royalty_classifications?store_id=eq.${storeId}`, { method: "DELETE" }))
  await tidy(() => db(`seller_profiles?id=eq.${storeId}`, { method: "DELETE" }))
}

async function signInAs(page: Page, email: string, password: string) {
  await page.goto("/auth/login")
  await page.locator("#email").fill(email)
  await page.locator("#password").fill(password)
  await page.locator("form button[type=submit]").first().click()
  const later = page.getByRole("button", { name: /maybe later/i })
  await Promise.race([
    later.waitFor({ state: "visible", timeout: 30_000 }).then(() => later.click()),
    page.waitForURL((url) => !url.pathname.startsWith("/auth/login"), { timeout: 30_000 }),
  ]).catch(() => {})
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/login"), { timeout: 30_000 })
  if (page.url().includes("/auth/accept-terms")) {
    await page.locator("input[type=checkbox]").check()
    await page.getByRole("button", { name: /agree and continue/i }).click()
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/accept-terms"), { timeout: 30_000 })
  }
}

// ── Photos ───────────────────────────────────────────────────────────────────
test("product photos open larger and close again", async ({ page }) => {
  needs("TEST_PRODUCT_ID")
  await page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
  await page.getByRole("button", { name: /view larger photo of/i }).click()
  const viewer = page.getByRole("dialog", { name: "Photo viewer" })
  await expect(viewer).toBeVisible()
  await expect(viewer.locator("img").first()).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(viewer).toBeHidden()
  await page.getByRole("button", { name: /view larger photo of/i }).click()
  await viewer.getByRole("button", { name: "Close photo viewer" }).click()
  await expect(viewer).toBeHidden()
})

// ── Admin: new stores and branches, each with a brand-new login ─────────────
test("admin creates an organization with a new login, and that login opens its Seller Dashboard", async ({ browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const id = runId()
  const orgName = `E2E Club ${id}`, email = `${id}-org@unimerch-e2e.test`, password = `Org-${id}-pw`
  let storeId: string | null = null
  try {
    const admin = await browser.newPage()
    await signIn(admin, "ADMIN")
    await admin.goto("/admin/sellers/new")
    await admin.locator("#org_name").fill(orgName)
    await admin.locator("#seller_type").selectOption("organization")
    await admin.getByRole("combobox").filter({ hasText: /select category/i }).click()
    await admin.getByRole("option", { name: "Student Organization", exact: true }).click()
    await admin.locator("#org-campus").selectOption({ index: 1 })
    await admin.getByRole("button", { name: "Create new login" }).click()
    await admin.locator("#admin_name").fill("Lorna Villareal")
    await admin.locator("#email").fill(email)
    await admin.locator("#password").fill(password)
    await admin.getByRole("button", { name: /create seller/i }).click()
    await admin.waitForURL(/\/admin\/sellers\?created=1/, { timeout: 30_000 })
    await expect(admin.getByText(orgName).first()).toBeVisible()
    storeId = (await db(`seller_profiles?org_name=eq.${encodeURIComponent(orgName)}&select=id`))[0].id

    // The new login works and lands on its own dashboard
    const owner = await browser.newPage()
    await signInAs(owner, email, password)
    const [dash] = await db(`dashboards?store_id=eq.${storeId}&select=id`)
    await owner.goto(`/dashboards/switch?id=${dash.id}`)
    await owner.goto("/seller")
    await expect(owner.getByText(orgName).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 })
    await expect(owner.getByText("Main Admin").filter({ visible: true }).first()).toBeVisible()
  } finally {
    if (storeId) await removeStore(storeId)
    await deleteLogin(email)
  }
})

test("admin connects a new Supply Office branch with a new login, and it opens", async ({ browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const id = runId()
  const email = `${id}-branch@unimerch-e2e.test`, password = `Branch-${id}-pw`
  let branchName = ""
  try {
    const admin = await browser.newPage()
    await signIn(admin, "ADMIN")
    await admin.goto("/admin/branches")
    // A college branch on the first campus that has colleges, so the name is new each run
    await admin.locator("#campus").selectOption({ index: 1 })
    await admin.locator("#scope").selectOption("department")
    const colleges = await admin.locator("#department option").count()
    // Pick a college that has no branch yet
    for (let i = 1; i < colleges; i++) {
      await admin.locator("#department").selectOption({ index: i })
      branchName = (await admin.getByText(/^Branch name:/).locator("strong").innerText()).trim()
      if (!(await db(`dashboards?module=eq.cashier&name=eq.${encodeURIComponent(branchName)}&select=id`)).length) break
    }
    await admin.getByRole("button", { name: "Create new login" }).click()
    await admin.locator("#admin_name").fill("Rogelio Fajardo")
    await admin.locator("#email").fill(email)
    await admin.locator("#password").fill(password)
    await admin.getByRole("button", { name: /create supply office branch/i }).click()
    await expect(admin.getByText(/created|added/i).first()).toBeVisible({ timeout: 30_000 })
    await admin.reload()
    await expect(admin.getByText(branchName).first()).toBeVisible({ timeout: 20_000 })

    // The branch's new login opens the branch dashboard
    const head = await browser.newPage()
    await signInAs(head, email, password)
    const [dash] = await db(`dashboards?module=eq.cashier&name=eq.${encodeURIComponent(branchName)}&select=id`)
    await head.goto(`/dashboards/switch?id=${dash.id}`)
    await head.goto("/supply-branch")
    await expect(head.getByText(branchName).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 })
  } finally {
    if (branchName) {
      const [dash] = await db(`dashboards?module=eq.cashier&name=eq.${encodeURIComponent(branchName)}&select=store_id`).catch(() => [])
      if (dash?.store_id) await removeStore(dash.store_id)
    }
    await deleteLogin(email)
  }
})

// ── Branch asks the Main Supply Office for stock; the Main office sends it ──
test("branch requests a restock, the Main Supply Office sends it, and the branch's stock goes up", async ({ browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const [branch] = await db("dashboards?module=eq.cashier&name=eq.Sorsogon%20State%20University%20%E2%80%93%20Bulan%20Campus&select=store_id")
  test.skip(!branch, "The test database has no Bulan Campus branch (scripts/test_seed.sql)")
  const name = `Branch ballpen ${runId()}`
  const [base] = await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=image_url,category`)
  const [product] = await db("products", { method: "POST", body: JSON.stringify({
    seller_id: branch.store_id, name, price: 15, stock: 0, badge: "Available", status: "approved", category: base.category, image_url: base.image_url, images: [base.image_url],
  }) })
  try {
    const head = await browser.newPage()
    await signInAs(head, "test-branch@example.com", "UniTest#2026")
    await head.goto("/supply-branch/inventory")
    const row = head.locator("li, tr, div.rounded-xl, div.rounded-2xl").filter({ hasText: name }).filter({ has: head.getByRole("button", { name: "Request" }) }).last()
    await row.getByRole("button", { name: "Request" }).click()
    const ask = head.getByRole("dialog", { name: /request from the main supply office/i })
    await expect(ask).toBeVisible()
    await ask.getByRole("spinbutton").fill("6")
    await ask.getByRole("button", { name: /send request/i }).click()
    await expect(head.getByText("Restock request sent to the Main office").first()).toBeVisible({ timeout: 20_000 })

    const main = await browser.newPage()
    await signInAs(main, "test-supply@example.com", "UniTest#2026")
    await main.goto("/supply-office/branch-inventory")
    const request = main.locator("li, div.rounded-xl, div.rounded-2xl").filter({ hasText: name }).filter({ has: main.getByRole("button", { name: /review & send/i }) }).last()
    await request.getByRole("button", { name: /review & send/i }).click()
    const send = main.getByRole("dialog", { name: /send stock to the branch/i })
    await expect(send).toBeVisible()
    await send.getByRole("button", { name: /^send \d+/i }).click()
    await expect(send).toBeHidden({ timeout: 20_000 })
    await expect.poll(async () => (await db(`products?id=eq.${product.id}&select=stock`))[0].stock, { timeout: 20_000 }).toBe(6)

    // The branch sees the new stock
    await head.goto("/supply-branch/inventory")
    await expect(head.locator("li, tr, div.rounded-xl, div.rounded-2xl").filter({ hasText: name }).last()).toContainText("6")
  } finally {
    await db(`branch_stock_requests?product_id=eq.${product.id}`, { method: "DELETE" }).catch(() => {})
    await db(`products?id=eq.${product.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
    await db(`products?id=eq.${product.id}`, { method: "DELETE" }).catch(() => {})
  }
})

// ── Buyer and shop talk on an order; the buyer reviews it afterwards ────────
test("buyer and shop message each other on an order, and the buyer reviews it once completed", async ({ browser }) => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const orderId = await placeWalkInOrder(buyer)
  const ask = `Can I pick it up after 3pm? ${runId()}`
  const reply = `Yes, we're open until 5pm. ${runId()}`

  // Buyer writes on the order page
  await buyer.goto(`/marketplace/orders/${orderId}`)
  await buyer.getByRole("textbox", { name: /^message /i }).fill(ask)
  await buyer.getByRole("button", { name: "Send message" }).click()
  await expect(buyer.getByText(ask)).toBeVisible({ timeout: 15_000 })

  // The shop sees it on the order card and answers
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const number = orderId.slice(0, 8)
  await seller.goto("/seller/orders")
  await seller.getByPlaceholder(/find an order/i).fill(number)
  const card = seller.locator("div.rounded-2xl").filter({ hasText: `#${number}` }).filter({ has: seller.getByRole("button", { name: /^cancel order$/i }) }).last()
  await openDetails(card)
  await card.getByRole("button", { name: /^chat$/i }).click()
  await expect(card.getByText(ask)).toBeVisible({ timeout: 15_000 })
  await card.getByRole("textbox", { name: /^message /i }).fill(reply)
  await card.getByRole("button", { name: "Send message" }).click()
  await expect(card.getByText(reply)).toBeVisible({ timeout: 15_000 })

  // The buyer gets the answer, on the order and in Notifications
  await buyer.goto(`/marketplace/orders/${orderId}`)
  await expect(buyer.getByText(reply)).toBeVisible({ timeout: 15_000 })
  await buyer.goto("/marketplace/notifications")
  await expect(buyer.getByText(/message|replied|new message/i).first()).toBeVisible({ timeout: 15_000 })

  // Completed: the buyer rates it and the review shows on the product page
  await db(`orders?id=eq.${orderId}`, { method: "PATCH", body: JSON.stringify({ status: "completed" }) }) // completing is tested in orders.spec
  const comment = `Good quality, fits well. ${runId()}`
  await buyer.goto(`/marketplace/orders/${orderId}`)
  await buyer.getByRole("button", { name: "5 stars" }).first().click()
  await buyer.getByRole("textbox", { name: /review comment/i }).first().fill(comment)
  await buyer.getByRole("button", { name: /submit review/i }).first().click()
  await expect(buyer.getByRole("button", { name: /^edit$/i }).first()).toBeVisible({ timeout: 15_000 })
  await buyer.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
  await expect(buyer.getByText(comment)).toBeVisible({ timeout: 15_000 })
  await db(`product_reviews?order_id=eq.${orderId}`, { method: "DELETE" }).catch(() => {})
})
