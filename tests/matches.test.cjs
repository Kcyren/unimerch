const assert = require("node:assert/strict")
const { test } = require("node:test")
const { findMatch, isDay, isWholeNumber, matches } = require("../lib/matches.ts")

test("days and whole numbers are read exactly", () => {
  assert.deepEqual(["2026-12-13", "2026-1-3", " 2026-12-13", "2026-12-13T08:00"].map(isDay), [true, false, false, false])
  assert.deepEqual(["0", "250", "", "-1", "1.5", "12 "].map(isWholeNumber), [true, true, false, false, false, false])
})
test("a match gives its parts; a huge text is refused without being checked", () => {
  assert.equal(findMatch("2026-11-27T17:00", /^(\d{4})-.*T(\d{2})/)?.[2], "17")
  assert.equal(matches("1".repeat(2000), /^\d+$/), true)
  assert.equal(matches("1".repeat(2001), /^\d+$/), false)
})
