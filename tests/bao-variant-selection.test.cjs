const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")
const source = fs.readFileSync(path.join(__dirname, "..", "lib", "bao-variant-selection.ts"), "utf8")
const context = { exports: {} }
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 } }).outputText, context)
const { baoOptionRows, baoOptionAvailable, baoPhotoOptions } = context.exports
const row = (options, stock) => ({ options, stock })

test("availability follows prior choices and stock, with preorder and sold-out handling", () => {
  const data = baoOptionRows([
    row({ Design: "A", Color: "Red", Size: "S" }, 2),
    row({ Design: "A", Color: "Red", Size: "M" }, 0),
    row({ Design: "B", Color: "Blue", Size: "M" }, 3),
  ])
  assert.equal(Array.from(data.names).join(","), "design,color,size")
  assert.equal(baoOptionAvailable(data.rows, "color", "Blue", { design: "A" }, false, false), false)
  assert.equal(baoOptionAvailable(data.rows, "size", "M", { design: "A", color: "Red" }, false, false), false)
  assert.equal(baoOptionAvailable(data.rows, "size", "M", { design: "A", color: "Red" }, true, false), true)
  assert.equal(baoOptionAvailable(data.rows, "size", "S", { design: "A", color: "Red" }, false, true), false)
  assert.equal(baoOptionAvailable(data.rows, "size", "M", { design: "B", color: "Blue" }, false, false), true)
})

test("gallery photo selects only unambiguous available design and color, never size", () => {
  const rows = [
    { ...row({ Design: "A", Color: "Red", Size: "S" }, 2), imageUrl: "red" },
    { ...row({ Design: "A", Color: "Red", Size: "M" }, 3), imageUrl: "red" },
    { ...row({ Design: "A", Color: "Blue", Size: "S" }, 0), imageUrl: "blue" },
    { ...row({ Design: "B", Color: "Red", Size: "M" }, 1), imageUrl: "shared" },
    { ...row({ Design: "A", Color: "Red", Size: "M" }, 1), imageUrl: "shared" },
  ]
  const options = (url, preOrder = false, soldOut = false) => JSON.stringify(baoPhotoOptions(rows, url, preOrder, soldOut))
  assert.equal(options("red"), '{"design":"A","color":"Red"}')
  assert.equal(options("blue"), '{"design":"A"}')
  assert.equal(options("blue", true), '{"design":"A","color":"Blue"}')
  assert.equal(options("red", false, true), '{}')
  assert.equal(options("shared"), '{}')
  assert.equal(options("unlinked"), '{}')
})

test("normalizes option names and falls back for legacy or inconsistent dimensions", () => {
  assert.equal(baoOptionRows([row({ " Design ": "A", color: "Red" }, 1)]).names[0], "design")
  assert.equal(baoOptionRows([row({}, 1)]), null)
  assert.equal(baoOptionRows([row({ Design: "A" }, 1), row({ Design: "B", Size: "M" }, 1)]), null)
  assert.equal(baoOptionRows([row({ Design: "A", " design ": "B" }, 1)]), null)
})
