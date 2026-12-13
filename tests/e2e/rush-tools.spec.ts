import { expect, test } from "@playwright/test"
import { needs, runId, signIn } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * Holding up under load: the cart warns about sold-out items before checkout, checkout saves all
 * or nothing (scripts/86), and /api/health answers (Vercel calls it daily to keep the database awake).
 */
test.setTimeout(3 * 60_000)

const URL_ = () => process.env.NEXT_PUBLIC_SUPABASE_URL!
async function db(path: string, init: RequestInit = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${URL_()}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
async function newItem(stock: number) {
  const seller = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`))[0].seller_id as string
  const [p] = await db("products", { method: "POST", body: JSON.stringify({
    seller_id: seller, name: `E2E rush ${runId()}`, category: "Merch & Souvenirs", price: 40, stock, badge: "Available", status: "approved",
    image_url: "/placeholder.jpg", images: ["/placeholder.jpg"],
  }) })
  return p as { id: string; name: string; seller_id: string }
}
async function dropItem(id: string) {
  await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
  await db(`products?id=eq.${id}`, { method: "DELETE" }).catch(() => {})
}

test.beforeEach(() => needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY"))

test("the cart says when an item is short or sold out, before checkout", async ({ page }) => {
  const item = await newItem(3)
  try {
    await signIn(page, "BUYER")
    await page.goto(`/marketplace/product/${item.id}`)
    await page.getByRole("button", { name: /add to cart/i }).filter({ visible: true }).first().click()
    await expect(page.getByRole("button", { name: /added .* to cart/i }).filter({ visible: true }).first()).toBeVisible()
    await page.goto("/marketplace/cart")
    await page.getByRole("button", { name: `Increase quantity of ${item.name}` }).click()
    await page.getByRole("button", { name: `Increase quantity of ${item.name}` }).click()

    // Someone else bought one: only 2 left, 3 in the cart
    await db(`products?id=eq.${item.id}`, { method: "PATCH", body: JSON.stringify({ stock: 2 }) })
    await page.reload()
    await expect(page.getByText("Only 2 left.")).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole("alert").filter({ hasText: /sold out or ha(s|ve) fewer left/ })).toBeVisible()
    await page.getByRole("button", { name: "Change to 2" }).click()
    await expect(page.getByText("Only 2 left.")).toHaveCount(0, { timeout: 15_000 })

    // Then it sold out: the line says so, offers "Notify me", and checkout waits
    await db(`products?id=eq.${item.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) })
    await page.reload()
    await expect(page.getByText("Sold out", { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole("button", { name: /notify me when back in stock/i })).toBeVisible()
    await expect(page.getByRole("link", { name: /proceed to checkout|checkout \(/i })).toHaveCount(0)

    await page.getByRole("button", { name: `Remove ${item.name}` }).click()
  } finally {
    await dropItem(item.id)
  }
})

test("checkout saves all of it or nothing: a sold-out item leaves no order behind (scripts/86)", async () => {
  needs("TEST_BUYER_EMAIL", "TEST_BUYER_PASSWORD")
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const auth = await safeFetch(`${URL_()}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: anon, "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env.TEST_BUYER_EMAIL, password: process.env.TEST_BUYER_PASSWORD }),
  }).then((r) => r.json())
  const call = (p_orders: unknown) => safeFetch(`${URL_()}/rest/v1/rpc/place_orders`, {
    method: "POST", headers: { apikey: anon, Authorization: `Bearer ${auth.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_orders }),
  })
  const probe = await call([])
  test.skip(probe.status === 404, "Run scripts/86_one_step_checkout.sql on the test database")

  const good = await newItem(5), gone = await newItem(0)
  try {
    const order = (sellerId: string) => ({ buyer_id: auth.user.id, seller_id: sellerId, status: "pending", total: 40, payment_method: "cash" })
    const line = (p: { id: string; name: string; seller_id: string }) => ({ product_id: p.id, seller_id: p.seller_id, quantity: 1, unit_price: 40, original_price: 40, product_name: p.name })
    // Two orders in one checkout; the second item is sold out
    const res = await call([{ order: order(good.seller_id), items: [line(good)] }, { order: order(gone.seller_id), items: [line(gone)] }])
    expect(res.ok).toBe(false)
    expect((await res.json()).message).toMatch(/sold out|no longer available/)
    // Nothing was saved and no stock was taken
    expect(await db(`order_items?product_id=eq.${good.id}&select=id`)).toHaveLength(0)
    expect((await db(`products?id=eq.${good.id}&select=stock`))[0].stock).toBe(5)

    // The same checkout without the sold-out item goes through in one step
    const ok = await call([{ order: order(good.seller_id), items: [line(good)] }])
    expect(ok.ok).toBe(true)
    const [orderId] = await ok.json() as string[]
    expect((await db(`order_items?order_id=eq.${orderId}&select=product_id,quantity`))).toEqual([{ product_id: good.id, quantity: 1 }])
    expect((await db(`products?id=eq.${good.id}&select=stock`))[0].stock).toBe(4)
    await db(`order_items?order_id=eq.${orderId}`, { method: "DELETE" })
    await db(`inventory_movements?order_id=eq.${orderId}`, { method: "DELETE" }).catch(() => {})
    await db(`orders?id=eq.${orderId}`, { method: "DELETE" })
  } finally {
    await dropItem(good.id)
    await dropItem(gone.id)
  }
})

test("the health check answers (Vercel calls it daily so the database never pauses)", async ({ request }) => {
  const res = await request.get("/api/health")
  expect(res.ok()).toBe(true)
  expect(await res.json()).toMatchObject({ ok: true, database: "up" })
})
