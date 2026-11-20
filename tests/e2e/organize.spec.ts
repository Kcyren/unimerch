import { expect, test } from "@playwright/test"
import { needs, placeWalkInOrder, runId, signIn } from "./helpers"

/**
 * Orders and products, organized: store order step tabs (Available / Pre-Orders kept apart), buyer
 * order step tabs, the Products type switch, and Sell Again for an ended product.
 */
test.setTimeout(3 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}

test.beforeEach(() => needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY"))

test("a store order moves from Check Payment to To Prepare; Pre-Orders keeps it out", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await placeWalkInOrder(buyer)
  const code = id.slice(0, 8)
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  await seller.goto("/seller/orders")
  const step = (name: RegExp) => seller.getByRole("group", { name: "Order step" }).getByRole("button", { name })
  const card = seller.getByText(`#${code}`).first()
  await seller.getByPlaceholder(/find an order/i).fill(code)

  await step(/^check payment/i).click()
  await expect(card).toBeVisible({ timeout: 15_000 })
  await step(/^to prepare/i).click()
  await expect(seller.getByText(`#${code}`)).toHaveCount(0)

  // Payment checked: it's now under To Prepare
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) })
  await seller.reload()
  await seller.getByPlaceholder(/find an order/i).fill(code)
  await step(/^to prepare/i).click()
  await expect(seller.getByText(`#${code}`).first()).toBeVisible({ timeout: 15_000 })
  // An in-stock order isn't among the pre-orders
  await seller.getByRole("group", { name: "Order type" }).getByRole("button", { name: /^pre-orders/i }).click()
  await expect(seller.getByText(`#${code}`)).toHaveCount(0)
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) })
})

test("buyer My Orders: a part-paid order is under Partial Paid, not under Paid", async ({ page }) => {
  await signIn(page, "BUYER")
  const id = await placeWalkInOrder(page)
  const [o] = await db(`orders?id=eq.${id}&select=total`)
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "partially_paid", amount_paid: Math.round(Number(o.total) / 2) }) })
  const link = page.locator(`a[href="/marketplace/orders/${id}"]`)
  await page.goto("/marketplace/orders?tab=partial")
  await expect(page.getByRole("link", { name: /^partial paid/i })).toHaveAttribute("aria-current", "page")
  await expect(link.first()).toBeVisible({ timeout: 15_000 })
  await page.goto("/marketplace/orders?tab=paid")
  await expect(link).toHaveCount(0)
  await page.goto("/marketplace/orders?tab=partial&type=preorder")
  await expect(link).toHaveCount(0)
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) })
})

test("Products: the type switch narrows the list; an ended product can be sold again (an organization's goes to BAO)", async ({ page }) => {
  const seller = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`))[0].seller_id as string
  const name = `E2E ended ${runId()}`
  const [p] = await db("products", { method: "POST", body: JSON.stringify({
    seller_id: seller, name, category: "Merch & Souvenirs", price: 80, stock: 4, badge: "Available", status: "approved",
    sell_until: new Date(Date.now() - 86_400_000).toISOString(), image_url: "/placeholder.jpg", images: ["/placeholder.jpg"],
  }) })
  try {
    await signIn(page, "SELLER")
    await page.goto("/seller/products?type=interest")
    await expect(page.getByRole("link", { name: /^interest check \(/i })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(name)).toHaveCount(0)

    await page.goto(`/seller/products?q=${encodeURIComponent(name)}`)
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 15_000 })
    await page.getByRole("button", { name: /^sell again$/i }).first().click()
    const dialog = page.getByRole("dialog", { name: "Sell Again" })
    await dialog.getByRole("radio", { name: /available now/i }).click()
    await expect(dialog.getByText(/reviewed by BAO/i)).toBeVisible()
    await dialog.getByRole("button", { name: /^send to bao$/i }).click()
    await expect.poll(async () => (await db(`products?id=eq.${p.id}&select=sell_until,status,badge`))[0], { timeout: 15_000 })
      .toMatchObject({ sell_until: null, status: "pending", badge: "Available" })
  } finally {
    await db(`products?id=eq.${p.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
    await db(`products?id=eq.${p.id}`, { method: "DELETE" }).catch(() => {})
  }
})
