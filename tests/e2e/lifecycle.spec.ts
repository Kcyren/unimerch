import { expect, test, type Page } from "@playwright/test"
import { confirmPopup, needs, runId, signIn, testPhoto, openDetails } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * Everything after "add": declining, fixing and resubmitting, deleting, paying online, guests buying,
 * picking and moving a pick-up day, and sending a verification that gets declined.
 */
test.setTimeout(5 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}

/** Seller publishes a product with the 4 steps */
async function publish(page: Page, name: string, kind: "available" | "preorder" | "interest" = "available", stock = "30") {
  await page.goto("/seller/products")
  await page.getByRole("button", { name: /add product/i }).click()
  const dialog = page.getByRole("dialog", { name: /add a product/i })
  await dialog.locator("input[type=file]").first().setInputFiles(testPhoto())
  await dialog.locator("#p-name").fill(name)
  await dialog.locator("#p-category").click()
  await page.getByRole("option", { name: "Merch & Souvenirs" }).click()
  await dialog.getByRole("button", { name: /^next/i }).click()
  if (kind !== "available") {
    await dialog.getByRole("radio", { name: kind === "preorder" ? /pre-order/i : /interest check/i }).click()
    await dialog.locator("#p-until").fill(new Date(Date.now() + 14 * 86_400_000 + 8 * 3_600_000).toISOString().slice(0, 16))
  }
  await dialog.getByRole("button", { name: /^next/i }).click()
  if (kind !== "interest") {
    await dialog.getByRole("radio", { name: /no, just one kind/i }).click()
    await dialog.locator("#p-price").fill("120")
    if (kind === "available") await dialog.locator("#p-stock").fill(stock)
  }
  await dialog.getByRole("button", { name: /^next/i }).click()
  if (kind !== "interest") {
    // Official logo = royalty: BAO reviews it first (scripts/88); other products go live at once
    await dialog.getByRole("checkbox", { name: /uses the official university logo/i }).check()
  }
  await dialog.getByRole("button", { name: /^publish/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
}

/** BAO opens a product waiting for review */
async function openForReview(bao: Page, name: string) {
  // Each product is a compact row that opens in place (Show / Hide)
  const row = bao.locator("details[data-approval]").filter({ hasText: name }).first()
  for (let p = 1; p <= 20; p++) {
    await bao.goto(`/bao/approvals?page=${p}`)
    if (await row.count()) break
    if (!(await bao.getByRole("link", { name: /^next$/i }).count())) break
  }
  await row.locator("summary").click()
}

/** Seller's Orders page: one order's card */
async function orderCard(page: Page, orderId: string) {
  const number = orderId.slice(0, 8)
  await page.goto("/seller/orders")
  await page.getByPlaceholder(/find an order/i).fill(number)
  const card = page.locator("div.rounded-2xl").filter({ hasText: `#${number}` }).filter({ has: page.getByRole("button", { name: /^cancel order$/i }) }).last()
  await expect(card).toBeVisible({ timeout: 15_000 })
  // Wait until the buyer details have loaded: the card redraws then, and an earlier click is lost
  await openDetails(card)
    await expect(card.getByRole("button", { name: /^chat$/i })).toBeVisible({ timeout: 20_000 })
  return card
}

/** Waits until the shop's click is saved, before the page is opened again (reloading cancels it) */
const saved = (orderId: string, status: string) =>
  expect.poll(async () => (await db(`orders?id=eq.${orderId}&select=status`))[0].status, { timeout: 20_000 }).toBe(status)

const productId = async (name: string) => (await db(`products?name=eq.${encodeURIComponent(name)}&select=id`))[0].id as string

test("BAO declines a product, the seller fixes it and BAO approves it", async ({ browser }) => {
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const name = `Cap ${runId()}`
  await publish(seller, name)

  const bao = await browser.newPage()
  await signIn(bao, "BAO")
  await openForReview(bao, name)
  await bao.getByRole("button", { name: /^reject$/i }).click()
  await bao.getByPlaceholder(/image is unclear/i).fill("The photo is too small. Please add a clearer one.")
  await bao.getByRole("button", { name: /confirm reject/i }).click()
  await expect.poll(async () => (await db(`products?name=eq.${encodeURIComponent(name)}&select=status`))[0].status, { timeout: 15_000 }).toBe("rejected")

  // The seller sees why, edits it and sends it back
  await seller.goto(`/seller/products?q=${encodeURIComponent(name)}`)
  await expect(seller.getByText("The photo is too small. Please add a clearer one.").first()).toBeVisible({ timeout: 30_000 })
  const productCard = seller.locator("div").filter({ hasText: name }).filter({ has: seller.getByRole("button", { name: /edit product/i }) }).last()
  await productCard.getByRole("button", { name: /edit product/i }).click()
  const edit = seller.getByRole("dialog")
  await edit.locator("textarea").first().fill("Now with a clearer photo.")
  await edit.getByRole("button", { name: /save & send to bao/i }).click()
  await expect(edit.getByText(/sent to BAO for review/i)).toBeVisible({ timeout: 15_000 })
  await edit.getByRole("button", { name: "Done" }).click()

  await openForReview(bao, name)
  await bao.getByRole("button", { name: /^approve$/i }).click()
  await expect.poll(async () => (await db(`products?name=eq.${encodeURIComponent(name)}&select=status`))[0].status, { timeout: 15_000 }).toBe("approved")
})

test("an interest check goes live at once; the seller asks to delete it and BAO confirms", async ({ browser }) => {
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const name = `Jacket idea ${runId()}`
  await publish(seller, name, "interest")
  expect((await db(`products?name=eq.${encodeURIComponent(name)}&select=status`))[0].status, "no BAO review for interest checks").toBe("approved")

  // Ask BAO to delete it
  await seller.goto("/seller/products")
  const productCard = seller.locator("div").filter({ hasText: name }).filter({ has: seller.getByRole("button", { name: /^delete$/i }) }).last()
  await productCard.getByRole("button", { name: /^delete$/i }).click()
  await productCard.getByPlaceholder(/reason for bao/i).fill("We decided not to make this.")
  await productCard.getByRole("button", { name: /ask bao/i }).click()
  await expect(productCard.getByText(/delete requested/i)).toBeVisible({ timeout: 15_000 })

  const bao = await browser.newPage()
  await signIn(bao, "BAO")
  await bao.goto("/bao/approvals")
  const row = bao.locator("div.rounded-xl").filter({ hasText: name }).filter({ has: bao.getByRole("button", { name: /confirm delete/i }) })
  await expect(row.getByText("We decided not to make this.")).toBeVisible()
  await row.getByRole("button", { name: /confirm delete/i }).click()
  await confirmPopup(bao)
  await expect.poll(async () => (await db(`products?name=eq.${encodeURIComponent(name)}&select=id`)).length, { timeout: 15_000 }).toBe(0)
})

test("buyer pays by GCash with a receipt; the shop confirms, prepares and hands it over", async ({ browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const name = `Notebook ${runId()}`
  await publish(seller, name)
  const id = await productId(name)
  await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) }) // approval is tested above

  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  await buyer.goto(`/marketplace/product/${id}`)
  await buyer.getByRole("button", { name: /buy now/i }).click()
  await expect(buyer).toHaveURL(/\/marketplace\/checkout/)
  await buyer.getByText("GCash (QR Code)").first().click()
  await buyer.locator('input[type=file][accept="image/*"]').first().setInputFiles(testPhoto("receipt.png"))
  await expect(buyer.getByText("Receipt uploaded").first()).toBeVisible()
  await buyer.getByRole("button", { name: /send receipt & place order|mark as paid & place order|pay & order/i }).filter({ visible: true }).first().click()
  await buyer.waitForURL(/order-success\?orders=/, { timeout: 30_000 })
  const orderId = new URL(buyer.url()).searchParams.get("orders")!.split(",")[0]

  let card = await orderCard(seller, orderId)
  await expect(card.getByRole("button", { name: /^receipt$/i })).toBeVisible()
  await card.getByRole("button", { name: /^payment received$/i }).click()
  // The test receipt is a blank picture, so the GCash check flags it: the store is asked to confirm
  const check = seller.getByRole("alertdialog")
  if (await check.waitFor({ timeout: 3_000 }).then(() => true, () => false)) await confirmPopup(seller)
  await saved(orderId, "paid")
  card = await orderCard(seller, orderId)
  await card.getByRole("button", { name: /mark ready for pick up/i }).click()
  await saved(orderId, "ready_for_pickup")
  card = await orderCard(seller, orderId)
  await card.getByRole("button", { name: /picked up · complete/i }).click()
  await saved(orderId, "completed")
  await buyer.goto(`/marketplace/orders/${orderId}`)
  await expect(buyer.getByText(/completed/i).first()).toBeVisible({ timeout: 15_000 })
})

