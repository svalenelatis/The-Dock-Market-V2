# Architecture

How Dock Market is built. For the game rules, see [game-design.md](game-design.md).

## Overview

```
frontend/ (React + Vite, Vercel) ──reads──▶ Supabase (Postgres + Auth + RLS)
        │                                        ▲
        └──writes via /api/*──▶ backend/ (Express, Railway) ──service role──┘
```

- **Reads:** the browser queries Supabase directly. Row-level security (RLS) decides what each user can see.
- **Writes:** every player and admin action goes through the backend, which checks the user and then writes with the service role.
- **Simulation:** runs inside the backend process on a timer, or when an admin starts it.

## Where things are

| To change... | Look in |
|---|---|
| Market, trade settlement, factories | [daily-update.js](../backend/routes/admin/daily-update.js) |
| Sending a ship | [transactions.js](../backend/routes/transactions.js), [Transactions.jsx](../frontend/src/pages/Transactions.jsx) |
| Moving cargo | [inventory.js](../backend/routes/inventory.js), [Inventories.jsx](../frontend/src/pages/Inventories.jsx) |
| New player setup | [onboarding.js](../backend/routes/onboarding.js) and the signup trigger in migration 016 |
| Job schedules | [scheduler.js](../backend/lib/scheduler.js) and the `cron_*` rows in `configurations` |
| Admin panel | [components/admin/](../frontend/src/components/admin/) and [routes/admin/](../backend/routes/admin/) |
| Starting cities, items and tags | [seed.sql](../supabase/seed.sql) |

## Authentication

1. The user signs in with Supabase Auth and the browser gets a JWT.
2. `apiCall` sends it to the backend as a Bearer token.
3. [middleware/auth.js](../backend/middleware/auth.js) verifies it with `getClaims()` and sets `req.userId`. It returns 401 for a bad token, or 500 if Supabase can't be reached.
4. Admin routes also run [middleware/admin.js](../backend/middleware/admin.js), which requires a row in `admin_users` with the role `admin` or `super_admin`.

`getClaims()` checks the token locally when the project uses asymmetric signing keys, which is the default for new Supabase projects. With older symmetric keys it makes a server call instead.

### Supabase clients in the backend

| Client | Use it for |
|---|---|
| Service role, `require('./lib/supabase')` | All game and admin reads and writes. It bypasses RLS, so the route must check ownership itself. |
| Per request, `req.userClient` | Verifying the token. It respects RLS, but no route queries with it today. |

The service role key must never reach the frontend.

### What the browser can access

- **Anyone can read:** cities, items, city tags and assignments, price sheets, map bounds and configurations.
- **Players can read their own:** player record, ships, inventories, trades and factories.
- **No browser writes to player data.** Migrations 005 and 015 removed them. Don't add client write policies.
- `map_config` still has write policies for admins from migration 010. Nothing uses them.

## Background jobs

[scheduler.js](../backend/lib/scheduler.js) starts with the server. It reads the `cron_*` rows from `configurations` and schedules a job for each. `cron_market` runs `runMarketUpdate`, `cron_transactions` runs `runTransactionProcessing`, and `cron_factories` runs `runFactoryProcessing`. Invalid rows are logged and skipped.

**Schedule changes aren't picked up automatically.** Restart the backend or call `POST /api/admin/configurations/reload-schedules`, which has no button in the admin panel.

| Manual endpoint | Runs |
|---|---|
| `POST /api/admin/daily-update` | Market, then transactions, then factories. Returns 207 if any step had errors. |
| `POST /api/admin/daily-update/market`, `/transactions`, `/factories` | One step |

Only the run-everything endpoint writes an `admin_audit_log` row. Scheduled runs and single steps appear only in the logs.

### Rules every job follows

1. **One job at a time.** Anything that runs a job must wrap it in `runExclusive` from [jobLock.js](../backend/lib/jobLock.js). Later jobs wait their turn. The lock only covers one backend process.
2. **Read, calculate, then write.** Data is loaded first and the rules run in memory. The market step saves prices before it handles events.
3. **Change gold and items by an amount.** Use the database functions below, so simultaneous changes add up instead of overwriting each other.
4. **Check every write.** Trade and factory write errors are logged and returned in the result.

