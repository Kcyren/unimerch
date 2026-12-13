import { expect, test, type Locator, type Page } from "@playwright/test"
import { safeFetch } from "../support/safe.cjs"

/**
 * Shared steps for the click-through tests. Accounts and data come from .env.test (docs/TESTING.md):
 *   TEST_BUYER_EMAIL / TEST_BUYER_PASSWORD     a verified student buyer
 *   TEST_SELLER_EMAIL / TEST_SELLER_PASSWORD   Main Admin of a test seller org
 *   TEST_ADMIN_EMAIL / TEST_ADMIN_PASSWORD     Verification Admin
 *   TEST_PRODUCT_ID                            a live "Available" product of that seller, plenty of stock, no sizes
 */
export function needs(...names: string[]) {
  const missing = names.filter((n) => !process.env[n])
  test.skip(missing.length > 0, `Set ${missing.join(", ")} in .env.test (see docs/TESTING.md)`)
}

export async function signIn(page: Page, who: "BUYER" | "SELLER" | "ADMIN" | "BAO" | "GUEST") {
  needs(`TEST_${who}_EMAIL`, `TEST_${who}_PASSWORD`)
  await signInAs(page, process.env[`TEST_${who}_EMAIL`]!, process.env[`TEST_${who}_PASSWORD`]!)
  // Guests are invited to verify about a second after a page opens: answer "Remind me tomorrow" once
  if (who === "GUEST") await dismissVerifyPrompt(page)
}

/** The "verify your identity" reminder unverified accounts get: "Remind me tomorrow" */
export async function dismissVerifyPrompt(page: Page) {
  await page.goto("/marketplace")
  const later = page.getByRole("button", { name: "Remind me tomorrow", exact: true })
  await later.waitFor({ state: "visible", timeout: 5_000 }).then(() => later.click()).catch(() => {})
}

/** Any account: test-supply@… and test-branch@… (docs/TESTING.md), or one a test made */
export async function signInAs(page: Page, email: string, password: string) {
  await page.goto("/auth/login")
  await page.locator("#email").fill(email)
  await page.locator("#password").fill(password)
  await page.locator("form button[type=submit]").first().click()
  // After signing in, the app offers to remember this login on the device: decline it
  const later = page.getByRole("button", { name: /maybe later/i })
  await Promise.race([
    later.waitFor({ state: "visible", timeout: 30_000 }).then(() => later.click()),
    page.waitForURL((url) => !url.pathname.startsWith("/auth/login"), { timeout: 30_000 }),
  ]).catch(() => {})
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/login"), { timeout: 30_000 })
  // A fresh test account may be asked to accept the terms once
  if (page.url().includes("/auth/accept-terms")) {
    await page.locator("input[type=checkbox]").check()
    await page.getByRole("button", { name: /accept|agree|continue/i }).first().click()
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/accept-terms"))
  }
  await expect(page).not.toHaveURL(/\/auth\//)
}

/** The test database through the service key (test database only: .env.test) */
export async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await netFetch(`${url}/${path.startsWith("auth/") || path.startsWith("storage/") ? "" : "rest/v1/"}${path}`, {
    ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers },
  })
  const text = await res.text()
  const body = text ? JSON.parse(text) : null
  if (!res.ok) throw new Error(`${path}: ${text}`)
  return body
}

/** A tiny PNG made on the fly, for upload fields */
export function testPhoto(name = "test-photo.png") {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP8z8DAwMDAxAAGABMVAQ0vX0ZwAAAAAElFTkSuQmCC",
    "base64",
  )
  return { name, mimeType: "image/png", buffer: png }
}

/** Unique per run, so repeated runs never clash */
export const runId = () => `e2e-${Date.now().toString(36)}`

/** Buyer: Buy Now → walk-in (cash) → Place Order. Returns the new order's id. */
export async function placeWalkInOrder(page: Page, productId = process.env.TEST_PRODUCT_ID!) {
  await page.goto(`/marketplace/product/${productId}`)
  await page.getByRole("button", { name: /buy now/i }).click()
  await expect(page).toHaveURL(/\/marketplace\/checkout/)
  await page.getByText("Cash (Walk-in)").first().click()
  await page.getByRole("button", { name: /^place order/i }).filter({ visible: true }).first().click()
  // The order number is in the address as soon as it changes; don't wait for every image to load
  await page.waitForURL(/order-success\?orders=/, { timeout: 30_000, waitUntil: "commit" })
  return new URL(page.url()).searchParams.get("orders")!.split(",")[0]
}

