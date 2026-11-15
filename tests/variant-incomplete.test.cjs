const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")

function load(file, requireModule) {
  const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8")
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const context = { exports: {}, require: requireModule }
  vm.runInNewContext(js, context)
  return context.exports
}

const variants = load("lib\\variants.ts", () => ({}))
const { draftFieldIssues, validateDrafts } = load("components\\seller\\variant-editor.tsx", (name) => name === "@/lib/variants" ? variants : {})
const row = { size: "Seal / Red / M", color: "", price: "", stock: "", imageFile: null }

test("incomplete fields match save validation and identify the correct variant", () => {
  assert.equal(draftFieldIssues(row).price, true)
  assert.equal(draftFieldIssues(row).stock, true)
  assert.match(validateDrafts([row]), /Seal \/ Red \/ M/)
  assert.equal(draftFieldIssues({ ...row, price: "350", stock: "0" }).price, false)
  assert.equal(draftFieldIssues({ ...row, price: "350", stock: "0" }).stock, false)
  assert.equal(draftFieldIssues({ ...row, price: "350", stock: "1.5" }).stock, true)
})

test("blank stock is permitted for preorders and stock-locked products", () => {
  assert.equal(draftFieldIssues(row, { preOrder: true }).stock, false)
  assert.equal(draftFieldIssues(row, { lockStock: true }).stock, false)
  assert.equal(draftFieldIssues({ ...row, stock: "bad" }, { preOrder: true }).stock, true)
})
