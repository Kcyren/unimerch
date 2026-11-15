const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")

const source = fs.readFileSync(path.join(__dirname, "..", "lib", "sales.ts"), "utf8")
const context = { exports: {}, Date, Math, Number, Map }
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
const { salePrice, saleBuyerType, saleBlock, salePieces, quoteLines, isRunning, saleStatus } = context.exports

const sale = (extra = {}) => ({
  id: "s1", store_id: "shop", name: "Anniversary", percent_off: 20,
  starts_at: "2026-01-01T00:00:00Z", ends_at: "2099-01-01T00:00:00Z",
  buyer_types: [], campuses: [], colleges: [], max_per_buyer: null, max_units: null, ended_early_at: null, ...extra,
})

test("sale price is rounded to the centavo", () => {
  assert.equal(salePrice(250, 20), 200)
  assert.equal(salePrice(99.99, 15), 84.99)
  assert.equal(salePrice(10, 33), 6.7)
})

test("only verified members count as student / faculty / staff; everyone else is a guest", () => {
  assert.equal(saleBuyerType({ affiliation: "student", is_identity_verified: true }), "student")
  assert.equal(saleBuyerType({ affiliation: "student", is_identity_verified: false }), "guest")
  assert.equal(saleBuyerType({ affiliation: "alumni", is_identity_verified: true }), "guest")
  assert.equal(saleBuyerType(null), "guest")
})

test("targeting rules: buyer type, campus (Main = Baribag) and college", () => {
  const student = { affiliation: "student", is_identity_verified: true, campus: "bulan", department: "bulan.cict" }
  assert.equal(saleBlock(sale(), null), null)
  assert.equal(saleBlock(sale({ buyer_types: ["student"] }), student), null)
  assert.equal(saleBlock(sale({ buyer_types: ["student"] }), { ...student, is_identity_verified: false }), "type")
  assert.equal(saleBlock(sale({ campuses: ["sorsogon_city_main"] }), student), "campus")
  assert.equal(saleBlock(sale({ campuses: ["sorsogon_city_main"] }), { ...student, campus: "sorsogon_city_baribag" }), null)
  assert.equal(saleBlock(sale({ colleges: ["bulan.cict"] }), student), null)
  assert.equal(saleBlock(sale({ colleges: ["main.cbm"] }), student), "college")
})

test("limits: per buyer and total pieces, never negative", () => {
  assert.equal(salePieces(sale(), 5, { total: 0, mine: 0 }), 5)
  assert.equal(salePieces(sale({ max_per_buyer: 2 }), 3, { total: 0, mine: 0 }), 2)
  assert.equal(salePieces(sale({ max_per_buyer: 2 }), 3, { total: 0, mine: 2 }), 0)
  assert.equal(salePieces(sale({ max_units: 50 }), 3, { total: 49, mine: 0 }), 1)
  assert.equal(salePieces(sale({ max_units: 50 }), 3, { total: 60, mine: 0 }), 0)
})

test("quote splits a line over the limit and carries usage to the next line of the same sale", () => {
  const sales = new Map([["p1", sale({ max_per_buyer: 2 })], ["p2", sale({ max_per_buyer: 2 })]])
  const [a, b] = quoteLines([
    { productId: "p1", sellerId: "shop", unitPrice: 250, quantity: 3 },
    { productId: "p2", sellerId: "shop", unitPrice: 100, quantity: 1 },
  ], sales, null, new Map())
  assert.equal(a.salePieces, 2)
  assert.equal(a.total, 650) // 2 × 200 + 1 × 250
  assert.equal(a.original, 750)
  assert.equal(b.salePieces, 0) // the buyer's 2 sale pieces are used up
  assert.equal(b.total, 100)
  assert.equal(b.sale, null)
})

test("blocked buyers and other shops' products pay the normal price", () => {
  const sales = new Map([["p1", sale({ buyer_types: ["student"] })]])
  const [q] = quoteLines([{ productId: "p1", sellerId: "shop", unitPrice: 250, quantity: 1 }], sales, null, new Map())
  assert.equal(q.total, 250)
  const [r] = quoteLines([{ productId: "p1", sellerId: "other", unitPrice: 250, quantity: 1 }], new Map([["p1", sale()]]), null, new Map())
  assert.equal(r.total, 250)
})

test("status: scheduled, live, ended (including ended early)", () => {
  const now = Date.parse("2030-01-01T00:00:00Z")
  assert.equal(saleStatus(sale({ starts_at: "2031-01-01T00:00:00Z" }), now), "scheduled")
  assert.equal(saleStatus(sale(), now), "live")
  assert.equal(saleStatus(sale({ ended_early_at: "2029-12-31T00:00:00Z" }), now), "ended")
  assert.equal(isRunning(sale({ ends_at: "2029-01-01T00:00:00Z" }), now), false)
})