test("a guest buys a regular item and pays at the counter", async ({ browser }) => {
  needs("TEST_GUEST_EMAIL", "SUPABASE_SERVICE_ROLE_KEY")
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const name = `Keychain ${runId()}`
  await publish(seller, name)
  const id = await productId(name)
  await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) })

  const guest = await browser.newPage()
  await signIn(guest, "GUEST")
  await guest.goto(`/marketplace/product/${id}`)
  await guest.getByRole("button", { name: /buy now/i }).click()
  await guest.getByText("Cash (Walk-in)").first().click()
  await guest.getByRole("button", { name: /^place order/i }).filter({ visible: true }).first().click()
  await guest.waitForURL(/order-success\?orders=/, { timeout: 30_000 })
  const orderId = new URL(guest.url()).searchParams.get("orders")!.split(",")[0]

  const card = await orderCard(seller, orderId)
  await card.getByRole("button", { name: /receive payment/i }).click()
  await card.getByRole("spinbutton").fill("200")
  await expect(card.getByText("₱80")).toBeVisible() // change
  await card.getByRole("button", { name: /paid & release items/i }).click()
  await saved(orderId, "completed")
  await guest.goto(`/marketplace/orders/${orderId}`)
  await expect(guest.getByText(/completed/i).first()).toBeVisible({ timeout: 15_000 })
})

