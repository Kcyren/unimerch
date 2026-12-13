import { expect, test } from "@playwright/test"
import { needs, runId } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * Backend checks: the database itself refuses what each role must not do, even when someone skips
 * the app and calls the database API directly (as a tampered browser could). TEST database only.
 */
test.beforeEach(({}, info) => { test.skip(info.project.name !== "desktop", "API checks: once is enough") })

const URL_ = () => process.env.NEXT_PUBLIC_SUPABASE_URL!
const ANON = () => process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
const SERVICE = () => process.env.SUPABASE_SERVICE_ROLE_KEY!

type Who = "BUYER" | "SELLER" | "GUEST"
const tokens: Partial<Record<Who, { token: string; id: string }>> = {}
async function login(who: Who) {
  if (tokens[who]) return tokens[who]!
  const res = await safeFetch(`${URL_()}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: ANON(), "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env[`TEST_${who}_EMAIL`], password: process.env[`TEST_${who}_PASSWORD`] }),
  })
  const body = await res.json()
  if (!body.access_token) throw new Error(`${who} couldn't sign in`)
  return (tokens[who] = { token: body.access_token, id: body.user.id })
}
/** A request as a signed-in role, as a visitor (anon), or with the service key (setup only) */
async function api(as: Who | "anon" | "service", path: string, init: RequestInit = {}) {
  const auth = as === "anon" ? ANON() : as === "service" ? SERVICE() : (await login(as)).token
  const res = await safeFetch(`${URL_()}${path}`, { ...init, headers: { apikey: as === "service" ? SERVICE() : ANON(), Authorization: `Bearer ${auth}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const text = await res.text()
  let body: unknown = text
  try { body = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, body: body as { message?: string } & unknown[] }
}

test.beforeAll(() => needs("SUPABASE_SERVICE_ROLE_KEY", "TEST_BUYER_EMAIL", "TEST_SELLER_EMAIL", "TEST_GUEST_EMAIL", "TEST_PRODUCT_ID"))

test("visitors can't read orders or accounts, or add products", async () => {
  const orders = await api("anon", "/rest/v1/orders?select=id&limit=5")
  expect(Array.isArray(orders.body) ? orders.body.length : 0, "no orders visible").toBe(0)
  const people = await api("anon", "/rest/v1/profiles?select=id,full_name&limit=5")
  expect(Array.isArray(people.body) ? people.body.length : 0, "no accounts visible").toBe(0)
  const add = await api("anon", "/rest/v1/products", { method: "POST", body: JSON.stringify({ name: `Hack ${runId()}`, price: 1, seller_id: "00000000-0000-0000-0000-000000000000" }) })
  expect(add.status, "adding a product is refused").toBeGreaterThanOrEqual(400)
})

test("a buyer can't see someone else's orders or mark their own order paid", async () => {
  const guest = await login("GUEST"), buyer = await login("BUYER")
  const [product] = await (await api("service", `/rest/v1/products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`)).body as { seller_id: string }[]
  // Each places an order of their own (as the app does)
  const place = async (who: Who, id: string) => ((await api(who, "/rest/v1/orders", { method: "POST", body: JSON.stringify({ buyer_id: id, seller_id: product.seller_id, total: 0, status: "pending", payment_method: "cash" }) })).body as { id: string }[])[0]
  const guestOrder = await place("GUEST", guest.id)
  const own = await place("BUYER", buyer.id)
  try {
    expect(guestOrder?.id && own?.id, "both orders were placed").toBeTruthy()
    const peek = await api("BUYER", `/rest/v1/orders?id=eq.${guestOrder.id}&select=id,total`)
    expect(peek.body, "another buyer's order is hidden").toEqual([])
    const steal = await api("BUYER", `/rest/v1/orders?id=eq.${guestOrder.id}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) })
    expect(Array.isArray(steal.body) ? steal.body.length : 0, "and can't be cancelled").toBe(0)

    const cheat = await api("BUYER", `/rest/v1/orders?id=eq.${own.id}`, { method: "PATCH", body: JSON.stringify({ status: "completed", amount_paid: 999999 }) })
    expect(Array.isArray(cheat.body) ? cheat.body.length : 0, "marking your own order paid is refused").toBe(0)
    const [after] = await (await api("service", `/rest/v1/orders?id=eq.${own.id}&select=status,amount_paid`)).body as { status: string; amount_paid: number }[]
    expect(after.status).toBe("pending")
    expect(Number(after.amount_paid)).toBe(0)
  } finally {
    for (const o of [guestOrder, own]) if (o?.id) await api("service", `/rest/v1/orders?id=eq.${o.id}`, { method: "DELETE" })
  }
})

