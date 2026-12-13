import { expect, test } from "@playwright/test"
import { confirmPopup, needs, runId, signIn } from "./helpers"
import { noop, safeFetch } from "../support/safe.cjs"

/**
 * The Verification Admin asks a verified person for a newer COR (scripts/73): the person sees the
 * request on their Verify page and stays verified; the admin can cancel it.
 */
test.beforeEach(({}, info) => { test.skip(info.project.name !== "desktop", "Account settings: once is enough") })

const url = () => process.env.NEXT_PUBLIC_SUPABASE_URL!
const headers = () => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  return { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }
}

test("the Verification Admin asks a verified buyer for a newer COR, then cancels it", async ({ page, browser }) => {
  needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_ADMIN_EMAIL")
  const ready = (await safeFetch(`${url()}/rest/v1/verification_doc_requests?select=id&limit=1`, { headers: headers() })).ok
  test.skip(!ready, "Run scripts/73_admin_document_requests.sql on the test database")

  const email = `doc.request.${runId()}@gmail.com`, password = `Dr-${runId()}-pw`
  const user = await (await safeFetch(`${url()}/auth/v1/admin/users`, { method: "POST", headers: headers(), body: JSON.stringify({
    email, password, email_confirm: true,
    user_metadata: { full_name: "Marites Dela Cruz Santos", affiliation: "student", terms_version: "2026-11", terms_accepted_at: new Date().toISOString() },
  }) })).json() as { id: string }
  try {
    // A verified student
    await safeFetch(`${url()}/rest/v1/profiles?id=eq.${user.id}`, { method: "PATCH", headers: headers(),
      body: JSON.stringify({ full_name: "Marites Dela Cruz Santos", is_identity_verified: true, verification_status: "approved", affiliation: "student" }) })

    // The admin asks for a newer COR
    await signIn(page, "ADMIN")
    await page.goto(`/admin/users/${user.id}`)
    const box = page.locator("#ask-documents")
    await box.getByLabel("COR", { exact: true }).check()
    await box.locator("input[name=reason]").fill("Please send this semester's COR.")
    await box.getByRole("button", { name: /ask for newer documents/i }).click()
    await expect(box.getByText(/asked for a newer COR · waiting/i)).toBeVisible({ timeout: 15_000 })

    // The person sees it on their Verify page and stays verified
    const context = await browser.newContext()
    const them = await context.newPage()
    try {
      await them.goto("/auth/login")
      await them.locator("#email").fill(email)
      await them.locator("#password").fill(password)
      await them.locator("form button[type=submit]").first().click()
      const later = them.getByRole("button", { name: /maybe later/i })
      await later.waitFor({ timeout: 30_000 }).then(() => later.click()).catch(noop)
      if (await them.waitForURL(/accept-terms/, { timeout: 5_000 }).then(() => true, () => false)) {
        await them.locator("input[type=checkbox]").check()
        await them.getByRole("button", { name: /agree and continue/i }).click()
      }
      await them.waitForURL((u) => !u.pathname.startsWith("/auth/"), { timeout: 30_000 })
      await them.goto("/verify")
      const notice = them.locator("#admin-request")
      await expect(notice.getByText(/asks for a newer COR/i)).toBeVisible({ timeout: 15_000 })
      await expect(notice.getByText("Please send this semester's COR.", { exact: false })).toBeVisible()
      await expect(them.getByText(/you're verified/i)).toBeVisible()
      await expect(notice.getByRole("link", { name: /send it now/i })).toHaveAttribute("href", "/verify?update=1")
    } finally { await context.close() }

    // The admin cancels it
    await box.getByRole("button", { name: /cancel request/i }).click()
    await confirmPopup(page)
    await expect(box.getByRole("button", { name: /ask for newer documents/i })).toBeVisible({ timeout: 15_000 })
    const [row] = await (await safeFetch(`${url()}/rest/v1/verification_doc_requests?user_id=eq.${user.id}&select=status`, { headers: headers() })).json()
    expect(row.status).toBe("cancelled")
  } finally {
    await safeFetch(`${url()}/auth/v1/admin/users/${user.id}`, { method: "DELETE", headers: headers() })
  }
})
