import { writeFileSync, mkdirSync } from "node:fs"
import AxeBuilder from "@axe-core/playwright"
import { expect, test, type Page } from "@playwright/test"
import { needs, signIn } from "./helpers"
import { noop } from "../support/safe.cjs"

/**
 * Accessibility scan (axe, WCAG 2.1 A + AA) of the main pages each kind of user sees: contrast,
 * labels, headings, keyboard use. Writes every finding to test-results/accessibility-<who>.json
 * and fails only on "critical" problems, so serious-but-cosmetic findings are reported, not blocking.
 */
type Finding = { page: string; rule: string; impact: string; help: string; count: number; example: string }

// Each test scans several pages (one full axe scan each): give them time on slower phone runs
test.setTimeout(3 * 60_000)

async function scan(page: Page, path: string, out: Finding[]) {
  await page.goto(path)
  await page.waitForLoadState("networkidle").catch(noop)
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()
  for (const v of result.violations) {
    out.push({ page: path, rule: v.id, impact: v.impact ?? "minor", help: v.help, count: v.nodes.length, example: v.nodes[0]?.target.join(" ") ?? "" })
  }
}

function report(who: string, findings: Finding[]) {
  mkdirSync("test-results", { recursive: true })
  writeFileSync(`test-results/accessibility-${who}.json`, JSON.stringify(findings, null, 2))
  for (const f of findings) console.log(`[${who}] ${f.impact.padEnd(8)} ${f.rule} ×${f.count} on ${f.page} — ${f.help} (e.g. ${f.example})`)
  expect(findings.filter((f) => f.impact === "critical"), "critical accessibility problems").toEqual([])
}


test("visitor pages", async ({ page }) => {
  const out: Finding[] = []
  for (const p of ["/marketplace", "/marketplace/search?q=shirt", "/marketplace/stores", "/auth/login", "/auth/sign-up"]) await scan(page, p, out)
  if (process.env.TEST_PRODUCT_ID) await scan(page, `/marketplace/product/${process.env.TEST_PRODUCT_ID}`, out)
  report("visitor", out)
})

test("buyer pages", async ({ page }) => {
  await signIn(page, "BUYER")
  const out: Finding[] = []
  for (const p of ["/marketplace/cart", "/marketplace/orders", "/marketplace/messages", "/marketplace/settings", "/marketplace/account"]) await scan(page, p, out)
  report("buyer", out)
})

test("seller pages", async ({ page }) => {
  await signIn(page, "SELLER")
  const out: Finding[] = []
  for (const p of ["/seller", "/seller/orders", "/seller/products", "/seller/inventory", "/seller/sales", "/seller/shop", "/seller/messages"]) await scan(page, p, out)
  report("seller", out)
})

test("admin pages", async ({ page }) => {
  needs("TEST_ADMIN_EMAIL")
  await signIn(page, "ADMIN")
  const out: Finding[] = []
  for (const p of ["/admin", "/admin/queue", "/admin/users", "/admin/sellers", "/admin/branches"]) await scan(page, p, out)
  report("admin", out)
})
