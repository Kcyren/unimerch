const assert = require("node:assert/strict")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")
const { readProjectFile, smallHelpers } = require("./support/safe.cjs")

function load(file, requireModule) {
  const source = readProjectFile(file)
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  const context = { exports: {}, require: requireModule, console, Date }
  vm.runInNewContext(js, context)
  return context.exports
}

const variantsLib = load("lib\\variants.ts", () => ({}))

test("draft prices show the entered range and flag incomplete variants", () => {
  const mixed = variantsLib.draftPriceSummary(0, [{ price: 0 }, { price: 350 }, { price: 250 }])
  assert.equal(mixed.label, "₱250 – ₱350")
  assert.equal(mixed.incomplete, true)
  assert.equal(variantsLib.draftPriceSummary(0, []).label, "Price not set")
  assert.equal(variantsLib.draftPriceSummary(0, [{ price: 350 }]).incomplete, false)
  assert.equal(variantsLib.priceRangeLabel(0, undefined, 350), "₱0 – ₱350")
})

async function submit(variantRows, basePrice = 0) {
  let updated = false
  const draft = { images: ["photo"], image_url: "photo", price: basePrice }
  const supabase = {
    from(table) {
      if (table !== "products") throw new Error(`Unexpected table: ${table}`)
      const query = {
        select() { return this },
        eq() { return this },
        update() { updated = true; return this },
        async maybeSingle() { return { data: updated ? { id: "p" } : draft, error: null } },
      }
      return query
    },
  }
  const modules = {
    "@/lib/action-result": { attempt: async (fn) => fn() },
    "@/lib/dashboards": { assertDashboard: async () => ({ supabase, storeId: "store" }) },
    "@/lib/modules": { MODULES: { seller: { basePath: "/seller" } } },
    "next/cache": { revalidatePath() {} },
    "@/lib/product-pricing": {},
    "@/lib/variants": { ...variantsLib, loadVariants: async () => variantRows === null ? null : new Map([["p", variantRows]]) },
    "@/lib/campus-catalog": {},
    "@/lib/categories": load("lib/categories.ts", () => ({})), // "Also show in" (scripts/95)
    "@/lib/sell-until": load("lib/sell-until.ts", () => ({})),
    ...smallHelpers(),
  }
  const requireModule = (name) => {
    if (!(name in modules)) throw new Error(`Unexpected import: ${name}`)
    return modules[name]
  }
  modules["@/app/seller/products/update-product"] = load("app/seller/products/update-product.ts", requireModule)
  const actions = load("app/seller/products/actions.ts", requireModule)
  try {
    await actions.publishDraft("p", "seller")
    return { updated }
  } catch (error) {
    return { updated, message: error.message }
  }
}

test("draft submission checks each variant rather than a stale product minimum", async () => {
  const ok = await submit([{ name: "Red / S", price: 250 }, { name: "Blue / M", price: 350 }], 0)
  assert.equal(ok.updated, true)
  const missing = await submit([{ name: "Red / S", price: 250 }, { name: "Blue / M", price: 0 }], 250)
  assert.equal(missing.updated, false)
  assert.match(missing.message, /Blue \/ M/)
  const unavailable = await submit(null, 350)
  assert.equal(unavailable.updated, false)
  assert.match(unavailable.message, /Could not check variant prices/)
  const noVariants = await submit([], 0)
  assert.equal(noVariants.updated, false)
  assert.match(noVariants.message, /Edit product/)
})
