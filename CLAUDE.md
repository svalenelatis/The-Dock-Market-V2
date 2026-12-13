# Dock Market: Project Guide

Dock Market is a browser-based naval trading game. Players buy and sell goods across cities using ships that take time to travel, run factories, and react to prices that move as the market simulation runs.

**Read first:**
- [docs/game-design.md](docs/game-design.md): how the game works
- [docs/architecture.md](docs/architecture.md): how it's built and where things are
- [docs/decisions.md](docs/decisions.md): why things are the way they are. Check it before "fixing" something odd.
- [docs/backlog.md](docs/backlog.md): work that isn't scheduled
- [docs/plan.md](docs/plan.md): the work in progress. Temporary, and the only place progress is tracked.

## Commands

```bash
# Backend (port 3001)
cd backend && npm start          # also starts the job scheduler, against the database in .env
cd backend && npx vitest run     # one-off run; `npm test` starts watch mode

# Frontend (port 5173)
cd frontend && npm run dev
cd frontend && npm test          # one-off run
cd frontend && npm run build     # fails if a VITE_* variable is missing

# Database
npx supabase migration new <name>
npx supabase db push
```

Tested on Node 22. Env vars are listed in `backend/.env.example` and `frontend/.env.example`.

## Conventions

- **Plain JavaScript and JSX**, no TypeScript. JSDoc comments are fine.
- **The browser only reads game tables.** Writes go through the backend with the service role. Don't add client write policies.
- **Calling the backend:** use `apiCall` from `frontend/src/lib/api.js`. A few admin components still call `fetch` directly; don't copy that.
- **Game jobs** go through `runExclusive` in `backend/lib/jobLock.js`. Change gold and items with the `adjust_*` database functions, never by writing absolute values.
- **Admin routes** use `adminAuth`, validate with `utils/admin-validators.js`, and write an audit row.
- **Pages inside `Layout`** don't render their own header or nav.
- **Migrations:** add new ones; never edit applied ones. Apply the migration before deploying the code that needs it.
- **Docs:** update the docs above in the same commit as the code. Don't create progress notes, resume files or summaries.

## Gotchas

- **Column names:** `ships.cargo_capacity`, `factories.factory_type`, and the table `admin_audit_log`. `is_admin_override` is on `city_tags`, not on the assignment.
- **Filtering on a joined table** in Supabase needs `!inner`, as in `select('*, city_tags!inner(*)')`. Without it, the filter doesn't remove any parent rows.
- **Dates:** `scheduled_date` uses the server's local date, but random events write `expires_at` in UTC. They match on Railway, which runs in UTC.
- **Player cargo transfers** (`routes/inventory.js`) still read and then write absolute quantities, so two at once can duplicate items.
- **Travel takes 0 days for the playtest.** Both overrides are marked `TODO: PLAYTEST OVERRIDE`. Leave them until the game clock replaces them.
- **"JWT issued at future" (PGRST303)** is retried in `backend/lib/supabase.js`. Keep the retry until the project's PostgREST is confirmed to be 14.18 or later.

## History

The project began in Kiro. `.kiro/` is gitignored and kept only as an archive. Most of it describes an earlier Next.js design, so don't treat it as a source.
