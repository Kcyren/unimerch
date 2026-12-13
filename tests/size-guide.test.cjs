const assert = require("node:assert/strict")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")
const { readProjectFile, smallHelpers } = require("./support/safe.cjs")

const source = readProjectFile("lib", "size-guide.ts")
const context = { exports: {}, Object, Array, String, require: (name) => smallHelpers()[name] }
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
const sg = context.exports

test("a top is measured at chest, length, shoulder and sleeve; a bottom at waist, hip, length and inseam", () => {
  assert.deepEqual(sg.presetColumns("top").map((c) => c.label).join(), "Chest,Length,Shoulder,Sleeve")
  assert.deepEqual(sg.presetColumns("bottom").map((c) => c.label).join(), "Waist,Hip,Length,Inseam")
  assert.deepEqual(sg.presetColumns("dress").map((c) => c.label).join(), "Bust,Waist,Hip,Length")
})

test("an older guide (chest and length) is still shown, as a top", () => {
  const g = sg.readSizeGuide({ unit: "cm", rows: [{ size: "M", chest: "50", length: "70" }], note: "Flat" })
  assert.equal(g.kind, "top")
  assert.equal(g.unit, "cm")
  assert.equal(g.rows[0].values.chest, "50")
  assert.equal(sg.shownColumns(g).map((c) => c.label).join(), "Chest,Length")
})

test("buyers only see the measurements the store filled in", () => {
  const cols = sg.presetColumns("bottom")
  const r = sg.cleanSizeGuide({ kind: "bottom", unit: "in", columns: cols, note: "",
    rows: [{ size: "30", values: { waist: "30", hip: "", length: "40", inseam: "" } }, { size: "32", values: { waist: "", hip: "", length: "", inseam: "" } }] })
  assert.ok("guide" in r)
  assert.equal(r.guide.rows.length, 1, "an empty size is dropped")
  assert.equal(sg.shownColumns(r.guide).map((c) => c.label).join(), "Waist,Length")
  assert.equal(sg.kindLabel("bottom"), "Bottom")
})

test("Other: each filled-in measurement needs a name", () => {
  const cols = [{ key: "m1", label: "" }, { key: "m2", label: "Width" }]
  const bad = sg.cleanSizeGuide({ kind: "other", unit: "cm", columns: cols, note: "", rows: [{ size: "One size", values: { m1: "56", m2: "" } }] })
  assert.match(bad.error, /Name each measurement/)
  const ok = sg.cleanSizeGuide({ kind: "other", unit: "cm", columns: [{ key: "m1", label: "Head size" }], note: "", rows: [{ size: "Free", values: { m1: "56" } }] })
  assert.equal(ok.guide.columns[0].label, "Head size")
})

test("nothing filled in can't be saved", () => {
  const r = sg.cleanSizeGuide({ kind: "top", unit: "in", columns: sg.presetColumns("top"), note: "", rows: [{ size: "M", values: {} }] })
  assert.match(r.error, /at least one measurement/)
})
