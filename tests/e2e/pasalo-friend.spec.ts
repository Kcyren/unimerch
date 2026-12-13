import { expect, test } from "@playwright/test"
import { db, needs, placeWalkInOrder, signIn } from "./helpers"
import { env, must, noop, safeFetch } from "../support/safe.cjs"

/**
 * Pasalo with a verified friend (scripts/105): the buyer confirms whose I.D. number it is (partly
 * hidden name) before the request; after accepting, the friend sees the PIN on Pasalo for friends and
 * gets the pick-up notices. The guest test account is made a verified student for this test only.
 */
test.setTimeout(4 * 60_000)

async function userId(who: "BUYER" | "GUEST") {
  const r = await safeFetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: env("NEXT_PUBLIC_SUPABASE_ANON_KEY"), "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env[`TEST_${who}_EMAIL`], password: process.env[`TEST_${who}_PASSWORD`] }),
  }).then((x) => x.json())
  return r.user.id as string
}

test("pasalo to a verified friend: confirm who it is, the friend sees the PIN and gets the pick-up notices", async ({ browser }, info) => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY", "TEST_GUEST_EMAIL")
  const ready = await db("rpc/pasalo_student_preview", { method: "POST", body: JSON.stringify({ p_id_number: "x" }) }).then(() => true, (e: Error) => !/PGRST202|Could not find/.test(e.message))
  test.skip(!ready, "Run scripts/105_pasalo_friend.sql on the test database first")

  const friendId = await userId("GUEST")
  const before = (await db(`profiles?id=eq.${friendId}&select=student_employee_id,is_identity_verified,department,full_name`))[0]
  const idNo = `E2E-PASALO-${info.project.name}`
  await db(`profiles?id=eq.${friendId}`, { method: "PATCH", body: JSON.stringify({ student_employee_id: idNo, is_identity_verified: true, department: "bulan.cict" }) })
  const start = new Date().toISOString()
  let orderId = ""
  try {
    const buyer = await browser.newPage()
    await signIn(buyer, "BUYER")
    orderId = await placeWalkInOrder(buyer)
    await db(`orders?id=eq.${orderId}`, { method: "PATCH", body: JSON.stringify({ status: "paid", amount_paid: 100 }) })

    await buyer.goto(`/marketplace/orders/${orderId}`)
    await buyer.getByRole("button", { name: /^pasalo/i }).first().click()
    const dialog = buyer.getByRole("dialog", { name: /pasalo/i })
    await dialog.getByRole("radio", { name: /verified student/i }).click()

    // A wrong number: nobody is asked
    await dialog.getByRole("textbox", { name: "I.D. number" }).fill("NO-SUCH-ID-123")
    await dialog.getByRole("button", { name: /^next$/i }).click()
    await expect(dialog.getByRole("alert")).toContainText(/no verified unimerch account has that i\.d\. number/i)

    // The right number: a partly hidden name to confirm before the request is sent
    await dialog.getByRole("textbox", { name: "I.D. number" }).fill(idNo)
    await dialog.getByRole("button", { name: /^next$/i }).click()
    const ask = dialog.getByRole("alertdialog", { name: /right person/i })
    const masked = String(before.full_name).split(" ")[0].slice(0, 2)
    await expect(ask).toContainText(`send the pasalo request to ${masked}`, { ignoreCase: true })
    await expect(ask).toContainText("•")
    await ask.getByRole("button", { name: /yes, that's them/i }).click()
    const pinText = await dialog.locator(".font-mono").first().textContent({ timeout: 20_000 })
    await expect.poll(async () => (await dialog.locator(".font-mono").first().textContent())?.replace(/\D/g, "").length, { timeout: 20_000 }).toBe(6)
    const pin = must(await dialog.locator(".font-mono").first().textContent()).replace(/\D/g, "")
    expect(pinText).toBeTruthy()

    // The friend accepts and sees the PIN (no copying)
    const friend = await browser.newPage()
    await signIn(friend, "GUEST")
    await friend.goto("/marketplace/pasalo")
    await friend.getByRole("button", { name: /^accept$/i }).first().click()
    await expect(friend.getByText(pin)).toBeVisible({ timeout: 20_000 })

    // Ready, then a pick-up day: the friend is told both
    await db(`orders?id=eq.${orderId}`, { method: "PATCH", body: JSON.stringify({ status: "ready_for_pickup" }) })
    const tomorrow = new Date(Date.now() + 8 * 3600_000 + 86_400_000).toISOString().slice(0, 10)
    await db(`orders?id=eq.${orderId}`, { method: "PATCH", body: JSON.stringify({ pickup_date: tomorrow }) })
    await expect.poll(async () => (await db(`notifications?user_id=eq.${friendId}&created_at=gte.${start}&title=like.Pasalo:*&select=title`)).map((n: { title: string }) => n.title).join(" | "), { timeout: 20_000 })
      .toMatch(/Pasalo: Ready!.*\|.*Pasalo: pick-up|Pasalo: pick-up.*\|.*Pasalo: Ready!/)
  } finally {
    if (orderId) {
      await db(`pickup_proxies?order_id=eq.${orderId}`, { method: "PATCH", body: JSON.stringify({ status: "revoked" }) }).catch(noop)
      await db(`orders?id=eq.${orderId}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) }).catch(noop)
    }
    await db(`profiles?id=eq.${friendId}`, { method: "PATCH", body: JSON.stringify({ student_employee_id: before.student_employee_id, is_identity_verified: before.is_identity_verified, department: before.department }) }).catch(noop)
  }
})
