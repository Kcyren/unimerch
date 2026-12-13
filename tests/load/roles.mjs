/**
 * Roles load test: many accounts of every kind at the same time, each doing its own job, against the
 * TEST database in .env.test (never the real one). It uses the same database paths as the app, with
 * each account's own login, so the access rules are what's being tested under load.
 *
 *   pnpm test:load:roles
 *   LOAD_ACCOUNTS=20 LOAD_USERS=200 LOAD_SECONDS=90 pnpm test:load:roles
 *
 * Accounts (made here, deleted at the end): LOAD_ACCOUNTS each of verified students, verified faculty,
 * guests (not verified) and new students who send their verification during the run; plus the test
 * organization, BAO, Verification Admin and Main Supply Office logins (docs/TESTING.md).
 *
 * Who does what, all at once (LOAD_USERS simulated people spread over those accounts):
 *   visitors / guests / students / faculty – list the products: any restricted product shown to someone
 *                                            it isn't meant for is a LEAK (must be 0)
 *   buyers                                 – save / unsave items, read notifications
 *   organization                           – adds products with the official logo, restricted to a group → BAO
 *   BAO                                    – approves them (each exactly once)
 *   Main Supply Office                     – adds student-only products (live at once, no BAO)
 *   new students                           – send their verification (once each)
 *   Verification Admin                     – approves them, while they keep browsing
 * At the end: 0 leaks; every organization product approved once; Supply Office products live; every
 * approved student now sees the student-only products; response times per job.
 */
import { readFileSync } from "node:fs"
import { random, safeFetch } from "../support/safe.cjs"

for (const line of readFileSync(".env.test", "utf8").split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL, ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!URL_ || !ANON || !SERVICE) throw new Error("Fill in .env.test first (see docs/TESTING.md)")
const ACCOUNTS = Number(process.env.LOAD_ACCOUNTS ?? 12), USERS = Number(process.env.LOAD_USERS ?? 150), SECONDS = Number(process.env.LOAD_SECONDS ?? 60)
const TAG = `LOADROLES-${Date.now().toString(36)}`
const PASSWORD = `Load-${Date.now().toString(36)}!`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// A connection that couldn't be opened (this PC's Wi-Fi, not UniMerch) is tried again: the request never
// reached the server, so it can't run twice. Every other error, and every answer, is counted as it is.
{
  const plainFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    for (let attempt = 1; ; attempt++) {
      try { return await plainFetch(input, init) } catch (e) {
        const code = e?.cause?.code
        if (attempt >= 4 || !["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(code)) throw e
        await sleep(500 * attempt)
      }
    }
  }
}
const pick = (a) => a[Math.floor(random() * a.length)]

const rest = (path, { key = ANON, token, ...init } = {}) => safeFetch(`${URL_}/rest/v1/${path}`, {
  ...init, headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers },
})
async function admin(path, init = {}) {
  const res = await rest(path, { key: SERVICE, ...init })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
const authAdmin = (path, init = {}) => safeFetch(`${URL_}/auth/v1/admin/${path}`, {
  ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" },
}).then(async (r) => { const b = await r.json().catch(() => null); if (!r.ok) throw new Error(`${path}: ${JSON.stringify(b)}`); return b })

/** Signs in, waiting and trying again when Supabase's sign-in limit is reached */
async function signIn(email, password) {
  for (let attempt = 1; ; attempt++) {
    const r = await safeFetch(`${URL_}/auth/v1/token?grant_type=password`, {
      method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }),
    })
    const b = await r.json().catch(() => ({}))
    if (b.access_token) return { token: b.access_token, id: b.user.id, email }
    if ((r.status === 429 || /rate limit/i.test(JSON.stringify(b))) && attempt < 12) { await sleep(5000 * attempt); continue }
    throw new Error(`${email} sign-in failed: ${b.error_description ?? b.msg ?? JSON.stringify(b)}`)
  }
}

