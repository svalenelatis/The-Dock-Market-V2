# Dock Market: Project Guide

Dock Market is a browser-based naval trading game. Players buy and sell goods across cities using ships that take time to travel, run factories that turn inputs into outputs, and react to prices that change as the market simulation runs.

## Architecture

```
frontend/ (React + Vite, Vercel) ──reads──▶ Supabase (Postgres + Auth + RLS)
        │                                        ▲
        └──writes via apiCall──▶ backend/ (Express, Railway) ──service role──┘
```

- **Reads**: the frontend queries Supabase directly with the anon key, and RLS controls what each user can see. Public tables are cities, items, city_tags, price_sheets and map_config. Player-scoped tables are players, ships, inventories, transactions and factories.
- **Writes and game actions**: the frontend calls the backend through `frontend/src/lib/api.js` (`apiCall`). The backend verifies the user's JWT, then writes with the **service-role** client.
- **Simulation**: `backend/routes/admin/daily-update.js` runs the market update, transaction resolution and factory production. These run on cron through `backend/lib/scheduler.js`, or manually from the admin panel. See [docs/daily-handler.md](docs/daily-handler.md).
- **Static game data**: `dataObjects.json` lists the cities, items, tags and events. It is the source for `supabase/seed.sql`.

## Layout

```
backend/
  index.js               Express app: middleware, route mounts, starts the scheduler
  routes/                Player routes: transactions, inventory, onboarding
  routes/admin/          Admin CRUD + daily-update (all behind auth + admin middleware)
  middleware/            auth (JWT via getClaims), admin (admin_users), errorHandler, requestLogger
  lib/                   supabase clients, pino logger, lifecycle (shutdown), scheduler (node-cron)
  utils/                 admin-validators, audit, calculations, constants, errorClassifier, validators
frontend/src/
  router.jsx             All routes (React Router v6 data router)
  pages/                 One file per route
  components/            Layout, NavBar, route guards; admin/ and market/ subfolders
  hooks/                 Supabase data hooks returning { data, loading, error, refetch }
  contexts/AuthContext   Supabase auth session
  lib/                   api.js (backend calls), supabase.js (client), formatters, coordinateScaler
supabase/
  migrations/            Schema, in order (0001–0018). Add new ones; don't edit applied ones.
  seed.sql               Initial game data
docs/                    Architecture and implementation notes (start here for depth)
```

## Commands

```bash
# Backend (port 3001)
cd backend && npm start
cd backend && npx vitest run     # one-off run; `npm test` starts watch mode

# Frontend (port 5173)
cd frontend && npm run dev
cd frontend && npm test          # vitest --run
cd frontend && npm run build     # fails if any VITE_* env var is missing

# Database
npx supabase migration new <name>
npx supabase db push
```

Baseline as of Dec 2026: 109 backend and 180 frontend tests, all passing. Env vars are listed in `backend/.env.example` and `frontend/.env.example`.

## Conventions

- Plain JavaScript and JSX throughout, with no TypeScript. JSDoc comments are fine.
- **Admin routes**: protect them with `[authMiddleware, adminMiddleware]`. Validate input with `utils/admin-validators.js` and write audit rows with `utils/audit.js` (`buildAuditRecord`) to `admin_audit_log`.
- **Frontend → backend**: use `apiCall` from `lib/api.js`. A few older components still call `fetch` directly; don't copy that pattern.
- **Pages and navigation**: follow the rules in [docs/frontend-navigation.md](docs/frontend-navigation.md). Pages inside `Layout` must not render their own header or nav.
- **Game jobs**: anything that runs `runMarketUpdate`/`runTransactionProcessing`/`runFactoryProcessing` must go through `runExclusive` in `lib/jobLock.js`. Change gold and inventory with the `adjust_*` SQL functions (deltas), never by writing absolute values or deleting and re-inserting rows. See [docs/daily-handler.md](docs/daily-handler.md).
- **Client write access**: the browser can only *read* game tables. All writes go through the backend with the service role (migrations 005 and 015). Don't add client write policies.
- **Auth**: the backend verifies JWTs with `getClaims()`. [docs/auth-architecture.md](docs/auth-architecture.md) explains when to use the service-role client and when to use the per-request client.

## Gotchas

- **Column names** differ from older specs. Use `ships.cargo_capacity` (not `cargo_space`), `factories.factory_type` (not `type`) and the table `admin_audit_log` (not `audit_logs`). [docs/admin-panel-implementation-notes.md](docs/admin-panel-implementation-notes.md) has the details.
- **Filtering on a joined table** in Supabase needs `!inner`, for example `select('*, city_tags!inner(*)')`. Without it, PostgREST quietly ignores the filter.
- **Dates**: `scheduled_date` strings are built from the server's *local* date (`YYYY-MM-DD`) in both `transactions.js` and `daily-update.js`, but `expires_at` uses UTC. Use the same local format when you compare scheduled dates.
- **"JWT issued at future" (PGRST303)**: older hosted PostgREST (< 14.18) rejects valid requests at random with this error. `lib/supabase.js` retries them (1 s, 2 s, 3 s), which is safe because rejected requests never run. The real fix is upgrading the project's PostgREST. Keep the guard until that's confirmed.
- **Player inventory transfers** (`routes/inventory.js`) still read and then write absolute quantities. Two simultaneous transfers can duplicate items (plan item D6, P1).

## Current playtest state (intentional, do not "fix" without asking)

- **Travel time is forced to 0 days**: see `backend/routes/transactions.js:330-333` and `buildReturnTrips` in `backend/routes/admin/daily-update.js` (both marked `TODO: PLAYTEST OVERRIDE`). Trades and return trips resolve on the next processing run.
- **Cron cadence** comes from `configurations.cron_*` rows (migrations 014 and 018): transactions every hour at :00, market every 6 hours at :20, factories every 6 hours at :40. The original design called for one daily run.

## Further reading

- **[to-resume.md](to-resume.md): start here when resuming.** Work paused mid-rollout of the P0 fixes (uncommitted, migrations not applied).

- [docs/daily-handler.md](docs/daily-handler.md): the market algorithm, transaction lifecycle, factories and scheduling
- [docs/auth-architecture.md](docs/auth-architecture.md): JWT verification and the two Supabase clients
- [docs/admin-panel-implementation-notes.md](docs/admin-panel-implementation-notes.md): schema mismatches and admin route decisions
- [docs/frontend-navigation.md](docs/frontend-navigation.md): routes, guards, NavBar
- [docs/playtest-stability-plan.md](docs/playtest-stability-plan.md): prioritized security and stability fixes for the playtest. **Current focus.**
- [docs/known-issues.md](docs/known-issues.md): the cleanup backlog. Check it before refactoring.

## History

The project was first built in Kiro. `.kiro/` is gitignored and kept only as an **archive** of the original specs and steering docs. Most of it describes an earlier Next.js/TypeScript/Edge Function architecture that no longer exists. It is not authoritative; this file and `docs/` are.
