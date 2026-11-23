// scripts/103: the Supply Office (main and branch) needs no BAO. It deletes its own live products, BAO
// can't pull them out, and BAO gets no notice. Org sellers keep BAO. Test database only.
//   node --test tests/db/supply-no-bao.test.cjs
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { test, before, after } = require("node:test")
const { createClient } = require("@supabase/supabase-js")
const { retryFetch } = require("./retry-fetch.cjs")

const readEnv = (f) => {
  const p = path.join(__dirname, "..", "..", f)
  if (!fs.existsSync(p)) return {}
  return Object.fromEntries(fs.readFileSync(p, "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]))
}
const env = readEnv(".env.test"), real = readEnv(".env.local")
if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Set up .env.test first.")
if (real.NEXT_PUBLIC_SUPABASE_URL === env.NEXT_PUBLIC_SUPABASE_URL) throw new Error("Refusing to run: .env.test is the real database.")

const opts = { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: retryFetch } }
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, opts)
const client = () => createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts)
const supply = client(), branch = client(), seller = client(), bao = client()
const PASSWORD = "UniTest#2026" // docs/TESTING.md
const made = []
let supplyStore, branchStore, sellerStore, applied = true
const startedAt = new Date().toISOString()

async function storeOf(c, email, password) {
  const s = await c.auth.signInWithPassword({ email, password })
  if (s.error) throw new Error(`${email} can't sign in: ${s.error.message}`)
  const { data } = await admin.from("dashboard_members").select("dashboards(store_id, module)").eq("user_id", s.data.user.id)
  return (data ?? []).map((m) => (Array.isArray(m.dashboards) ? m.dashboards[0] : m.dashboards)).find((d) => d?.store_id)?.store_id
}
async function product(store, status = "approved") {
  const { data, error } = await admin.from("products").insert({ seller_id: store, name: `No-BAO test ${Date.now()}-${made.length}`, category: "Merch & Souvenirs", price: 50, stock: 0, status, badge: "Available" }).select("id").single()
  if (error) throw new Error(error.message)
  made.push(data.id)
  return data.id
}

before(async () => {
  supplyStore = await storeOf(supply, "test-supply@example.com", PASSWORD)
  branchStore = await storeOf(branch, "test-branch@example.com", PASSWORD)
  sellerStore = await storeOf(seller, env.TEST_SELLER_EMAIL, env.TEST_SELLER_PASSWORD)
  const b = await bao.auth.signInWithPassword({ email: env.TEST_BAO_EMAIL, password: env.TEST_BAO_PASSWORD })
  if (b.error) throw new Error("BAO can't sign in: " + b.error.message)
  assert.ok(supplyStore && branchStore && sellerStore, "test Supply Office, branch and seller stores")
  // scripts/103 run? Before it, the Supply Office can't delete a live product (nothing is deleted)
  const probe = await product(supplyStore)
  const { data } = await supply.rpc("delete_store_product", { p_product: probe, p_store: supplyStore })
  applied = data === probe
})
after(async () => {
  if (made.length) await admin.from("products").delete().in("id", made)
  await admin.from("notifications").delete().gte("created_at", startedAt).like("body", "%No-BAO test%")
})

test("the Supply Office and a branch delete their own LIVE products; an org seller can't (BAO decides)", async (t) => {
  if (!applied) return t.skip("run scripts/103_supply_no_bao.sql in the test project first")
  for (const [who, c, store] of [["main Supply Office", supply, supplyStore], ["branch", branch, branchStore]]) {
    const id = await product(store)
    const { data, error } = await c.rpc("delete_store_product", { p_product: id, p_store: store })
    assert.ifError(error)
    assert.equal(data, id, `${who}: deleted`)
    const { data: gone } = await admin.from("products").select("id").eq("id", id)
    assert.equal(gone.length, 0, `${who}: really gone`)
  }
  const orgId = await product(sellerStore)
  const { data } = await seller.rpc("delete_store_product", { p_product: orgId, p_store: sellerStore })
  assert.equal(data, null, "an org seller's live product is not deleted by the store")
})

test("BAO can't pull out a Supply Office product, but still can an org seller's", async (t) => {
  if (!applied) return t.skip("run scripts/103_supply_no_bao.sql in the test project first")
  const supplyId = await product(supplyStore)
  const r = await bao.from("products").update({ status: "pulled", pulled_reason: "test" }).eq("id", supplyId).select("id")
  assert.match(r.error?.message ?? "", /Supply Office products aren't reviewed by BAO/)
  const orgId = await product(sellerStore)
  const o = await bao.from("products").update({ status: "pulled", pulled_reason: "test" }).eq("id", orgId).select("status").single()
  assert.ifError(o.error)
  assert.equal(o.data.status, "pulled")
})

test("BAO gets no 'Live product updated' notice for Supply Office stock changes", async (t) => {
  if (!applied) return t.skip("run scripts/103_supply_no_bao.sql in the test project first")
  const id = await product(supplyStore)
  const { error } = await supply.rpc("notify_bao_product_change", { p_product: id, p_what: "No-BAO test stock" })
  assert.ifError(error)
  const { data } = await admin.from("notifications").select("id").gte("created_at", startedAt).eq("title", "Live product updated").like("body", "%No-BAO test%")
  assert.equal(data.length, 0)
})
