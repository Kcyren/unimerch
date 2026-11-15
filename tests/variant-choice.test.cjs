const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")
const source = fs.readFileSync(path.join(__dirname, "..", "lib", "variant-choice.ts"), "utf8")
const context = { exports: {} }
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 } }).outputText, context)
const { availableOption, changeOption } = context.exports
const rows = [
  { options: { Design: "A", Color: "Red", Size: "S" }, stock: 2 },
  { options: { Design: "A", Color: "Red", Size: "M" }, stock: 0 },
  { options: { Design: "B", Color: "Blue", Size: "M" }, stock: 3 },
]
test("choices reflect prior selections, stock, and preorder", () => {
  assert.equal(availableOption(rows, "Color", "Blue", { Design: "A" }, false), false)
  assert.equal(availableOption(rows, "Size", "M", { Design: "A", Color: "Red" }, false), false)
  assert.equal(availableOption(rows, "Size", "M", { Design: "A", Color: "Red" }, true), true)
  assert.equal(availableOption(rows, "Size", "M", { Design: "B", Color: "Blue" }, false), true)
})
test("switching an earlier choice clears later choices but retains earlier ones", () => {
  const names = ["Design", "Color", "Size"]
  const chosen = { Design: "A", Color: "Red", Size: "S" }
  assert.equal(JSON.stringify(changeOption(names, chosen, "Design", "B")), JSON.stringify({ Design: "B" }))
  assert.equal(JSON.stringify(changeOption(names, chosen, "Color", "Blue")), JSON.stringify({ Design: "A", Color: "Blue" }))
  assert.equal(changeOption(names, chosen, "Design", "A"), chosen)
})
