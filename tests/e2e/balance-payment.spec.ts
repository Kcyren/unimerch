import { expect, test } from "@playwright/test"
import { confirmPopup, needs, placeWalkInOrder, sellerOrderCard, signIn } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

async function service(path: string, init: RequestInit = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  return { ok: res.ok, body: await res.json().catch(() => null) }
}

// A buyer who paid half can see what's left and pay it; the shop approves; the order becomes fully paid.
test("buyer pays the balance of a part-paid order and the shop approves it", async ({ browser }) => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const orderId = await placeWalkInOrder(buyer)
  const [order] = (await service(`orders?id=eq.${orderId}&select=total`)).body
  const half = Math.round(Number(order.total) / 2)
  // The shop recorded half at the counter
  await service(`orders?id=eq.${orderId}`, { method: "PATCH", body: JSON.stringify({ status: "partially_paid", amount_paid: half }) })

  // The buyer sees it on the orders list and the order page
  await buyer.goto("/marketplace/orders")
  await expect(buyer.getByText(/left · Pay now/).first()).toBeVisible({ timeout: 15_000 })
  await buyer.goto(`/marketplace/orders/${orderId}`)
  const box = buyer.locator("section").filter({ has: buyer.getByRole("heading", { name: "Pay the balance" }) })
  await expect(box).toBeVisible()
  await expect(box).toContainText(`₱${(Number(order.total) - half).toLocaleString("en-PH", { minimumFractionDigits: 2 })}`)

  // Sending it online needs scripts/66 on the test database
  const ready = (await service("order_payments?select=id&limit=1")).ok
  test.skip(!ready, "Run scripts/66_balance_payments.sql on the test database to check sending and approving")
  // Sent as the buyer (the receipt upload itself is covered by checkout tests)
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const auth = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: anon, "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env.TEST_BUYER_EMAIL, password: process.env.TEST_BUYER_PASSWORD }) }).then((r) => r.json())
  const sent = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/submit_balance_payment`, { method: "POST",
    headers: { apikey: anon, Authorization: `Bearer ${auth.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_order: orderId, p_receipt_url: "https://example.com/receipt.png", p_reference: "E2E123" }) })
  expect(sent.ok, await sent.text()).toBe(true)
  await buyer.reload()
  await expect(box).toContainText(/The shop is checking your receipt/)

  // The shop approves it
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const card = await sellerOrderCard(seller, orderId)
  await expect(card.getByText(/Balance payment sent/)).toBeVisible({ timeout: 15_000 })
  await card.getByRole("button", { name: /^approve$/i }).click()
  await confirmPopup(seller)
  await expect.poll(async () => (await service(`orders?id=eq.${orderId}&select=status,amount_paid,total`)).body[0], { timeout: 15_000 })
    .toMatchObject({ status: "paid" })

  // Fully paid: the box is gone
  await buyer.reload()
  await expect(buyer.getByRole("heading", { name: "Pay the balance" })).toHaveCount(0)
})
