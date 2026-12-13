# Cleanup and Rebuild Plan

Drafted December 13, 2026. **This file is temporary.** It is the only place progress is tracked, and the last step of stage 6 deletes it.

## Goal

Get Dock Market ready for a second playtest with a clean backend, one configurable game clock, and an admin panel that can run the game.

**Not in this plan:** player trades affecting prices, chained stops, players buying ships or factories, and recipes generated from item components. The plan leaves room for them, and their existing columns and settings stay.

## Stages

| Stage | Result | Depends on |
|---|---|---|
| 1. Clear the ground | Accurate docs, no dead code | None |
| 2. Shared game code | Game rules in one tested place, with duplication bugs fixed | 1 |
| 3. Game clock | Everything runs on numbered days | 2 |
| 4. Admin panel | Every control works | 2, 3 |
| 5. Player pages | Correct information that refreshes itself | 3 |
| 6. Verify and close | Checked end to end, plan deleted | All |

Each stage ends with passing tests and a working game on `main`. Before any stage with a migration, the migration is applied first and then the backend is deployed.

---

## Stage 1: Clear the ground (done)

**Docs.** Everything moves into four lasting files, and the old ones are deleted in the same commit. Decisions not built yet have their own section in `decisions.md`; each stage moves its entries up when they are built.

- [x] `docs/game-design.md`: how the game works, from the tech debt review
- [x] `docs/architecture.md`: merges `auth-architecture.md`, `daily-handler.md`, `frontend-navigation.md` and the useful parts of `admin-panel-implementation-notes.md`
- [x] `docs/decisions.md`: the decisions already made, with reasons
- [x] `docs/backlog.md`: future features, plus anything still open in `known-issues.md` and `playtest-stability-plan.md` that this plan doesn't cover
- [x] Delete those six files and `tech-debt-review.md`
- [x] Trim `CLAUDE.md` to commands, conventions and gotchas, and fix the README
- [x] Move `dataObjects.json` to `docs/archive/` and update the files that mention it

**Repo**
- [x] Run `git rm -r --cached supabase/.temp`, and remove `CLAUDE.md` from `.gitignore`
- [x] Fix the local build by using `loadEnv` in `vite.config.js`
- [x] Replace `uuid` with `crypto.randomUUID()`, and state the Node version we test on

**Dead code**
- [x] Backend: unused validators, constants and helpers, and `schemas/typedefs.js`
- [x] Frontend: `Ships.jsx`, `MapConfigForm.jsx`, four formatters, `isValidBounds`, and their tests. The duplicate hooks wait for stage 5.
- [x] Comments that cite the old Kiro spec numbers

**Keep, labelled as planned:** `items.components`, `ships.current_city_id`, `ship_speed_scalar` and `random_tag_chance`. The last two start working in stages 2 and 3.

**Done when:** tests and the local build pass, and every remaining doc matches the code. The test count will drop, because 39 tests for dead code go here and 14 more go in stage 5.

## Stage 2: Shared game code (done)

Game rules move to `backend/game/`. Routes only check the request, call a game function and send the result.

| Module | Contains | Used by |
|---|---|---|
| `market` | Prices, random events | The clock |
| `trades` | Sending ships, settling trades, returns | Player routes, the clock |
| `factories` | Production | The clock |
| `travel` | The only copy of the travel formula | Trades, travel preview |
| `assets` | Give or remove gold, items, ships and factories | Admin, onboarding, later purchases |

- [x] Write tests for the market step before moving it
- [x] Move the code without changing behavior. Existing tests must pass, with only import paths changed.
- [x] Keep the price calculation as a pure function, so player effects can be added later
- [x] Add one wrapper for route errors, one error response shape and one audit helper. An audit failure is logged, and never reports a saved change as failed.

