import { expect, test, type Page } from "@playwright/test"
import { needs, testPhoto } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * First-year students without a school I.D. yet verify with their COR only. Once approved they see
 * that their COR is their proof, and add their I.D. later without sending the COR again.
 * Uses a throwaway account (deleted at the end).
 */
const url = () => process.env.NEXT_PUBLIC_SUPABASE_URL!
const svc = () => process.env.SUPABASE_SERVICE_ROLE_KEY!
const admin = (path: string, init: RequestInit = {}) => safeFetch(`${url()}${path}`, {
  ...init, headers: { apikey: svc(), Authorization: `Bearer ${svc()}`, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers ?? {}) },
}).then(async (r) => { const t = await r.text(); if (!r.ok) throw new Error(`${path}: ${t}`); return t ? JSON.parse(t) : null })

async function logIn(page: Page, email: string, password: string) {
  await page.goto("/auth/login")
  await page.locator("#email").fill(email)
  await page.locator("#password").fill(password)
  await page.locator("form button[type=submit]").first().click()
  const later = page.getByRole("button", { name: /maybe later/i })
  await Promise.race([
    later.waitFor({ state: "visible", timeout: 30_000 }).then(() => later.click()),
    page.waitForURL((u) => !u.pathname.startsWith("/auth/login"), { timeout: 30_000 }),
  ]).catch(() => {})
  await page.waitForURL((u) => !u.pathname.startsWith("/auth/login"), { timeout: 30_000 })
  if (page.url().includes("/auth/accept-terms")) {
    await page.locator("input[type=checkbox]").check()
    await page.getByRole("button", { name: /accept|agree|continue/i }).first().click()
    await page.waitForURL((u) => !u.pathname.startsWith("/auth/accept-terms"))
  }
}

test("a first-year verifies with the COR only, then adds the I.D. later", async ({ page }) => {
  test.setTimeout(240_000)
  needs("SUPABASE_SERVICE_ROLE_KEY")
  const tag = Date.now().toString(36)
  const email = `firstyear-${tag}@example.test`, password = `Fy-${tag}-check!`
  const user = await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })
  const id = user.id as string
  try {
    await logIn(page, email, password)
    await page.goto("/verify")
    const later = page.getByRole("button", { name: "Remind me tomorrow", exact: true })
    if (await later.isVisible().catch(() => false)) await later.click()

    await page.locator("#fullName").fill("Juan Dela Cruz")
    await page.locator("#studentId").fill(String(Date.now()).slice(-8))
    await page.locator("#verify-campus").selectOption("bulan")
    await page.locator("#verify-college").selectOption({ index: 1 })
    await page.locator("#verify-program").selectOption({ index: 1 })

    // "No": the I.D. stays required
    await page.getByRole("radio", { name: "No" }).click()
    await page.locator('input[type="file"]').nth(1).setInputFiles(testPhoto())
    await page.getByRole("checkbox").check()
    await page.getByRole("button", { name: "Submit for verification" }).click()
    await expect(page.getByText("Please attach your school / employee I.D.")).toBeVisible()

    // "Yes, first year": the I.D. becomes optional and the COR is the proof
    await page.getByRole("radio", { name: "Yes, first year" }).click()
    await expect(page.getByText(/You can verify with your COR only/)).toBeVisible()
    await expect(page.getByText("School I.D. (optional: add it when you get it)")).toBeVisible()
    await page.getByRole("button", { name: "Submit for verification" }).click()
    await page.waitForURL(/\/verify\/submitted/, { timeout: 30_000 })

    const [request] = await admin(`/rest/v1/verification_requests?user_id=eq.${id}&select=id,document_url,cor_url,document_type,status`)
    expect(request).toMatchObject({ document_url: null, document_type: "cor", status: "pending" })
    expect(request.cor_url).toBeTruthy()

    // The Verification Admin approves it (the same changes their Approve button makes)
    await admin(`/rest/v1/verification_requests?id=eq.${request.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) })
    await admin(`/rest/v1/profiles?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ is_identity_verified: true, verification_status: "approved", affiliation: "student" }) })

    // Verified with the COR only: told the COR is their proof, and asked to add the I.D.
    await page.goto("/verify")
    await expect(page.getByText("Verified with your COR only (no I.D. yet)")).toBeVisible()
    await expect(page.getByText("School I.D. (not added yet)")).toBeVisible()
    await page.getByRole("link", { name: "Add my I.D." }).click()
    await expect(page.getByText("Add your School I.D. now that you have it")).toBeVisible()
    await expect(page.getByText("Using the one you sent last time")).toBeVisible() // the COR is kept
    await expect(page.getByText("Are you a first-year student?")).toHaveCount(0)

    // The I.D. is required here
    await page.getByRole("checkbox").check()
    await page.getByRole("button", { name: "Submit for verification" }).click()
    await expect(page.getByText("Please attach your school / employee I.D.")).toBeVisible()
    await page.locator('input[type="file"]').first().setInputFiles(testPhoto("id.png"))
    await page.getByRole("button", { name: "Submit for verification" }).click()
    await expect(page.getByText("Your update is being reviewed")).toBeVisible({ timeout: 30_000 })

    const rows = await admin(`/rest/v1/verification_requests?user_id=eq.${id}&select=document_url,cor_url,document_type,status&order=created_at.desc`)
    expect(rows[0]).toMatchObject({ document_type: "school_id", status: "pending", cor_url: request.cor_url })
    expect(rows[0].document_url).toBeTruthy()
  } finally {
    await admin(`/rest/v1/verification_requests?user_id=eq.${id}`, { method: "DELETE" }).catch(() => {})
    await admin(`/auth/v1/admin/users/${id}`, { method: "DELETE" }).catch(() => {})
  }
})
