/**
 * Shared, checked versions of the risky calls the tests need: web requests, reading files, loading
 * packages by name, and random numbers. Used by the unit, click-through, database and load tests.
 */
const { randomInt } = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")

const ROOT = path.normalize(path.join(__dirname, "..", "..") + path.sep)

/**
 * A text file of this project. The path is cleaned first, and anything outside the project is refused.
 * @param {...string} parts
 * @returns {string}
 */
function readProjectFile(...parts) {
  const full = path.normalize(path.join(ROOT, ...parts.map((p) => p.replace(/\\/g, "/"))))
  if (!full.startsWith(ROOT)) throw new Error(`Outside the project: ${parts.join("/")}`)
  return fs.readFileSync(full, "utf8")
}

/**
 * The settings in .env.test or .env.local ({} when the file isn't there)
 * @param {".env.test" | ".env.local"} name
 * @returns {Record<string, string>}
 */
function readEnvFile(name) {
  if (name !== ".env.test" && name !== ".env.local") throw new Error(`Not a settings file: ${name}`)
  let text = ""
  try { text = readProjectFile(name) } catch (e) { if (e.code !== "ENOENT") throw e }
  const lines = text.split(/\r?\n/).map((l) => /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(l)).filter(Boolean)
  return Object.fromEntries(lines.map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, "")]))
}

/** Copies the settings in .env.test to process.env; ones that are already set win */
function loadTestEnv() {
  for (const [name, value] of Object.entries(readEnvFile(".env.test"))) process.env[name] ??= value
}

/**
 * Saves a result (a report or a screenshot) in a folder, which is made when it isn't there.
 * The file name is cleaned first, and one that would leave the folder is refused.
 * @param {string} folder
 * @param {string} file
 * @param {string | Uint8Array} data
 */
function saveResult(folder, file, data) {
  const base = path.resolve(folder) + path.sep
  const full = path.normalize(path.join(base, file))
  if (!full.startsWith(base)) throw new Error(`Outside the folder: ${file}`)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, data)
  return full
}

/** @param {string | undefined} url */
const originOf = (url) => { try { return new URL(url).origin } catch { return null } }

let allowed = null
/** The test database and the test website. Never the real database in .env.local. */
function allowedOrigins() {
  if (allowed) return allowed
  const real = originOf(readEnvFile(".env.local").NEXT_PUBLIC_SUPABASE_URL)
  const list = [
    process.env.NEXT_PUBLIC_SUPABASE_URL, readEnvFile(".env.test").NEXT_PUBLIC_SUPABASE_URL,
    process.env.TEST_BASE_URL, "http://localhost:3100",
  ].map(originOf)
  allowed = list.filter((origin) => origin && origin !== real)
  return allowed
}

/**
 * fetch, but only to the addresses above
 * @param {string | URL} input
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
async function safeFetch(input, init) {
  const url = new URL(input)
  if (!allowedOrigins().includes(url.origin)) throw new Error(`Tests may not contact ${url.origin}`)
  return fetch(url, init)
}

/** The only packages a component loaded by a unit test may ask for */
const PACKAGES = {
  "react": () => require("react"),
  "react/jsx-runtime": () => require("react/jsx-runtime"),
  "lucide-react": () => require("lucide-react"),
}

/**
 * `require` for a component loaded by a unit test: the test's own stand-ins first, then PACKAGES
 * @param {Record<string, unknown>} standIns
 */
const sandboxRequire = (standIns) => (name) => {
  if (Object.hasOwn(standIns, name)) return standIns[name]
  if (Object.hasOwn(PACKAGES, name)) return PACKAGES[name]()
  throw new Error(`Unexpected dependency: ${name}`)
}

/** The app's own one-line helpers (lib/…), for tests that load a file with stand-ins for what it imports */
function smallHelpers() {
  const vm = require("node:vm"), ts = require("typescript")
  return Object.fromEntries(["first-filled", "look-up", "maybe", "must", "noop", "omit"].map((name) => {
    const context = { exports: {} }
    const options = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    vm.runInNewContext(ts.transpileModule(readProjectFile("lib", `${name}.ts`), { compilerOptions: options }).outputText, context)
    return [`@/lib/${name}`, context.exports]
  }))
}

/** A random number from 0 up to (not including) 1, like Math.random but from node:crypto */
const random = () => randomInt(0, 2 ** 32) / 2 ** 32

/** Does nothing, on purpose: for clean-up that may fail */
function noop() {
  // Nothing to do
}

/**
 * A setting from .env.test, or "" when it isn't there (the test is then skipped by needs())
 * @param {string} name
 * @returns {string}
 */
const env = (name) => process.env[name] ?? ""

/**
 * The value, or a clear error when the page or the database didn't give one
 * @template T
 * @param {T | null | undefined} value
 * @param {string} [what]
 * @returns {T}
 */
function must(value, what = "A needed value") {
  if (value === null || value === undefined) throw new Error(`${what} is missing`)
  return value
}

/**
 * The first order number in the address of the "order placed" page
 * @param {string} url
 * @returns {string}
 */
const orderIdIn = (url) => must(new URL(url).searchParams.get("orders"), "The order number").split(",")[0]

module.exports = { readProjectFile, readEnvFile, loadTestEnv, saveResult, safeFetch, sandboxRequire, smallHelpers, random, noop, env, must, orderIdIn }
