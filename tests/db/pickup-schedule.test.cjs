// Pick-up schedule (scripts/97) against the TEST database: weekly pattern, a different limit per date,
// people already booked, the "typo 500 instead of 50" case, and the last seat taken twice at once.
//
//   npm run test:pickup-db
//
// Refuses to run on the real database (same check as tests/db/gcash-scenarios.test.cjs).
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { test, before, after } = require("node:test")
const { createClient } = require("@supabase/supabase-js")

const root = path.join(__dirname, "..", "..")
const readEnv = (f) => {
  const p = path.join(root, f)
  if (!fs.existsSync(p)) return {}
  return Object.fromEntries(fs.readFileSync(p, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]))
}
const env = readEnv(".env.test"), real = readEnv(".env.local")
if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.TEST_SELLER_EMAIL || !env.TEST_BUYER_EMAIL) throw new Error("Set up .env.test first.")
if (real.NEXT_PUBLIC_SUPABASE_URL === env.NEXT_PUBLIC_SUPABASE_URL) throw new Error("Refusing to run: .env.test is the real database.")

const { retryFetch } = require("./retry-fetch.cjs")
const opts = { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: retryFetch } }
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, opts)
const seller = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts)
const buyer = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts)
let storeId, buyerId
const orders = [], sessions = [], busyRows = []
const manilaDay = (offset = 0) => new Date(Date.now() + 8 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10)
const isoDow = (ymd) => { const d = new Date(`${ymd}T00:00:00Z`).getUTCDay(); return d === 0 ? 7 : d }

async function newSession(day, starts, ends, capacity) {
  const { error } = await seller.rpc("save_pickup_session", { p_store: storeId, p_day: day, p_starts: starts, p_ends: ends, p_location: "Test lobby", p_capacity: capacity, p_repeat: 0, p_note: null })
  if (error) throw new Error(error.message)
  const { data } = await admin.from("pickup_sessions").select("id").eq("store_id", storeId).eq("day", day).eq("starts", starts + ":00").is("cancelled_at", null).single()
  sessions.push(data.id)
  return data.id
}
/** A ready order (made by the database admin), booked into a session or on a day, booked at a given time */
async function readyOrder({ session = null, day = null, bookedAt = null }) {
  const { data, error } = await admin.from("orders").insert({ buyer_id: buyerId, seller_id: storeId, status: "ready_for_pickup", total: 50, payment_method: "cash" }).select("id").single()
  if (error) throw new Error(error.message)
  orders.push(data.id)
  if (session || day) {
    const { data: s } = session ? await admin.from("pickup_sessions").select("day").eq("id", session).single() : { data: { day } }
    await admin.from("orders").update({ pickup_session_id: session, pickup_date: s.day }).eq("id", data.id)
    if (bookedAt) await admin.from("orders").update({ pickup_booked_at: bookedAt }).eq("id", data.id)
  }
  return data.id
}
const booked = async (id) => (await admin.rpc("session_booked", { p_session: id })).data

before(async () => {
  const s = await seller.auth.signInWithPassword({ email: env.TEST_SELLER_EMAIL, password: env.TEST_SELLER_PASSWORD })
  if (s.error) throw new Error(s.error.message)
  const b = await buyer.auth.signInWithPassword({ email: env.TEST_BUYER_EMAIL, password: env.TEST_BUYER_PASSWORD })
  if (b.error) throw new Error(b.error.message)
  buyerId = b.data.user.id
  const { data: mem } = await admin.from("dashboard_members").select("dashboards(store_id)").eq("user_id", s.data.user.id)
  storeId = (mem ?? []).map((m) => (Array.isArray(m.dashboards) ? m.dashboards[0] : m.dashboards)?.store_id).find(Boolean)
  const { error } = await admin.from("pickup_weekly_pattern").select("id").limit(1)
  if (error) throw new Error("Run scripts/97_pickup_schedule.sql in the test project first (" + error.message + ")")
  await admin.from("pickup_weekly_pattern").delete().eq("store_id", storeId)
  // A run that was stopped halfway leaves its bookings behind, and they'd be counted on the same dates.
  // Remove what this test makes (₱50 cash orders ready for pick-up by the test buyer, "Test lobby" sessions).
  const { data: left } = await admin.from("orders").select("id").eq("seller_id", storeId).eq("buyer_id", buyerId)
    .eq("status", "ready_for_pickup").eq("payment_method", "cash").eq("total", 50)
  if (left?.length) {
    const { error: delErr } = await admin.from("orders").delete().in("id", left.map((o) => o.id))
    if (delErr) throw new Error("Couldn't remove a stopped run's test orders: " + delErr.message)
  }
  await admin.from("pickup_sessions").delete().eq("store_id", storeId).eq("location", "Test lobby")
})

