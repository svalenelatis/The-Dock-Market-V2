const { createClient } = require('@supabase/supabase-js')

// ------------------------------------------------------------
// Retry guard for PostgREST "JWT issued at future" (PGRST303)
// ------------------------------------------------------------
// Older PostgREST versions (< 14.18) on hosted Supabase cached their clock and
// intermittently rejected valid tokens with 401 / PGRST303. A rejected request
// never reaches the database, so retrying is safe even for writes.
// The real fix is PostgREST >= 14.18. This guard stays as a safety net: it does
// nothing unless the error returns. See docs/decisions.md.
// See: https://supabase.com/kb/troubleshooting/postgrest-error-pgrst303-jwt-issued-at-future-dc3630

const JWT_SKEW_CODE = 'PGRST303'
const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 3000]

/**
 * Wrap a fetch implementation so requests rejected with 401 / PGRST303 are
 * retried after a short delay. Every other response is returned untouched.
 *
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl] - Underlying fetch (default: global fetch)
 * @param {number[]} [options.delaysMs] - Delay before each retry; its length is the max retry count
 * @param {(info: { attempt: number, delayMs: number, url: string }) => void} [options.onRetry]
 * @returns {typeof fetch}
 */
function createSkewRetryFetch({ fetchImpl, delaysMs = DEFAULT_RETRY_DELAYS_MS, onRetry } = {}) {
  return async function skewRetryFetch(input, init) {
    const baseFetch = fetchImpl || globalThis.fetch
    // Only plain URL inputs can be safely re-sent (a Request object's body can only be read once)
    const canRetry = typeof input === 'string' || input instanceof URL

    for (let attempt = 0; ; attempt++) {
      const res = await baseFetch(input, init)
      if (!canRetry || res.status !== 401 || attempt >= delaysMs.length) return res

      let code
      try {
        code = (await res.clone().json())?.code
      } catch {
        return res // not a JSON PostgREST error
      }
      if (code !== JWT_SKEW_CODE) return res

      const delayMs = delaysMs[attempt]
      if (onRetry) onRetry({ attempt: attempt + 1, delayMs, url: String(input) })
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
}

function logSkewRetry({ attempt, delayMs, url }) {
  // Lazy-require so this module stays usable without the logger (and in tests)
  const { createChildLogger } = require('./logger')
  createChildLogger('supabase').warn(
    { attempt, delayMs, path: url.replace(/^https?:\/\/[^/]+/, '').split('?')[0] },
    'PostgREST rejected request with PGRST303 (JWT issued at future); retrying'
  )
}

/**
 * Service Role Client (global singleton).
 * Used for privileged operations that bypass RLS: admin writes, system tasks,
 * and any query that shouldn't be scoped to a single user.
 *
 * NEVER expose this client to the frontend or pass it to user-facing code paths.
 */
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    },
    global: {
      fetch: createSkewRetryFetch({ onRetry: logSkewRetry })
    }
  }
)

/**
 * Creates a Supabase client scoped to a specific user's JWT.
 * Used in auth middleware to verify tokens via getClaims() and can also be
 * used in route handlers for user-scoped RLS queries.
 *
 * @param {string} jwt - The user's access token from the Authorization header
 * @returns {import('@supabase/supabase-js').SupabaseClient} A client scoped to this user
 */
function createUserClient(jwt) {
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_ANON_KEY,
    {
      global: {
        headers: { Authorization: `Bearer ${jwt}` },
        fetch: createSkewRetryFetch({ onRetry: logSkewRetry })
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    }
  )
}

module.exports = supabase
module.exports.createUserClient = createUserClient
module.exports.createSkewRetryFetch = createSkewRetryFetch
