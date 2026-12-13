import { expect, test, type Page } from "@playwright/test"
import { needs, placeWalkInOrder, runId, signIn, testPhoto, openDetails } from "./helpers"
import { env, noop, safeFetch } from "../support/safe.cjs"

/**
 * The whole life of a new seller, everything created through the app like a real person would:
 *   1. someone signs up for an account
 *   2. the Verification Admin creates an organization with them as its Main Admin
 *   3. they open the new Seller Dashboard, set up the storefront and add a product
 *   4. they post an interest check: live right away, on the marketplace Home page
 *   5. BAO approves the product and it's on the marketplace
 *   6. a buyer buys it; the organization takes the cash, prepares it and hands it over
 *   7. the buyer sees the order completed
 * Everything it made is removed again at the end (service key, TEST database only).
 */
test.describe.configure({ mode: "serial" })
test.setTimeout(6 * 60_000)

const URL_ = () => env("NEXT_PUBLIC_SUPABASE_URL")
const KEY = () => env("SUPABASE_SERVICE_ROLE_KEY")
const headers = () => ({ apikey: KEY(), Authorization: `Bearer ${KEY()}`, "Content-Type": "application/json" })

async function db(path: string, init: RequestInit = {}) {
  const res = await safeFetch(`${URL_()}/rest/v1/${path}`, { ...init, headers: { ...headers(), Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
async function authAdmin(path: string, init: RequestInit = {}) {
  const res = await safeFetch(`${URL_()}/auth/v1/admin/${path}`, { ...init, headers: { ...headers(), ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`auth ${path}: ${JSON.stringify(body)}`)
  return body
}
async function userIdByEmail(email: string): Promise<string | null> {
  for (let page = 1; page <= 20; page++) {
    const { users } = await authAdmin(`users?page=${page}&per_page=200`) as { users: { id: string; email?: string }[] }
    const hit = users.find((u) => u.email?.toLowerCase() === email.toLowerCase())
    if (hit) return hit.id
    if (users.length < 200) return null
  }
  return null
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
  ]).catch(noop)
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/login"), { timeout: 30_000 })
  if (page.url().includes("/auth/accept-terms")) {
    await page.locator("input[type=checkbox]").check()
    await page.getByRole("button", { name: /accept|agree|continue/i }).first().click()
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/accept-terms"))
  }
  await expect(page).not.toHaveURL(/\/auth\//)
}

/** The 4 Add Product steps. Returns the product's name. */
async function addProduct(page: Page, name: string, kind: "available" | "interest") {
  await page.goto("/seller/products")
  await page.getByRole("button", { name: /add product/i }).click()
  const dialog = page.getByRole("dialog", { name: /add a product/i })
  await dialog.locator("input[type=file]").first().setInputFiles(testPhoto())
  await dialog.locator("#p-name").fill(name)
  await dialog.locator("#p-category").click()
  await page.getByRole("option", { name: "Merch & Souvenirs" }).click()
  await dialog.getByRole("button", { name: /^next/i }).click()
  if (kind === "interest") {
    await dialog.getByRole("radio", { name: /interest check/i }).click()
    const until = new Date(Date.now() + 14 * 86_400_000 + 8 * 3_600_000).toISOString().slice(0, 16)
    await dialog.locator("#p-until").fill(until)
    await dialog.getByRole("button", { name: /^next/i }).click()
  } else {
    await dialog.getByRole("button", { name: /^next/i }).click()
    await dialog.getByRole("radio", { name: /no, just one kind/i }).click()
    await dialog.locator("#p-price").fill("199")
    await dialog.locator("#p-stock").fill("25")
  }
  await dialog.getByRole("button", { name: /^next/i }).click()
  await expect(dialog.getByText(/before you publish/i)).toBeVisible()
  if (kind === "interest") await expect(dialog.getByText(/doesn't need BAO review/i)).toBeVisible()
  if (kind !== "interest") {
    // Official logo = royalty: BAO reviews it first (scripts/88); other products go live at once
    await dialog.getByRole("checkbox", { name: /uses the official university logo/i }).check()
  }
  await dialog.getByRole("button", { name: /^publish/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  await expect(page.getByText(name).first()).toBeVisible()
  return name
}

test("a new account becomes an organization's Main Admin and sells its first product", async ({ browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_ADMIN_EMAIL", "TEST_BAO_EMAIL", "TEST_BUYER_EMAIL")
  const id = runId()
  const email = `${id}@unimerch-e2e.test`
  const password = `Test-${id}-pw`
  const orgName = `E2E Org ${id}`
  const productName = `Org tote bag ${id}`
  const interestName = `Org hoodie idea ${id}`
  let userId: string | null = null
  let storeId: string | null = null
  let dashboardId: string | null = null

  try {
    // ── 1. Sign up ──────────────────────────────────────────────────────────
    const person = await browser.newPage()
    // Guests are invited to verify after a moment: answer "Remind me tomorrow" whenever it shows
    await person.addLocatorHandler(person.getByRole("button", { name: "Remind me tomorrow", exact: true }), async (b) => { await b.click() })
    await person.goto("/auth/sign-up")
    await person.locator("#firstName").fill("Maria Clara")
    await person.locator("#lastName").fill("Santos")
    await person.locator("#email").fill(email)
    await person.locator("#affiliation").click()
    await person.getByRole("option", { name: /general public|external|not a member/i }).first().click()
    await person.locator("#password").fill(password)
    await person.locator("#confirm").fill(password)
    await person.getByRole("checkbox").last().check()
    await person.getByRole("button", { name: /create account/i }).click()
    // Signed in straight away, or asked to confirm the email (then the test confirms it for them)
    const outcome = await Promise.race([
      person.waitForURL((u) => !u.pathname.startsWith("/auth/sign-up") || u.pathname.startsWith("/auth/sign-up-success"), { timeout: 30_000 }).then(() => "page"),
      person.getByRole("alert").waitFor({ timeout: 30_000 }).then(() => "alert"),
    ])
    if (outcome === "alert") {
      const msg = await person.getByRole("alert").innerText()
      // The test database's email service can refuse made-up addresses: create the same account directly
      test.info().annotations.push({ type: "sign-up", description: `Sign-up form said: ${msg}. Account created with the admin API instead.` })
      const created = await authAdmin("users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "Maria Clara Santos", affiliation: "external" } }) })
      userId = created.id
    } else {
      userId = await userIdByEmail(email)
      expect(userId, "the sign-up created an account").toBeTruthy()
      if (person.url().includes("sign-up-success")) {
        await authAdmin(`users/${userId}`, { method: "PUT", body: JSON.stringify({ email_confirm: true }) })
      }
    }
    await signInAs(person, email, password)

    // ── 2. The Verification Admin creates the organization ──────────────────
    const admin = await browser.newPage()
    await signIn(admin, "ADMIN")
    await admin.goto("/admin/sellers/new")
    await admin.locator("#org_name").fill(orgName)
    await admin.locator("#seller_type").selectOption("organization")
    await admin.locator("#description").fill("Made by the end-to-end test.")
    await admin.getByRole("combobox").filter({ hasText: /select category/i }).click()
    await admin.getByRole("option", { name: "Student Organization", exact: true }).click()
    const campus = admin.locator("#org-campus")
    await campus.selectOption({ index: 1 })
    await admin.locator("#email").fill(email) // "Existing user" is the default
    await admin.getByRole("button", { name: /create seller/i }).click()
    await admin.waitForURL(/\/admin\/sellers\?created=1/, { timeout: 30_000 })
    await expect(admin.getByText(orgName).first()).toBeVisible()

    const [store] = await db(`seller_profiles?org_name=eq.${encodeURIComponent(orgName)}&select=id`)
    storeId = store.id
    const [dash] = await db(`dashboards?store_id=eq.${storeId}&select=id`)
    dashboardId = dash.id

    // ── 3. The new Main Admin opens the Seller Dashboard and adds a product ─
    await person.goto("/marketplace/notifications")
    await expect(person.getByText(`You're now the Main Admin of ${orgName}`).first()).toBeVisible({ timeout: 15_000 })
    await person.goto(`/dashboards/switch?id=${dashboardId}`)
    await person.goto("/seller")
    await expect(person.getByText(orgName).filter({ visible: true }).first()).toBeVisible({ timeout: 15_000 })
    await addProduct(person, productName, "available")

    // ── 4. An interest check is live at once, on the Home page ──────────────
    await addProduct(person, interestName, "interest")
    const [ic] = await db(`products?name=eq.${encodeURIComponent(interestName)}&select=status`)
    expect(ic.status, "interest checks skip BAO review (scripts/68)").toBe("approved")
    const visitor = await browser.newPage()
    await visitor.goto("/marketplace")
    const homeChecks = visitor.locator("section").filter({ has: visitor.getByRole("heading", { name: /interest checks/i }) })
    await expect(homeChecks.getByText(interestName)).toBeVisible({ timeout: 15_000 })

    // ── 5. BAO approves the product ─────────────────────────────────────────
    const bao = await browser.newPage()
    await signIn(bao, "BAO")
    const row = bao.locator("details[data-approval]").filter({ hasText: productName }).first()
    for (let p = 1; p <= 20; p++) {
      await bao.goto(`/bao/approvals?page=${p}`)
      await expect(bao.locator("main h1")).toBeVisible({ timeout: 15_000 }) // the list, not the loading screen
      if (await row.count()) break
      if (!(await bao.getByRole("link", { name: /^next$/i }).count())) break
    }
    await row.locator("summary").click()
    await bao.getByRole("button", { name: /^approve$/i }).click()
    await expect(bao.getByRole("button", { name: /^approve$/i })).toHaveCount(0, { timeout: 15_000 })
    await visitor.goto(`/marketplace/search?q=${encodeURIComponent(productName)}`)
    await expect(visitor.getByText(productName).first()).toBeVisible({ timeout: 15_000 })

    // ── 6. A buyer buys it; the organization serves the order ───────────────
    const [product] = await db(`products?name=eq.${encodeURIComponent(productName)}&select=id`)
    const buyer = await browser.newPage()
    await signIn(buyer, "BUYER")
    const orderId = await placeWalkInOrder(buyer, product.id)

    const number = orderId.slice(0, 8)
    const findCard = async () => {
      await person.goto("/seller/orders")
      await person.getByPlaceholder(/find an order/i).fill(number)
      const card = person.locator("div.rounded-2xl").filter({ hasText: `#${number}` }).filter({ has: person.getByRole("button", { name: /^cancel order$/i }) }).last()
      await expect(card).toBeVisible({ timeout: 15_000 })
      await openDetails(card)
    await expect(card.getByRole("button", { name: /^chat$/i })).toBeVisible({ timeout: 20_000 })
      return card
    }
    let card = await findCard()
    await expect(card.getByText(productName).first()).toBeVisible()
    await card.getByRole("button", { name: /receive payment/i }).click()
    await card.getByRole("spinbutton").fill("199")
    await card.getByRole("button", { name: /paid — prepare items/i }).click()
    await expect(card.getByRole("button", { name: /mark ready for pick up/i })).toBeVisible()
    await card.getByRole("button", { name: /mark ready for pick up/i }).click()
    // Wait until the click is saved: opening the page again too early cancels it
    await expect.poll(async () => (await db(`orders?id=eq.${orderId}&select=status`))[0].status, { timeout: 20_000 }).toBe("ready_for_pickup")
    card = await findCard()
    await card.getByRole("button", { name: /picked up · complete/i }).click()

    // ── 7. The buyer sees it completed ──────────────────────────────────────
    await buyer.goto(`/marketplace/orders/${orderId}`)
    await expect(buyer.getByText(/completed/i).first()).toBeVisible({ timeout: 15_000 })
  } finally {
    // Remove everything this test made (each step on its own, so one failure doesn't stop the rest)
    const tidy = async (what: string, run: () => Promise<unknown>) => {
      try { await run() } catch (e) { console.warn("cleanup %s:", what, e instanceof Error ? e.message : e) }
    }
    if (storeId) {
      const products = await db(`products?seller_id=eq.${storeId}&select=id`).catch(() => []) as { id: string }[]
      const orders = await db(`orders?seller_id=eq.${storeId}&select=id`).catch(() => []) as { id: string }[]
      for (const o of orders) {
        await tidy("order items", () => db(`order_items?order_id=eq.${o.id}`, { method: "DELETE" }))
        await tidy("order", () => db(`orders?id=eq.${o.id}`, { method: "DELETE" }))
      }
      for (const p of products) {
        await tidy("interests", () => db(`product_interests?product_id=eq.${p.id}`, { method: "DELETE" }))
        await tidy("stock", () => db(`products?id=eq.${p.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }))
        await tidy("product", () => db(`products?id=eq.${p.id}`, { method: "DELETE" }))
      }
      if (dashboardId) {
        await tidy("members", () => db(`dashboard_members?dashboard_id=eq.${dashboardId}`, { method: "DELETE" }))
        await tidy("dashboard", () => db(`dashboards?id=eq.${dashboardId}`, { method: "DELETE" }))
      }
      await tidy("classification", () => db(`seller_royalty_classifications?store_id=eq.${storeId}`, { method: "DELETE" }))
      await tidy("store", () => db(`seller_profiles?id=eq.${storeId}`, { method: "DELETE" }))
    }
    userId ??= await userIdByEmail(email).catch(() => null)
    if (userId) await tidy("account", () => authAdmin(`users/${userId}`, { method: "DELETE" }))
  }
})
