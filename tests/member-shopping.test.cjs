const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")

const source = fs.readFileSync(path.join(__dirname, "..", "lib", "member-shopping.ts"), "utf8")
const context = { exports: {}, Array }
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
const { canShopAsMember } = context.exports

const gmail = { email: "someone@gmail.com", app_metadata: {} }
const google = { email: "head@sorsu.edu.ph", app_metadata: { provider: "google" } }
const schoolLogin = { email: "bao@sorsu.edu.ph", app_metadata: { provider: "email" } }
const storeLogin = { email: "office@gmail.com", app_metadata: { store_login: true } }
const verifiedStudent = { is_identity_verified: true, affiliation: "student" }

test("a BAO member's own Gmail or Google account can shop", () => {
  assert.equal(canShopAsMember(null, ["bao"], gmail), true)
  assert.equal(canShopAsMember(null, ["bao"], google), true)
  assert.equal(canShopAsMember(null, ["bao", "seller"], gmail), true)
})

test("a BAO login that isn't a personal account still can't shop, even when verified", () => {
  assert.equal(canShopAsMember(null, ["bao"], schoolLogin), false)
  assert.equal(canShopAsMember(verifiedStudent, ["bao"], schoolLogin), false)
})

test("store logins and the Verification Admin never shop", () => {
  assert.equal(canShopAsMember(verifiedStudent, ["bao"], storeLogin), false)
  assert.equal(canShopAsMember(null, ["verification"], gmail), false)
  assert.equal(canShopAsMember(null, ["bao", "verification"], gmail), false)
})

test("the Buyer account setting (scripts/72) decides for everyone on a dashboard", () => {
  // Yes: shops even when the older rule would say no (school login, BAO, Verification Admin, unverified)
  assert.equal(canShopAsMember(null, ["bao"], schoolLogin, true), true)
  assert.equal(canShopAsMember(null, ["verification"], gmail, true), true)
  assert.equal(canShopAsMember(null, ["seller", "cashier"], schoolLogin, true), true)
  // No: work only, even for a verified student's own Gmail account
  assert.equal(canShopAsMember(verifiedStudent, ["seller"], gmail, false), false)
  assert.equal(canShopAsMember(verifiedStudent, ["supply_office"], google, false), false)
})

test("store logins never shop and people without a dashboard always do, whatever the setting", () => {
  assert.equal(canShopAsMember(verifiedStudent, ["seller"], storeLogin, true), false)
  assert.equal(canShopAsMember(null, [], schoolLogin, false), true)
})

test("no setting yet: the older rule applies", () => {
  assert.equal(canShopAsMember(null, ["bao"], gmail, null), true)
  assert.equal(canShopAsMember(null, ["seller"], schoolLogin, undefined), false)
})

test("store members and people without a dashboard keep their rules", () => {
  assert.equal(canShopAsMember(null, [], schoolLogin), true)
  assert.equal(canShopAsMember(verifiedStudent, ["seller"], schoolLogin), true)
  assert.equal(canShopAsMember(null, ["seller"], schoolLogin), false)
  assert.equal(canShopAsMember(null, ["supply_office"], gmail), true)
})
