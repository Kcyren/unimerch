import { existsSync, readFileSync } from "node:fs"
import { defineConfig, devices } from "@playwright/test"

// Test accounts and the test database live in .env.test (git-ignored; see docs/TESTING.md)
if (existsSync(".env.test")) {
  for (const line of readFileSync(".env.test", "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "")
  }
}

/**
 * Click-through tests (tests/e2e). They sign in as test accounts and place real orders, so they run
 * against a SEPARATE test Supabase project, never the real one. Setup: docs/TESTING.md.
 *
 *   pnpm test:e2e            (starts the app with .env.test values, runs every test)
 *
 * Without the test settings each test skips itself with a note, so nothing breaks.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false, // the tests share test accounts and stock
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.TEST_BASE_URL ?? "http://localhost:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  // Builds and starts a separate copy of the app on port 3100 using the TEST database (.env.test).
  // A production build, so it can run next to your own `pnpm dev` on port 3000.
  webServer: process.env.TEST_BASE_URL ? undefined : {
    command: "pnpm test:e2e:server",
    url: "http://localhost:3100/marketplace",
    reuseExistingServer: true,
    timeout: 180_000,
  },
})
