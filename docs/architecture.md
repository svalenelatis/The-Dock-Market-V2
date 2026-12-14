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
- **Simulation:** runs inside the backend process when a game day is due, or when an admin starts one.

## Where things are

| To change... | Look in |
|---|---|
| How prices follow supply, demand and stock | [game/pricing.js](../backend/game/pricing.js) |
| Moving prices each day, tags and random events | [game/market.js](../backend/game/market.js) |
| Trying out market numbers | [tuning/](../backend/tuning/). See [Tuning it](#tuning-it). |
| Sending ships, settling trades, returns | [game/trades.js](../backend/game/trades.js) |
| The trade form and trade history | [components/trades/](../frontend/src/components/trades/), [lib/tradePlan.js](../frontend/src/lib/tradePlan.js), [lib/tradeHistory.js](../frontend/src/lib/tradeHistory.js) |
| What the player pages read, and when they refresh | [hooks/useGameData.js](../frontend/src/hooks/useGameData.js) |
| Factory production | [game/factories.js](../backend/game/factories.js) |
| The Exchange: restocking, buying and rerolling | [game/exchange.js](../backend/game/exchange.js), and the database functions in migration 028 |
| What an Exchange offer is and costs | [game/offers.js](../backend/game/offers.js). No database, so the simulator uses it too. |
| What the Exchange sells by default | [game/exchangeDefaults.js](../backend/game/exchangeDefaults.js). Migration 028 saves the same value; a test checks they match. |
| Travel time | [game/travel.js](../backend/game/travel.js), the only copy of the formula |
| Giving gold, items, ships and factories; moving cargo; new player setup | [game/assets.js](../backend/game/assets.js). `create_player`, which the signup trigger also uses, is in migration 025. |
| Resetting the game | [game/reset.js](../backend/game/reset.js), and `reset_game` in migration 022 |
| Game settings and their defaults | [game/settings.js](../backend/game/settings.js) |
| The clock: current day, pausing, day length | [game/clock.js](../backend/game/clock.js), [ClockWidget.jsx](../frontend/src/components/admin/ClockWidget.jsx), [Settings.jsx](../frontend/src/components/admin/Settings.jsx) (day length) |
| What happens each day | [game/day.js](../backend/game/day.js) |
| Admin panel | [Admin.jsx](../frontend/src/pages/Admin.jsx), [components/admin/](../frontend/src/components/admin/) and [routes/admin/](../backend/routes/admin/) |
| Starting cities, items and tags | [seed.sql](../supabase/seed.sql) |

## How the backend is organized

**Game rules live in `backend/game/`.** Routes check the request, call a game function and send the result. Don't put rules in a route, and don't copy one: admin actions, onboarding and game days share the same functions.

**Errors have one shape:** `{ error: "message", correlationId }`.

| Helper | Use it to |
|---|---|
| `route(handler)` in [utils/http.js](../backend/utils/http.js) | Wrap every route, so whatever it throws reaches the error handler |
| `UserError(message, status)` in [lib/errors.js](../backend/lib/errors.js) | Stop with a message the user may see |
| `unwrap(result, 'Ship')` in `lib/errors.js` | Get the data from a Supabase result, or throw. Missing rows become 404 and duplicates 409. Other database errors become 500 without details. |
| `assertValid`, `firstRow` in `utils/http.js` | Throw if a validator found problems, or if an update matched nothing |

**Tests:** [fakeSupabase.js](../backend/test-utils/fakeSupabase.js) is an in-memory database for testing game code and routes. Database functions and migrations are tested on real Postgres, in memory, in [database.test.js](../backend/test-utils/database.test.js). [Admin.test.jsx](../frontend/src/pages/Admin.test.jsx) and [Player.test.jsx](../frontend/src/pages/Player.test.jsx) use the pages against the real routes, so they need the backend's packages installed.

## Authentication

1. The user signs in with Supabase Auth and the browser gets a JWT.
2. `apiCall` sends it to the backend as a Bearer token.
3. [middleware/auth.js](../backend/middleware/auth.js) verifies it with `getClaims()` and sets `req.userId`. It returns 401 for a bad token, or 500 if Supabase can't be reached.
4. Player routes also run [middleware/player.js](../backend/middleware/player.js), which loads the player into `req.player` and returns 403 if they are archived.
5. Admin routes also run [middleware/admin.js](../backend/middleware/admin.js), which requires a row in `admin_users` with the role `admin` or `super_admin`.

`getClaims()` checks the token locally when the project uses asymmetric signing keys, which is the default for new Supabase projects. With older symmetric keys it makes a server call instead.

### Supabase clients in the backend

| Client | Use it for |
|---|---|
| Service role, `require('./lib/supabase')` | All game and admin reads and writes. It bypasses RLS, so the route must check ownership itself. |
| Per request, `req.userClient` | Verifying the token. It respects RLS, but no route queries with it today. |

The service role key must never reach the frontend.

### What the browser can access

- **Anyone can read:** cities (except their size), items, city tags (except their effects) and assignments, price sheets, map bounds, configurations and the game clock.
- **Players can read their own:** player record, ships, inventories, trades, factories and Exchange offers.
- **The browser can't write to any game table,** even for admins. Migrations 005, 015 and 021 removed the old write policies, and migration 027 removed the write grants, including for tables made later. Don't add either.

## Game days

The clock is one row in `game_clock`: the current day, the day length and when the next day starts. While paused, `next_day_at` is empty and `seconds_left` holds the time left.

1. [scheduler.js](../backend/lib/scheduler.js) starts with the server and looks at the clock at least every 30 seconds.
2. When a day is due, the database function `start_next_day` moves the clock on and adds one row per step to `game_day_steps`. This is one locked update, so a day can't start twice, even with two servers.
3. [day.js](../backend/game/day.js) runs the steps in order: market, trades, factories, exchange. Each is claimed before it runs and its result is saved in its row.

**Steps get a day number and never look at real time.** Keep it that way: it is why day length can't change the results.

| If... | Then |
|---|---|
| The server stops between steps | The next server runs the steps that are still `waiting` |
| The server stops during a step | After a minute without a heartbeat the step is marked `interrupted` and never repeated, because some of it may be saved. The later steps still run. Ships from an interrupted trades step are freed. |
| A step throws an error | It is marked `failed` and the others still run. Trades and factories are tried once more first, because they only throw before saving anything. |

**Admin controls** are in [routes/admin/clock.js](../backend/routes/admin/clock.js): pause, resume, day length, and running the next day now. The request to run a day includes the day the admin saw, so a double click can't skip two.

### Rules every step follows

1. **One day at a time.** Anything that runs a day must wrap it in `runExclusive` from [jobLock.js](../backend/lib/jobLock.js). Later calls wait their turn.
2. **Read, calculate, then write.** Data is loaded first and the rules run in memory. The market step saves prices before it handles events.
3. **Change gold and items by an amount.** Use the database functions below, so simultaneous changes add up instead of overwriting each other.
4. **Check every write.** Trade and factory write errors are logged and saved in the step's result.

| Function | Effect |
|---|---|
| `adjust_player_gold(player, delta)` | Adds to gold. Never goes below 0. |
| `adjust_player_item(player, item, delta)` | Adds to an inventory row. Never goes below 0, and the row is deleted at 0. |
| `adjust_ship_item(ship, item, delta)` | The same for ship cargo |
| `transfer_item` | Moves items between an inventory and docked ships |
| `dispatch_ship` | Marks a docked ship as traveling and creates its trade |
| `complete_onboarding` | Gives a new player their gold, ship and factory, once |
| `free_ship` | Cancels a ship's trip and docks it, with its cargo aboard |
| `stock_exchange` | Puts out a player's Exchange stock, replacing the old one. Does nothing if they have it already. |
| `buy_exchange_offer` | Takes the gold and gives the ship or building, once per offer |
| `reroll_exchange` | Replaces the unsold offers, for gold, once per stock |
| `reset_game` | Starts the game over |
| `start_next_day`, `pause_clock`, `resume_clock`, `set_day_length` | The only way to change the clock |

`transfer_item`, `dispatch_ship`, `complete_onboarding`, `free_ship`, the three Exchange functions and `reset_game` each do a whole action in one database transaction, so a double click or a failure halfway can't duplicate or lose anything. They raise `GM400` or `GM404` with a message for the user, which `unwrap` passes on. Only the service role can call these functions.

**An `UPDATE` or `DELETE` in a database function needs a `WHERE`.** Supabase rejects it otherwise when called through the API, even though it works in the SQL editor.

### How trades stay safe

1. Trades still marked `EXECUTING` were left by an interrupted run. They are marked `FAILED` and never retried, because some effects may already be saved.
2. Due `PENDING` trades are claimed by switching them to `EXECUTING` in one statement, so no trade runs twice.
3. Each trade is calculated on a copy of the ship's cargo, in the order trades were created.
4. The city's stock is saved, then the gold and cargo. If saving the stock fails, the player has lost nothing. The trade is then marked `COMPLETED` with its `results`, or `FAILED` with a `failure_reason` the player can read. Either way an outbound ship gets a return trip.
5. Any ship that isn't `READY` and has no active trade is set to `READY` with its cargo aboard. No ship can be stranded.

`results` lists what happened to each action, in order: `{ type, itemName, requested, filled, price, total }`, where `price` is the average. For a trip home it lists the cargo unloaded: `{ type: "unload", itemName, filled }`.

### Shutdown

On SIGTERM, [lifecycle.js](../backend/lib/lifecycle.js) stops the scheduler and waits up to 30 seconds for a running day, then up to 5 more to save its logs. Set Railway's draining time to 40 seconds or more, or it will stop the process first.

## The market

- **The rules are in [pricing.js](../backend/game/pricing.js)** and have no database or randomness. The market step, trades, the admin panel and the simulator all use them.
- **Stock is saved as a level** in `price_sheets.stock_level`, where 1 is the city's normal stock. Units are `level × cities.size × normal_stock`. Changing a city's size or the setting therefore doesn't move any price.
- **`price` is worked out from the level** and saved next to it, so the browser can read it. Change both with `saveStock` in [market.js](../backend/game/market.js), never one alone.
- **`saveStock` replaces levels** instead of adding to them. That is safe because only a running day or `runExclusive` may call it.
- **What players can't read:** `cities.size` and `city_tags.effects`. Migration 022 lets the browser read only the other columns, by name.

### Tuning it

`npm run simulate` plays the market with simulated players and prints how prices, routes and incomes turn out. It uses the game's own rules, and an in-memory database filled from `seed.sql`, so it needs no settings and never touches a real one. To try other tags, sizes or base prices, edit `seed.sql` and run it again. A running game needs the same change in the admin panel or a migration.

Use it to compare settings, not to predict real incomes: the simulated players in [simulate.js](../backend/tuning/simulate.js) are simple and all start in Katu. They buy from the Exchange whatever pays for itself soonest, by the rules in `BUYERS` there; `--exchange 0` turns that off. The report then lists every template with what it earns a day at the season's average prices, how soon it pays for itself, and how many each player bought. `--days 540` is a season of 3 months at 4-hour days.

To try other Exchange numbers, edit [exchangeDefaults.js](../backend/game/exchangeDefaults.js) and the matching JSON in migration 028 while it is unapplied. After that, change it in the admin panel, and in a new migration.

## Admin panel

| Section | Routes under `/api/admin` |
|---|---|
| Overview | `/clock`, `/game` |
| Players | `/players`, `/ships`, `/factories` |
| Market | `/market`, `/price-overrides` |
| World | `/items`, `/cities`, `/city-tags`, `/map` |
| Settings | `/settings`, `/clock/day-length` |
| Audit Log | `/audit-log` (read only, a page at a time) |
| Admins (super admins only) | `/admins` |

**On the page:**
- Build forms with [AdminForm.jsx](../frontend/src/components/admin/AdminForm.jsx). It sends each field in its real type, so numbers aren't sent as text.
- Read with `useAdminData` and change with `useAdminApi`, both in [useAdmin.js](../frontend/src/components/admin/useAdmin.js). After a change, call `reload()` instead of using the response as the new data.
- Use `ActionButton` in [ui.jsx](../frontend/src/components/admin/ui.jsx) for buttons that change something, with `confirm` if it can't be undone.
- Put actions that affect a whole player or the whole game in a `DangerZone`, at the end of the page.
- Add a test to `Admin.test.jsx` for each new form.

**In the routes:**

- Protect them with `router.use(adminAuth)`, which is the default export of `middleware/admin.js`.
- Validate input with [admin-validators.js](../backend/utils/admin-validators.js).
- Record changes with `recordAudit` from [audit.js](../backend/utils/audit.js), after saving them. It logs its own failures and never throws. The Audit Log tab shows them.
- Wrap changes that a running day could overwrite in `runExclusive`, as setting a price does.

**Market events are called price overrides in the code, and have no table of their own.** Each is a city tag with `is_admin_override = true` plus an assignment to a city. The tag is deleted when the override ends. The market treats it like any other tag. The flag is on `city_tags`, not on the assignment.

**Tag effects** are stored as `{ "supply": { "goods": { "Iron": -0.3 }, "tags": {} }, "demand": { "goods": {}, "tags": { "Luxury Goods": 0.1 } } }`. Both sides are always there.

## Frontend pages

| Path | Page | Nav bar | Who can open it |
|---|---|---|---|
| `/` | Landing | No | Anyone |
| `/auth` | Sign in or sign up | No | Anyone |
| `/verify-email` | Verify email | No | Anyone |
| `/onboarding` | Onboarding | No | `ProtectedRoute` with `onboarding` |
| `/market` | Map and prices | Yes | Anyone |
| `/dashboard`, `/inventories`, `/transactions`, `/factories`, `/exchange` | Player pages | Yes | `ProtectedRoute` |
| `/admin` | Admin panel | Yes | `AdminRoute` |

- **`ProtectedRoute`** sends signed-out users to `/auth`, and players who haven't finished onboarding to `/onboarding`. It explains archived accounts, and gives an account with no player a new one.
- **`AdminRoute`** only hides the page, using `useAdminRole`. The backend checks every admin request again.
- **The admin panel is loaded only when opened** (`lazy` in `router.jsx`), so players don't download it. Libraries are split into their own files in `vite.config.js`, so browsers keep them across deploys.
- **React Router 7's behaviour is already on,** through `future` and `providerFuture` in `router.jsx`. Pass them to any new router, including in tests.

- **`ErrorPage`** is shown when a page crashes and for addresses that don't exist.

### Reading data

Every player page reads through the hooks in [useGameData.js](../frontend/src/hooks/useGameData.js), which share one TanStack Query cache.

- **Show a page** with [Loaded.jsx](../frontend/src/components/Loaded.jsx). It handles loading and errors, and keeps a page on screen while its data refreshes, so open forms aren't reset.
- **After a player does something,** call the function from `useRefreshPlayer()`. Changes made through `useAdminApi` refresh everything by themselves.
- **When the day changes,** `Layout` refreshes everything. The day number changes before the day's steps finish, and the browser can't see when they do, so it refreshes several times over 90 seconds.
- **Key queries by user ID,** never by the `user` object. Supabase sends a new one each time the browser tab is shown.

The trade form works out its own preview in `tradePlan.js`, so it can respond while the player types. It leaves out how prices move during an order. Its tests compare the rest with the backend's rules. If you change `checkPlan` or `settle`, change it too.

**To add a page:**
1. Create it in `src/pages/`.
2. Add it to [router.jsx](../frontend/src/router.jsx), inside the `Layout` children if it needs the nav bar, with a guard if needed.
3. Add a link in [NavBar.jsx](../frontend/src/components/NavBar.jsx).
4. Don't give the page its own header or nav. `Layout` provides them.

Shared components such as `ConfirmDialog` are in [components/](../frontend/src/components/). [components/admin/](../frontend/src/components/admin/) is for the admin panel only.

## Running it

**Watch for these in the Railway logs:**

| Log message | Meaning |
|---|---|
| `Day 12: trades done` | A step finished |
| `Day 12: trades failed` | A step stopped with an error. The other steps still ran. |
| `was interrupted and won't be repeated` | The server stopped during a step. Check what it saved. |
| `Could not check the game clock` | The database can't be reached, or a migration is missing. It tries again every 30 seconds. |
| `queued behind` | The scheduler and an admin ran at the same time. This is normal. |
| `Transaction failed`, `Failed applying transaction effects`, `Failed writing factory results` | A player may need a manual fix |
| `Stuck ship reset` | A ship was freed automatically, with its cargo aboard |
| `left EXECUTING by an interrupted run` | A run was cut off. Check the players listed. |
| `Audit log entry could not be saved` | An admin change was saved but not recorded. The log line has the details. |
| `is missing or invalid; using the default` | A game setting needs fixing |
| `PGRST303 ... retrying` | The PostgREST clock bug is back. See below. |

**"JWT issued at future" (PGRST303):** hosted PostgREST before 14.18 rejects valid requests at random. [lib/supabase.js](../backend/lib/supabase.js) retries them, which is safe because rejected requests never ran. This project's PostgREST was updated in December 2026. The retry stays as a safety net and does nothing unless the error returns. If it appears in the logs, check the PostgREST version in the Supabase dashboard.

**Redeploying** is safe at any time, but avoid doing it just as a day starts. An interrupted step isn't repeated.

**Database changes:** apply the migration first with `npx supabase db push --remote`, then deploy the backend that needs it. Without `--remote`, newer Supabase CLI versions change only the local database. `npx supabase migration list --remote` shows what production has. Comments in migrations 015–018 mention `docs/playtest-stability-plan.md`, which is now only in Git history.
