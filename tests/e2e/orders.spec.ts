import { expect, test } from "@playwright/test"
import { confirmPopup, needs, placeWalkInOrder, sellerOrderCard, signIn } from "./helpers"

// Several pages and accounts per test; the shared test database is slower after many runs
test.setTimeout(3 * 60_000)

// The whole life of a walk-in order: buyer orders → seller takes the cash → prepares → hands over.
test("seller receives payment, prepares and completes an order", async ({ browser }) => {
  needs("TEST_PRODUCT_ID")
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const orderId = await placeWalkInOrder(buyer)

  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  let card = await sellerOrderCard(seller, orderId)
  await card.getByRole("button", { name: /receive payment/i }).click()
  await card.getByRole("spinbutton").fill("100")
  await card.getByRole("button", { name: /paid — prepare items/i }).click()
  await expect(card.getByRole("button", { name: /mark ready for pick up/i })).toBeVisible()
  await card.getByRole("button", { name: /mark ready for pick up/i }).click()
  card = await sellerOrderCard(seller, orderId)
  await card.getByRole("button", { name: /picked up · complete/i }).click()

  // The buyer's order shows it was completed
  await buyer.goto(`/marketplace/orders/${orderId}`)
  await expect(buyer.getByText(/completed/i).first()).toBeVisible()
})

// Cancelling: the seller cancels, the buyer sees it cancelled.
test("seller cancels an order and the buyer sees it", async ({ browser }) => {
  needs("TEST_PRODUCT_ID")
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const orderId = await placeWalkInOrder(buyer)

  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const card = await sellerOrderCard(seller, orderId)
  // Cancel order is always shown on the card (no "More" menu)
  await card.getByRole("button", { name: /^cancel order$/i }).click()
  await confirmPopup(seller)
  await expect(seller.getByText(`#${orderId.slice(0, 8)}`)).toHaveCount(0, { timeout: 15_000 })

  await buyer.goto(`/marketplace/orders/${orderId}`)
  await expect(buyer.getByText(/cancelled/i).first()).toBeVisible()
})
