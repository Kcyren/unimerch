import { expect, test, type Browser, type Page } from "@playwright/test"
import { confirmPopup, needs, runId, signIn } from "./helpers"
import { noop, safeFetch } from "../support/safe.cjs"

/**
 * One "Buyer account: Yes / No" setting per person on a dashboard (scripts/72).
 * Each test makes its own Gmail account straight in the TEST database (no email is sent) and
 * deletes it at the end. A Gmail account would shop under the older rule, so a "No" here proves
 * the setting is what decides.
 */
test.beforeEach(({}, info) => { test.skip(info.project.name !== "desktop", "Account settings: once is enough") })

const url = () => process.env.NEXT_PUBLIC_SUPABASE_URL!
const headers = () => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }
}

async function hasScript72() {
  const res = await safeFetch(`${url()}/rest/v1/buyer_access?select=user_id&limit=1`, { headers: headers() })
  return res.ok
}

async function makePerson() {
  const email = `buyer.access.${runId()}@gmail.com`, password = `Ba-${runId()}-pw`
  const user = await (await safeFetch(`${url()}/auth/v1/admin/users`, { method: "POST", headers: headers(), body: JSON.stringify({
    email, password, email_confirm: true,
    user_metadata: { full_name: "Lorna Bautista Reyes", affiliation: "staff", terms_version: "2026-11", terms_accepted_at: new Date().toISOString() },
  }) })).json() as { id: string }
  return { id: user.id, email, password }
}

