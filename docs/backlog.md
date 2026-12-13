# Backlog

Work that isn't scheduled. Remove items when they are done.

## Features

- **Player growth:** buying ships and factories. This is the next feature.
- **Market simulation update:** player trades affect prices.
- **Trips with more than one stop.**
- **Factory recipes from item components.** Armor and Weapons and Tools list Coal, which isn't an item yet.
- **Factory notifications.** The Factories page shows "coming soon".

## Game balance

- Can a player go broke with no income? Check starting gold, and factories that are given inputs.
- Should a trade check that an item can be sold in a city before the ship leaves? Today it fails on arrival.

## Scale

- **Reads stop at 1,000 rows**, the Supabase limit. Factories reach it at about 55 players who each hold every item. Some players would then silently miss production. Add paging before a larger launch.
- **The job lock covers one backend process.** Running more than one needs a lock in the database.

## Code

- There is no ESLint setup.
- `npm test` in the backend starts watch mode, and its Vitest config is in `vite.config.js`.
- The frontend builds into one 570 KB file. Loading the admin panel separately would shrink it for players.
- React Router prints warnings about version 7 during tests.
- `ConfirmDialog` is a general component, but lives in `components/admin/`.
- The admin role check is repeated in `AdminRoute` and `NavBar`.
- Some database trigger functions set no `search_path`, which Supabase reports as a low-risk warning.
- `supabase/config.toml` was written by an older CLI. If a command rejects a setting, compare it with a newly generated config.
- The local Supabase config has email confirmation off, unlike the hosted project.

## Data

- The "Storm-Wrecked" tag is in `archive/dataObjects.json` but not in `seed.sql`.
