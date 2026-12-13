import { expect, test } from "@playwright/test"
import { needs, runId, signIn, testPhoto } from "./helpers"
import { noop, safeFetch } from "../support/safe.cjs"

/**
 * "Also show in" (scripts/95): a product listed under Merch & Souvenirs that also shows in Shirts &
 * Uniforms appears on both category pages, and only on its own once the extra category is removed.
 */
test.setTimeout(3 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}

test.beforeEach(async () => {
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const ready = await db("products?select=extra_categories&limit=1").then(() => true, () => false)
  test.skip(!ready, "Run scripts/95_extra_categories.sql on the test database first")
})

test("a product shows in its main category and the ones it also shows in", async ({ page, browser }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/products")
  await page.getByRole("button", { name: /add product/i }).click()
  const dialog = page.getByRole("dialog", { name: /add a product/i })
  const name = `Dept shirt ${runId()}`

  await dialog.locator("input[type=file]").first().setInputFiles(testPhoto())
  await dialog.locator("#p-name").fill(name)
  await dialog.locator("#p-category").click()
  await page.getByRole("option", { name: "Merch & Souvenirs" }).click()
  // The main category isn't offered again; at most 3 extra
  const also = dialog.getByRole("group", { name: /also show in/i })
  await expect(also.getByRole("button", { name: "Merch & Souvenirs" })).toHaveCount(0)
  await also.getByRole("button", { name: "Shirts & Uniforms" }).click()
  await expect(also.getByRole("button", { name: "Shirts & Uniforms" })).toHaveAttribute("aria-pressed", "true")
  await dialog.getByRole("button", { name: /^next/i }).click()
  await dialog.getByRole("button", { name: /^next/i }).click()
  await dialog.getByRole("radio", { name: /no, just one kind/i }).click()
  await dialog.locator("#p-price").fill("150")
  await dialog.locator("#p-stock").fill("20")
  await dialog.getByRole("button", { name: /^next/i }).click()
  await expect(dialog.getByText(/before you publish/i)).toBeVisible()
  await dialog.getByRole("button", { name: /^publish/i }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })

  let id = ""
  await expect.poll(async () => {
    const rows = await db(`products?name=eq.${encodeURIComponent(name)}&select=id,extra_categories`)
    id = rows[0]?.id ?? ""
    return rows[0]?.extra_categories ?? null
  }, { timeout: 15_000 }).toEqual(["Shirts & Uniforms"])

  try {
    // BAO approves it (done here directly; the approval itself is covered elsewhere)
    await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) })
    const visitor = await browser.newPage()
    for (const slug of ["merchandise", "shirts"]) {
      await visitor.goto(`/marketplace/categories/${slug}`)
      await expect(visitor.getByText(name).first(), slug).toBeVisible({ timeout: 15_000 })
    }
    await visitor.goto(`/marketplace/search?category=${encodeURIComponent("Shirts & Uniforms")}&q=${encodeURIComponent(name)}`)
    await expect(visitor.getByText(name).first()).toBeVisible({ timeout: 15_000 })
    await visitor.goto(`/marketplace/product/${id}`)
    await expect(visitor.getByText("Shirts & Uniforms").first()).toBeVisible()

    // Taken out of Shirts & Uniforms: only under its own category again
    await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ extra_categories: [] }) })
    await visitor.goto("/marketplace/categories/shirts")
    await expect(visitor.getByText(name)).toHaveCount(0)
    await visitor.goto("/marketplace/categories/merchandise")
    await expect(visitor.getByText(name).first()).toBeVisible()

    // A new main category is never also an extra one (as a draft: a live product's category goes through BAO)
    await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "draft", extra_categories: ["Shirts & Uniforms", "Accessories"] }) })
    const [moved] = await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ category: "Shirts & Uniforms" }) })
    expect(moved.extra_categories).toEqual(["Accessories"])
    await visitor.close()
  } finally {
    if (id) await db(`products?id=eq.${id}`, { method: "DELETE" }).catch(noop)
  }
})
