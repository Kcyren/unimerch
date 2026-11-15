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
const { SellerStockList } = load("components\\store\\seller-stock-list.tsx", {
  "@/lib/approval-variants": grouping,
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
  assert.match(html, /Total design stock: 5/)
  assert.match(html, /Fabric: Cotton/)
  assert.match(html, /Fabric: Silk/)
  assert.match(html, /Variant: Special edition/)
  assert.match(html, /No photo added/)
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
})