test("a guest can't verify themselves or change their own role or standing", async () => {
  const guest = await login("GUEST")
  for (const change of [{ is_identity_verified: true }, { verification_status: "approved" }, { role: "admin" }, { account_status: "active", role: "seller" }]) {
    const res = await api("GUEST", `/rest/v1/profiles?id=eq.${guest.id}`, { method: "PATCH", body: JSON.stringify(change) })
    expect(res.status, `refused: ${JSON.stringify(change)}`).toBeGreaterThanOrEqual(400)
  }
  const [me] = await (await api("service", `/rest/v1/profiles?id=eq.${guest.id}&select=is_identity_verified,role`)).body as { is_identity_verified: boolean; role: string }[]
  expect(me.is_identity_verified).toBe(false)
  expect(me.role).not.toBe("admin")
})

test("a seller can't approve their own product for sale, or change another store's product", async () => {
  const [mine] = await (await api("service", `/rest/v1/products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`)).body as { seller_id: string }[]
  // A logo (royalty) product straight to "approved" when adding: refused (scripts/68, 88). Products without
  // the logo may go live directly, so the logo is what makes BAO's review required.
  const add = await api("SELLER", "/rest/v1/products", { method: "POST", body: JSON.stringify({ seller_id: mine.seller_id, name: `Self-approved ${runId()}`, price: 50, stock: 0, badge: "Available", status: "approved", category: "General", has_logo: true }) })
  if (add.status < 400) {
    const made = (add.body as { id: string }[])[0]
    await api("service", `/rest/v1/products?id=eq.${made.id}`, { method: "DELETE" })
  }
  expect(add.status, `refused: ${JSON.stringify(add.body).slice(0, 120)}`).toBeGreaterThanOrEqual(400)

  // Another store's product (made here in another store): nothing changes
  const [store] = await (await api("service", `/rest/v1/seller_profiles?id=neq.${mine.seller_id}&select=id&limit=1`)).body as { id: string }[]
  const [other] = (await api("service", "/rest/v1/products", { method: "POST", body: JSON.stringify({ seller_id: store.id, name: `Other store item ${runId()}`, price: 80, stock: 0, badge: "Available", status: "approved", category: "General" }) })).body as { id: string; name: string }[]
  try {
    const edit = await api("SELLER", `/rest/v1/products?id=eq.${other.id}`, { method: "PATCH", body: JSON.stringify({ name: "Taken over", price: 1 }) })
    expect(Array.isArray(edit.body) ? edit.body.length : 0, "another store's product can't be changed").toBe(0)
    const remove = await api("SELLER", `/rest/v1/products?id=eq.${other.id}`, { method: "DELETE" })
    expect(Array.isArray(remove.body) ? remove.body.length : 0, "or deleted").toBe(0)
    const [still] = await (await api("service", `/rest/v1/products?id=eq.${other.id}&select=name,price`)).body as { name: string; price: number }[]
    expect(still.name).toBe(other.name)
    expect(Number(still.price)).toBe(80)
  } finally {
    await api("service", `/rest/v1/products?id=eq.${other.id}`, { method: "DELETE" })
  }
})