/** Seller's Orders page: the card of one order (found with the order-number search) */
export async function sellerOrderCard(page: Page, orderId: string) {
  const number = orderId.slice(0, 8)
  await page.goto("/seller/orders")
  await page.getByPlaceholder(/find an order/i).fill(number)
  const card = page.locator("div.rounded-2xl, div.rounded-xl").filter({ hasText: `#${number}` }).filter({ has: page.getByRole("button", { name: /^cancel order$/i }) }).last()
  await expect(card).toBeVisible()
  await openDetails(card)
  return card
}

/**
 * Order cards on the store's Orders page start folded (summary, next step, buttons): this waits until
 * the buyer has loaded (the card redraws then, and an earlier click is lost) and opens the details
 * (items, buyer contact, Chat, I.D., reference number).
 */
export async function openDetails(card: Locator) {
  const toggle = card.locator('button[aria-controls^="order-details-"]')
  await expect(toggle).toBeVisible({ timeout: 20_000 })
  await expect(toggle).not.toContainText("Loading buyer", { timeout: 20_000 })
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
}

/** Answers "yes" in the app's centred confirmation pop-up (components/ui/confirm.tsx) */
export async function confirmPopup(page: Page) {
  const popup = page.getByRole("alertdialog")
  await expect(popup).toBeVisible()
  await popup.getByRole("button").last().click()
  await expect(popup).toBeHidden()
}

/** The same change made as the BAO account (live products can only be changed through BAO) */
export async function asBao(path: string, init: RequestInit) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const auth = await netFetch(`${url}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: anon, "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env.TEST_BAO_EMAIL, password: process.env.TEST_BAO_PASSWORD }) }).then((r) => r.json())
  const res = await netFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: anon, Authorization: `Bearer ${auth.access_token}`, "Content-Type": "application/json", Prefer: "return=representation" } })
  if (!res.ok) throw new Error(`${path}: ${await res.text()}`)
}

/** Fails if the page scrolls sideways, or anything is wider than the screen (except rows meant to scroll sideways) */
export async function noSideScroll(page: Page, where: string) {
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }))
  expect(scroll, `${where}: page scrolls sideways (${scroll}px wide on a ${width}px screen)`).toBeLessThanOrEqual(width + 1)
  // Nothing wider than the screen hidden by clipping either (only rows meant to scroll sideways may)
  const wide = await page.evaluate(() => {
    const vw = window.innerWidth
    const scrolls = (el: Element | null): boolean => {
      for (let p = el?.parentElement; p && p !== document.body; p = p.parentElement) {
        if (p.id === "main-content") return false
        const o = getComputedStyle(p).overflowX
        if (o === "auto" || o === "scroll" || o === "hidden") return true
      }
      return false
    }
    for (const el of document.querySelectorAll("#main-content *")) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.width > vw + 1 && !scrolls(el)) return `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} is ${Math.round(r.width)}px wide`
    }
    return null
  })
  expect(wide, `${where}: ${wide}`).toBeNull()
}

/** GCash checkout: what it asks to send ("Send exactly ₱…"), shown once the store's sale prices have loaded */
export async function gcashAmountDue(page: Page) {
  const line = page.getByText(/Send exactly ₱/).first()
  await expect(line).toBeVisible({ timeout: 30_000 })
  const m = (await line.textContent())!.match(/₱([0-9,]+[.][0-9]{2})/)!
  return Number(m[1].replace(/,/g, ""))
}

/**
 * fetch that tries again when the connection to the test database couldn't be opened (a dropped
 * Wi-Fi link). The request never reached the server, so it can't run twice; other errors are thrown.
 */
async function netFetch(input: string, init?: RequestInit): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await safeFetch(input, init)
    } catch (e) {
      const code = (e as { cause?: { code?: string } })?.cause?.code
      if (attempt >= 4 || !["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH"].includes(code ?? "")) throw e
      await new Promise((r) => setTimeout(r, 500 * attempt))
    }
  }
}