after(async () => {
  if (orders.length) await admin.from("orders").delete().in("id", orders)
  if (sessions.length) await admin.from("pickup_sessions").delete().in("id", sessions)
  if (busyRows.length) await admin.from("seller_busy_dates").delete().in("id", busyRows)
  await admin.from("pickup_weekly_pattern").delete().eq("store_id", storeId)
  await seller.auth.signOut(); await buyer.auth.signOut()
})

test("weekly pattern: weekdays only, closed days skipped, dates the store set by hand kept", async () => {
  // Mon–Fri 7:00–7:30 AM (an unusual time, so no other test session is in the way)
  const { error } = await seller.from("pickup_weekly_pattern").insert([1, 2, 3, 4, 5].map((weekday) => ({ store_id: storeId, weekday, starts: "07:00", ends: "07:30", capacity: 40, location: "Test lobby" })))
  assert.equal(error, null)
  // A weekday 10 days ahead is closed all day; another one already has a session at that time
  const weekdayFrom = (offset) => { let k = offset; while (isoDow(manilaDay(k)) > 5) k++; return manilaDay(k) }
  const closed = weekdayFrom(10)
  const busy = await admin.from("seller_busy_dates").insert({ store_id: storeId, start_date: closed, end_date: closed, note: "Test: closed" }).select("id").single()
  if (busy.error) throw new Error(busy.error.message)
  busyRows.push(busy.data.id)
  const own = weekdayFrom(3)
  const mine = await newSession(own, "07:00", "07:15", 5) // the store's own hours and limit on that date

  const { data, error: e2 } = await seller.rpc("apply_pickup_pattern", { p_store: storeId, p_weeks: 2 })
  assert.equal(e2, null)
  assert.ok(data.made > 0)
  const { data: made } = await admin.from("pickup_sessions").select("id, day, capacity, starts").eq("store_id", storeId).eq("starts", "07:00:00").is("cancelled_at", null)
  for (const s of made) sessions.push(s.id)
  assert.ok(made.every((s) => isoDow(s.day) <= 5), "no Saturday or Sunday sessions")
  assert.ok(!made.some((s) => s.day === closed), "the closed day has no session")
  const onOwn = made.filter((s) => s.day === own)
  assert.equal(onOwn.length, 1, "the date set by hand isn't doubled")
  assert.equal(onOwn[0].id, mine)
  assert.equal(onOwn[0].capacity, 5, "…and keeps its own limit")
  // Applying again makes nothing new
  const again = await seller.rpc("apply_pickup_pattern", { p_store: storeId, p_weeks: 2 })
  assert.equal(again.data.made, 0)
})

test("one date gets its own hours and limit", async () => {
  const id = await newSession(manilaDay(40), "09:00", "11:00", 30)
  const { data, error } = await seller.rpc("update_pickup_session", { p_session: id, p_starts: "13:00", p_ends: "15:30", p_location: "Gym", p_capacity: 12 })
  assert.equal(error, null)
  assert.equal(data, 0)
  const { data: s } = await admin.from("pickup_sessions").select("starts, ends, capacity, location").eq("id", id).single()
  assert.deepEqual([s.starts, s.ends, s.capacity, s.location], ["13:00:00", "15:30:00", 12, "Gym"])
})