**Fixes made during the move**
- [x] **Transfers:** one `transfer_item` database function replaces the three copies and prevents duplicated items
- [x] **Sending a ship:** claim the ship first, so a double click can't send it twice
- [x] **Onboarding:** can only complete once, and leaves nothing behind if it fails
- [x] **Trade results:** save the actual quantity and price of each action, and a reason if the trade failed
- [x] **Factory inputs:** store one list format, and convert existing rows
- [x] **Deleted tags** stop affecting prices, and **retired items** can't be bought
- [x] **Archived players** can't act and their factories pause. Ships already at sea finish their trips.
- [x] `random_tag_chance` is used instead of the fixed 25%
- [x] **Actions per trade:** add a `max_trade_actions` setting, default 10. The backend enforces it, the trade form shows it, and only whole numbers of 1 or more are accepted.
- [x] **Random events:** if a city has an inactive row for the chosen tag, the whole batch of new events fails silently. Reuse that row instead.
- [x] **Factories page:** read the list format before any rows are converted. `parseRequirements` in `Factories.jsx` can't, and the page would crash.
- [x] **Validation errors:** `apiCall` reads only `error`, but 23 responses send `errors`, so admins see "Request failed with status 400". The single error shape fixes this.

**Done early, from stage 4:** ships with past trades can be deleted, "Expire" works on permanent price overrides, and the unused `random-events` routes are gone.

**Migration (019):** `transfer_item`, transaction results and failure reason, factory input conversion, and the `max_trade_actions` setting.

**Done when:** no route contains game rules, and double-submit tests pass for transfers, trades and onboarding.

## Stage 3: Game clock (done)

### How it works

The database stores the current day number and when the next day starts. When that time comes, the backend runs one day in this order:

1. Market
2. Trades and returning ships
3. Factories

Game rules only use day numbers. Real time only decides when the next day starts, so changing the day length can't change the math.

### Scope of the change

Dates are used in two database columns and 15 code files, including tests and the unused typedefs.

| Area | Today | After |
|---|---|---|
| `transactions` | `scheduled_date` (date) | `arrives_on_day` (number) |
| `city_tag_assignments` | `expires_at` (date) | `expires_on_day` (number) |
| `configurations` | Three `cron_*` schedules | Removed |
| New `game_clock` table | None | Current day, day length, next day time, paused or not |
| New `game_day_steps` table | None | One row per step of each day: when it started and finished, and its result |
| Scheduler | `node-cron`, three jobs | One timer that checks whether the next day is due |
| Sending a ship | Adds days to today's date, forced to 0 | Current day plus travel days |
| Return trips | Same, forced to 0 | Same formula, no override |
| Random events | 3–7 calendar days | 3–7 game days |
| Admin expiry fields | Date picker | Number of game days |
| Trade form and history | Calendar dates | "Arrives day 14", with an estimated real time |

### Rules

- **Day length** defaults to 24 hours and can be changed at any time. The current day's end is recalculated from when it started.
- **Pausing** saves the time left in the day, and resuming continues from there. Players can still queue trades while paused.
- **Running a day early** starts the next day now and restarts the timer.
- **After downtime**, one overdue day runs and the timer restarts. Missed days aren't replayed, because players couldn't act during them.
- **If the server stops mid-day**, steps that hadn't started run on restart. A step that was interrupted isn't repeated, because that could pay players twice. It is flagged for an admin. Interrupted trades keep their existing recovery.
- **Ship speed scalar** applies when a ship leaves each port.

### Tasks

- [x] Migration: new tables, new columns, old columns and `cron_*` rows removed
- [x] Clock and day runner, using the existing job queue. Claiming a day happens in the database, so two servers can't run the same day.
- [x] Switch trades, returns, events and admin tag routes to day numbers
- [x] Remove the playtest override, the date helpers, `node-cron` and the schedule routes
- [x] Rename "daily update" to "game day" throughout
- [x] Update the player trade form and history, and the admin expiry fields, so nothing breaks before stages 4 and 5
- [x] Tests for pausing, changing day length, running early, downtime and an interrupted day

**This migration clears data.** Old dates have no matching day number, so it deletes existing trades and temporary city tags, and sets every ship to `READY` with its cargo aboard. The game isn't live, so this data is cleared instead of converted.