// ── Accounts ─────────────────────────────────────────────────────────────────────────────────────
const KINDS = {
  student: { affiliation: "student", is_identity_verified: true, verification_status: "approved", campus: "bulan", department: "bulan.cict", course: "bulan.bscs" },
  faculty: { affiliation: "faculty", is_identity_verified: true, verification_status: "approved", campus: "bulan", department: "bulan.cict" },
  guest: { affiliation: "external", is_identity_verified: false, verification_status: "unverified" },
  applicant: { affiliation: "external", is_identity_verified: false, verification_status: "unverified", campus: "bulan", department: "bulan.cict", course: "bulan.bscs" },
}
const made = []
async function makeAccount(kind, i) {
  const email = `${TAG.toLowerCase()}-${kind}-${i}@unimerch-e2e.test` // scripts/test_cleanup.sql removes these too
  const user = await authAdmin("users", { method: "POST", body: JSON.stringify({ email, password: PASSWORD, email_confirm: true }) })
  made.push(user.id)
  await admin(`profiles?id=eq.${user.id}`, { method: "PATCH", body: JSON.stringify({ full_name: `Load ${kind} ${i}`, contact: "0917" + String(1000000 + i).slice(-7), ...KINDS[kind] }) })
  return { kind, email, id: user.id }
}

console.log(`Roles load test ${TAG}: ${ACCOUNTS} accounts per kind, ${USERS} people at once for ${SECONDS} s`)
const t0 = Date.now()
const accounts = []
for (const kind of Object.keys(KINDS)) for (let i = 0; i < ACCOUNTS; i++) accounts.push(await makeAccount(kind, i))
// Sign in a few at a time (Supabase limits sign-ins per minute)
const people = []
for (let i = 0; i < accounts.length; i += 6) {
  people.push(...(await Promise.all(accounts.slice(i, i + 6).map(async (a) => ({ ...a, ...(await signIn(a.email, PASSWORD)) })))))
}
const env = (who) => [process.env[`TEST_${who}_EMAIL`], process.env[`TEST_${who}_PASSWORD`]]
const [seller, bao, verifier, supply] = await Promise.all([
  signIn(...env("SELLER")), signIn(...env("BAO")), signIn(...env("ADMIN")), signIn("test-supply@example.com", "UniTest#2026"),
])
const storeOf = async (u, module) => (await admin(`dashboards?select=store_id,dashboard_members!inner(user_id)&module=eq.${module}&dashboard_members.user_id=eq.${u.id}&limit=1`))[0]?.store_id
const [orgStore, supplyStore] = await Promise.all([storeOf(seller, "seller"), storeOf(supply, "supply_office")])
if (!orgStore || !supplyStore) throw new Error("The test organization or Main Supply Office store wasn't found (scripts/test_seed.sql)")
console.log(`  ${people.length} accounts signed in (${((Date.now() - t0) / 1000).toFixed(0)} s)`)

// The products everyone checks against: open, and one for each group
const base = await admin("products", { method: "POST", body: JSON.stringify([
  { roles: [] }, { roles: ["student"] }, { roles: ["faculty"] }, { roles: ["guest"] },
].map(({ roles }) => ({
  name: `${TAG} base ${roles[0] ?? "open"}`, seller_id: orgStore, category: "Merch & Souvenirs", price: 100, stock: 50,
  status: "approved", badge: "Available", is_restricted: roles.length > 0, allowed_roles: roles, payment_modes: ["walk_in"],
}))) })

// ── Who may see what ─────────────────────────────────────────────────────────────────────────────
const verifiedAs = new Map(people.map((p) => [p.id, p.kind === "student" || p.kind === "faculty" ? p.kind : null]))
/** New students the admin has started approving: a page loaded during the approval may show either side */
const approving = new Set()
function allowed(row, viewer) {
  if (!row.is_restricted) return true
  if (!viewer) return false // visitors never see restricted products
  if (approving.has(viewer.id) && (row.allowed_roles.includes("guest") || row.allowed_roles.includes("student"))) return true
  const role = verifiedAs.get(viewer.id)
  return role ? row.allowed_roles.includes(role) : row.allowed_roles.includes("guest")
}

