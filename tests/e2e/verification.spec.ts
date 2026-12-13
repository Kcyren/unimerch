import { expect, test } from "@playwright/test"
import { needs, runId, signIn } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/** Service-key access to the TEST database, only to set up the request and put the guest back */
async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}

// Approving a COR / I.D. must make the account verified (it used to stay "Guest"), and declining
// keeps it a guest with the reason shown.
for (const decision of ["approve", "decline"] as const) {
  test(`admin ${decision}s a verification and the account follows`, async ({ browser }) => {
    needs("TEST_GUEST_EMAIL", "SUPABASE_SERVICE_ROLE_KEY")
    const [guest] = await db(`profiles?select=id,full_name,student_employee_id&full_name=eq.Rosa%20Mae%20Fernandez`)
    expect(guest, "the test guest account exists").toBeTruthy()
    const idNumber = `E2E-${runId()}`
    const [request] = await db("verification_requests", { method: "POST", body: JSON.stringify({
      user_id: guest.id, full_name: guest.full_name, student_employee_id: idNumber, claimed_affiliation: "student", document_type: "cor", status: "pending",
    }) })
    try {
      const admin = await browser.newPage()
      await signIn(admin, "ADMIN")
      await admin.goto(`/admin/queue/${request.id}`)
      if (decision === "approve") {
        await admin.getByRole("button", { name: /^approve$/i }).click()
      } else {
        await admin.getByPlaceholder(/reason/i).fill("The COR is from last semester.")
        await admin.getByRole("button", { name: /^decline$/i }).click()
        // Declining asks first
        const popup = admin.getByRole("alertdialog")
        await expect(popup).toBeVisible()
        await popup.getByRole("button").last().click()
      }
      // No error, and the account really changed
      await expect(admin.getByRole("alert").filter({ hasText: /couldn't be updated|error/i })).toHaveCount(0)
      await expect.poll(async () => (await db(`profiles?select=is_identity_verified,verification_status&id=eq.${guest.id}`))[0], { timeout: 15_000 })
        .toMatchObject(decision === "approve" ? { is_identity_verified: true, verification_status: "approved" } : { is_identity_verified: false, verification_status: "rejected" })

      // The admin's list shows the result
      await admin.goto(`/admin/users?filter=${decision === "approve" ? "verified" : "guest"}&q=${encodeURIComponent("Rosa Mae")}`)
      await expect(admin.getByText("Rosa Mae Fernandez").first()).toBeVisible({ timeout: 15_000 })
    } finally {
      // Back to an unverified guest for the other tests
      await db(`verification_requests?id=eq.${request.id}`, { method: "DELETE" })
      await db(`profiles?id=eq.${guest.id}`, { method: "PATCH", body: JSON.stringify({ is_identity_verified: false, verification_status: "unverified", affiliation: "external", student_employee_id: guest.student_employee_id }) })
    }
  })
}
