# Backlog

Work that isn't scheduled. Remove items when they are done.

## Features

- **Player growth:** buying ships and factories. This is the next feature.
- **Trade between islands (market 1.1):** goods flow between cities by themselves. It fits in `moveStock` in `backend/game/market.js`, after each city has made and used its goods and before the new stock is saved.
- **Crew members or emissaries** who show players stock, trends and comparisons.
- **Hints about the market** for everyone, such as price history, or the names of events in a city. Players only see today's prices.
- **Trips with more than one stop.**
- **Factory recipes from item components.** Armor and Weapons and Tools list Coal, which isn't an item yet.
- **Factory notifications.** The Factories page shows "coming soon".

## Game balance

- **Katu to Blue Harbor is too good a route.** It is one day's sail from where everyone starts, and Blue Harbor's traits (Mercantile, Lawless and Wealthy) raise the price of most expensive goods. It is the best route for Armor and Weapons, Building Materials, Tools and Clothing. Moving a trait such as Wealthy to a more distant city would spread trade out. Fine-tune routes after more playtesting.
- **Maybe: cargo sizes.** Every item takes one cargo space, so expensive items are usually the best cargo. In simulations the best is nearly always one of the five that cost 70 or more.
- Can a player go broke with no income? Check starting gold, and factories that are given inputs.

## Admin panel

- **A deleted player can't play again.** Their login still works, but nothing gives them a new player record.
- **The audit log has no screen.** It can only be read in Supabase.

## Player pages

- **Prices are shown in dollars on the map and in gold everywhere else.**
- **City labels on the map** start at the city's position instead of being centered on it, so cities on the right edge fall outside the map.
- **Cargo can't be moved by touch.** Dragging and double-clicking need a mouse. Enter works from a keyboard.

## Scale

- **`normal_stock` is set by hand.** It should grow with the total cargo space of active players.
- **Settling a trade takes several database calls, one after another.** Combine them before a large launch.
- **Reads stop at 1,000 rows**, the Supabase limit. Factories reach it at about 55 players who each hold every item. Some players would then silently miss production. Add paging before a larger launch.

## Security

- **Some game tables still grant write permissions to browser users,** such as `items`, `cities` and `admin_users`. RLS blocks the writes, so players can't change anything today. Revoking the grants would add a second layer.

## Code

- There is no ESLint setup.
- `npm test` in the backend starts watch mode, and its Vitest config is in `vite.config.js`.
- The frontend builds into one 550 KB file. Loading the admin panel separately would shrink it for players.
- React Router prints warnings about version 7 during tests.
- `ConfirmDialog` is a general component, but lives in `components/admin/`.
- Some database trigger functions set no `search_path`, which Supabase reports as a low-risk warning.
- `supabase/config.toml` was written by an older CLI. If a command rejects a setting, compare it with a newly generated config.
- The local Supabase config has email confirmation off, unlike the hosted project.

## Data

- Eastern Tribes and Domain of the Merae have the same location in `seed.sql`.
- The "Storm-Wrecked" tag is in `archive/dataObjects.json` but not in `seed.sql`.
