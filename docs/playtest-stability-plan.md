# Playtest Stability Plan

**Goal:** get Dock Market into a stable state for a playtest with trusted testers. This plan only fixes what can corrupt game state, lock a player out, crash something, or let a player cheat **right now**. Gameplay and feature changes are excluded and belong in the forward plan (see [Out of scope](#out-of-scope--forward-plan)).

**Basis:** every item below was checked against the code in Dec 2026. Line references point at the code as of commit `65b1310`, before the fixes. The source is [known-issues.md](known-issues.md), plus a review of the game loop and the Supabase security policies.

**Environment assumptions:**
- **Railway:** one backend instance, running both the API and the in-process cron. There is no external trigger; the admin panel button is the only manual one.
- **Supabase:** hosted, with "Confirm email" **on**. It holds the game state, auth and RLS.
- **Vercel:** hosts the frontend.
- **Testers:** trusted. **Player state can be wiped** before the playtest, so no data-repair step is needed.

## Status

> **As of 2026-12-12:** all P0 fixes are written and tested but **not yet committed or deployed**, and migrations 015–018 are **not yet applied**. The project's PostgREST upgrade was started and is in progress. Step-by-step resume instructions are in [../to-resume.md](../to-resume.md).

| Item | Code | Needs from you |
|------|------|----------------|
| S1 + S3 | Migration `…015_lock_player_write_rls.sql` | Apply migration |
| D5 | Migration `…016_signup_username_collision.sql` | Apply migration |
| D2, D3 | Migration `…017_atomic_adjust_functions.sql` + rewritten `routes/admin/daily-update.js` | Apply migration **before** deploying the backend |
| D1 | `lib/jobLock.js`, used by `lib/scheduler.js` and all daily-update endpoints; migration `…018_stagger_cron_schedules.sql` | Apply migration, then reload schedules |
| D4 | `sweepStuckShips` in `routes/admin/daily-update.js` | Deploy |
| C1 | `drainJobs` in `lib/lifecycle.js` | Deploy; set Railway draining time (see the fix list) |
| S2 | Done along with D3 (`validateAction`, `utils/game-helpers.js`) | — |
| PGRST303 | Retry guard in `lib/supabase.js` for "JWT issued at future", which failed scheduled runs for about 2 weeks (PostgREST v14.5 stale-clock bug) | Upgrade started; confirm PostgREST ≥ 14.18 under Settings → Infrastructure |
| CLI config | `supabase/config.toml`: `[inbucket]` renamed to `[local_smtp]` (required by Supabase CLI 3.x) | — |

All P0 items are implemented, and S2 and S3 came along with them. The new behaviour is covered by tests in `routes/admin/daily-update.test.js`, `lib/jobLock.test.js`, `lib/supabase.test.js` and `utils/game-helpers.test.js` (109 backend tests total). P1 items D6, D7, D8, C2 and C3 are still open.

**Where the implementation differs from the fix descriptions below:**
- **D1:** a run that starts while another is in progress **waits** (FIFO queue); it is never skipped. The schedule stagger ships as migration 018 rather than a manual data edit.
- **D2/D3:** gold and inventory are written through three delta functions (`adjust_player_gold`, `adjust_player_item`, `adjust_ship_item`, migration 017) instead of upserts or conditional updates.
- **D3, step 4:** rows left in `EXECUTING` aren't just logged on boot. Each transaction run marks them `FAILED` (never retried, since effects may be partly applied) and logs them at error level, and the stuck-ship sweep then frees their ships.
- **D4:** a failed *return* trip no longer schedules another return trip (that could loop forever). The sweep sets the ship `READY` with its cargo still aboard.

## Summary

| ID | Priority | Category | Issue | Effort |
|----|----------|----------|-------|--------|
| S1 | P0 | Security | Players can write directly to their own `players`, `ships`, `factories` and `transactions` rows (unlimited gold, ships, factories) | S |
| D1 | P0 | Data loss | All three cron jobs fire in the same minute 4×/day and overwrite each other's gold and inventory writes | S |
| D2 | P0 | Data loss | Factory run deletes and re-inserts **every** factory owner's inventory without checking errors, so it can wipe inventories | M |
| D3 | P0 | Data loss / dupes | Transaction processing ignores write errors and isn't idempotent, so trades can process twice and cargo can duplicate | M |
| D4 | P0 | Dead end | Ships can be stranded in `TRAVELING`/`RETURNING` with no pending transaction, unusable forever | S |
| D5 | P0 | Dead end | Signup fails at email verification when two emails share a local part (e.g. `alex@…`), so the player can never get in | S |
| C1 | P0 | Crash / data loss | Shutdown (every Railway redeploy) kills a cron job mid-write | S |
| D6 | P1 | Data dupes | Double-submitted inventory transfers duplicate items | M |
| D7 | P1 | Data dupes | Double-submitted trades send one ship twice, and the cargo comes back twice | S |
| D8 | P1 | Dead end | Onboarding can partially fail or double-run, leaving extra ships/factories | S |
| C2 | P1 | Crash | No route error boundary, so any render error shows a bare error screen with no navigation | S |
| C3 | P1 | Dead end | Signed-in users with no player row get through `ProtectedRoute` to broken pages | S |
| S2 | P1 | Security | The daily handler trusts action quantities (negative buy = free gold) | S |
| S3 | P1 | Security | Anyone can insert rows into `admin_audit_log` | S |

P0 must be done before the playtest. P1 should be done before the playtest, and each item is small. P2 items are listed at the end and are fine to defer.

---

## P0: Must fix before the playtest

### S1. Players have write access to core game tables (Security, Critical)
**Evidence:**
- `supabase/migrations/20241001000002_user_signup_rls_and_permissions.sql:95-99, 118-119, 142-143, 152-153` create `FOR UPDATE`/`FOR INSERT`/`FOR ALL` policies scoped to the player's own rows on `players`, `ships`, `transactions` and `factories`. No later migration drops them.
- Migration 0005 locked down the inventory tables but not these four.

**Impact:** any signed-in player can run calls like these from the browser console with the public anon key:
- `supabase.from('players').update({ gold: 9999999 })`
- Insert ships with huge cargo or speed.
- Insert factories that produce anything.
- Insert PENDING transactions dated today with negative quantities.
- Flip `onboarding_complete` back to false to farm starter ships.

**Fix:** add a new migration (`…015_lock_player_write_rls.sql`) that:
- Drops `"Users can update own player profile"`, `"Users can insert own player profile"`, `"Users can modify own ships"`, `"Users can modify own transactions"` and `"Users can modify own factories"`.
- Runs `REVOKE INSERT, UPDATE, DELETE ON players, ships, transactions, factories FROM anon, authenticated`.
- Keeps the SELECT policies.

All writes already go through the backend with the service-role key. The frontend's only direct write is the admin-only `map_config` upsert (`MapConfigForm.jsx:74`), so nothing in the UI breaks.

**Verify:** as a normal test user in the browser console, `update`/`insert` on each table now fail, and the dashboard, transactions, factories and onboarding pages still work.

### D1. Cron jobs collide at :00 (Data loss)
**Evidence:**
- Migration 014 schedules transactions at `0 * * * *` and market and factories at `0 */6 * * *`, so all three start at 00:00, 06:00, 12:00 and 18:00.
- `lib/scheduler.js` runs them as independent async jobs.
- Transaction processing writes absolute gold values (`daily-update.js:444-446`) and inserts or updates player inventory (`:481-505`). Factory processing reads gold and inventory at the start and writes absolute values back at the end (`:754-776`).

**Impact:**
- Whichever job writes last wins, so a ship's sale proceeds or a factory's output silently disappears.
- If a return trip inserts an item between the factory job's delete and its insert, the factory insert hits the `UNIQUE(player_id, item_name)` constraint and fails. That player loses their **whole** inventory (see D2).
- Pressing the admin "run daily update" button while a cron job runs causes the same collisions.

**Fix (no gameplay change; cadence is unchanged):**
1. **Immediate:** stagger the schedules in the `configurations` table, e.g. `cron_market` = `20 */6 * * *` and `cron_factories` = `40 */6 * * *`, then call `POST /api/admin/configurations/reload-schedules`. This is a data change only, with no deploy.
2. **Code:** add one shared job lock in `lib/scheduler.js`, a module-level "running" promise. Cron jobs and the `/api/admin/daily-update*` endpoints both go through it. A run that starts while another is in progress waits or is skipped and logged. This guarantees serial execution even if schedules are later edited.

### D2. Factory processing rewrites every inventory (Data loss)
**Evidence:** `daily-update.js:754-767`. For every player who owns a factory, essentially every player, the job deletes all `player_inventories` rows and re-inserts them from memory. It never checks the delete or insert result. Gold writes at `:770-776` are unchecked too.

**Impact:** any insert failure, such as a unique conflict (D1), a network blip or a process kill (C1), permanently erases a player's inventory. This happens on every factory run, even for players whose inventory didn't change.

**Fix:**
- Track which `(player_id, item_name)` pairs actually changed.
- Write only those pairs with `upsert(..., { onConflict: 'player_id,item_name' })`, and delete only the rows that reached 0.
- Check every `{ error }`, log it, and include it in the run result.
- Write gold as a relative change rather than an absolute value: either a small SQL function `increment_gold(player_id, delta)` or `update … where gold = <value read>` with a retry.

### D3. Transaction processing isn't idempotent (Data loss / duplication)
**Evidence:**
- `daily-update.js:441-529` applies effects in this order: gold, ship inventory (delete and re-insert), status → `COMPLETED`, ship status, return trips. No result is ever checked.
- If the status update fails, or the process dies before it, the same PENDING transactions are processed again on the next hourly run: a second buy or sell and a second return trip.
- Return-trip cargo is added to player inventory through select, then update or insert (`:487-504`). If two return trips for the same ship are in one batch, the cargo is credited twice (see D7).

**Fix:**
1. **Claim first:** `update transactions set status='EXECUTING' where status='PENDING' and scheduled_date <= today returning *`. `EXECUTING` already exists in the schema's CHECK constraint and is currently unused. Only the claimed rows get processed, so a rerun or an overlapping run can't pick them up again.
2. Check the result of every write. On failure, mark that transaction `FAILED` and run the existing ship recovery.
3. Process return trips per ship, not per transaction. Merge the ship's cargo into player inventory with an upsert, clear the ship's inventory once, and treat a second return for the same ship in the batch as a no-op.
4. **Startup recovery:** on boot, log any rows stuck in `EXECUTING` for more than an hour so an admin can resolve them. They can only be left there by a crash mid-run.

### D4. Ships stranded with no way home (Dead end)
**Evidence:**
- `buildReturnTrips` (`daily-update.js:537-586`) silently skips a transaction when the ship, player, home port or a city location is missing. The ship has already been set to `RETURNING` (`:474`, `:524`), so it stays that way forever.
- The return-trip insert (`:516`, `:527`) is unchecked.
- A ship set to `TRAVELING` whose transaction later fails to insert or update is stranded the same way.
- No code path ever looks for or recovers these ships. Players can't trade or transfer with them, because both require `READY`.

**Fix:**
- Check the return-trip insert result.
- At the end of `runTransactionProcessing`, add a **stuck-ship sweep**: any ship whose status isn't `READY` and that has no `PENDING`/`EXECUTING` transaction is set back to `READY` and logged at warn level.
- Admins can already recover a single ship manually through `PUT /api/admin/ships/:id` with `{ status: 'READY' }`. Note this in the playtest runbook.

### D5. Username collision blocks signup (Dead end)
**Evidence:**
- The signup trigger (`migrations/…008_onboarding_flow.sql:48-56`) sets the username to `raw_user_meta_data.username`, falling back to the part of the email before the @.
- The frontend never sends a username (`AuthContext.jsx` `signUp(email, password)`).
- `players.username` is `UNIQUE` (`…001_initial_schema.sql:12`).

**Impact:** the second tester whose email starts with the same name (`alex@gmail.com` and then `alex@work.com`) hits a unique violation inside the trigger. That aborts the email-confirmation update, so the link fails and the account can never get a player row.

**Fix:** a migration that replaces `handle_new_user_signup()` so it handles a username collision by adding a short suffix, e.g. `username || '-' || left(NEW.id::text, 6)`. No frontend change is needed.

### C1. Redeploys kill in-flight jobs (Crash / data loss)
**Evidence:** `lib/lifecycle.js:38-62`. On SIGTERM, the process stops scheduling, flushes logs and exits within 5 s. It doesn't wait for a running job. Railway sends SIGTERM on every deploy and restart.

**Impact:** a deploy during a run interrupts it between writes. Before D2/D3 are fixed, that can wipe inventories or double-process trades.

**Fix:** have shutdown await the D1 job-lock promise (with a timeout of about 30 s) before flushing and exiting. Operational rule for the playtest: **don't deploy within ~2 minutes of a scheduled run.** Railway's deploy overlap means old and new instances can run briefly at the same time, and D3's claim step makes that safe too.

---

## P1: Should fix before the playtest (each is small)

### D6. Inventory transfer race duplicates items
**Evidence:** `routes/inventory.js:94-181` (and both other directions). It reads the quantity, writes an absolute new quantity, then reads and writes the destination. Two concurrent requests both read the same source quantity, and both credit the destination. The Inventories drag and drop and the stack modal have no "submitting" guard (`Inventories.jsx:588` only checks the quantity).

**Fix:**
- Make the move a single Postgres function, `transfer_item(src, dst, item, qty)`, that locks the rows and does both changes in one transaction. Call it via `supabase.rpc` from the route (service role only; revoke EXECUTE from anon and authenticated).
- Also disable the drop target and modal button while a transfer is in flight.

### D7. Double-dispatch of one ship
**Evidence:** `routes/transactions.js:198` checks `status === 'READY'`, then inserts the transaction (`:363`), then sets `TRAVELING` (`:383`). Two concurrent submits both pass, so one ship gets two trades and two return trips, and the cargo is credited twice (see D3).

**Fix:** move the status change first and make it conditional: `update ships set status='TRAVELING' where id=? and status='READY'` and require exactly 1 row affected (use `.select()` to check). Then insert the transaction. If the insert fails, revert the ship to `READY`.

### D8. Onboarding isn't idempotent
**Evidence:** `routes/onboarding.js:58-154` checks `onboarding_complete`, inserts the ship, inserts the factory, then sets the flag. A failed factory insert leaves a ship behind with the flag still false, and every retry adds another ship. Concurrent submits create duplicates.

**Fix:** claim first with `update players set onboarding_complete=true where id=? and onboarding_complete=false` and require 1 row. Then create the ship and factory. On failure, reset the flag and delete anything already created.

### C2. No error boundary
**Evidence:** `frontend/src/router.jsx` defines no `errorElement`, and there's no React error boundary anywhere. Any render-time exception, such as an unexpected null in a large page, shows React Router's default "Unexpected Application Error" screen with no nav.

**Fix:** add a root `errorElement`, a small page with "Something went wrong", a Reload button and a link to `/dashboard`. Put it on the top-level routes and the `Layout` route.

### C3. Signed-in user with no player row
**Evidence:** `components/ProtectedRoute.jsx:41` redirects only when `playerExists && onboardingComplete === false`. When the player row is missing (D5, or a trigger failure), `playerExists` is false and the protected page renders against missing data.

**Fix:** when `playerExists === false`, show an "Your account is still being set up / contact the admin" screen with a Sign Out button, instead of rendering the page.

### S2. Daily handler trusts action payloads
**Evidence:** `daily-update.js:384-412` never checks `action.quantity`. A negative buy produces a negative cost, so the player gains gold. This is only reachable via S1 today, but the handler should defend itself.

**Fix:** in the action loop, reject any action whose quantity isn't a positive integer or whose type isn't buy, sell or return (mark the transaction `FAILED`).

### S3. Audit log is insertable by anyone
**Evidence:** `migrations/…001_initial_schema.sql:386-387`, a `"System can insert audit logs"` policy `WITH CHECK (true)`.

**Fix:** drop that policy in the S1 migration. The service role bypasses RLS anyway.

---

## Order of work

1. ~~**P0 code and migrations**~~: done (S1–S3, D1–D5, C1, plus the PGRST303 guard). Not yet applied or deployed; see [to-resume.md](../to-resume.md).
2. **Apply, deploy and verify P0**: confirm the PostgREST upgrade, apply migrations 015–018, set the Railway draining time, commit and deploy, then run the P0 checks below.
3. **P1 backend batch**: conditional ship dispatch (D7), onboarding claim (D8), and a `transfer_item` SQL function plus its use in the inventory route (D6, needs migration 019).
4. **P1 frontend batch**: root `errorElement` (C2), the no-player-row screen (C3), and in-flight guards on the inventory transfer UI (D6).
5. **Reset player state** (players, ships, inventories, factories, transactions), then run the full checklist below.

## Verification before opening the playtest

- [ ] **Security:** as a normal user, direct `insert`/`update`/`delete` from the browser console on `players`, `ships`, `factories`, `transactions` and `admin_audit_log` all fail. Reads on your own data still work.
- [ ] **Signup:** two test accounts with the same email local part both verify and reach onboarding.
- [ ] **Onboarding:** double-click submit produces exactly one ship and one factory.
- [ ] **Trade loop:** send a ship with buys and sells. After a transactions run it returns; after the next run it's `READY` and the cargo is in personal inventory exactly once.
- [ ] **Double submit:** two simultaneous trade POSTs for one ship give one 201 and one 400. Two simultaneous transfers of the full stack give one success.
- [ ] **Concurrency:** trigger the admin "run all" while a cron job runs. The second waits (the log shows `queued behind`), and gold and inventory totals add up.
- [ ] **Shutdown:** redeploy while a manual run is in progress. The logs show shutdown waiting for the job and no transaction left in `EXECUTING`.
- [ ] **Stuck ships:** manually set a ship to `RETURNING` with no transaction. The next run resets it to `READY`.
- [ ] **Error boundary:** a thrown render error shows the friendly error page.
- [ ] **Tests:** `cd backend && npx vitest run` (109) and `cd frontend && npm test` (180) stay green.
- [ ] **Scheduled runs:** after a few hours, the Railway logs show `Cron complete` for each job, no `PGRST303` retry warnings, and no `left EXECUTING` errors.

## Playtest runbook notes

- **Stuck ship:** `PUT /api/admin/ships/:id` with `{ "status": "READY" }` from the admin panel.
- **Don't deploy** within about 2 minutes of a scheduled run. Times are server time; Railway runs in UTC.
- **Watch for** these lines in the Railway logs after each run:
  - `Transaction failed`, `Failed applying transaction effects`, `Factory processing error` and `Failed writing factory results`: a player may need a manual fix.
  - `Stuck ship reset`: a ship was freed automatically; its cargo is still aboard.
  - `left EXECUTING by an interrupted run`: a run was killed mid-way; check those players.
  - `PGRST303 … retrying`: the PostgREST clock bug is back; check the project's PostgREST version.

---

## P2: Deferred (not a playtest stability risk)

These stay in [known-issues.md](known-issues.md) for the organization and refactor phase:

- **Scale:** bulk reads are capped at Supabase's 1,000-row limit. `player_inventories` in factory processing reaches it at about 55 players holding every item. That's safe at playtest scale. Since writes are now deltas, a truncated read can no longer destroy data, but affected players would silently skip production. Add pagination before a larger launch.
- **Structure:** `daily-update.js` mixes HTTP and game logic; the duplicated validators and constants, the two sets of hooks, the large files, and the raw `fetch` calls.
- **Admin:** ship delete compares against lowercase `"completed"`/`"cancelled"` while statuses are uppercase, so any ship with transaction history can't be deleted (`routes/admin/ships.js:177`).
- **Random events:** if an inactive `(city_id, tag_id)` row exists, the batch insert hits `UNIQUE(city_id, tag_id)` and fails silently. Events just don't appear that run.
- **Stack modal UX:** it doesn't check free space up front; the backend rejects with a clear error.
- **Hygiene:** `supabase/.temp/` is tracked in git (project ref and org id only, no secrets), and the CLI rewrites it on every run, so it shows up as modified; Deno settings left in `.vscode`; trigger functions have no `search_path` (Supabase linter warning, low risk); the local `config.toml` has email confirmations off.
- **Assets:** the 30 MB map PNG slows the first Market load, especially on mobile. It's worth compressing early, but it doesn't destabilize anything.
- **Dates:** mixed local and UTC date handling is consistent on Railway, which runs in UTC. It only matters if the server timezone changes.

## Out of scope (forward plan)

These are gameplay or feature decisions, not stability fixes:
- **Playtest travel override:** travel days forced to 0 (`transactions.js:330-333`, `buildReturnTrips` in `daily-update.js`).
- **Cron cadence vs. design:** hourly and 6-hourly runs instead of one daily run. Note that the market runs every 6 h, so random events, which have a 25% chance per city per run and last 3–7 days, happen about 4× as often as the original daily design intended.
- **Economy:** starting balance, factory input randomization, and whether a player can go broke with no income.
- **Transaction rules:** caps on actions per transaction, and validating sell items against the target city's price sheet at submission time. Today an unsellable item fails the whole trip on arrival, although the ship still returns.