async function removePerson(id: string) {
  await safeFetch(`${url()}/rest/v1/dashboard_members?user_id=eq.${id}`, { method: "DELETE", headers: headers() })
  await safeFetch(`${url()}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: headers() })
}

async function setting(id: string): Promise<boolean | null> {
  const [row] = await (await safeFetch(`${url()}/rest/v1/buyer_access?user_id=eq.${id}&select=allowed`, { headers: headers() })).json()
  return typeof row?.allowed === "boolean" ? row.allowed : null
}

/** The test seller's dashboard (the store of TEST_PRODUCT_ID) */
async function sellerDashboard() {
  const [product] = await (await safeFetch(`${url()}/rest/v1/products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`, { headers: headers() })).json()
  const [dash] = await (await safeFetch(`${url()}/rest/v1/dashboards?store_id=eq.${product.seller_id}&select=id`, { headers: headers() })).json()
  return dash.id as string
}

async function signInAs(page: Page, email: string, password: string) {
  await page.goto("/auth/login")
  await page.locator("#email").fill(email)
  await page.locator("#password").fill(password)
  await page.locator("form button[type=submit]").first().click()
  const later = page.getByRole("button", { name: /maybe later/i })
  await later.waitFor({ timeout: 30_000 }).then(() => later.click()).catch(noop)
  if (await page.waitForURL(/accept-terms/, { timeout: 5_000 }).then(() => true, () => false)) {
    await page.locator("input[type=checkbox]").check()
    await page.getByRole("button", { name: /agree and continue/i }).click()
  }
  await page.waitForURL((u) => !u.pathname.startsWith("/auth/"), { timeout: 30_000 })
}

/** A fresh browser (no remembered dashboard cookie) signed in as the person */
async function freshSignIn(browser: Browser, email: string, password: string) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await signInAs(page, email, password)
  return { page, close: () => context.close() }
}

async function addMemberOnMembersPage(page: Page, email: string, keepBuyer: boolean) {
  await page.goto("/seller/members")
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: /^add member$/i }) })
  await form.locator("input[name=email]").fill(email)
  const box = form.getByRole("checkbox", { name: /keep their buyer account/i })
  await expect(box).toBeChecked() // ticked by default
  if (!keepBuyer) await box.uncheck()
  await form.getByRole("button", { name: /^add member$/i }).click()
}

test("a Main Admin adds an employee as work only: they can't shop, and adding them again keeps it", async ({ page, browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_PRODUCT_ID")
  test.skip(!(await hasScript72()), "Run scripts/72_buyer_access.sql on the test database")
  const person = await makePerson()
  try {
    await signIn(page, "SELLER")
    await addMemberOnMembersPage(page, person.email, false)
    await expect(page.getByText(/member added/i).first()).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => setting(person.id)).toBe(false)
    // The member list says so
    const card = page.locator("div.rounded-2xl").filter({ hasText: person.email })
    await expect(card.getByText("Work only", { exact: true })).toBeVisible()

    // Removed and added again with the box ticked: the first choice is kept, and the Main Admin is told
    await card.getByRole("button", { name: /remove/i }).click()
    await confirmPopup(page)
    await expect(page.locator("div.rounded-2xl").filter({ hasText: person.email })).toHaveCount(0)
    await addMemberOnMembersPage(page, person.email, true)
    await expect(page.getByText(/already has Buyer account: No/i).first()).toBeVisible({ timeout: 15_000 })
    expect(await setting(person.id)).toBe(false)

    // Their own Gmail account still opens the dashboard, not the marketplace
    const them = await freshSignIn(browser, person.email, person.password)
    try {
      await them.page.waitForURL(/\/seller/, { timeout: 30_000 })
      await expect(them.page.getByText("My buyer account")).toHaveCount(0)
      await them.page.goto("/marketplace")
      await them.page.waitForURL(/\/seller/, { timeout: 30_000 })
    } finally { await them.close() }
  } finally {
    await removePerson(person.id)
  }
})

test("a member added with a buyer account shops and has \"My work\"", async ({ page, browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_PRODUCT_ID")
  test.skip(!(await hasScript72()), "Run scripts/72_buyer_access.sql on the test database")
  const person = await makePerson()
  try {
    await signIn(page, "SELLER")
    await addMemberOnMembersPage(page, person.email, true)
    await expect(page.getByText(/member added/i).first()).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => setting(person.id)).toBe(true)
    await expect(page.locator("div.rounded-2xl").filter({ hasText: person.email }).getByText("Also a buyer", { exact: true })).toBeVisible()

    const them = await freshSignIn(browser, person.email, person.password)
    try {
      await them.page.waitForURL(/\/marketplace/, { timeout: 30_000 })
      await expect(them.page.getByText("My work", { exact: true }).first()).toBeVisible({ timeout: 15_000 })
      // The product page offers buying (not a read-only preview)
      await them.page.goto(`/marketplace/product/${process.env.TEST_PRODUCT_ID}`)
      await expect(them.page.getByRole("button", { name: /buy now/i })).toBeVisible({ timeout: 15_000 })
    } finally { await them.close() }
  } finally {
    await removePerson(person.id)
  }
})

test("a work-only member asks for a buyer account and the Verification Admin approves it", async ({ page, browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_PRODUCT_ID", "TEST_ADMIN_EMAIL")
  test.skip(!(await hasScript72()), "Run scripts/72_buyer_access.sql on the test database")
  const person = await makePerson()
  try {
    // Work only from the start
    const dash = await sellerDashboard()
    await safeFetch(`${url()}/rest/v1/dashboard_members`, { method: "POST", headers: headers(),
      body: JSON.stringify({ dashboard_id: dash, user_id: person.id, is_main: false, permissions: ["orders"] }) })
    await safeFetch(`${url()}/rest/v1/buyer_access`, { method: "POST", headers: headers(), body: JSON.stringify({ user_id: person.id, allowed: false }) })

    // The person asks from My Account
    const them = await freshSignIn(browser, person.email, person.password)
    try {
      await them.page.goto("/account")
      const card = them.page.locator("#buyer-account")
      await expect(card.getByText("Work only", { exact: true })).toBeVisible()
      await card.locator("#buyer-reason").fill("I also buy my uniform here.")
      await card.getByRole("button", { name: /ask for a buyer account/i }).click()
      await expect(card.getByText(/you asked to turn on your buyer account/i)).toBeVisible({ timeout: 15_000 })
    } finally { await them.close() }

    // The Verification Admin sees it and approves
    await signIn(page, "ADMIN")
    await page.goto("/admin/users?filter=buyer-requests")
    // Listed under the filter, marked with a link to its request
    await expect(page.locator(`a[href="/admin/users/${person.id}#buyer-account"]`)).toHaveText("Buyer account request", { timeout: 15_000 })
    await page.goto(`/admin/users/${person.id}`)
    const adminCard = page.locator("#buyer-account")
    await expect(adminCard.getByText(/request: turn on their buyer account/i)).toBeVisible()
    await expect(adminCard.getByText("I also buy my uniform here.", { exact: false })).toBeVisible()
    await adminCard.getByRole("button", { name: /^approve$/i }).click()
    await expect(adminCard.getByText("Also a buyer", { exact: true })).toBeVisible({ timeout: 15_000 })
    expect(await setting(person.id)).toBe(true)

    // Signing in again, their own account opens the marketplace
    const again = await freshSignIn(browser, person.email, person.password)
    try {
      await again.page.waitForURL(/\/marketplace/, { timeout: 30_000 })
    } finally { await again.close() }
  } finally {
    await removePerson(person.id)
  }
})

test("the Verification Admin turns a buyer account off and on from the user page", async ({ page }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_PRODUCT_ID", "TEST_ADMIN_EMAIL")
  test.skip(!(await hasScript72()), "Run scripts/72_buyer_access.sql on the test database")
  const person = await makePerson()
  try {
    const dash = await sellerDashboard()
    await safeFetch(`${url()}/rest/v1/dashboard_members`, { method: "POST", headers: headers(),
      body: JSON.stringify({ dashboard_id: dash, user_id: person.id, is_main: false, permissions: ["orders"] }) })
    await safeFetch(`${url()}/rest/v1/buyer_access`, { method: "POST", headers: headers(), body: JSON.stringify({ user_id: person.id, allowed: true }) })

    await signIn(page, "ADMIN")
    await page.goto(`/admin/users/${person.id}`)
    const card = page.locator("#buyer-account")
    await expect(card.getByText("Also a buyer", { exact: true })).toBeVisible()
    await card.getByRole("button", { name: /turn off \(work only\)/i }).click()
    await confirmPopup(page)
    await expect(card.getByText("Work only", { exact: true })).toBeVisible({ timeout: 15_000 })
    expect(await setting(person.id)).toBe(false)

    await card.getByRole("button", { name: /turn on buyer account/i }).click()
    await confirmPopup(page)
    await expect(card.getByText("Also a buyer", { exact: true })).toBeVisible({ timeout: 15_000 })
    expect(await setting(person.id)).toBe(true)
  } finally {
    await removePerson(person.id)
  }
})
