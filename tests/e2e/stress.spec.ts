import { expect, test, type Page } from "@playwright/test"
import { confirmPopup, needs, noSideScroll, runId, signIn, testPhoto } from "./helpers"
import { env, must, safeFetch } from "../support/safe.cjs"

/**
 * Stress checks: lots of data and very long text must not break the layout.
 *  - 20 store categories with long names (dashboard + the buyers' storefront), then deleting them all
 *  - a product with 20 sizes and a very long name/description (Add Product, BAO review, product page)
 * On every screen: no sideways scrolling, and pop-ups stay inside the screen.
 */

const LONG = "Sorsogon State University Official Org Shirt"
const long40 = (prefix: string) => `${prefix} ${LONG}`.slice(0, 40)

async function fitsOnScreen(page: Page, selector: string, where: string) {
  const box = must(await page.locator(selector).first().boundingBox(), `${where}: the box`)
  const vp = must(page.viewportSize())
  expect(box.x, `${where}: starts off screen`).toBeGreaterThanOrEqual(-1)
  expect(box.x + box.width, `${where}: wider than the screen`).toBeLessThanOrEqual(vp.width + 1)
  expect(box.height, `${where}: taller than the screen`).toBeLessThanOrEqual(vp.height + 1)
}

/** Service-key access to the TEST database, only for looking up ids and cleaning up */
async function db(path: string, init: RequestInit = {}) {
  const url = env("NEXT_PUBLIC_SUPABASE_URL"), key = env("SUPABASE_SERVICE_ROLE_KEY")
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  return res.json()
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/stress/${test.info().project.name}-${name}.png`, fullPage: true })

test("20 store categories with long names stay tidy, and can all be deleted", async ({ browser }) => {
  test.setTimeout(240_000)
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const id = runId().slice(-5)
  const names = Array.from({ length: 20 }, (_, i) => long40(`${id}-${String(i + 1).padStart(2, "0")}`))

  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  await seller.goto("/seller/shop")
  const field = seller.getByLabel("New category name")
  for (const name of names) {
    await field.fill(name)
    await field.press("Enter")
    await expect(seller.getByRole("list", { name: "Your categories" }).getByText(name)).toBeVisible({ timeout: 15_000 })
  }
  await noSideScroll(seller, "Storefront page with 20 categories")

  // Put the test product in the last category
  const [product] = await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=name,seller_id`)
  await seller.getByRole("list", { name: "Your categories" }).getByText(names[19]).click()
  await seller.getByRole("button", { name: /add products/i }).click()
  await seller.getByLabel("Search your products").fill(product.name)
  await seller.getByRole("checkbox", { name: product.name }).first().check()
  await seller.getByRole("button", { name: /^add 1 to/i }).click()
  await expect(seller.getByRole("button", { name: `Remove ${product.name} from ${names[19]}` })).toBeVisible({ timeout: 15_000 })
  await noSideScroll(seller, "Category with a product")
  await shot(seller, "dashboard-categories")

  // Buyers: the storefront lists the store's own categories without pushing products off screen
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  await buyer.goto(`/seller/${product.seller_id}`)
  const cats = buyer.getByRole("navigation", { name: "Seller categories" })
  await expect(cats.getByText(names[19])).toBeAttached()
  // Every category shows with its count; empty ones say so instead of disappearing
  await expect(cats.getByRole("link", { name: `${names[19]} 1 product`, exact: true })).toBeAttached()
  await expect(cats.getByRole("link", { name: `${names[0]} 0 products`, exact: true })).toBeAttached()
  await noSideScroll(buyer, "Storefront with 20 categories")
  const vp = must(buyer.viewportSize())
  const grid = must(await buyer.locator("#storefront-products").boundingBox(), "The product list")
  expect(grid.y, "products start within two screens").toBeLessThan(vp.height * 2 + 400)
  await shot(buyer, "storefront")
  await cats.getByText(names[19]).click()
  await expect(buyer.locator("#storefront-products")).toHaveText(names[19], { timeout: 15_000 })
  await expect(buyer.getByText(product.name).first()).toBeVisible()

  // Delete them all (each asks first)
  for (const name of names) {
    await seller.getByRole("button", { name: `Delete ${name}` }).click()
    await confirmPopup(seller)
    await expect(seller.getByRole("button", { name: `Delete ${name}` })).toHaveCount(0, { timeout: 15_000 })
  }
  const left = await db(`store_collections?name=like.${id}-*&select=id`)
  expect(left).toHaveLength(0)
})

