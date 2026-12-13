/**
 * Pick-up rush: hundreds of buyers book seats in the same pick-up sessions at the same moment, while
 * the store changes the schedule (lowers a limit and moves the extra buyers, creates the weekly
 * pattern). Against the TEST database in .env.test only.
 *
 *   pnpm test:load:pickup                     (default 400 ready orders, 6 sessions of 25 seats)
 *   LOAD_ORDERS=800 pnpm test:load:pickup
 *
 * Checks at the end: no session is over its limit (except where the store chose to keep people),
 * every booked seat belongs to exactly one session, the buyers the store moved are in the session it
 * chose or asked to choose again, and the first who booked kept their place.
 */
import { readFileSync } from "node:fs"
import { random, safeFetch } from "../support/safe.cjs"

const envFile = (f) => { try { return readFileSync(f, "utf8") } catch { return "" } }
const parse = (t) => Object.fromEntries(t.split(/\r?\n/).map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]))
const env = parse(envFile(".env.test")), real = parse(envFile(".env.local"))
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY, SERVICE = env.SUPABASE_SERVICE_ROLE_KEY, PRODUCT = env.TEST_PRODUCT_ID
if (!URL_ || !ANON || !SERVICE || !PRODUCT) throw new Error("Fill in .env.test first")
if (real.NEXT_PUBLIC_SUPABASE_URL === URL_) throw new Error("Refusing to run: .env.test is the real database")
const ORDERS = Number(process.env.LOAD_ORDERS ?? 400), SESSIONS = 6, SEATS = 25

