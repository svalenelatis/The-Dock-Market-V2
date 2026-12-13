# Daily Handler Documentation

## Overview

The Daily Handler is the Express code behind Dock Market's automated world updates. It runs in two ways: on a schedule through the backend's built-in cron scheduler (see [Scheduling](#scheduling)), and on demand when an admin triggers it. It covers three operations:

1. **Market Price Updates** — Recalculates all city price sheets using a PID-style market simulation algorithm
2. **Transaction Processing** — Resolves all pending transactions whose scheduled date has arrived
3. **Factory Production** — Runs all active factories, consuming inputs and producing outputs

## Architecture

### Endpoint Location
- **File**: `backend/routes/admin/daily-update.js`
- **Base URL**: `POST /api/admin/daily-update`
- **Authentication**: Admin middleware (requires valid admin session)

### Sub-Endpoints
| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/admin/daily-update` | Run all three steps sequentially |
| POST | `/api/admin/daily-update/market` | Market update only |
| POST | `/api/admin/daily-update/transactions` | Transaction processing only |
| POST | `/api/admin/daily-update/factories` | Factory processing only |

The processing functions (`runMarketUpdate`, `runTransactionProcessing`, `runFactoryProcessing`) are exported from the route file so the scheduler can call them directly. They are **not** locked themselves: every caller must wrap them in `runExclusive` (see below).

## Job serialization

`backend/lib/jobLock.js` exposes `runExclusive(name, fn)`. Every cron job and every `/api/admin/daily-update*` endpoint runs through it, so **only one game job runs at a time**. Later jobs queue in FIFO order, and a manual run started during a cron run waits for it. This replaced the old behaviour where overlapping jobs overwrote each other's gold and inventory writes.

The lock is in-process only. Transaction processing also claims rows in the database (see [Transaction Processing](#transaction-processing)), so it stays safe if two backend instances briefly overlap during a deploy.

On SIGTERM/SIGINT, `lib/lifecycle.js` stops the scheduler, then waits up to 30 s for any in-flight job to finish (`drainJobs`) before exiting.

## Scheduling

`backend/lib/scheduler.js` uses **node-cron** and starts when the server boots (`backend/index.js`, inside the `listen` callback). On shutdown, `lib/lifecycle.js` stops every job and waits for a running one to finish.

### Configuration
Schedules are rows in the `configurations` table whose key starts with `cron_`. The value is a cron expression stored as a JSONB string. Migration 014 seeds them, and migration 018 staggers the minutes so jobs don't all queue at :00:

| Key | Default | Runs |
|-----|---------|------|
| `cron_transactions` | `0 * * * *` | `runTransactionProcessing` every hour at :00 |
| `cron_market` | `20 */6 * * *` | `runMarketUpdate` every 6 hours at :20 |
| `cron_factories` | `40 */6 * * *` | `runFactoryProcessing` every 6 hours at :40 |

The job name is the key without the `cron_` prefix, and it must match one of the three runners. Keys that don't match a runner, and expressions that fail validation, are logged and skipped. Times use the server's local timezone.

### Admin endpoints
| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/admin/configurations/reload-schedules` | Stop all jobs and re-read `cron_*` rows (call after editing a schedule) |
| GET | `/api/admin/configurations/schedules` | List currently scheduled jobs |

### Differences from the manual endpoint
- Cron runs each step as a **separate job**. Jobs never overlap (see [Job serialization](#job-serialization)); if two fire at once, the second waits.
- Scheduled runs **write no `admin_audit_log` row**. Their results only go to the Pino logs (`scheduler` child logger). Only `POST /api/admin/daily-update` runs all three steps in order and writes an audit record.

## Parallel Data Fetching

Each processing step uses `Promise.all` to batch-fetch all required data in a single parallel round-trip before performing calculations in memory. This minimizes database latency.

### Market Update — Data Fetching
```javascript
const [citiesRes, itemsRes, priceSheetsRes, assignmentsRes] = await Promise.all([
  supabase.from('cities').select('id, name, volatility'),
  supabase.from('items').select('id, name, base_price, tags').eq('active', true),
  supabase.from('price_sheets').select('id, city_id, item_id, price, demand_setpoint, integral'),
  supabase.from('city_tag_assignments').select('city_id, tag_id, city_tags(id, name, effects)').eq('active', true),
])
```

### Transaction Processing — Data Fetching
`loadTransactionContext` fetches players, ships, price sheets and ship cargo for the claimed transactions in one `Promise.all`, and throws if any read fails.

### Factory Processing — Data Fetching
```javascript
const [invRes, playersRes] = await Promise.all([
  supabase.from('player_inventories').select('player_id, item_name, quantity').in('player_id', playerIds),
  supabase.from('players').select('id, gold').in('id', playerIds),
])
```

## Processing Pattern

All three steps follow the same pattern:

1. **Parallel fetch** — Grab all needed data in one round-trip
2. **Index in memory** — Build lookup maps for O(1) access
3. **Calculate in memory** — Run all logic without touching the database
4. **Write** — The market step batch-upserts prices. The transaction and factory steps write only what changed, as **deltas**, and check every write result.

### Delta writes (migration 017)
Gold and inventory changes go through three Postgres functions, called with `supabase.rpc`:

| Function | Effect |
|----------|--------|
| `adjust_player_gold(p_player_id, p_delta)` | `gold = gold + delta` |
| `adjust_player_item(p_player_id, p_item_name, p_delta)` | Upsert on `(player_id, item_name)`, quantity clamped at 0, row deleted at 0 |
| `adjust_ship_item(p_ship_id, p_item_name, p_delta)` | Same, for `ship_inventories` |

Each call is a single atomic statement, so a concurrent write (for example a player's inventory transfer during a factory run) is added to rather than overwritten. Only the service role can execute them.

## Market Price Algorithm

The market simulation uses a PID-inspired controller to move prices toward demand-driven targets:

```
targetPrice = basePrice × (PRICE_MULTIPLIER_BASE + demandSetpoint × PRICE_MULTIPLIER_SCALE)
priceError  = targetPrice - currentPrice
integral    = (oldIntegral × INTEGRAL_DECAY) + (priceError × INTEGRAL_CONTRIBUTION)
newPrice    = currentPrice + (priceError × DAILY_MOMENTUM) + integral
```

### Tuning Constants
| Constant | Value | Purpose |
|----------|-------|---------|
| `PRICE_MULTIPLIER_BASE` | 0.2 | Floor multiplier on base price |
| `PRICE_MULTIPLIER_SCALE` | 0.9 | How much demand amplifies the target |
| `DAILY_MOMENTUM` | 0.3 | Proportional response to price error |
| `INTEGRAL_CONTRIBUTION` | 0.2 | Integral accumulation rate |
| `INTEGRAL_DECAY` | 0.9 | Integral decay per tick |
| `JITTER_INTENSITY` | 0.1 | Per-city volatility noise multiplier |

### Demand Setpoint
The demand setpoint starts at 1.0 and is modified by active city tag effects. Tags can boost or suppress demand for specific items or item categories.

### Jitter
Each city has a `volatility` field. After computing the new price, a random jitter of `±(volatility × JITTER_INTENSITY)` is applied as a percentage, preventing prices from feeling deterministic.

## Transaction Processing

### Lifecycle
1. Player creates a transaction with actions (buy/sell) and a `scheduled_date`
2. Transaction sits as `PENDING` until the daily handler runs on or after that date
3. Handler processes buys/sells against current city prices
4. Ship is set to `RETURNING` and a return-trip transaction is created
5. On the return date, the return transaction transfers ship inventory to the player

### Processing steps (`runTransactionProcessing`)
1. **Recover:** any row still `EXECUTING` can only be left over from an interrupted run, so it is marked `FAILED` (never retried, because its effects may be partly applied) and logged at error level.
2. **Claim:** due `PENDING` rows are flipped to `EXECUTING` in one `UPDATE … RETURNING`. Only claimed rows are processed, so nothing is ever processed twice. If loading data then fails, the claim is released back to `PENDING`.
3. **Compute:** each transaction runs in memory in `created_at` order, on a copy of the ship's cargo. Every action is re-validated (`validateAction` in `utils/game-helpers.js`). If any action fails, the whole transaction fails with no effects.
4. **Apply:** per transaction, gold and cargo deltas are written, then the transaction is marked `COMPLETED`. If a write fails, the transaction is marked `FAILED` and the error is returned in `errors`.
5. **Return trips:** a ship is unloaded once even if several return trips for it were claimed. Completed and failed outbound trades get one return trip per ship.
6. **Sweep:** `sweepStuckShips` resets to `READY` any ship that isn't `READY` and has no `PENDING`/`EXECUTING` transaction. Cargo stays aboard for the player to unload. This guarantees no ship is stranded, for example when a return trip can't be built because a city location is missing.

### Partial Fills
- **Buy**: If the player can't afford the full quantity, the handler buys as many as gold allows
- **Sell**: If the ship doesn't have enough of an item, it sells whatever is available
- Transactions are never marked `FAILED` for insufficient resources — they partial-fill instead

### Return Trips
After a trade completes, the handler:
1. Calculates the Euclidean distance between the target city and the player's home port
2. Divides by ship speed to get travel days
3. Creates a new `PENDING` transaction with `{ type: 'return' }` for that future date

> **Playtest override (active):** `buildReturnTrips` currently ignores the calculated travel days and schedules the return for *today* (`playtestTravelDays = 0`, in `buildReturnTrips` in `daily-update.js`). Outbound trades get the same treatment in `routes/transactions.js:330-333`. To restore real travel times, remove those overrides.

## Factory Processing

### Requirements Check
Each factory has `input_requirements` (items/gold consumed) and `output_production` (item/gold produced). The handler supports multiple input formats for backwards compatibility:
- Array: `[{ item: "Grain", quantity: 10 }]`
- Single object: `{ item: "Grain", quantity: 10 }`
- Legacy map: `{ "Grain": 10, "Iron": 5 }`

Gold requirements are checked against the player's gold balance rather than inventory.

### Production
If all inputs are satisfied, the factory consumes them and produces the output. Multiple factories for the same player are processed sequentially so that one factory's output can feed another's input within the same tick.

Only the net change per player is written, as deltas (see [Delta writes](#delta-writes-migration-017)). Players whose inventory didn't change aren't written at all.

## Response Format

```json
{
  "success": true,
  "elapsed_ms": 1234,
  "market": { "itemsUpdated": 252, "tagsRemoved": 2, "tagsAdded": 3 },
  "transactions": { "processed": 5, "failed": 0, "shipsRecovered": 0, "errors": [] },
  "factories": { "processed": 8, "skipped": 2, "failed": 0, "errors": [] },
  "errors": []
}
```

Status code is `200` on full success, `207` if any step threw or reported write errors.

## Error Handling

- Each of the three top-level steps is wrapped in its own try/catch — a failure in one does not block the others
- Within transaction processing, individual transaction failures are caught and logged; the transaction is marked `FAILED` and its ship is recovered with a return trip
- Every database write is checked. Write failures are logged at error level and returned in the step's `errors` array instead of being silently ignored
- All errors are collected in the response `errors` array
- Structured logging via Pino provides full context for debugging

## Audit Trail

Every daily update invocation is recorded in the `admin_audit_log` table with:
- The admin user who triggered it
- Elapsed time
- Full results object