test("a product with 20 sizes and long text: add, review and buy page stay tidy", async ({ browser }) => {
  test.setTimeout(300_000)
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  await seller.goto("/seller/products")
  await seller.getByRole("button", { name: /add product/i }).click()
  const dialog = seller.getByRole("dialog", { name: /add a product/i })
  const name = `${LONG} — Limited 2026 Edition ${runId()}`.slice(0, 100)
  const sizes = ["XXS", "XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL", "6XL", "7XL",
    "Kids 4", "Kids 6", "Kids 8", "Kids 10", "Kids 12", "Kids 14", "Petite M", "Tall XL"]

  // 1. Photos & basics, with a long description
  await dialog.locator("input[type=file]").first().setInputFiles([testPhoto("a.png"), testPhoto("b.png"), testPhoto("c.png")])
  await dialog.locator("#p-name").fill(name)
  await dialog.locator("#p-category").click()
  await seller.getByRole("option", { name: "Merch & Souvenirs" }).click()
  await dialog.locator("#p-desc").fill(Array.from({ length: 12 }, () => "Breathable cotton, official SorSU print, pre-shrunk. Supercalifragilisticexpialidocious-long-word-test.").join(" "))
  await fitsOnScreen(seller, "[role=dialog]", "Add Product, step 1")
  await dialog.getByRole("button", { name: /^next/i }).click()
  await dialog.getByRole("button", { name: /^next/i }).click()

  // 3. Options: 20 sizes, one price, stock for each
  await dialog.getByRole("radio", { name: /yes/i }).first().click()
  await dialog.getByRole("button", { name: /^size$/i }).click()
  const add = dialog.getByLabel(/^Add Size value$/i)
  for (const s of sizes) { await add.fill(s); await add.press("Enter") }
  await dialog.getByLabel("Price for all variants").fill("275")
  // 20 sizes are split into pages of 6; one box sets the same stock for all of them
  await expect(dialog.getByRole("navigation", { name: "Variant pages" })).toContainText("of 20")
  await dialog.getByLabel("Same stock for all 20").fill("7")
  await dialog.getByRole("button", { name: "Apply", exact: true }).click()
  // Then one size gets its own number, on the last page
  const pages = dialog.getByRole("navigation", { name: "Variant pages" })
  while (await pages.getByRole("button", { name: "Next" }).isEnabled()) await pages.getByRole("button", { name: "Next" }).click()
  await dialog.getByLabel("Stock for Tall XL", { exact: true }).fill("3")
  await expect(dialog.getByText(/20 variants · 136 in stock/)).toBeVisible()
  await fitsOnScreen(seller, "[role=dialog]", "Add Product, 20 sizes")
  await noSideScroll(seller, "Add Product, 20 sizes")
  await seller.screenshot({ path: `test-results/stress/${test.info().project.name}-add-20-sizes.png` })
  await dialog.locator("button[type=submit]").filter({ hasText: /^next/i }).click()
  await expect(dialog.getByText(/before you publish/i)).toBeVisible()
  // Official logo = royalty: BAO reviews it first (scripts/88); other products go live at once
  await dialog.getByRole("checkbox", { name: /uses the official university logo/i }).check()
  await dialog.getByRole("button", { name: /^publish/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  await noSideScroll(seller, "Products list with a long name")
  await shot(seller, "products-list")

  // BAO review page
  const [row] = await db(`products?name=eq.${encodeURIComponent(name)}&select=id`)
  const bao = await browser.newPage()
  await signIn(bao, "BAO")
  await bao.goto(`/bao/approvals/${row.id}`)
  await expect(bao.getByText(name).first()).toBeVisible()
  await noSideScroll(bao, "BAO review of 20 sizes")
  await shot(bao, "bao-review")
  await bao.getByRole("button", { name: /^approve$/i }).click()
  await expect(bao.getByRole("button", { name: /^approve$/i })).toHaveCount(0, { timeout: 15_000 })

  // Buyer: product page and the size picker
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  await buyer.goto(`/marketplace/product/${row.id}`)
  await expect(buyer.getByRole("heading", { level: 1 })).toContainText(LONG)
  await noSideScroll(buyer, "Product page with 20 sizes")
  await shot(buyer, "product-page")
  // The long description is folded so the sizes stay near the top
  await expect(buyer.getByRole("button", { name: "Show more" })).toBeVisible()
  // Buying needs a size first; all 20 are offered
  await expect(buyer.getByRole("button", { name: /choose options/i }).filter({ visible: true }).first()).toBeVisible()
  for (const s of ["XXS", "Kids 14", "Tall XL"]) await expect(buyer.getByRole("radio", { name: s, exact: true }).filter({ visible: true }).first()).toBeVisible()
  await buyer.getByRole("radio", { name: "Tall XL", exact: true }).filter({ visible: true }).first().click()
  await expect(buyer.getByRole("button", { name: /add to cart/i }).filter({ visible: true }).first()).toBeVisible()
  await noSideScroll(buyer, "Product page after picking a size")

  // Clean up the test database (a product with stock can't be deleted, so zero it first)
  await db(`product_variants?product_id=eq.${row.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) })
  await db(`products?id=eq.${row.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) })
  await db(`products?id=eq.${row.id}`, { method: "DELETE" })
})
