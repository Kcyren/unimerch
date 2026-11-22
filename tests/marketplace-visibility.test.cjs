const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")

function load(file, dependencies) {
  const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8")
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const context = {
    exports: {},
    require(name) {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`)
      return dependencies[name]
    },
  }
  vm.runInNewContext(code, context)
  return context.exports
}

const jsx = { jsx: (type, props, key) => ({ type, props, key }), jsxs: (type, props, key) => ({ type, props, key }) }
const pagination = load("lib/marketplace-pagination.ts", {})

test("home, category and subsequent pages filter stock and use a server-readable page size", async () => {
  const calls = []
  const db = {}
  const findProducts = async (_, filters) => { calls.push(filters); return [] }
  const shared = {
    "react/jsx-runtime": jsx,
    "@/lib/supabase/server": { createClient: async () => db },
    "@/lib/products": { findProducts },
    // The shop's shared lists (lib/public-data.ts) call findProducts as a visitor
    "@/lib/public-data": { findShopProducts: (filters) => findProducts(db, filters), findShopProductsFor: (filters) => findProducts(db, filters) },
    "@/lib/marketplace-pagination": pagination,
  }
  const home = load("components/marketplace/product-grid.tsx", {
    ...shared,
    "next/link": {},
    "./infinite-product-grid": { InfiniteProductGrid() {} },
  })
  const category = load("app/marketplace/categories/[slug]/page.tsx", {
    ...shared,
    "@/components/marketplace/product-card": {},
    "@/components/navigation/history-nav": {},
  })
  const actions = load("app/marketplace/product-actions.ts", shared)
  const firstRender = await home.ProductGrid({})
  await category.default({ params: Promise.resolve({ slug: "merchandise" }) })
  await actions.loadMoreProducts(20, 20)
  assert.equal(calls.length, 3)
  // Sold-out items are left out, pre-orders stay (they have no stock until made)
  for (const filters of calls) assert.equal(filters.listed, true)
  assert.equal(calls[0].limit, 20)
  assert.equal(calls[1].category, "Merch & Souvenirs")
  assert.equal(calls[2].offset, 20)
  assert.equal(firstRender.props.children[2].key, "[]")
})

test("loading more products propagates failures rather than pretending the list ended", async () => {
  const actions = load("app/marketplace/product-actions.ts", {
    "@/lib/supabase/server": { createClient: async () => ({}) },
    "@/lib/products": { findProducts: async () => { throw new Error("database unavailable") } },
    "@/lib/public-data": { findShopProducts: async () => { throw new Error("database unavailable") }, findShopProductsFor: async () => { throw new Error("database unavailable") } },
    "@/lib/marketplace-pagination": pagination,
  })
  await assert.rejects(actions.loadMoreProducts(20), /database unavailable/)
})

test("the infinite grid resets when the server returns updated initial products", async () => {
  let products = []
  const { ProductGrid } = load("components/marketplace/product-grid.tsx", {
    "react/jsx-runtime": jsx,
    "next/link": {},
    "./infinite-product-grid": { InfiniteProductGrid() {} },
    "@/lib/marketplace-pagination": pagination,
    "@/lib/supabase/server": { createClient: async () => ({}) },
    "@/lib/products": { findProducts: async () => products },
    "@/lib/public-data": { findShopProducts: async () => products, findShopProductsFor: async () => products },
  })
  const empty = await ProductGrid({})
  products = [{ id: "shirt", name: "Shirt", stock: 5 }]
  const updated = await ProductGrid({})
  assert.notEqual(empty.props.children[2].key, updated.props.children[2].key)
  assert.equal(updated.props.children[2].props.initial[0].id, "shirt")
})

test("explicit in-stock search still filters zero-stock products", async () => {
  const { findProducts } = load("lib/products.ts", {
    "@/lib/variants": { withPriceRange: async (_, products) => products },
    "@/lib/campus-catalog": { effectiveCampus: (value) => value },
  })
  const rows = [
    { id: "in-stock", seller_id: "s", name: "Shirt", price: 10, stock: 5, badge: "Available", status: "approved", sell_until: null },
    { id: "preorder", seller_id: "s", name: "Pre-order", price: 20, stock: 0, badge: "Pre-Order", status: "approved", sell_until: null },
  ]
  const db = {
    from(table) {
      let filtered = table === "products" ? rows.slice() : [{ id: "s", org_name: "Store", campus: null }]
      const query = {
        select() { return query },
        eq(field, value) { filtered = filtered.filter((row) => row[field] === value); return query },
        gt(field, value) { filtered = filtered.filter((row) => row[field] > value); return query },
        or() { return query },
        order() { return query },
        range(start, end) { filtered = filtered.slice(start, end + 1); return query },
        in(field, values) { filtered = filtered.filter((row) => values.includes(row[field])); return query },
        then(resolve) { return Promise.resolve({ data: filtered, error: null }).then(resolve) },
      }
      return query
    },
  }
  const all = await findProducts(db, {})
  const inStock = await findProducts(db, { inStock: true })
  assert.deepEqual(Array.from(all, (p) => p.id), ["in-stock", "preorder"])
  assert.deepEqual(Array.from(inStock, (p) => p.id), ["in-stock"])
})

test("the shop's lists keep pre-orders without stock but not sold-out items; products listed this week say New", async () => {
  const { findProducts, NEW_FOR_DAYS } = load("lib/products.ts", {
    "@/lib/variants": { withPriceRange: async (_, products) => products },
    "@/lib/campus-catalog": { effectiveCampus: (value) => value },
  })
  const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString()
  const rows = [
    { id: "shirt", seller_id: "s", name: "Shirt", price: 10, stock: 5, badge: "Available", status: "approved", sell_until: null, created_at: daysAgo(2) },
    { id: "new-preorder", seller_id: "s", name: "Pre-order", price: 20, stock: 0, badge: "Pre-Order", status: "approved", sell_until: null, created_at: daysAgo(1) },
    { id: "sold-out", seller_id: "s", name: "Cap", price: 30, stock: 0, badge: "Available", status: "approved", sell_until: null, created_at: daysAgo(10) },
  ]
  const db = {
    from(table) {
      let filtered = table === "products" ? rows.slice() : [{ id: "s", org_name: "Store", campus: null }]
      const query = {
        select() { return query },
        eq(field, value) { filtered = filtered.filter((row) => row[field] === value); return query },
        gt(field, value) { filtered = filtered.filter((row) => row[field] > value); return query },
        gte(field, value) { filtered = filtered.filter((row) => row[field] >= value); return query },
        // Only the "listed" filter is read here (in stock, or a pre-order)
        or(expr) { if (expr === "stock.gt.0,badge.eq.Pre-Order") filtered = filtered.filter((row) => row.stock > 0 || row.badge === "Pre-Order"); return query },
        order() { return query },
        range(start, end) { filtered = filtered.slice(start, end + 1); return query },
        in(field, values) { filtered = filtered.filter((row) => values.includes(row[field])); return query },
        then(resolve) { return Promise.resolve({ data: filtered, error: null }).then(resolve) },
      }
      return query
    },
  }
  const listed = await findProducts(db, { listed: true })
  assert.deepEqual(Array.from(listed, (p) => p.id), ["shirt", "new-preorder"])
  const inStockOnly = await findProducts(db, { inStock: true })
  assert.deepEqual(Array.from(inStockOnly, (p) => p.id), ["shirt"], "search's In stock only still leaves pre-orders out")
  assert.equal(NEW_FOR_DAYS, 7)
  const all = await findProducts(db, {})
  assert.deepEqual(Object.fromEntries(all.map((p) => [p.id, p.isNew])), { shirt: true, "new-preorder": true, "sold-out": false })
  const thisWeek = await findProducts(db, { listed: true, listedSince: daysAgo(7) })
  assert.deepEqual(Array.from(thisWeek, (p) => p.id), ["shirt", "new-preorder"])
})
