const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")

const source = fs.readFileSync(path.join(__dirname, "..", "lib", "variants.ts"), "utf8")
const context = { exports: {} }
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2015 } }).outputText, context)
const { loadVariants } = context.exports

function client(rows, maxRows, failAt) {
  const offsets = []
  return {
    offsets,
    from() {
      const query = {
        select() { return query }, in() { return query }, order() { return query },
        async range(start, end) {
          offsets.push(start)
          if (start === failAt) return { data: null, error: { message: "failed" }, count: null }
          return { data: rows.slice(start, Math.min(end + 1, start + maxRows)), error: null, count: rows.length }
        },
      }
      return query
    },
  }
}
const row = (i) => ({ id: String(i), product_id: "p", name: String(i), size: null, color: null, price: 1, stock: 1, sku: null, image_url: null, options: {} })

test("loads all rows even if the server limits each page", async () => {
  const db = client(Array.from({ length: 1100 }, (_, i) => row(i)), 300)
  const result = await loadVariants(db, ["p"])
  assert.equal(result.get("p").length, 1100)
  assert.deepEqual(db.offsets, [0, 300, 600, 900])
})

test("returns an error result instead of partial variants when a later page fails", async () => {
  const db = client(Array.from({ length: 700 }, (_, i) => row(i)), 300, 300)
  assert.equal(await loadVariants(db, ["p"]), null)
})
