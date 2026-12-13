# Dock Market: Project Guide

Dock Market is a browser-based naval trading game. Players buy and sell goods across cities using ships that take time to travel, run factories, and react to prices that move as the market simulation runs.

**Read first:**
- [docs/game-design.md](docs/game-design.md): how the game works
- [docs/architecture.md](docs/architecture.md): how it's built and where things are
- [docs/decisions.md](docs/decisions.md): why things are the way they are. Check it before "fixing" something odd.
- [docs/backlog.md](docs/backlog.md): work that isn't scheduled

## Commands

```bash
# Backend (port 3001)
cd backend && npm start          # also starts the game clock, against the database in .env
cd backend && npm test           # one-off run; `npm run test:watch` to keep watching
cd backend && npm run simulate   # plays the market offline, to tune it. Add `-- --help` for options.
cd backend && npm run lint

# Frontend (port 5173)
cd frontend && npm run dev
cd frontend && npm test          # one-off run. Needs backend/node_modules too.
cd frontend && npm run build     # fails if a VITE_* variable is missing
cd frontend && npm run lint

# Database
npx supabase migration new <name>
npx supabase db push --remote --dry-run   # list what production is missing
npx supabase db push --remote             # apply it. Without --remote, only the local database changes
```

Tested on Node 22. Env vars are listed in `backend/.env.example` and `frontend/.env.example`.

## Conventions

- **Plain JavaScript and JSX**, no TypeScript. JSDoc comments are fine.
- **The browser only reads game tables.** Writes go through the backend with the service role. Don't add client write policies.
- **Calling the backend:** use `apiCall` from `frontend/src/lib/api.js`, or `useAdminApi` in the admin panel.
- **Reading game data in the frontend:** use the hooks in `frontend/src/hooks/useGameData.js` and show the page with `Loaded`. Call `useRefreshPlayer()` after a player action.
- **Game rules live in `backend/game/`.** Routes check the request, call a game function and send the result.
- **Routes** are wrapped in `route()` from `utils/http.js`. Read Supabase results with `unwrap()`, and throw `UserError` for messages the user should see.
- **Player routes** use `middleware/player.js`, which sets `req.player`.
- **Game time is a day number.** Rules are given the day and never read the date. Run days through `runExclusive` in `backend/lib/jobLock.js`, and change the clock only with its database functions. Change gold and items with the `adjust_*` database functions, never by writing absolute values.
- **Prices come from stock.** Change them only with `saveStock` in `backend/game/market.js`, which saves both. The rules are in `backend/game/pricing.js`.
- **Admin routes** use `adminAuth`, validate with `utils/admin-validators.js`, and call `recordAudit` after saving.
- **Admin forms** use `AdminForm`, and each needs a test in `frontend/src/pages/Admin.test.jsx`.
- **Retire items, cities and tags** with their `active` flag; don't delete them.
- **Pages inside `Layout`** don't render their own header or nav.
- **Migrations:** add new ones; never edit applied ones. Apply the migration before deploying the code that needs it.
- **Docs:** update the docs above in the same commit as the code. Don't create progress notes, resume files or summaries.

## Gotchas

- **The browser can't `select('*')` from `cities` or `city_tags`.** Players may not read every column, so name them. A new column needs a `GRANT SELECT (column)` before the browser can read it.
- **Column names:** `ships.cargo_capacity`, `factories.factory_type`, and the table `admin_audit_log`. `is_admin_override` is on `city_tags`, not on the assignment.
- **Filtering on a joined table** in Supabase needs `!inner`, as in `select('*, city_tags!inner(*)')`. Without it, the filter doesn't remove any parent rows.
- **`UPDATE` and `DELETE` in a database function need a `WHERE`**, or Supabase rejects it when called through the API.
- **"JWT issued at future" (PGRST303)** is retried in `backend/lib/supabase.js`. The project's PostgREST has been updated, and the retry stays as a safety net.

## History

The project began in Kiro. `.kiro/` is gitignored and kept only as an archive. Most of it describes an earlier Next.js design, so don't treat it as a source.