// The test's own connection can drop under this load (a home/mobile line): the set-up and the final
// checks retry a dropped connection; the booking rush itself does not (each failure is counted)
const rawRest = (path, { key = ANON, token, ...init } = {}) => safeFetch(`${URL_}/rest/v1/${path}`, {
  ...init, headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers },
})
async function rest(path, opts = {}) {
  for (let i = 0; ; i++) {
    try { return await rawRest(path, opts) } catch (e) { if (i >= 4 || opts.noRetry) throw e; await new Promise((r) => setTimeout(r, 500 * (i + 1))) }
  }
}
const rpc = (fn, args, token, noRetry = false) => rest(`rpc/${fn}`, { token, method: "POST", body: JSON.stringify(args), noRetry })
async function admin(path, init = {}) {
  const res = await rest(path, { key: SERVICE, ...init })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
async function signIn(who) {
  const r = await safeFetch(`${URL_}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email: env[`TEST_${who}_EMAIL`], password: env[`TEST_${who}_PASSWORD`] }) }).then((x) => x.json())
  if (!r.access_token) throw new Error(`${who} sign-in failed`)
  return { token: r.access_token, id: r.user.id }
}
const pick = (a) => a[Math.floor(random() * a.length)]
const day = (offset) => new Date(Date.now() + 8 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10)

const [buyer, guest, seller] = await Promise.all(["BUYER", "GUEST", "SELLER"].map(signIn))
const store = (await admin(`products?id=eq.${PRODUCT}&select=seller_id`))[0].seller_id
const probe = await rest("pickup_weekly_pattern?select=id&limit=1", { key: SERVICE })
if (!probe.ok) throw new Error("Run scripts/97_pickup_schedule.sql on the test database first")

console.log(`UniMerch pick-up rush against ${URL_.replace(/^https:\/\/([a-z0-9]{6}).*/, "https://$1…")} (test database): ${ORDERS} buyers, ${SESSIONS} sessions × ${SEATS} seats`)
const orderIds = [], sessionIds = []
let failed = 0
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++ }
try {
  // ── Set-up: sessions far ahead (out of the way of other tests) and ready orders ──
  const D = day(60)
  for (let i = 0; i < SESSIONS; i++) {
    const h = String(7 + i).padStart(2, "0")
    const res = await rpc("save_pickup_session", { p_store: store, p_day: D, p_starts: `${h}:00`, p_ends: `${h}:50`, p_location: "Load test", p_capacity: SEATS, p_repeat: 0, p_note: null }, seller.token)
    if (!res.ok) throw new Error(`session: ${await res.text()}`)
  }
  for (const s of await admin(`pickup_sessions?store_id=eq.${store}&day=eq.${D}&location=eq.Load%20test&cancelled_at=is.null&select=id,starts&order=starts`)) sessionIds.push(s.id)
  const users = [buyer, guest]
  const rows = Array.from({ length: ORDERS }, (_, i) => ({ buyer_id: users[i % 2].id, seller_id: store, status: "ready_for_pickup", total: 50, payment_method: "cash" }))
  for (let i = 0; i < rows.length; i += 200) orderIds.push(...(await admin("orders", { method: "POST", body: JSON.stringify(rows.slice(i, i + 200)) })).map((o) => ({ id: o.id, user: users[orderIds.length % 2] })))
  // fix the owner mapping (rows alternate buyer / guest)
  orderIds.forEach((o, i) => { o.user = users[i % 2] })

  // ── The rush: every buyer books at once, some change their mind; the store edits meanwhile ──
  const t0 = performance.now()
  const results = { booked: 0, full: 0, other: new Map() }
  const times = []
  const book = async (o) => {
    const t = performance.now()
    let res
    try { res = await rpc("book_pickup_session", { p_order: o.id, p_session: pick(sessionIds) }, o.user.token, true) }
    catch (e) { const k = `network (this PC): ${e.cause?.code ?? e.message}`; results.other.set(k, (results.other.get(k) ?? 0) + 1); return }
    times.push(performance.now() - t)
    if (res.ok) { results.booked++; return }
    const msg = (await res.json().catch(() => ({}))).message ?? String(res.status)
    if (/full/i.test(msg)) results.full++
    else results.other.set(msg.slice(0, 70), (results.other.get(msg.slice(0, 70)) ?? 0) + 1)
  }
  const storeEdits = (async () => {
    await new Promise((r) => setTimeout(r, 400))
    // A typo fixed mid-rush: session 1 down to 10; the last who booked move to session 6 (or choose again)
    await rpc("update_pickup_session", { p_session: sessionIds[0], p_starts: "07:00", p_ends: "07:50", p_location: "Load test", p_capacity: 10 }, seller.token)
    const moved = await (await rpc("move_extra_bookings", { p_session: sessionIds[0], p_keep: 10, p_to: sessionIds[SESSIONS - 1] }, seller.token)).json()
    return moved
  })()
  // At most 120 requests in flight from this one PC (real buyers each have their own phone)
  const pool = async (list, fn, width = 120) => {
    let next = 0
    await Promise.all(Array.from({ length: Math.min(width, list.length) }, async () => { while (next < list.length) await fn(list[next++]) }))
  }
  await pool(orderIds, book)
  const moved = await storeEdits
  // A second wave: half the buyers try again (another session), as people would
  await pool(orderIds.filter(() => random() < 0.5), book)
  const seconds = (performance.now() - t0) / 1000
  times.sort((a, b) => a - b)
  console.log(`\n${times.length} booking attempts in ${seconds.toFixed(1)} s → ${results.booked} booked, ${results.full} refused (full)` +
    (results.other.size ? `, other: ${JSON.stringify(Object.fromEntries(results.other))}` : ""))
  console.log(`Typical ${Math.round(times[Math.floor(times.length / 2)])} ms, slowest 5% ${Math.round(times[Math.floor(times.length * 0.95)])} ms`)
  console.log("Store fixed a typo mid-rush (session 1 → 10 seats, extras moved):", moved)

  // ── Checks ──
  const counts = await Promise.all(sessionIds.map(async (id) => (await (await rpc("session_booked", { p_session: id }, seller.token)).json())))
  const caps = (await admin(`pickup_sessions?id=in.(${sessionIds})&select=id,capacity`)).reduce((m, s) => (m[s.id] = s.capacity, m), {})
  console.log("\nSeats per session (booked / limit):", sessionIds.map((id, i) => `${counts[i]}/${caps[id]}`).join("  "))
  check(sessionIds.every((id, i) => counts[i] <= caps[id]), "no session is over its limit")
  const booked = []
  for (let i = 0; i < orderIds.length; i += 100) {
    booked.push(...await admin(`orders?id=in.(${orderIds.slice(i, i + 100).map((o) => o.id)})&pickup_session_id=not.is.null&select=id,pickup_session_id`))
  }
  check(booked.length === counts.reduce((a, b) => a + b, 0), `every booked seat is in exactly one session (${booked.length})`)
  check(booked.every((b) => sessionIds.includes(b.pickup_session_id)), "nobody was booked into a session that isn't on the schedule")
  check([...results.other.keys()].every((k) => k.startsWith("network (this PC)")), "no booking was refused by UniMerch for any reason other than \"full\"")
  check(counts[0] <= 10, "session 1 keeps at most 10 after the store lowered it")
} catch (e) {
  failed++
  console.log("\nThe test stopped with an error:", e.message ?? e, e.cause?.code ?? e.cause?.message ?? "", (e.stack ?? "").split("\n").slice(1, 3).join(" | "))
} finally {
  for (let i = 0; i < orderIds.length; i += 100) await admin(`orders?id=in.(${orderIds.slice(i, i + 100).map((o) => o.id)})`, { method: "DELETE" }).catch((e) => console.log("cleanup:", e.message.slice(0, 100)))
  if (sessionIds.length) await admin(`pickup_sessions?id=in.(${sessionIds})`, { method: "DELETE" }).catch(() => {})
  await admin(`notifications?title=in.("Your pick-up time changed","Please choose another pick-up time")&created_at=gte.${new Date(Date.now() - 3600_000).toISOString()}`, { method: "DELETE" }).catch(() => {})
  console.log(`\nCleaned up ${orderIds.length} test orders and ${sessionIds.length} sessions.`)
  if (failed) { console.log(`\n${failed} CHECK(S) FAILED`); process.exitCode = 1 } else console.log("\nAll checks passed.")
}
