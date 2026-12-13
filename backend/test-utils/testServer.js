// The whole Express app over HTTP, with an in-memory database. The token is the
// user's ID. Nothing here contacts a real project. Also used by the frontend's
// admin form tests.
process.env.SUPABASE_URL ||= 'http://localhost'
process.env.SUPABASE_ANON_KEY ||= 'test'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test'
process.env.FRONTEND_URL ||= 'http://localhost'

const supabase = require('../lib/supabase')
const { createFakeSupabase } = require('./fakeSupabase')

/** @returns {Promise<{ url: string, useDatabase: (seed: object) => object, close: () => void }>} */
async function startTestServer() {
  const original = { from: supabase.from, rpc: supabase.rpc, createUserClient: supabase.createUserClient }
  supabase.createUserClient = () => ({ auth: { getClaims: async (token) => ({ data: { claims: { sub: token } }, error: null }) } })
  const { app } = require('../index')
  const server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))

  return {
    url: `http://127.0.0.1:${server.address().port}`,
    useDatabase(seed) {
      const fake = createFakeSupabase(seed)
      supabase.from = fake.client.from
      supabase.rpc = fake.client.rpc
      return fake
    },
    close() {
      server.close()
      Object.assign(supabase, original)
    },
  }
}

module.exports = { startTestServer }