test("pre-order: paid, made ready, the buyer picks a pick-up day and then moves it earlier", async ({ browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const name = `Pre-order shirt ${runId()}`
  await publish(seller, name, "preorder")
  const id = await productId(name)
  await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) })

  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER") // verified: no I.D. upload needed
  await buyer.goto(`/marketplace/product/${id}`)
  await buyer.getByRole("button", { name: /buy now/i }).click()
  await buyer.getByText("Cash (Walk-in)").first().click()
  await buyer.getByRole("button", { name: /^pre-order/i }).filter({ visible: true }).first().click()
  await buyer.waitForURL(/order-success\?orders=/, { timeout: 30_000 })
  const orderId = new URL(buyer.url()).searchParams.get("orders")!.split(",")[0]

  let card = await orderCard(seller, orderId)
  await card.getByRole("button", { name: /receive payment/i }).click()
  await card.getByRole("spinbutton").fill("120")
  await card.getByRole("button", { name: /^payment received$/i }).click()
  await saved(orderId, "paid")
  card = await orderCard(seller, orderId)
  await card.getByRole("button", { name: /mark ready for pick up/i }).click()
  await saved(orderId, "ready_for_pickup")

  // The buyer chooses a day two days from now, then moves it to today
  await buyer.goto(`/marketplace/orders/${orderId}`)
  const later = new Date(Date.now() + 8 * 3_600_000 + 2 * 86_400_000).toISOString().slice(0, 10)
  await buyer.getByLabel("Pick-up day", { exact: true }).fill(later)
  await buyer.getByRole("button", { name: "Set day" }).click()
  await expect(buyer.getByText(/^Pick-up day:/)).toBeVisible({ timeout: 30_000 })
  await buyer.getByRole("button", { name: /pick up today instead/i }).click()
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10)
  await expect.poll(async () => (await db(`orders?id=eq.${orderId}&select=pickup_date`))[0].pickup_date, { timeout: 15_000 }).toBe(today)

  // Handing over takes the units from stock: with none, the shop is told what to restock first
  card = await orderCard(seller, orderId)
  await expect(card.getByText(/restock first/i)).toBeVisible({ timeout: 15_000 })
  await expect(card.getByRole("button", { name: /picked up · complete/i })).toBeDisabled()
  // The shop has made them by now (adding stock is tested in products-manage)
  await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: 5 }) })
  card = await orderCard(seller, orderId)
  await card.getByRole("button", { name: /picked up · complete/i }).click()
  await saved(orderId, "completed")
  await buyer.goto(`/marketplace/orders/${orderId}`)
  await expect(buyer.getByText(/completed/i).first()).toBeVisible({ timeout: 15_000 })
})

