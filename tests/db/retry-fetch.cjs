const { safeFetch } = require("../support/safe.cjs")

/**
 * fetch that tries again when the connection couldn't be opened (a slow or dropped Wi-Fi link to the
 * test database). Only connection errors are retried: the request never reached the server, so it
 * can't run twice. Any answer from the server, and every other error, is returned as it is.
 */
const CONNECT_ERRORS = new Set(["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"])

async function retryFetch(input, init) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await safeFetch(input, init)
    } catch (e) {
      const code = e?.cause?.code ?? e?.code
      if (attempt >= 4 || !CONNECT_ERRORS.has(code)) throw e
      await new Promise((r) => setTimeout(r, 500 * attempt))
    }
  }
}

module.exports = { retryFetch }
