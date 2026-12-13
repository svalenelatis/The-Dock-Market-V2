const fs = require('node:fs')
const path = require('node:path')
const { PGlite } = require('@electric-sql/pglite')

const MIGRATIONS = path.join(__dirname, '../../supabase/migrations')

/** The parts of a Supabase project that the migrations rely on. */
const SUPABASE_BASICS = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  CREATE SCHEMA auth;
  CREATE TABLE auth.users (
    id UUID PRIMARY KEY, email TEXT, email_confirmed_at TIMESTAMPTZ, raw_user_meta_data JSONB DEFAULT '{}'
  );
  CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS
    $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS
    $$ SELECT jsonb_build_object('role', current_user) $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
`

/**
 * A real Postgres database, in memory, with every migration applied in order.
 * @param {object} [options]
 * @param {string} [options.before] - Stop before the migration whose name contains this
 * @returns {Promise<{ db: PGlite, migrate: () => Promise<void> }>} migrate() applies the rest
 */
async function createTestDatabase({ before } = {}) {
  const db = new PGlite()
  await db.exec(SUPABASE_BASICS)

  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  const stop = before ? files.findIndex((f) => f.includes(before)) : files.length
  const apply = async (list) => {
    for (const file of list) {
      try {
        await db.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'))
      } catch (err) {
        throw new Error(`${file}: ${err.message}`, { cause: err })
      }
    }
  }
  await apply(files.slice(0, stop))
  return { db, migrate: () => apply(files.slice(stop)) }
}

module.exports = { createTestDatabase }