| Function (migration 017) | Effect |
|---|---|
| `adjust_player_gold(player, delta)` | Adds to gold |
| `adjust_player_item(player, item, delta)` | Adds to an inventory row. Never goes below 0, and the row is deleted at 0. |
| `adjust_ship_item(ship, item, delta)` | The same for ship cargo |

### How trades stay safe

1. Trades still marked `EXECUTING` were left by an interrupted run. They are marked `FAILED` and never retried, because some effects may already be saved.
2. Due `PENDING` trades are claimed by switching them to `EXECUTING` in one statement, so no trade runs twice.
3. Each trade is calculated on a copy of the ship's cargo, in the order trades were created.
4. Effects are saved, then the trade is marked `COMPLETED` or `FAILED`. Either way an outbound ship gets a return trip.
5. Any ship that isn't `READY` and has no active trade is set to `READY` with its cargo aboard. No ship can be stranded.

### Shutdown

On SIGTERM, [lifecycle.js](../backend/lib/lifecycle.js) stops the scheduler and waits up to 30 seconds for a running job. Railway's draining time must be longer than that, or it will stop the process first.

## Admin routes

- Protect them with `router.use(adminAuth)`, which is the default export of `middleware/admin.js`.
- Validate input with [admin-validators.js](../backend/utils/admin-validators.js).
- Record changes with `buildAuditRecord` from [audit.js](../backend/utils/audit.js), inserted into `admin_audit_log`.

**Price overrides have no table of their own.** Each is a city tag with `is_admin_override = true` plus an assignment to a city. The market treats it like any other tag. The flag is on `city_tags`, not on the assignment.

**Tag effects** are stored as `{ "goods": { "Iron": 0.3 }, "tags": { "Luxury Goods": -0.1 } }`.

## Frontend pages

| Path | Page | Nav bar | Who can open it |
|---|---|---|---|
| `/` | Landing | No | Anyone |
| `/auth` | Sign in or sign up | No | Anyone |
| `/verify-email` | Verify email | No | Anyone |
| `/onboarding` | Onboarding | No | No guard. The page checks the session itself. |
| `/market` | Map and prices | Yes | Anyone |
| `/dashboard`, `/inventories`, `/transactions`, `/factories` | Player pages | Yes | `ProtectedRoute` |
| `/admin` | Admin panel | Yes | `AdminRoute` |

- **`ProtectedRoute`** sends signed-out users to `/auth`, and players who haven't finished onboarding to `/onboarding`.
- **`AdminRoute`** only hides the page. The backend checks every admin request again.

**To add a page:**
1. Create it in `src/pages/`.
2. Add it to [router.jsx](../frontend/src/router.jsx), inside the `Layout` children if it needs the nav bar, with a guard if needed.
3. Add a link in [NavBar.jsx](../frontend/src/components/NavBar.jsx).
4. Don't give the page its own header or nav. `Layout` provides them.

## Running it

**Watch for these in the Railway logs:**

| Log message | Meaning |
|---|---|
| `Cron complete` | A scheduled job finished |
| `queued behind` | A job is waiting for another. This is normal. |
| `Transaction failed`, `Failed applying transaction effects`, `Factory processing error`, `Failed writing factory results` | A player may need a manual fix |
| `Stuck ship reset` | A ship was freed automatically, with its cargo aboard |
| `left EXECUTING by an interrupted run` | A run was cut off. Check the players listed. |
| `PGRST303 ... retrying` | The PostgREST clock bug is back. See below. |

**"JWT issued at future" (PGRST303):** hosted PostgREST before 14.18 rejects valid requests at random. [lib/supabase.js](../backend/lib/supabase.js) retries them, which is safe because rejected requests never ran. Keep the retry until the project is confirmed to be on 14.18 or later.

**Redeploying** within about 2 minutes of a scheduled job is best avoided. Schedules use server time, which is UTC on Railway.

**Database changes:** apply the migration first, then deploy the backend that needs it. Comments in migrations 015–018 mention `docs/playtest-stability-plan.md`, which is now only in Git history.
