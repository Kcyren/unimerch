const assert = require("node:assert/strict")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")
const { readProjectFile } = require("./support/safe.cjs")

const draft = (size) => ({ key: `new ${size}`, size, color: "", price: "", stock: "", sku: "", imageUrl: null, imageFile: null, preview: null })
function load(name) {
  if (name.startsWith("@/components/")) return { emptyDraft: draft }
  const source = readProjectFile(`${name.replace("@/", "")}.ts`)
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const context = { exports: {}, require: load, Date }
  vm.runInNewContext(js, context)
  return context.exports
}
const { planOptions, buildRows, addOptionValues, pickFocus, planSize } = load("@/lib/variant-editing")
const { deriveOptions } = load("@/lib/variant-options")

const make = (label, combo) => ({ ...draft(label), options: combo })
const row = (options, price) => ({ ...draft(Object.values(options).join(" / ")), key: Object.values(options).join("-"), price, stock: "3", options })
const editing = (rows) => ({ ...deriveOptions(rows), rows, pricing: { mode: "each", all: "", bySize: {}, byDesign: {} } })

test("a new size keeps the saved price and stock of the other sizes", () => {
  const now = editing([row({ Size: "S" }, "100"), row({ Size: "M" }, "120")])
  const next = addOptionValues(now, now.options[0].id, ["L"])
  const { error, change } = planOptions(now, next.options, next.availability, make)
  assert.equal(error, null)
  assert.equal(change.rows.map((r) => `${r.size} ${r.price} ${r.stock}`.trim()).join("|"), "S 100 3|M 120 3|L")
})

test("an option with two values is refused when saved variants would be lost", () => {
  const now = editing([row({ Size: "S" }, "100")])
  const color = { id: "c", name: "Color", values: [{ id: "r", value: "Red" }, { id: "b", value: "Blue" }] }
  const { error, change } = planOptions(now, [...now.options, color], now.availability, make)
  assert.equal(change, null)
  assert.match(error, /Add one value for the new option first/)
})

test("turning off a size changes only the chosen design and color", () => {
  const rows = ["Seal", "Crest"].flatMap((Design) => ["S", "M"].map((Size) => row({ Design, Color: "Black", Size }, "250")))
  const now = editing(rows)
  const { focus } = pickFocus(now.options, "", "")
  assert.equal(focus.design.value, "Seal")
  const next = planSize(now, focus, "M", false)
  const left = buildRows({ ...now, ...next }, make)
  assert.equal(left.map((r) => r.size).sort().join("|"), "Crest / Black / M|Crest / Black / S|Seal / Black / S")
})
