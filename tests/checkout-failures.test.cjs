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

test("receipt upload returns a URL on success and stops checkout on storage failure", async () => {
  const logged = []
  const { uploadPaymentReceipt } = load("lib/payment-receipt.ts", { "@/lib/must": load("lib/must.ts", {}) }, {
    crypto: { randomUUID: () => "uuid" },
    console: { error: (...args) => logged.push(args) },
  })
  let failure = false
  const bucket = {
    upload: async (path, file) => {
      assert.equal(path, "receipts/uuid.png")
      assert.equal(file.name, "proof.png")
      return { error: failure ? { message: "storage unavailable" } : null }
    },
    getPublicUrl: (path) => ({ data: { publicUrl: `https://example.test/${path}` } }),
  }
  const db = { storage: { from: (name) => { assert.equal(name, "order-receipts"); return bucket } } }
  assert.equal(await uploadPaymentReceipt(db, { name: "proof.png" }), "https://example.test/receipts/uuid.png")
  failure = true
  await assert.rejects(uploadPaymentReceipt(db, { name: "proof.png" }), /could not be uploaded/)
  assert.equal(logged.length, 1)
})

function checkout(variants, { preorder = false, downpayment = 100, oneStep = true } = {}) {
  const writes = []
  const product = { id: "p", seller_id: "s", name: "Shirt", price: 10, stock: 5, badge: preorder ? "Pre-Order" : "Available", variations: [], is_royalty_product: false, sell_until: null }
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "buyer" } } }) },
    // One-step checkout (scripts/86): records the same rows the step-by-step inserts wrote
    rpc: async (name, args) => {
      if (name !== "place_orders" || !oneStep) return { data: null, error: { code: "PGRST202", message: "Could not find the function public.place_orders" } }
      for (const o of args.p_orders) { writes.push({ table: "orders", row: o.order }); writes.push({ table: "order_items", row: o.items }) }
      return { data: args.p_orders.map(() => "order"), error: null }
    },
    from(table) {
      const data = {
        profiles: { full_name: "Buyer Name", contact: "123", account_status: "active" },
        dashboard_members: [],
        products: [product],
        buyer_penalties: [],
        seller_profiles: [{ id: "s" }],
      }
      const query = {
        select() { return query }, eq() { return query }, in() { return query },
        maybeSingle: async () => ({ data: table === "seller_profiles" ? { preorder_downpayment: downpayment } : data[table], error: null }),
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
    "@/lib/variants": { loadVariants: async () => variants },
    "@/lib/member-shopping": { canShopAsMember: () => true },
    "@/lib/member-shopping-server": { getBuyerAccess: async () => null },
    // No store sales running (scripts/53): every line keeps its normal price
    "@/lib/sales-data": { loadRunningSales: async () => new Map(), saleUnitsUsed: async () => ({ total: 0, mine: 0 }) },
    "@/lib/sales": { saleBlock: () => null, salePieces: (_s, q) => q, salePrice: (p) => p },
  })
  const args = { items: [{ id: "p", quantity: 1 }], total: 10 }
  return { submitOrder, args, writes }
}

test("GCash order requires a receipt on the server", async () => {
  const { submitOrder, args, writes } = checkout(new Map())
  const result = await submitOrder({ ...args, paymentMethod: "gcash", receiptUrl: " " })
  assert.equal(result.ok, false)
  assert.match(result.error, /payment receipt/)
  assert.equal(writes.length, 0)
})

test("failed variant lookup prevents any order from being created", async () => {
  const { submitOrder, args, writes } = checkout(null)
  const result = await submitOrder({ ...args, paymentMethod: "cash" })
  assert.equal(result.ok, false)
  assert.match(result.error, /check product options and stock/)
  assert.equal(writes.length, 0)
})

test("a cash order with a successful empty variant lookup still succeeds", async () => {
  const { submitOrder, args, writes } = checkout(new Map())
  const result = await submitOrder({ ...args, paymentMethod: "cash" })
  assert.equal(result.ok, true)
  assert.deepEqual(writes.map((write) => write.table), ["orders", "order_items"])
})

test("before scripts/86 checkout saves the order, then its items, step by step", async () => {
  const { submitOrder, args, writes } = checkout(new Map(), { oneStep: false })
  const result = await submitOrder({ ...args, paymentMethod: "cash" })
  assert.equal(result.ok, true)
  assert.deepEqual([...result.data.orderIds], ["order"])
  assert.deepEqual(writes.map((write) => write.table), ["orders", "order_items"])
  assert.equal(writes[1].row[0].order_id, "order")
})

test("one-step checkout sends each store's order with its items and returns the new order ids", async () => {
  const { submitOrder, args, writes } = checkout(new Map())
  const result = await submitOrder({ ...args, paymentMethod: "cash" })
  assert.equal(result.ok, true)
  assert.deepEqual([...result.data.orderIds], ["order"])
  assert.equal(writes[0].row.seller_id, "s")
  assert.equal(writes[0].row.status, "pending")
  assert.equal(writes[1].row[0].product_id, "p")
  assert.equal("pre_order" in writes[1].row[0], false)
})

test("pre-order honors the buyer's choice when the shop offers half or full payment", async () => {
  for (const paymentPlan of ["half", "full"]) {
    const { submitOrder, args, writes } = checkout(new Map(), { preorder: true, downpayment: 0 })
    const result = await submitOrder({ ...args, paymentMethod: "gcash", receiptUrl: "https://example.test/receipt", idPath: "s/buyer/id.jpg", paymentPlan })
    assert.equal(result.ok, true)
    assert.equal(writes[0].row.payment_plan, paymentPlan)
  }
})

test("pre-order enforces shop payment settings and requires a valid buyer choice", async () => {
  for (const [downpayment, expected] of [[50, "half"], [100, "full"]]) {
    const { submitOrder, args, writes } = checkout(new Map(), { preorder: true, downpayment })
    const result = await submitOrder({ ...args, paymentMethod: "gcash", receiptUrl: "https://example.test/receipt", idPath: "s/buyer/id.jpg", paymentPlan: expected === "half" ? "full" : "half" })
    assert.equal(result.ok, true)
    assert.equal(writes[0].row.payment_plan, expected)
  }
  const { submitOrder, args, writes } = checkout(new Map(), { preorder: true, downpayment: 0 })
  const result = await submitOrder({ ...args, paymentMethod: "gcash", receiptUrl: "https://example.test/receipt", idPath: "s/buyer/id.jpg" })
  assert.equal(result.ok, false)
  assert.match(result.error, /Choose whether to pay/)
  assert.equal(writes.length, 0)
})
