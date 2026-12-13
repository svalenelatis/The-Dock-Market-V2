# Known Issues & Cleanup Backlog

This backlog came out of a codebase survey in Dec 2026. It lists organizational debt and small inconsistencies that are **not yet addressed**. Check it before refactoring, and remove items as they get fixed.

The playtest travel override is intentional and isn't tracked here; see `CLAUDE.md`.

> **Stability and security issues that block the playtest are tracked separately and prioritized in [playtest-stability-plan.md](playtest-stability-plan.md).** That plan also covers problems found after this list was written: RLS write access, cron collisions, and non-idempotent processing.

## Backend

### Structure
- **`routes/admin/daily-update.js` is too big.** It holds the HTTP handlers *and* all the game logic: the market algorithm, transaction settlement, return trips and factory production. `lib/scheduler.js` imports these runners from a route file, so the dependency points the wrong way. Candidate fix: move the logic to `backend/lib/game/` and keep the route as a thin wrapper.
- The `module.exports` for the runners sits in the middle of `daily-update.js` and relies on function hoisting.
- Scheduled cron runs write no audit row (see `docs/daily-handler.md`). Jobs no longer overlap, since they're serialized by `lib/jobLock.js`.

### Duplication and dead code
- `utils/validators.js` uses only `normalizeJsonb`. `validateTransactionRequest`, `validateTransactionActions` and `validateFactoryData` are never called, and `routes/transactions.js` repeats the same checks inline.
- Factory-input normalization appears three times: `utils/validators.js`, `utils/admin-validators.js` (`validateFactory`) and `utils/game-helpers.js` (`normalizeInputRequirements`, used by the daily update).
- The distance formula appears twice: `utils/calculations.js` and `buildReturnTrips` in `daily-update.js`.
- Most of `utils/constants.js` is unused (`STARTING_*`, `ACTION_TYPE`, `ADMIN_ROLE`, `AUDIT_ACTION`, etc.). Routes hard-code status strings such as `'RETURNING'` and `'COMPLETED'`, and `onboarding.js` hard-codes the starting values. `index.js` declares its own `DEFAULT_PORT` and its own 1 MB body limit.
- `utils/admin-helpers.js`: `deriveConfigInputType` is unused.
- The `uuid` dependency is never imported.
- `schemas/typedefs.js` holds only JSDoc typedefs, and nothing references it.
- In `routes/admin/inventory.js`, the player-inventory and ship-inventory CRUD branches are nearly identical.

### Consistency and correctness risks
- Routes send their own 500 responses (about 170 `res.status(500)` calls) instead of calling `next(err)`, so `middleware/errorHandler.js` and `utils/errorClassifier.js` only see errors that slip through.
- Input validation is uneven. Most admin routes use `admin-validators`. `random-events.js`, `users.js`, `stats.js` and the player routes validate inline.
- Dates are handled inconsistently. `daily-update.js` uses `localDateString()` from `utils/game-helpers.js`, but `routes/transactions.js` still builds the local `YYYY-MM-DD` string by hand in two places, and random-event `expires_at` uses UTC `toISOString()`.
- The 25% random-event chance and the market tuning constants are hard-coded in `daily-update.js` rather than stored in `configurations`.

### Tooling
- `backend/vite.config.js` is really the Vitest config, so `vitest.config.js` would be a clearer name.
- `npm test` starts watch mode; there's no `test:run` script.
- No tests cover the player and admin routes, the scheduler or the validators. Transaction and factory processing are tested (`routes/admin/daily-update.test.js`) against an in-memory fake (`test-utils/fakeSupabase.js`); the market step isn't.

## Frontend

