/**
 * Tablet check: signs in as each role at tablet sizes, screenshots the main pages and lists
 * anything wider than the screen (sideways scrolling).
 *
 *   node tests/screens/tablet-audit.mjs [outDir]      (the test server must run on :3100)
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs"
import { chromium } from "@playwright/test"

for (const line of readFileSync(".env.test", "utf8").split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
const BASE = "http://localhost:3100"
const OUT = process.argv[2] || "tablet-shots"
mkdirSync(OUT, { recursive: true })

const SIZES = { p768: { width: 768, height: 1024 }, p1024: { width: 1024, height: 1366 }, l1180: { width: 1180, height: 820 } }
const PAGES = {
  VISITOR: ["/", "/marketplace", "/marketplace/stores", "/marketplace/search?q=shirt", `/marketplace/product/${process.env.TEST_PRODUCT_ID}`, "/auth/login"],
  BUYER: ["/marketplace/cart", "/marketplace/orders", "/marketplace/saved", "/marketplace/profile", "/messages"],
  SELLER: ["/seller", "/seller/products", "/seller/orders", "/seller/pickups", "/seller/refunds", "/seller/reviews", "/seller/analytics", "/seller/size-requests", "/seller/settings"],
  BAO: ["/bao", "/bao/approvals", "/bao/marketplace", "/bao/sellers", "/bao/reports"],
  ADMIN: ["/admin", "/admin/users", "/admin/review-reports"],
}

async function signIn(browser, who, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: true })
  const page = await ctx.newPage()
  await page.addInitScript(() => { try { for (const r of ["buyer", "seller", "cashier", "supply_office", "bao", "verification"]) localStorage.setItem(`unimerch-tour-${r}`, "seen") } catch { /* */ } })
  if (who === "VISITOR") return page
  await page.goto(`${BASE}/auth/login`)
  await page.locator("#email").fill(process.env[`TEST_${who}_EMAIL`])
  await page.locator("#password").fill(process.env[`TEST_${who}_PASSWORD`])
  await page.locator("form button[type=submit]").first().click()
  const later = page.getByRole("button", { name: /maybe later/i })
  await Promise.race([later.waitFor({ timeout: 30_000 }).then(() => later.click()), page.waitForURL((u) => !u.pathname.startsWith("/auth/login"), { timeout: 30_000 })]).catch(() => {})
  await page.waitForURL((u) => !u.pathname.startsWith("/auth/login"), { timeout: 30_000 })
  return page
}

const report = []
const browser = await chromium.launch()
try {
  for (const [sz, viewport] of Object.entries(SIZES)) {
    for (const [who, urls] of Object.entries(PAGES)) {
      if (who !== "VISITOR" && !process.env[`TEST_${who}_EMAIL`]) continue
      const page = await signIn(browser, who, viewport)
      for (const url of urls) {
        try {
          await page.goto(BASE + url)
          await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {})
          await page.waitForTimeout(600)
          const wide = await page.evaluate(() => {
            const W = document.documentElement.clientWidth
            const out = []
            if (document.documentElement.scrollWidth > W + 1) out.push(`PAGE scrollWidth ${document.documentElement.scrollWidth} > ${W}`)
            for (const el of document.querySelectorAll("body *")) {
              const r = el.getBoundingClientRect()
              if (r.width === 0 || r.right <= W + 1) continue
              // skip things inside a sideways scroller (intended)
              let p = el.parentElement, inScroller = false
              while (p) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll" || o === "hidden" || o === "clip") { inScroller = true; break } p = p.parentElement }
              if (inScroller) continue
              out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 80)} right=${Math.round(r.right)}`)
              if (out.length > 6) break
            }
            return out
          })
          const name = `${sz}_${who}_${url.replace(/[^a-z0-9]+/gi, "_").slice(0, 40)}.png`
          writeFileSync(`${OUT}/${name}`, await page.screenshot({ type: "png", fullPage: true }))
          report.push(`${sz} ${who} ${url} → ${page.url().replace(BASE, "")}${wide.length ? "\n   " + wide.join("\n   ") : ""}`)
        } catch (e) { report.push(`${sz} ${who} ${url} ERROR ${e.message.slice(0, 120)}`) }
      }
      await page.context().close()
    }
  }
} finally { await browser.close() }
writeFileSync(`${OUT}/report.txt`, report.join("\n"))
console.log(report.join("\n"))
