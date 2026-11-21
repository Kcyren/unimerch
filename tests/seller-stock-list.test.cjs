const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")

function load(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8")
  const context = { exports: {}, require: (name) => dependencies[name] ?? require(name) }
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, context)
  return context.exports
}

const grouping = load("lib\\approval-variants.ts")
const cn = (...parts) => parts.filter(Boolean).join(" ")
const stockList = load("components\\store\\stock-list.tsx", {
  "@/components/ui/product-thumb": { ProductThumb: () => null },
  "@/components/ui/paged-rows": { PagedRows: () => null },
  "@/lib/utils": { cn },
})
const { SellerStockList } = load("components\\store\\seller-stock-list.tsx", {
  "@/lib/approval-variants": grouping,
  "@/components/store/stock-list": stockList,
  "@/lib/utils": { cn },
  "@/components/ui/paged-rows": { PagedRows: ({ items }) => React.createElement(React.Fragment, null, items) },
  "@/components/ui/product-thumb": { ProductThumb: () => null },
  "@/components/ui/photo-viewer": { PhotoPreviewGallery: () => null },
})
const variant = (id, options, stock, extra = {}) => ({ id, name: id, size: null, color: null, options, stock, price: 250, imageUrl: null, sku: null, ...extra })

test("seller inventory renders every option and targets its own stock action", () => {
  const rows = [
    variant("first", { Design: "Seal", Color: "Red", Size: "M", Fabric: "Cotton" }, 2),
    variant("second", { Design: "Seal", Color: "Red", Size: "M", Fabric: "Silk" }, 3),
    variant("legacy", {}, 0, { name: "Special edition", size: "L", color: "Blue" }),
  ]
  const targets = []
  const html = renderToStaticMarkup(React.createElement(SellerStockList, {
    items: [{ id: "p", name: "Shirt", image: null, stock: 5, variants: rows }], empty: "Empty",
    action: (product, row) => { targets.push([product.id, row?.id ?? null]); return React.createElement("button", null, `Update ${row?.id ?? "product"}`) },
  }))
  assert.deepEqual(targets, [["p", "first"], ["p", "second"], ["p", "legacy"]])
  assert.match(html, /Total stock for this product: 5/)
  assert.match(html, /· 5 in stock/)
  assert.match(html, /Fabric: Cotton/)
  assert.match(html, /Fabric: Silk/)
  assert.match(html, /Variant: Special edition/)
  assert.match(html, /No photo/)
})

test("a product without variants gets its own stock action", () => {
  const targets = []
  const html = renderToStaticMarkup(React.createElement(SellerStockList, {
    items: [{ id: "p", name: "Pin", image: null, stock: 4, variants: [] }], empty: "Empty",
    action: (product, row) => { targets.push([product.id, row]); return React.createElement("button", null, "Update stock") },
  }))
  assert.deepEqual(targets, [["p", null]])
  assert.match(html, /Total stock for this product: 4/)
  assert.match(html, /Update stock/)
  assert.match(html, /Almost out: 4 left/) // at or below the default low level of 5
})

test("the photo warns when a product or some of its sizes are out or low; pre-orders never warn", () => {
  const { stockAlert } = stockList
  assert.equal(stockAlert({ stock: 0, sizes: [] }, 5).detail, "Out of stock: buyers can't order it")
  assert.equal(stockAlert({ stock: 3, sizes: [] }, 5).level, "low")
  assert.equal(stockAlert({ stock: 40, sizes: [{ stock: 40 }, { stock: 0 }] }, 5).label, "1 out")
  assert.equal(stockAlert({ stock: 40, sizes: [{ stock: 37 }, { stock: 3 }] }, 5).label, "1 low")
  assert.equal(stockAlert({ stock: 40, sizes: [{ stock: 20 }, { stock: 20 }] }, 5), null)
  assert.equal(stockAlert({ stock: 0, sizes: [], noStockLabel: "Pre-order · no stock yet" }, 5), null)
  assert.equal(stockAlert({ stock: 0, sizes: [], watch: false }, 5), null) // draft, in review, ended or marked Sold Out
  const html = renderToStaticMarkup(React.createElement(SellerStockList, {
    items: [{ id: "p", name: "Pre", image: null, stock: 0, variants: [], noStockLabel: "Pre-order · no stock yet" }], empty: "Empty", action: () => null,
  }))
  assert.match(html, /Pre-order · no stock yet/)
  assert.doesNotMatch(html, /Out of stock/)
})
