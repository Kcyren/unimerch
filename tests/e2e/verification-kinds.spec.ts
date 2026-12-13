import { expect, test } from "@playwright/test"
import { db, needs, signIn } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * Two kinds of request in the Verification Queue:
 *   • not verified yet: "Ask to resubmit" leaves them a guest (never verified until approved);
 *   • already verified, sending newer documents: they stay verified whatever the admin decides.
 */
test.setTimeout(3 * 60_000)

async function userId(who: "BUYER" | "GUEST") {
  const r = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env[`TEST_${who}_EMAIL`], password: process.env[`TEST_${who}_PASSWORD`] }),
  }).then((x) => x.json())
  return r.user.id as string
}

for (const kind of ["not verified", "verified"] as const) {
  test(`Ask to resubmit, ${kind}: ${kind === "verified" ? "stays verified" : "stays a guest"}`, async ({ page }, info) => {
    needs("TEST_ADMIN_EMAIL", "TEST_GUEST_EMAIL", "SUPABASE_SERVICE_ROLE_KEY")
    test.skip(info.project.name === "phone" && kind === "verified", "one run is enough for the shared accounts")
    const who = kind === "verified" ? "BUYER" : "GUEST"
    const uid = await userId(who)
    const before = (await db(`profiles?id=eq.${uid}&select=is_identity_verified,verification_status,full_name,student_employee_id`))[0]
    if (kind === "verified") expect(before.is_identity_verified, "the test buyer should be verified").toBe(true)
    else expect(before.is_identity_verified, "the guest test account should not be verified").toBe(false)

    const [req] = await db("verification_requests", { method: "POST", body: JSON.stringify({
      user_id: uid, full_name: before.full_name ?? "Test Person", student_employee_id: before.student_employee_id ?? `E2E-VK-${info.project.name}`,
      claimed_affiliation: "student", document_type: "school_id", document_url: `${uid}/e2e-id.png`, cor_url: `${uid}/e2e-cor.png`, status: "pending",
    }) })
    try {
      await signIn(page, "ADMIN")
      await page.goto(`/admin/queue/${req.id}`)
      await expect(page.getByText(kind === "verified" ? /already verified · this is a document update/i : /^not verified yet$/i).first()).toBeVisible({ timeout: 30_000 })

      await page.getByPlaceholder(/reason \/ note to the user/i).fill("Please send a clearer photo of your COR.")
      await page.getByRole("button", { name: /ask to resubmit/i }).click()
      await expect.poll(async () => (await db(`verification_requests?id=eq.${req.id}&select=status`))[0].status, { timeout: 20_000 }).toBe("needs_resubmission")

      const after = (await db(`profiles?id=eq.${uid}&select=is_identity_verified`))[0]
      expect(after.is_identity_verified).toBe(kind === "verified")
    } finally {
      await db(`verification_requests?id=eq.${req.id}`, { method: "DELETE" }).catch(() => {})
      await db(`profiles?id=eq.${uid}`, { method: "PATCH", body: JSON.stringify({ is_identity_verified: before.is_identity_verified, verification_status: before.verification_status }) }).catch(() => {})
    }
  })
}