// ── Jobs ─────────────────────────────────────────────────────────────────────────────────────────
const stats = {}, leaks = [], missing = []
const orgMade = [], supplyMade = [], approvedByBao = new Map(), submitted = new Set(), approvedPeople = new Set()
let networkErrors = 0
async function timed(job, fn) {
  const s = performance.now()
  let ok = true
  try { const r = await fn(); if (r && r.ok === false) ok = false } catch (e) {
    ok = false
    if (/fetch failed|ECONN|UND_ERR|timeout/i.test(String(e?.cause ?? e))) networkErrors++
    else (stats[job].errors ??= []).length < 3 && stats[job].errors.push(String(e.message ?? e).slice(0, 160))
  }
  const st = (stats[job] ??= { n: 0, failed: 0, ms: [] })
  st.n++; if (!ok) st.failed++; st.ms.push(performance.now() - s)
}
async function browse(viewer) {
  const r = await rest(`products?select=id,name,is_restricted,allowed_roles&name=like.${encodeURIComponent(TAG)}*&status=eq.approved&order=name&limit=200`, viewer ? { token: viewer.token } : {})
  if (!r.ok) return r
  const rows = await r.json()
  for (const row of rows) if (!allowed(row, viewer)) leaks.push(`${viewer?.kind ?? "visitor"} saw ${row.name} (${row.allowed_roles})`)
  // The base products this viewer must see, and only while their status is settled (approved people re-check)
  if (!viewer || !approving.has(viewer.id)) {
    for (const b of base) if (allowed(b, viewer) && !rows.some((x) => x.id === b.id)) missing.push(`${viewer?.kind ?? "visitor"} didn't see ${b.name}`)
  }
  return r
}
const groups = (kind) => people.filter((p) => p.kind === kind)
const JOBS = {
  "Visitor browses": () => browse(null),
  "Guest browses": () => browse(pick(groups("guest"))),
  "Student browses": () => browse(pick(groups("student"))),
  "Faculty browses": () => browse(pick(groups("faculty"))),
  "New student browses": () => browse(pick(groups("applicant"))),
  "Buyer saves an item": async () => {
    const u = pick([...groups("student"), ...groups("faculty")])
    const b = pick(base.filter((x) => allowed(x, u)))
    const r = await rest("saved_products", { token: u.token, method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ product_id: b.id }) })
    if (!r.ok && r.status !== 409) return r
    return rest(`saved_products?user_id=eq.${u.id}&product_id=eq.${b.id}`, { token: u.token, method: "DELETE" })
  },
  "Buyer reads notifications": () => { const u = pick(people); return rest(`notifications?user_id=eq.${u.id}&select=id,title,read_at&order=created_at.desc&limit=20`, { token: u.token }) },
  "Organization adds a product": async () => {
    const roles = [pick(["student", "faculty", "guest"])]
    const r = await rest("products", { token: seller.token, method: "POST", body: JSON.stringify({
      name: `${TAG} org ${orgMade.length + 1} ${roles[0]}`, seller_id: orgStore, category: "Merch & Souvenirs", price: 150, stock: 10,
      badge: "Available", status: "pending", has_logo: true, is_restricted: true, allowed_roles: roles, payment_modes: ["walk_in"],
    }) })
    if (r.ok) orgMade.push(...(await r.json()).map((x) => x.id))
    return r
  },
  "BAO approves": async () => {
    const r = await rest(`products?select=id&name=like.${encodeURIComponent(TAG)}%20org*&status=eq.pending&limit=5`, { token: bao.token })
    if (!r.ok) return r
    for (const { id } of await r.json()) {
      // As the app does: only a product still waiting is approved (two BAO staff can't both approve it)
      const u = await rest(`products?id=eq.${id}&status=eq.pending`, { token: bao.token, method: "PATCH", body: JSON.stringify({ status: "approved", bao_comment: null }) })
      if (!u.ok) return u
      if ((await u.json()).length) approvedByBao.set(id, (approvedByBao.get(id) ?? 0) + 1)
    }
    return r
  },
  "Supply Office adds a product": async () => {
    const r = await rest("products", { token: supply.token, method: "POST", body: JSON.stringify({
      name: `${TAG} supply ${supplyMade.length + 1} student`, seller_id: supplyStore, category: "Merch & Souvenirs", price: 90, stock: 10,
      badge: "Available", status: "pending", is_restricted: true, allowed_roles: ["student"], payment_modes: ["walk_in"],
    }) })
    if (r.ok) supplyMade.push(...(await r.json()).map((x) => x.id))
    return r
  },
  "New student sends verification": async () => {
    const u = groups("applicant").find((p) => !submitted.has(p.id))
    if (!u) return browse(pick(groups("applicant")))
    submitted.add(u.id)
    return rest("verification_requests", { token: u.token, method: "POST", body: JSON.stringify({
      user_id: u.id, full_name: `Load applicant ${u.email}`, student_employee_id: `L${Date.now().toString().slice(-7)}${Math.floor(random() * 90 + 10)}`,
      department: "bulan.cict", course: "bulan.bscs", claimed_affiliation: "student", document_type: "cor", cor_url: `${u.id}/cor-load.png`, status: "pending",
    }) })
  },
  "Verification Admin approves": async () => {
    const r = await rest(`verification_requests?select=id,user_id,claimed_affiliation,student_employee_id&status=eq.pending&full_name=like.Load%20applicant*&limit=3`, { token: verifier.token })
    if (!r.ok) return r
    for (const q of await r.json()) {
      // As the app does: the account first, then the request
      approving.add(q.user_id)
      const p = await rest(`profiles?id=eq.${q.user_id}`, { token: verifier.token, method: "PATCH", body: JSON.stringify({
        verification_status: "approved", is_identity_verified: true, affiliation: q.claimed_affiliation, student_employee_id: q.student_employee_id }) })
      if (!p.ok) return p
      const v = await rest(`verification_requests?id=eq.${q.id}&status=eq.pending`, { token: verifier.token, method: "PATCH", body: JSON.stringify({ status: "approved", reviewed_by: verifier.id }) })
      if (!v.ok) return v
      approvedPeople.add(q.user_id); verifiedAs.set(q.user_id, "student")
    }
    return r
  },
}
// How many of the simulated people do each job
const MIX = [
  ["Visitor browses", 0.14], ["Guest browses", 0.14], ["Student browses", 0.16], ["Faculty browses", 0.14], ["New student browses", 0.08],
  ["Buyer saves an item", 0.1], ["Buyer reads notifications", 0.08], ["Organization adds a product", 0.04], ["BAO approves", 0.03],
  ["Supply Office adds a product", 0.03], ["New student sends verification", 0.03], ["Verification Admin approves", 0.03],
]
const crew = MIX.flatMap(([job, share]) => Array(Math.max(1, Math.round(USERS * share))).fill(job))

