const assert = require("node:assert/strict")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")
const { readProjectFile } = require("./support/safe.cjs")
const source = readProjectFile("lib", "variants.ts")
const context = { exports: {} }
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 } }).outputText, context)
const { priceRangeLabel } = context.exports

test("live product cards show actual lowest to highest variant price", () => {
  assert.equal(priceRangeLabel(57, [{ price: 350 }, { price: 57 }, { price: 200 }]), "₱57 – ₱350")
  assert.equal(priceRangeLabel(57, [{ price: 200 }, { price: 200 }]), "₱200")
  assert.equal(priceRangeLabel(57, []), "₱57")
})