**Done early, from stage 4:** clock controls in the admin panel (pause, resume, run next day, day length, last day's results). They replace the daily handler buttons, whose routes are gone.

**Done when:** the same sequence of days gives the same results with a 1-hour day and a 24-hour day, using fixed random numbers.

## Stage 4: Admin panel (done)

Rebuilt one section at a time. Each section replaces its old version in the same commit. The shared dialog and tabs are kept. The settings editor was rebuilt too, because typing a comma in a list didn't work.

| Section | Controls |
|---|---|
| **Overview** | The clock controls from stage 3, player and ship counts, reset game |
| **Players** | Search, give or take gold and items, give, edit or remove ships and factories, ship cargo, free a stuck ship, home port, archive, delete |
| **Market** | Current and target prices by city, set a price now, add, expire or remove price overrides |
| **World** | Items, cities, tags, tag assignments and events, map bounds |
| **Settings** | Starting state, event chance, ship speed scalar, actions per trade |
| **Admins** | List, add, remove and change roles. Super admins only. |

**How some controls behave**
- **Gold and items** are added or subtracted, not overwritten, and can't go below zero.
- **Setting a price** is a one-time nudge that drifts back to its target. The screen will say so and point to overrides for lasting changes.
- **Price overrides** remain tags. One effects editor, with a choice of item or category, is shared with the Tags section and replaces typing JSON.
- **Items can't be renamed.** To change a name, retire the item and create a new one.
- **Cities are retired, not deleted**, because past trades refer to them. A player's home port can't be retired.
- **Reset game** keeps accounts, admins, cities, items, permanent tags and settings. It clears ships, factories, inventories, trades and temporary tags, returns prices to base, sends players back to onboarding, and leaves the clock paused on day 1. It requires typing a confirmation and is done in one database transaction.

**Bugs the rebuild must fix**

| Today | Cause |
|---|---|
| Create Factory always fails | The form sends `item_name`; the backend requires `item` (`GameControlTab.jsx`) |
| Create Price Override always fails | The form sends `{Grain: 3}`; the backend requires `{goods, tags}` (`PriceOverrideSection.jsx`) |
| Delete City always fails | The backend has no such route |
| City tag edits are discarded | The form sends tags to a route that ignores them, and reads `city.tags`, which the API doesn't return |
| Saving a player's gold blanks their ships and factories until reselected | The panel replaces the player with a partial response. Home port and archive do the same. |

**Tasks**
- [x] Database: city `active` flag, reset function, and removal of browser write policies on `map_config`
- [x] Routes that match the sections and call `backend/game/`
- [x] Build Overview, Players, Market, World, Settings and Admins, in that order
- [x] For every form, a test that passes its real output through the backend validator
- [x] Route tests for access control, gold and item changes, and reset
- [x] Document how to create the first admin on a new install

**Done when:** every control you used in the last playtest works from the panel without touching Supabase, and every admin route has a screen or is deleted.

## Stage 5: Player pages (done)

- [x] Replace both sets of data hooks with one, using a small query cache (TanStack Query)
- [x] Refresh pages when the day changes, and after the player does something
- [x] Show the current day and time left in the nav bar
- [x] Onboarding shows the ship, factory and gold the player actually receives. It always says "Grain Factory" today.
- [x] Trade history shows requested and actual amounts, failure reasons, and readable return trips. Returns show a bare "x" today.
- [x] Correct ship status colors, and block transfers while one is in progress. Inventories checks for `sailing` and `IN_TRANSIT`, which don't exist.
- [x] Check free space in the transfer window, and explain an empty destination list
- [x] Remove a ship from the trade form once it is sent, and add a guard to `/onboarding`
- [x] Move the trade form's cargo and gold calculations into a tested file
- [x] Add an error page, and a screen for accounts with no player record
- [x] Stop switching browser tabs from resetting open forms, after confirming it happens
- [x] Compress and rename the 30 MB map image
- [x] Fix the landing page's claims about features players don't have yet

**Done when:** a player can sign up, trade and see the result without reloading the page.

## Stage 6: Verify and close

- [ ] Play through in a browser with a short day length: sign up, trade, return, factory output, pause, resume and reset
- [ ] Confirm in the browser console that a normal user can't write to any game table
- [ ] Redeploy during a running day and confirm it recovers
- [ ] Confirm the Supabase PostgREST version and Railway draining time from the P0 work. Remove the retry guard if it's no longer needed.
- [ ] Check the four lasting docs against the code
- [ ] Move anything unfinished to `docs/backlog.md`, and lasting decisions to `docs/decisions.md`
- [ ] **Delete this file and every link to it**

## Keeping the docs clean

- This is the only progress doc. No resume notes, status sections or per-stage summaries elsewhere.
- Each stage updates the lasting docs in the same commit as the code.
- Completed work is recorded in Git, not in a doc.