test("typo 500 instead of 50: lowering keeps everyone by default, and new buyers are refused", async () => {
  const id = await newSession(manilaDay(41), "09:00", "11:00", 500)
  for (let i = 0; i < 8; i++) await readyOrder({ session: id, bookedAt: new Date(Date.now() - (100 - i) * 60_000).toISOString() })
  const { data } = await seller.rpc("update_pickup_session", { p_session: id, p_starts: "09:00", p_ends: "11:00", p_location: "Test lobby", p_capacity: 5 })
  assert.equal(data, 8, "8 still booked")
  const extra = await readyOrder({})
  const { error } = await buyer.rpc("book_pickup_session", { p_order: extra, p_session: id })
  assert.match(error?.message ?? "", /full/)
})

test("typo 500 instead of 50: the FIRST who booked keep their place, the last are moved, then asked", async () => {
  const id = await newSession(manilaDay(42), "09:00", "11:00", 500)
  const other = await newSession(manilaDay(42), "13:00", "15:00", 2)
  const ids = []
  for (let i = 0; i < 10; i++) ids.push(await readyOrder({ session: id, bookedAt: new Date(Date.now() - (100 - i) * 60_000).toISOString() }))
  await seller.rpc("update_pickup_session", { p_session: id, p_starts: "09:00", p_ends: "11:00", p_location: "Test lobby", p_capacity: 5 })
  const { data, error } = await seller.rpc("move_extra_bookings", { p_session: id, p_keep: 5, p_to: other })
  assert.equal(error, null)
  assert.deepEqual([data.kept, data.moved, data.asked], [5, 2, 3])
  const { data: rows } = await admin.from("orders").select("id, pickup_session_id, pickup_date").in("id", ids)
  const at = (k) => rows.find((r) => r.id === ids[k])
  for (let k = 0; k < 5; k++) assert.equal(at(k).pickup_session_id, id, `booked #${k + 1} keeps the place`)
  for (const k of [5, 6]) assert.equal(at(k).pickup_session_id, other, `booked #${k + 1} moved to the other session`)
  for (const k of [7, 8, 9]) { assert.equal(at(k).pickup_session_id, null); assert.equal(at(k).pickup_date, null, `booked #${k + 1} asked to choose again`) }
  assert.equal(await booked(id), 5)
  assert.equal(await booked(other), 2)
})

test("buyers who chose the day before sessions existed are counted in that day's first session", async () => {
  const day = manilaDay(43)
  const early = await readyOrder({ day })
  const id = await newSession(day, "09:00", "10:00", 1)
  assert.equal(await booked(id), 1)
  const late = await readyOrder({})
  const { error } = await buyer.rpc("book_pickup_session", { p_order: late, p_session: id })
  assert.match(error?.message ?? "", /full/, "the session is already full with the day-only buyer")
  // The day-only buyer moving into that same session doesn't take a second seat
  const { error: e2 } = await buyer.rpc("book_pickup_session", { p_order: early, p_session: id })
  assert.equal(e2, null)
  assert.equal(await booked(id), 1)
})

test("two buyers taking the last seat at the same moment: exactly one gets it", async () => {
  const id = await newSession(manilaDay(44), "09:00", "10:00", 1)
  const a = await readyOrder({}), b = await readyOrder({})
  const [ra, rb] = await Promise.all([buyer.rpc("book_pickup_session", { p_order: a, p_session: id }), buyer.rpc("book_pickup_session", { p_order: b, p_session: id })])
  assert.equal([ra.error, rb.error].filter((e) => !e).length, 1)
  assert.equal(await booked(id), 1)
})

test("the store sees what is booked per date before changing anything", async () => {
  const day = manilaDay(45)
  await readyOrder({ day }); await readyOrder({ day })
  const { data, error } = await seller.rpc("pickup_day_load", { p_store: storeId, p_from: day, p_to: day })
  assert.equal(error, null)
  const dayOnly = data.find((r) => r.session_id === null)
  assert.equal(dayOnly.booked, 2)
})