### Duplication and dead code
- **There are two sets of data hooks.** `hooks/usePlayerData.js` and `hooks/usePublicData.js` reimplement the hooks that also exist as separate files (`usePlayer`, `useShips`, `useCities`, ...). Dashboard and Transactions use the combined files. The separate files are the ones exported from `hooks/index.js` and tested in `hooks.test.jsx`, yet only Market uses them.
- `pages/Ships.jsx` isn't routed anywhere.
- `components/admin/MapConfigForm.jsx` is imported only by its own test.
- `PlayerDetailPanel.jsx` declares `API_URL` and never uses it.
- The admin-role check is duplicated in `AdminRoute.jsx` and `NavBar.jsx`, and so is the loading spinner (in `ProtectedRoute` and `AdminRoute`).

### Inconsistent patterns
- `DailyHandlerWidget`, `PriceOverrideSection` and `ShipInventoryInline` call `fetch` directly instead of `apiCall`.
- Tokens are passed around inconsistently. The Admin page passes a `token` prop down, while `PlayerSearchTab` and `PlayerDetailPanel` call `useAuth()` themselves. `apiCall` doesn't read the session token on its own.
- Some pages, Inventories and Transactions among them, query Supabase directly next to their hooks.
- `ConfirmDialog` is generic but lives in `components/admin/`.

### Large files with components defined inline
- `components/admin/TagsManager.jsx` (about 850 lines)
- `pages/Transactions.jsx` (about 770): `TransactionTable` and `CreateTransactionModal`
- `pages/Inventories.jsx` (about 630): `DropZone`, `InventoryGrid` and `StackControlModal`
- `components/admin/CitiesManager.jsx`, `GameControlTab.jsx` (four sub-forms), `ItemsManager.jsx`, `ConfigurationTab.jsx`, `PriceOverrideSection.jsx`
- `pages/Factories.jsx`: `FactoryCard`

### Small bugs and UX gaps
- `StackControlModal` (Inventories) doesn't check the quantity against the destination's free space; the backend still rejects the transfer. When the source is personal inventory and no ships are docked, the destination list is empty with no explanation.
- `/onboarding` has no route guard.
- Playtest-blocking frontend gaps (no error boundary, the missing-player-row screen, and double-submit guards on transfers) are tracked as C2, C3 and D6 in [playtest-stability-plan.md](playtest-stability-plan.md).

### Assets and config
- `public/Lanae'tu v3.01 (2).png` is about 30 MB and committed to git. It's the market map (`components/market/MapContainer.jsx:47`). It should be compressed, and its filename contains spaces, an apostrophe and a "(2)" suffix.
- `frontend/schemas/typedefs.js` sits outside `src/` and nothing references it.
- There's no ESLint setup or lint script.
- Untested: AuthContext, AdminRoute, NavBar, most pages, and the large admin managers.

## Repo hygiene
- `supabase/.temp/` (Supabase CLI cache, including the linked project ref) is tracked in git. The CLI rewrites it on every run, so it keeps showing up as modified. It should be untracked (`git rm -r --cached supabase/.temp`) and added to `.gitignore`. Until then, don't commit changes to it.
- `supabase/config.toml` was written by an older Supabase CLI. CLI 3.x generates `config.jsonc` instead and has renamed some sections; `[inbucket]` is already renamed to `[local_smtp]`. If `supabase` commands reject another old key, rename it to match a freshly generated config.
- `.vscode/settings.json` still has Deno and edge-function settings from the earlier architecture.
- `frontend/src/router.jsx` and `components/NavBar.jsx` comments point to `.kiro/steering/navigation.md`. They should point to `docs/frontend-navigation.md`.

## Archived Kiro specs with open tasks
For reference only; `.kiro/` is an archive. Open and done task counts as of the migration:

| Spec | Done | Open |
|------|------|------|
| admin-panel | 47 | 8 |
| express-react-migration | 50 | 7 |
| naval-trading-simulator | 19 | 7 |
| interactive-map-marketboard | 29 | 5 |
| architecture-cleanup | 12 | 4 |
| backend-logging-system | 17 | 4 |

Many open items are optional property tests, or tasks the later architecture made obsolete. Check them against the current code before treating any as real work.
