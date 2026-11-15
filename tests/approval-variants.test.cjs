const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")

const source = fs.readFileSync(path.join(__dirname, "..", "lib", "approval-variants.ts"), "utf8")
const context = { exports: {} }
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 } }).outputText, context)
const { approvalAdditionalName, approvalVariantGroups, approvalVariantLabel } = context.exports
const row = (id, options, extra = {}) => ({ id, name: id, size: null, color: null, stock: 0, price: 1, imageUrl: null, sku: null, options, ...extra })

test("groups every variant by design and color with accurate zero-inclusive stock totals", () => {
  const rows = [
    row("a", { " Design ": " Seal ", COLOR: "Red", Size: "S" }, { stock: 2 }),
    row("b", { design: "Seal", color: "Red", Size: "M" }),
    row("c", { Design: "Seal", Color: "Blue", Size: "L" }, { stock: 5 }),
    row("d", { Design: "Other", Color: "Red" }, { stock: 1 }),
  ]
  const groups = approvalVariantGroups(rows)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].count, 3)
  assert.equal(groups[0].stock, 7)
  assert.equal(groups[1].stock, 1)
  assert.equal(groups.reduce((total, group) => total + group.stock, 0), 8)
  assert.equal(groups[0].colors[0].stock, 2)
  assert.equal(groups[0].colors[1].stock, 5)
  assert.equal(groups.flatMap((group) => group.colors.flatMap((color) => color.variants)).length, rows.length)
  assert.equal(approvalVariantLabel(rows[0]), "Size: S")
})

test("stock totals include designs with zero stock and unspecified designs", () => {
  const groups = approvalVariantGroups([
    row("a", { Design: "Seal", Color: "Red", Size: "S" }),
    row("b", {}, { size: "M", stock: 3 }),
  ])
  assert.equal(groups[0].stock, 0)
  assert.equal(groups[1].stock, 3)
  assert.equal(groups.reduce((total, group) => total + group.stock, 0), 3)
})

test("preserves custom options, full names, and legacy colors and sizes", () => {
  const custom = row("Seal / Red / M / Cotton", { Design: "Seal", Color: "Red", Size: "M", Fabric: "Cotton" })
  const legacy = row("M / Blue", {}, { size: "M", color: " Blue ", stock: 3 })
  const noSize = row("Special edition", { Design: "Seal", Color: "Red" })
  const groups = approvalVariantGroups([custom, legacy, noSize])
  assert.equal(approvalVariantLabel(custom), "Size: M · Fabric: Cotton")
  assert.equal(approvalVariantLabel(noSize), "No additional options")
  assert.equal(approvalAdditionalName(custom), null)
  assert.equal(approvalAdditionalName(noSize), "Special edition")
  assert.equal(approvalVariantLabel(legacy), "Size: M")
  assert.equal(groups[1].design, null)
  assert.equal(groups[1].colors[0].color, "Blue")
  assert.equal(groups[1].stock, 3)
})

test("legacy variant names are retained when they differ from the size and color", () => {
  const legacy = row("Limited edition", {}, { size: "M", color: "Blue" })
  const generated = row("M / Blue", {}, { size: "M", color: "Blue" })
  assert.equal(approvalVariantLabel(legacy), "Size: M")
  assert.equal(approvalAdditionalName(legacy), "Limited edition")
  assert.equal(approvalAdditionalName(generated), null)
  assert.equal(approvalAdditionalName(row("Unnamed size", {})), null)
})

test("rendered review shows product and design totals and does not offer a missing photo", () => {
  const React = require("react")
  const { renderToStaticMarkup } = require("react-dom/server")
  const componentSource = fs.readFileSync(path.join(__dirname, "..", "components", "bao", "approval-variant-groups.tsx"), "utf8")
  const componentContext = {
    exports: {},
    require(name) {
      if (name === "@/lib/approval-variants") return context.exports
      if (name === "@/components/ui/photo-viewer") return {}
      return require(name)
    },
  }
  vm.runInNewContext(ts.transpileModule(componentSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, componentContext)
  const html = renderToStaticMarkup(React.createElement(componentContext.exports.ApprovalVariantGroups, {
    variants: [
      row("a", { Design: "Seal", Color: "Red", Size: "S" }, { stock: 2 }),
      row("b", { Design: "Seal", Color: "Blue", Size: "M" }, { stock: 3, imageUrl: "/photo.png" }),
      row("c", { Design: "Logo", Color: "White", Size: "L" }, { stock: 7 }),
    ],
  }))
  assert.match(html, /Total stock for this product: 12/)
  assert.match(html, /Total design stock: 5/)
  assert.match(html, /Total design stock: 7/)
  assert.match(html, /No photo added/)
  assert.doesNotMatch(html, /View photos for design Seal, color Red/)
  assert.match(html, /View photos for design Seal, color Blue/)
})
