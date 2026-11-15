const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")

const source = fs.readFileSync(path.join(__dirname, "..", "lib", "variant-photo-selection.ts"), "utf8")
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
const context = { exports: {} }
vm.runInNewContext(js, context)
const { selectionForPhoto, sharedVariantPhoto, variantsForPhoto } = context.exports

test("a group photo is shown only when every matching variant shares it", () => {
  assert.equal(sharedVariantPhoto([]), null)
  assert.equal(sharedVariantPhoto([{ imageUrl: "red" }, { imageUrl: "red" }]), "red")
  assert.equal(sharedVariantPhoto([{ imageUrl: "red" }, { imageUrl: "blue" }]), null)
  assert.equal(sharedVariantPhoto([{ imageUrl: "red" }, { imageUrl: null }]), null)
  assert.equal(sharedVariantPhoto([{ imageUrl: null }]), null)
})

test("photo matches include all sizes sharing the image", () => {
  const rows = [{ id: "s", imageUrl: "red" }, { id: "m", imageUrl: "red" }, { id: "l", imageUrl: "blue" }]
  assert.equal(variantsForPhoto(rows, "red").length, 2)
  assert.equal(variantsForPhoto(rows, "blue")[0].id, "l")
  assert.equal(variantsForPhoto(rows, "other").length, 0)
})

test("gallery photos do not silently select a size when shared", () => {
  const rows = [{ id: "s", imageUrl: "red" }, { id: "m", imageUrl: "red" }, { id: "l", imageUrl: "blue" }]
  assert.equal(selectionForPhoto(rows, "red", null).type, "clear")
  assert.equal(selectionForPhoto(rows, "red", rows[2]).type, "clear")
  assert.equal(selectionForPhoto(rows, "red", rows[0]).type, "keep")
  assert.equal(selectionForPhoto(rows, "blue", null).variant.id, "l")
  assert.equal(selectionForPhoto(rows, "other", rows[0]).type, "keep")
})
