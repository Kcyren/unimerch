// Checkout + store sales (scripts/53): the server decides the sale price and splits a line at the
// per-buyer / total limits. Uses the real rules in lib/sales.ts; only the database is faked.
const assert = require("node:assert/strict")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")
const { readProjectFile } = require("./support/safe.cjs")

function load(file, dependencies, globals = {}) {
  const source = readProjectFile(file)
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const context = {
    exports: {}, ...globals,
    require(name) {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`)
      return dependencies[name]
    },
  }
  vm.runInNewContext(code, context)
  return context.exports
}

const sales = load("lib/sales.ts", {}, { Date, Math, Number, Map })

const SALE = {
  id: "sale1", store_id: "s", name: "Anniversary", percent_off: 20,
  starts_at: "2026-01-01T00:00:00Z", ends_at: "2099-01-01T00:00:00Z",
  buyer_types: [], campuses: [], colleges: [], max_per_buyer: null, max_units: null, ended_early_at: null,
}
const STUDENT = { full_name: "Buyer Name", contact: "123", account_status: "active", affiliation: "student", is_identity_verified: true, campus: "bulan", department: "bulan.cict" }

/** Places an order for `quantity` of a ₱250 shirt and returns what checkout wrote */
async function buy({ quantity = 3, sale = SALE, used = { total: 0, mine: 0 }, buyer = STUDENT } = {}) {
  const writes = []
  const product = { id: "p", seller_id: "s", name: "Shirt", price: 250, stock: 50, badge: "Available", variations: [], is_royalty_product: false, sell_until: null }
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "buyer" } } }) },
    // One-step checkout (scripts/86): records the same rows the step-by-step inserts wrote
    rpc: async (name, args) => {
      if (name !== "place_orders") return { data: null, error: { code: "PGRST202", message: "Could not find the function public.place_orders" } }
      for (const o of args.p_orders) { writes.push({ table: "orders", row: o.order }); writes.push({ table: "order_items", row: o.items }) }
      return { data: args.p_orders.map(() => "order"), error: null }
    },
    from(table) {
      const data = { profiles: buyer, dashboard_members: [], products: [product], buyer_penalties: [], seller_profiles: [{ id: "s" }] }
      const query = {
        select() { return query }, eq() { return query }, in() { return query },
        maybeSingle: async () => ({ data: data[table], error: null }),
        insert(row) { writes.push({ table, row }); return query },
        single: async () => ({ data: { id: "order" }, error: null }),
        then(resolve) { return Promise.resolve({ data: data[table] ?? null, error: null }).then(resolve) },
      }
      return query
    },
  }
  const { submitOrder } = load("app/marketplace/checkout/actions.ts", {
    "@/lib/action-result": { attempt: async (fn) => { try { return { ok: true, data: await fn() } } catch (error) { return { ok: false, error: error.message } } } },
    "@/lib/supabase/server": { createClient: async () => db },
    "@/lib/omit": load("lib/omit.ts", {}),
    "@/lib/profile-rules": { validateFullName: () => null },
    "@/lib/product-pricing": { PAYMENT_METHOD_MODE: { cash: "walk_in", gcash: "online" }, parsePaymentModes: () => ["walk_in", "online"] },
    "@/lib/variants": { loadVariants: async () => new Map() },
    "@/lib/member-shopping": { canShopAsMember: () => true },
    "@/lib/member-shopping-server": { getBuyerAccess: async () => null },
    "@/lib/sales-data": {
      loadRunningSales: async () => new Map(sale ? [["p", sale]] : []),
      saleUnitsUsed: async () => used,
    },
    "@/lib/sales": sales,
  })
  const result = await submitOrder({ items: [{ id: "p", quantity }], paymentMethod: "cash", total: 0 })
  assert.equal(result.ok, true, result.error)
  const order = writes.find((w) => w.table === "orders").row
  const lines = writes.find((w) => w.table === "order_items").row
  return { order, lines }
}

test("2 of 3 pieces get the sale price when the limit is 2 per buyer", async () => {
  const { order, lines } = await buy({ sale: { ...SALE, max_per_buyer: 2 } })
  assert.equal(lines.length, 2)
  const [onSale, full] = lines
  assert.deepEqual([onSale.quantity, onSale.unit_price, onSale.original_price, onSale.sale_id], [2, 200, 250, "sale1"])
  assert.deepEqual([full.quantity, full.unit_price, full.original_price, full.sale_id], [1, 250, 250, undefined])
  assert.equal(order.total, 650)
})

test("no limit: every piece at the sale price, one line", async () => {
  const { order, lines } = await buy()
  assert.equal(lines.length, 1)
  assert.deepEqual([lines[0].quantity, lines[0].unit_price, lines[0].sale_id], [3, 200, "sale1"])
  assert.equal(order.total, 600)
})

test("a buyer who already used their 2 sale pieces pays full price", async () => {
  const { order, lines } = await buy({ sale: { ...SALE, max_per_buyer: 2 }, used: { total: 2, mine: 2 } })
  assert.equal(lines.length, 1)
  assert.deepEqual([lines[0].unit_price, lines[0].sale_id], [250, undefined])
  assert.equal(order.total, 750)
})

test("total limit nearly used up: only the pieces left are discounted", async () => {
  const { order, lines } = await buy({ sale: { ...SALE, max_units: 50 }, used: { total: 49, mine: 0 } })
  assert.deepEqual(Array.from(lines, (l) => [l.quantity, l.unit_price]), [[1, 200], [2, 250]])
  assert.equal(order.total, 700)
})

test("a buyer the sale isn't for pays full price (guest vs a students-only sale)", async () => {
  const guest = { ...STUDENT, is_identity_verified: false }
  const { order, lines } = await buy({ sale: { ...SALE, buyer_types: ["student"] }, buyer: guest })
  assert.deepEqual([lines[0].unit_price, lines[0].sale_id], [250, undefined])
  assert.equal(order.total, 750)
})

test("no sale running: normal price", async () => {
  const { order, lines } = await buy({ sale: null })
  assert.deepEqual([lines[0].unit_price, lines[0].original_price], [250, 250])
  assert.equal(order.total, 750)
})
