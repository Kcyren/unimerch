import { expect, test } from "@playwright/test"
import { confirmPopup, runId, signIn } from "./helpers"
import { must } from "../support/safe.cjs"

// Chat Support: picking a topic saves nothing; the first message starts ONE ongoing chat that comes
// back on the next visit; "Mark as solved" closes it and the admin sees it.
test("support chat is saved only on the first message and stays one conversation", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  await buyer.goto("/marketplace/support")

  // Close a chat left open by an earlier run
  const solve = buyer.getByRole("button", { name: /mark as solved/i })
  const start = buyer.getByText("Chat with the admin")
  await expect(solve.or(start).first()).toBeVisible({ timeout: 15_000 })
  if (await solve.isVisible()) { await solve.click(); await confirmPopup(buyer) }
  await expect(start).toBeVisible({ timeout: 15_000 })

  // A topic alone is not a chat
  await buyer.getByRole("radio", { name: "Report a bug" }).click()
  await buyer.reload()
  await expect(start).toBeVisible({ timeout: 15_000 })
  await expect(buyer.getByText(/^Support · /)).toHaveCount(0)

  // First message starts the chat
  const id = runId()
  const text = `Help please ${id}`
  const followUp = `Follow-up in the same chat ${id}`
  await buyer.getByRole("radio", { name: "Report a bug" }).click()
  // "Which order?": pick the latest order, so the admin doesn't have to ask
  const picker = buyer.getByLabel("Which order?")
  await expect(picker).toBeVisible()
  const firstOrder = picker.locator("option").nth(1)
  const orderNo = must(must(await firstOrder.textContent()).match(/#[0-9a-f]{8}/))[0]
  await picker.selectOption({ index: 1 })
  await buyer.getByLabel("Your message").fill(text)
  await buyer.getByRole("button", { name: "Send" }).click()
  await expect(buyer.getByText("Support · Report a bug")).toBeVisible({ timeout: 15_000 })
  await expect(buyer.getByText(text).first()).toBeVisible()
  await expect(buyer.getByText(`order ${orderNo}`).first()).toBeVisible()

  // Coming back opens the same conversation, and a follow-up lands in it
  await buyer.reload()
  await expect(buyer.getByText(text).first()).toBeVisible({ timeout: 15_000 })
  await buyer.getByRole("textbox", { name: "Message", exact: true }).fill(followUp)
  await buyer.getByRole("button", { name: "Send" }).click()
  await expect(buyer.getByText(followUp).first()).toBeVisible()

  // Solved: moves to the history, a fresh start is offered
  await buyer.getByRole("button", { name: /mark as solved/i }).click()
  await confirmPopup(buyer)
  await expect(start).toBeVisible({ timeout: 15_000 })
  await expect(buyer.getByText("Solved chats")).toBeVisible()

  // The admin sees the request with its message
  const admin = await browser.newPage()
  await signIn(admin, "ADMIN")
  await admin.goto("/admin/support")
  await expect(admin.getByText(followUp).first()).toBeVisible({ timeout: 15_000 })
  // Opening it shows which order it's about
  await admin.getByText(followUp).first().click()
  await expect(admin.getByText(`order ${orderNo}`).first()).toBeVisible({ timeout: 15_000 })
})