test("a guest sends a verification; the admin declines it and the guest sees why", async ({ browser }) => {
  needs("TEST_GUEST_EMAIL", "SUPABASE_SERVICE_ROLE_KEY")
  const [guestProfile] = await db(`profiles?select=id,student_employee_id,affiliation,campus,department,course&full_name=eq.Rosa%20Mae%20Fernandez`)
  try {
    const guest = await browser.newPage()
    await signIn(guest, "GUEST")
    await guest.goto("/verify")
    const idNumber = String(Date.now()).slice(-8)
    await guest.locator("#studentId").fill(idNumber)
    // Campus, college and program when asked
    for (const field of ["campus", "college", "program"]) {
      const select = guest.locator(`select[id$="-${field}"]`).first()
      if (await select.count() && await select.isEnabled()) await select.selectOption({ index: 1 })
    }
    // Students are asked whether they're in first year (first-years may send the COR only)
    const notFirstYear = guest.getByRole("radiogroup", { name: "First-year student" }).getByRole("radio", { name: "No", exact: true })
    if (await notFirstYear.count()) await notFirstYear.click()
    for (const input of await guest.locator("input[type=file]").all()) await input.setInputFiles(testPhoto("document.png"))
    await guest.getByRole("checkbox", { name: /information above is true/i }).check()
    await guest.getByRole("button", { name: /submit for verification/i }).click()
    await expect.poll(async () => (await db(`verification_requests?user_id=eq.${guestProfile.id}&status=eq.pending&select=id`)).length, { timeout: 30_000 }).toBeGreaterThan(0)
    const [request] = await db(`verification_requests?user_id=eq.${guestProfile.id}&status=eq.pending&select=id&order=created_at.desc&limit=1`)

    const admin = await browser.newPage()
    await signIn(admin, "ADMIN")
    await admin.goto(`/admin/queue/${request.id}`)
    await admin.getByPlaceholder(/reason/i).fill("The I.D. photo is blurry. Please send a clearer one.")
    await admin.getByRole("button", { name: /^decline$/i }).click()
    await confirmPopup(admin)
    await expect.poll(async () => (await db(`profiles?id=eq.${guestProfile.id}&select=verification_status`))[0].verification_status, { timeout: 15_000 }).toBe("rejected")

    await guest.goto("/verify")
    await expect(guest.getByText("The I.D. photo is blurry. Please send a clearer one.").first()).toBeVisible({ timeout: 15_000 })
  } finally {
    await db(`verification_requests?user_id=eq.${guestProfile.id}`, { method: "DELETE" }).catch(() => {})
    await db(`profiles?id=eq.${guestProfile.id}`, { method: "PATCH", body: JSON.stringify({ is_identity_verified: false, verification_status: "unverified", affiliation: guestProfile.affiliation, student_employee_id: guestProfile.student_employee_id, campus: guestProfile.campus, department: guestProfile.department, course: guestProfile.course }) }).catch(() => {})
  }
})
