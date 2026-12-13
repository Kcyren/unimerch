import { expect, test } from "@playwright/test"
import { confirmPopup, needs, placeWalkInOrder, signIn, testPhoto, openDetails } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * Documents (scripts/70): a shop can ask any buyer (verified too) for their I.D., COR or both on an
 * order; the buyer sends it from the order page within 3 days; the shop accepts it. Verified
 * buyers see their own I.D. and COR, and an update they send keeps them verified until reviewed.
 */
test.setTimeout(4 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
/** The test buyer's account id */
async function buyerId() {
  const res = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users?per_page=200`, { headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` } })
  const { users } = await res.json() as { users: { id: string; email: string }[] }
  return users.find((u) => u.email === process.env.TEST_BUYER_EMAIL)!.id
}
const hasScript70 = async () => (await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/orders?select=doc_request&limit=1`, {
  headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` },
})).ok

test("the shop asks a verified buyer for their COR; the buyer sends it; the shop accepts it", async ({ browser }) => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  test.skip(!(await hasScript70()), "Run scripts/70_document_requests.sql on the test database")
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const orderId = await placeWalkInOrder(buyer)
  const number = orderId.slice(0, 8)

  // The shop opens the buyer's documents and, optionally, asks for a newer COR
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const openCheck = async () => {
    await seller.goto("/seller/orders")
    await seller.getByPlaceholder(/find an order/i).fill(number)
    const card = seller.locator("div.rounded-2xl").filter({ hasText: `#${number}` }).filter({ has: seller.getByRole("button", { name: /^cancel order$/i }) }).last()
    await openDetails(card)
    await expect(card.getByRole("button", { name: /^chat$/i })).toBeVisible({ timeout: 20_000 })
    await card.getByRole("button", { name: /i\.d\./i }).first().click()
    const dialog = seller.getByRole("dialog", { name: "Buyer identity check" })
    await expect(dialog).toBeVisible()
    return dialog
  }
  let dialog = await openCheck()
  await dialog.getByText("Ask for a newer I.D. or COR (optional)").click()
  await dialog.getByRole("radio", { name: "COR", exact: true }).click()
  await dialog.getByRole("textbox", { name: "Message to the buyer" }).fill("Please send your COR for this semester.")
  await dialog.getByRole("button", { name: "Ask for their COR" }).click()
  await expect(dialog.getByText(/waiting for their COR/i)).toBeVisible({ timeout: 15_000 })
  await expect(dialog.getByText(/left \(until/)).toBeVisible()
  await dialog.getByRole("button", { name: /send a reminder/i }).click()
  await expect(seller.getByText("Reminder sent to the buyer").first()).toBeVisible({ timeout: 15_000 })

  // The buyer sees what's needed and how long they have, then sends it
  await buyer.goto(`/marketplace/orders/${orderId}`)
  const box = buyer.locator("section").filter({ has: buyer.getByRole("heading", { name: /the shop needs your COR/i }) })
  await expect(box).toBeVisible({ timeout: 15_000 })
  await expect(box).toContainText("Please send your COR for this semester.")
  await expect(box).toContainText(/left/)
  await box.getByLabel("COR photo").setInputFiles(testPhoto("cor.png"))
  await box.getByRole("button", { name: "Send to the shop" }).click()
  await expect(buyer.getByText("Sent. The shop will check it.").first()).toBeVisible({ timeout: 20_000 })
  await expect.poll(async () => (await db(`orders?id=eq.${orderId}&select=id_status,buyer_cor_path`))[0], { timeout: 15_000 })
    .toMatchObject({ id_status: "pending" })

  // The shop sees the COR and accepts it
  dialog = await openCheck()
  await expect(dialog.getByText("COR sent with this order")).toBeVisible({ timeout: 15_000 })
  await dialog.getByRole("button", { name: /accept/i }).click()
  await expect(seller.getByText("Documents accepted").first()).toBeVisible({ timeout: 15_000 })
  await expect.poll(async () => (await db(`orders?id=eq.${orderId}&select=id_status`))[0].id_status).toBe("approved")
})

test("a verified buyer sees their I.D. and COR; a declined update keeps them verified", async ({ browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  await buyer.goto("/verify")
  await expect(buyer.getByText("You're verified")).toBeVisible({ timeout: 15_000 })
  await expect(buyer.getByText("Your documents")).toBeVisible()
  await expect(buyer.getByText("School I.D.", { exact: true }).first()).toBeVisible()

  // Send an update
  await buyer.getByRole("link", { name: /update my i\.d\. or cor/i }).click()
  await expect(buyer.getByText(/update your i\.d\. or cor/i).first()).toBeVisible()
  for (const field of ["campus", "college", "program"]) {
    const select = buyer.locator(`select[id$="-${field}"]`).first()
    if (await select.count() && await select.isEnabled() && !(await select.inputValue())) await select.selectOption({ index: 1 })
  }
  for (const input of await buyer.locator("input[type=file]").all()) await input.setInputFiles(testPhoto("new-document.png"))
  await buyer.getByRole("checkbox", { name: /information above is true/i }).check()
  await buyer.getByRole("button", { name: /submit for verification/i }).click()
  await expect(buyer.getByText(/your update is being reviewed/i)).toBeVisible({ timeout: 30_000 })

  const [me] = await db(`profiles?id=eq.${await buyerId()}&select=id,is_identity_verified,verification_status`)
  expect(me.is_identity_verified, "still verified while it's reviewed").toBe(true)
  const [request] = await db(`verification_requests?user_id=eq.${me.id}&status=eq.pending&select=id&order=created_at.desc&limit=1`)
  try {
    // The admin declines the update: the buyer stays verified with their current documents
    const admin = await browser.newPage()
    await signIn(admin, "ADMIN")
    await admin.goto(`/admin/queue/${request.id}`)
    await admin.getByPlaceholder(/reason/i).fill("The new COR photo is blurry.")
    await admin.getByRole("button", { name: /^decline$/i }).click()
    await confirmPopup(admin)
    await expect.poll(async () => (await db(`verification_requests?id=eq.${request.id}&select=status`))[0].status, { timeout: 15_000 }).toBe("rejected")
    const [after] = await db(`profiles?id=eq.${me.id}&select=is_identity_verified,verification_status`)
    expect(after).toMatchObject({ is_identity_verified: true, verification_status: me.verification_status })
    await buyer.goto("/verify")
    await expect(buyer.getByText("You're verified")).toBeVisible()
  } finally {
    await db(`verification_requests?id=eq.${request.id}`, { method: "DELETE" }).catch(() => {})
    await db(`profiles?id=eq.${me.id}`, { method: "PATCH", body: JSON.stringify({ is_identity_verified: true, verification_status: me.verification_status }) }).catch(() => {})
  }
})