test("a buyer can't pay less by changing the price in the request", async () => {
  const buyer = await login("BUYER")
  const [product] = await (await api("service", `/rest/v1/products?id=eq.${process.env.TEST_PRODUCT_ID}&select=id,price,seller_id`)).body as { id: string; price: number; seller_id: string }[]
  const order = await api("BUYER", "/rest/v1/orders", { method: "POST", body: JSON.stringify({ buyer_id: buyer.id, seller_id: product.seller_id, total: 1, status: "completed", payment_method: "cash", amount_paid: 999 }) })
  expect(order.status, JSON.stringify(order.body).slice(0, 200)).toBeLessThan(400)
  const created = (order.body as { id: string; status: string; amount_paid: number; total: number }[])[0]
  try {
    // The database starts every new order unpaid and pending (scripts/57)
    expect(created.status).toBe("pending")
    expect(Number(created.amount_paid)).toBe(0)
    const line = await api("BUYER", "/rest/v1/order_items", { method: "POST", body: JSON.stringify({ order_id: created.id, product_id: product.id, seller_id: product.seller_id, product_name: "x", quantity: 1, unit_price: 0.01 }) })
    if (line.status < 400) {
      const [saved] = (line.body as { unit_price: number }[])
      expect(Number(saved.unit_price), "the real price is used").toBe(Number(product.price))
    } else {
      expect(line.status, "or the cheap line is refused").toBeGreaterThanOrEqual(400)
    }
    const [total] = await (await api("service", `/rest/v1/orders?id=eq.${created.id}&select=total`)).body as { total: number }[]
    expect(Number(total.total)).not.toBe(0.01)
  } finally {
    await api("service", `/rest/v1/order_items?order_id=eq.${created.id}`, { method: "DELETE" })
    await api("service", `/rest/v1/orders?id=eq.${created.id}`, { method: "DELETE" })
  }
})

test("a guest can't run admin actions or open other people's I.D. files", async () => {
  // Making themselves Main Admin of a store (scripts/69)
  const [dash] = await (await api("service", "/rest/v1/dashboards?module=eq.seller&select=id&limit=1")).body as { id: string }[]
  const guest = await login("GUEST")
  const take = await api("GUEST", "/rest/v1/rpc/transfer_main_admin", { method: "POST", body: JSON.stringify({ p_dashboard: dash.id, p_user: guest.id, p_pages: [] }) })
  expect(take.status, "refused").toBeGreaterThanOrEqual(400)
  const [main] = await (await api("service", `/rest/v1/dashboard_members?dashboard_id=eq.${dash.id}&user_id=eq.${guest.id}&select=is_main`)).body as { is_main: boolean }[]
  expect(main?.is_main ?? false).toBe(false)

  // Someone else's I.D. (the test buyer's, put in the private buckets here)
  const buyer = await login("BUYER")
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP8z8DAwMDAxAAGABMVAQ0vX0ZwAAAAAElFTkSuQmCC", "base64")
  const files = [
    ["verification-docs", `${buyer.id}/e2e-check-${runId()}.png`],
    ["preorder-ids", `00000000-0000-0000-0000-000000000000/${buyer.id}/e2e-check-${runId()}.png`],
  ] as const
  try {
    for (const [bucket, path] of files) {
      const up = await safeFetch(`${URL_()}/storage/v1/object/${bucket}/${path}`, { method: "POST", headers: { apikey: SERVICE(), Authorization: `Bearer ${SERVICE()}`, "Content-Type": "image/png" }, body: png })
      expect(up.status, `set up ${bucket}`).toBeLessThan(400)
      const asGuest = await safeFetch(`${URL_()}/storage/v1/object/authenticated/${bucket}/${path}`, { headers: { apikey: ANON(), Authorization: `Bearer ${guest.token}` } })
      expect(asGuest.status, `another person's file in ${bucket} can't be opened`).toBeGreaterThanOrEqual(400)
      const asVisitor = await safeFetch(`${URL_()}/storage/v1/object/public/${bucket}/${path}`)
      expect(asVisitor.status, `and ${bucket} has no public link`).toBeGreaterThanOrEqual(400)
      // Its owner can open it
      const asOwner = await safeFetch(`${URL_()}/storage/v1/object/authenticated/${bucket}/${path}`, { headers: { apikey: ANON(), Authorization: `Bearer ${buyer.token}` } })
      if (bucket === "verification-docs") expect(asOwner.status, "the owner can open their own").toBeLessThan(400)
    }
  } finally {
    for (const [bucket, path] of files) {
      await safeFetch(`${URL_()}/storage/v1/object/${bucket}`, { method: "DELETE", headers: { apikey: SERVICE(), Authorization: `Bearer ${SERVICE()}`, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: [path] }) })
    }
  }
})