// ── Run ──────────────────────────────────────────────────────────────────────────────────────────
const until = Date.now() + SECONDS * 1000
await Promise.all(crew.map(async (job, i) => {
  await sleep((i % 20) * 50)
  while (Date.now() < until) { await timed(job, JOBS[job]); await sleep(300 + random() * 1200) }
}))

// Finish what's waiting: BAO approves the rest; the admin approves the remaining applicants
for (let i = 0; i < 20; i++) { await JOBS["BAO approves"](); await JOBS["Verification Admin approves"]() }
for (const u of groups("applicant").filter((p) => !submitted.has(p.id))) { submitted.add(u.id) }

// ── Checks ───────────────────────────────────────────────────────────────────────────────────────
let failed = 0
const check = (ok, what) => { console.log(`  ${ok ? "✓" : "✗"} ${what}`); if (!ok) failed++ }
console.log("\nJob                              runs   failed   typical   slowest 5%")
for (const [job, st] of Object.entries(stats)) {
  const ms = st.ms.sort((a, b) => a - b)
  const q = (p) => ms[Math.min(ms.length - 1, Math.floor(ms.length * p))]
  console.log(`${job.padEnd(32)} ${String(st.n).padStart(5)}   ${String(st.failed).padStart(6)}   ${q(0.5).toFixed(0).padStart(5)} ms   ${q(0.95).toFixed(0).padStart(6)} ms`)
  for (const e of st.errors ?? []) console.log(`    ${e}`)
}
console.log(`Network errors (this PC's connection): ${networkErrors}\n`)

