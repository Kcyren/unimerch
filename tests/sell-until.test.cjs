const assert = require("node:assert/strict")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")
const { readProjectFile, smallHelpers } = require("./support/safe.cjs")

const source = readProjectFile("lib", "sell-until.ts")
const context = { exports: {}, require: (name) => smallHelpers()[name], Date, Number, Error }
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
const { parseSellUntil, needsUntil } = context.exports

test("a date alone means the end of that day, Philippine time", () => {
  assert.equal(parseSellUntil("2026-11-27"), "2026-11-27T15:59:59.000Z")
})

test("a date and time is read as Philippine time", () => {
  assert.equal(parseSellUntil("2026-11-27T17:00"), "2026-11-27T09:00:00.000Z")
  assert.equal(parseSellUntil("2026-11-28T00:30"), "2026-11-27T16:30:00.000Z")
})

test("empty is allowed for normal items but required for interest checks and pre-orders", () => {
  assert.equal(parseSellUntil(""), null)
  assert.throws(() => parseSellUntil("", { required: true, badge: "Interest Check" }), /interest check is open/)
  assert.throws(() => parseSellUntil(" ", { required: true, badge: "Pre-Order" }), /pre-order is open/)
  assert.equal(needsUntil("Interest Check"), true)
  assert.equal(needsUntil("Pre-Order"), true)
  assert.equal(needsUntil("Available"), false)
})

test("nonsense and impossible dates are refused", () => {
  assert.throws(() => parseSellUntil("next week"), /valid date/)
  assert.throws(() => parseSellUntil("2026-02-30"), /valid date/)
  assert.throws(() => parseSellUntil("2026-11-27T25:00"), /valid date/)
})
