import { expect, test, type Browser, type Page } from "@playwright/test"
import { db, dismissVerifyPrompt, needs, runId, signIn, signInAs, testPhoto } from "./helpers"
import { must, noop } from "../support/safe.cjs"

/**
 * Who sees and buys restricted products, with several accounts working at the same time:
 *   • the organization (test seller) adds a product for Verified Faculty with the official logo → BAO approves it
 *   • the Main Supply Office adds a product for Verified Students → live at once (no BAO)
 *   • a product for Guests only (not verified)
 *   • a new faculty member verifies on /verify and the Verification Admin approves them
 * Then every kind of viewer opens every product: a visitor (not signed in), a guest (signed in, not
 * verified), a verified student, a verified faculty member and the newly verified one. Each must see
 * exactly the products meant for them; the others don't exist for them. Allowed buyers reach checkout.
 * Accounts and products made here are removed at the end. TEST DATABASE ONLY (.env.test).
 */
test.describe.configure({ mode: "serial" })
const SUPPLY = { email: "test-supply@example.com", password: "UniTest#2026" } // docs/TESTING.md
const PASSWORD = `Roles-${Date.now().toString(36)}!`

type Person = { id: string; email: string }
async function makePerson(label: string, profile: Record<string, unknown>): Promise<Person> {
  const email = `roles-${label}-${Date.now().toString(36)}@unimerch-e2e.test` // removed by scripts/test_cleanup.sql too
  const user = await db("auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password: PASSWORD, email_confirm: true }) })
  await db(`profiles?id=eq.${user.id}`, { method: "PATCH", body: JSON.stringify(profile) })
  return { id: user.id, email }
}

const VERIFIED_STUDENT = {
  full_name: "Lea Mae Santos", affiliation: "student", is_identity_verified: true, verification_status: "approved",
  campus: "bulan", department: "bulan.cict", course: "bulan.bscs", contact: "09170000001",
}
const VERIFIED_FACULTY = {
  full_name: "Ramon Cruz Dizon", affiliation: "faculty", is_identity_verified: true, verification_status: "approved",
  campus: "bulan", department: "bulan.cict", contact: "09170000002",
}
const GUEST = { full_name: "Nina Ross Gomez", affiliation: "external", is_identity_verified: false, verification_status: "unverified", contact: "09170000003" }

/** The add-product steps, with "Restrict who can buy this product" set to one group */
async function addRestrictedProduct(page: Page, base: string, name: string, who: string, { logo = false } = {}) {
  await page.goto(`${base}/products`)
  await page.getByRole("button", { name: /add product/i }).first().click()
  const dialog = page.getByRole("dialog", { name: /add a product/i })
  await dialog.locator("input[type=file]").first().setInputFiles(testPhoto())
  await dialog.locator("#p-name").fill(name)
  await dialog.locator("#p-category").click()
  await page.getByRole("option", { name: "Merch & Souvenirs" }).click()
  await dialog.getByRole("button", { name: /^next/i }).click()
  await dialog.getByRole("button", { name: /^next/i }).click()
  await dialog.getByRole("radio", { name: /no, just one kind/i }).click()
  await dialog.locator("#p-price").fill("150")
  await dialog.locator("#p-stock").fill("20")
  await dialog.getByRole("button", { name: /^next/i }).click()
  await dialog.getByRole("checkbox", { name: /restrict who can buy this product/i }).check()
  await dialog.getByRole("button", { name: who, exact: true }).click()
  await expect(dialog.getByRole("button", { name: who, exact: true })).toHaveAttribute("aria-pressed", "true")
  if (logo) await dialog.getByRole("checkbox", { name: /uses the official university logo/i }).check()
  await dialog.getByRole("button", { name: /^publish/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  const [row] = await db(`products?name=eq.${encodeURIComponent(name)}&select=id,status,is_restricted,allowed_roles`)
  expect(row, `${name} was saved`).toBeTruthy()
  return row as { id: string; status: string; is_restricted: boolean; allowed_roles: string[] }
}

/** Does this viewer see the product? Its page and the search results must agree. */
async function sees(page: Page, product: { id: string; name: string }) {
  const res = await page.goto(`/marketplace/product/${product.id}`)
  const onPage = (res?.status() ?? 200) < 400 && (await page.getByRole("heading", { name: product.name }).count()) > 0
  await page.goto(`/marketplace/search?q=${encodeURIComponent(product.name)}`)
  await page.waitForLoadState("networkidle").catch(noop)
  const inSearch = (await page.locator(`a[href="/marketplace/product/${product.id}"]`).count()) > 0
  expect(inSearch, `${product.name}: search and product page agree`).toBe(onPage)
  return onPage
}

async function newPage(browser: Browser) {
  const context = await browser.newContext()
  return context.newPage()
}

test("each role sees only the products meant for it, with many accounts at once", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "one run is enough; the phone layout is covered by the page checks")
  test.setTimeout(10 * 60_000)
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_SELLER_EMAIL", "TEST_BAO_EMAIL", "TEST_ADMIN_EMAIL")
  const tag = runId()
  const names = { faculty: `Faculty polo ${tag}`, student: `Student lanyard ${tag}`, guest: `Guest tote ${tag}` }
  const people: Person[] = []
  const products: string[] = []
  try {
    // ── Accounts: a verified student, a verified faculty member, a guest, and a faculty applicant ──
    const [student, faculty, guest, applicant] = await Promise.all([
      makePerson("student", VERIFIED_STUDENT), makePerson("faculty", VERIFIED_FACULTY), makePerson("guest", GUEST),
      makePerson("applicant", { full_name: "Teresa Lim Uy", affiliation: "external", contact: "09170000004" }),
    ])
    people.push(student, faculty, guest, applicant)

    // ── At the same time: the org, the Supply Office and the applicant each do their part ──
    const [org, supply, applicantPage] = await Promise.all([newPage(browser), newPage(browser), newPage(browser)])
    const [facultyProduct, studentProduct] = await Promise.all([
      (async () => {
        await signIn(org, "SELLER")
        // The official logo makes it a royalty product: BAO reviews it before it goes live
        return addRestrictedProduct(org, "/seller", names.faculty, "Verified Faculty (teaching)", { logo: true })
      })(),
      (async () => {
        await signInAs(supply, SUPPLY.email, SUPPLY.password)
        return addRestrictedProduct(supply, "/supply-office", names.student, "Verified Student")
      })(),
      (async () => {
        // The applicant verifies as Faculty: I.D. only, no COR
        await signInAs(applicantPage, applicant.email, PASSWORD)
        await dismissVerifyPrompt(applicantPage)
        await applicantPage.goto("/verify")
        await applicantPage.locator("#affiliation").click()
        await applicantPage.getByRole("option", { name: "Faculty", exact: true }).click()
        await applicantPage.locator("#fullName").fill("Teresa Lim Uy")
        await applicantPage.locator("#studentId").fill(String(Date.now()).slice(-8))
        await applicantPage.locator("#verify-campus").selectOption("bulan")
        await applicantPage.locator("#verify-college").selectOption("bulan.cict")
        await expect(applicantPage.getByText("Are you a first-year student?")).toHaveCount(0) // students only
        await expect(applicantPage.locator('input[type="file"]')).toHaveCount(1) // faculty: the I.D. only, no COR
        await applicantPage.locator('input[type="file"]').first().setInputFiles(testPhoto("faculty-id.png"))
        await applicantPage.getByRole("checkbox", { name: /information above is true/i }).check()
        await applicantPage.getByRole("button", { name: /submit for verification/i }).click()
        await applicantPage.waitForURL(/\/verify\/submitted/, { timeout: 30_000 })
      })(),
    ])
    products.push(facultyProduct.id, studentProduct.id)
    expect(facultyProduct).toMatchObject({ is_restricted: true, allowed_roles: ["faculty"], status: "pending" })
    expect(studentProduct).toMatchObject({ is_restricted: true, allowed_roles: ["student"], status: "approved" }) // Supply Office: no BAO

    // A guests-only product (the same rule, made directly)
    const sellerStore = (await db(`products?id=eq.${facultyProduct.id}&select=seller_id`))[0].seller_id
    const [guestProduct] = await db("products", { method: "POST", body: JSON.stringify({
      name: names.guest, seller_id: sellerStore, category: "Merch & Souvenirs", price: 80, stock: 20, status: "approved", badge: "Available",
      is_restricted: true, allowed_roles: ["guest"], payment_modes: ["walk_in"],
    }) })
    products.push(guestProduct.id)

    // ── BAO approves the faculty product; the Verification Admin approves the applicant (at once) ──
    const [bao, admin] = await Promise.all([newPage(browser), newPage(browser)])
    await Promise.all([
      (async () => {
        await signIn(bao, "BAO")
        const row = bao.locator("details[data-approval]").filter({ hasText: names.faculty }).first()
        for (let p = 1; p <= 10; p++) {
          await bao.goto(`/bao/approvals?page=${p}`)
          await expect(bao.locator("main h1")).toBeVisible({ timeout: 15_000 }) // the list, not the loading screen
          if (await row.count()) break
        }
        await row.locator("summary").click()
        await bao.getByRole("button", { name: /^approve$/i }).click()
        await expect.poll(async () => (await db(`products?id=eq.${facultyProduct.id}&select=status`))[0].status, { timeout: 20_000 }).toBe("approved")
      })(),
      (async () => {
        const [request] = await db(`verification_requests?user_id=eq.${applicant.id}&select=id,claimed_affiliation,cor_url&order=created_at.desc&limit=1`)
        expect(request).toMatchObject({ claimed_affiliation: "faculty", cor_url: null })
        await signIn(admin, "ADMIN")
        await admin.goto(`/admin/queue/${request.id}`)
        await admin.getByRole("button", { name: /^approve$/i }).click()
        await expect.poll(async () => (await db(`profiles?id=eq.${applicant.id}&select=is_identity_verified,affiliation`))[0], { timeout: 20_000 })
          .toMatchObject({ is_identity_verified: true, affiliation: "faculty" })
      })(),
    ])

    // ── Every viewer opens every product, all at the same time ──
    const all = [
      { key: "faculty", id: facultyProduct.id, name: names.faculty },
      { key: "student", id: studentProduct.id, name: names.student },
      { key: "guest", id: guestProduct.id, name: names.guest },
    ] as const
    const viewers = [
      { who: "visitor (not signed in)", sign: () => Promise.resolve(), expected: [] as string[] },
      { who: "guest (not verified)", sign: (p: Page) => signInAs(p, guest.email, PASSWORD).then(() => dismissVerifyPrompt(p)), expected: ["guest"] },
      { who: "verified student", sign: (p: Page) => signInAs(p, student.email, PASSWORD), expected: ["student"] },
      { who: "verified faculty", sign: (p: Page) => signInAs(p, faculty.email, PASSWORD), expected: ["faculty"] },
      { who: "newly verified faculty", sign: (p: Page) => signInAs(p, applicant.email, PASSWORD), expected: ["faculty"] },
    ]
    const results = await Promise.all(viewers.map(async (v) => {
      const page = await newPage(browser)
      await v.sign(page)
      const seen: string[] = []
      for (const p of all) if (await sees(page, p)) seen.push(p.key)
      return { who: v.who, seen, expected: v.expected, page }
    }))
    for (const r of results) expect(r.seen.sort(), `${r.who} sees exactly their products`).toEqual([...r.expected].sort())

    // ── Allowed buyers reach checkout with their product ──
    for (const [who, key] of [["verified faculty", "faculty"], ["verified student", "student"]] as const) {
      const r = must(results.find((x) => x.who === who))
      const product = must(all.find((p) => p.key === key))
      await r.page.goto(`/marketplace/product/${product.id}`)
      await r.page.getByRole("button", { name: /buy now/i }).click()
      await expect(r.page, `${who} reaches checkout`).toHaveURL(/\/marketplace\/checkout/, { timeout: 20_000 })
      await expect(r.page.getByText(product.name).first()).toBeVisible()
    }

    // ── Each store manages only its own products ──
    await org.goto("/seller/products")
    await expect(org.getByText(names.student)).toHaveCount(0)
    await supply.goto("/supply-office/products")
    await expect(supply.getByText(names.student).first()).toBeVisible({ timeout: 20_000 })
  } finally {
    for (const id of products) {
      await db(`order_items?product_id=eq.${id}`, { method: "DELETE" }).catch(noop)
      await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(noop)
      await db(`products?id=eq.${id}`, { method: "DELETE" }).catch(noop)
    }
    for (const p of people) {
      await db(`verification_requests?user_id=eq.${p.id}`, { method: "DELETE" }).catch(noop)
      await db(`auth/v1/admin/users/${p.id}`, { method: "DELETE" }).catch(noop)
    }
  }
})