check(leaks.length === 0, `No restricted product shown to the wrong person (${leaks.length} leaks)${leaks.length ? `: ${[...new Set(leaks)].slice(0, 5).join("; ")}` : ""}`)
check(missing.length === 0, `Everyone saw the products meant for them (${missing.length} missed)${missing.length ? `: ${[...new Set(missing)].slice(0, 5).join("; ")}` : ""}`)
const orgRows = orgMade.length ? await admin(`products?id=in.(${orgMade.join(",")})&select=id,status`) : []
check(orgMade.length > 0 && orgRows.every((r) => r.status === "approved"), `Organization products: ${orgMade.length} added, all approved by BAO`)
check([...approvedByBao.values()].every((n) => n === 1) && approvedByBao.size === orgMade.length, `Each approved exactly once (${approvedByBao.size} approvals for ${orgMade.length} products)`)
const supplyRows = supplyMade.length ? await admin(`products?id=in.(${supplyMade.join(",")})&select=id,status`) : []
check(supplyMade.length > 0 && supplyRows.every((r) => r.status === "approved"), `Main Supply Office products: ${supplyMade.length} added, all live without BAO`)
const applicants = groups("applicant")
const after = await admin(`profiles?id=in.(${applicants.map((a) => a.id).join(",")})&select=id,is_identity_verified,affiliation`)
const verifiedNow = after.filter((p) => p.is_identity_verified && p.affiliation === "student")
check(verifiedNow.length === submitted.size, `New students: ${submitted.size} sent their verification, ${verifiedNow.length} approved`)
// Approved students now see the student-only product, with the same login (no signing in again)
const studentOnly = base.find((b) => b.allowed_roles.includes("student"))
const sees = await Promise.all(applicants.filter((a) => verifiedNow.some((v) => v.id === a.id)).map(async (a) =>
  (await (await rest(`products?id=eq.${studentOnly.id}&select=id`, { token: a.token })).json()).length === 1))
check(sees.every(Boolean), `Every newly approved student sees the student-only products (${sees.filter(Boolean).length}/${sees.length})`)

// ── Clean up ─────────────────────────────────────────────────────────────────────────────────────
const productIds = [...base.map((b) => b.id), ...orgMade, ...supplyMade]
for (let i = 0; i < productIds.length; i += 80) {
  const ids = productIds.slice(i, i + 80).join(",")
  await admin(`saved_products?product_id=in.(${ids})`, { method: "DELETE" }).catch(() => {})
  // Stock must be 0 before a product can be deleted (as scripts/test_cleanup.sql does)
  await admin(`products?id=in.(${ids})`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
  await admin(`products?id=in.(${ids})`, { method: "DELETE" }).catch((e) => console.log("  cleanup:", e.message.slice(0, 120)))
}
for (const id of made) {
  await admin(`verification_requests?user_id=eq.${id}`, { method: "DELETE" }).catch(() => {})
  await authAdmin(`users/${id}`, { method: "DELETE" }).catch(() => {})
}
console.log(`\n${failed ? `${failed} check(s) failed` : "All checks passed"} (${((Date.now() - t0) / 1000).toFixed(0)} s)`)
process.exit(failed ? 1 : 0)
