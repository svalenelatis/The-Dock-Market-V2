# Backlog

Work that isn't scheduled. Remove items when they are done.

## Features

- **Player growth:** buying ships and factories. This is the next feature.
- **Trade between islands (market 1.1):** goods flow between cities by themselves. It fits in `moveStock` in `backend/game/market.js`, after each city has made and used its goods and before the new stock is saved.
- **Crew members or emissaries** who show players stock, trends and comparisons.
- **Hints about the market** for everyone, such as price history, or the names of events in a city. Players only see today's prices.
- **Trips with more than one stop.**
- **Factory recipes from item components.** Armor and Weapons and Tools list Coal, which isn't an item yet.
- **Notifications:** tell players what happened while they were away, such as a ship arriving, a trade settling, or a factory making goods or skipping a day for want of inputs.
- **Better onboarding, and a theme for it.** The onboarding pages are plain next to the rest of the game, and could show a new player more of how it works.

## Game balance

- **Katu to Blue Harbor is too good a route.** It is one day's sail from where everyone starts, and Blue Harbor's traits (Mercantile, Lawless and Wealthy) raise the price of most expensive goods. It is the best route for Armor and Weapons, Building Materials, Tools and Clothing. Moving a trait such as Wealthy to a more distant city would spread trade out. Fine-tune routes after more playtesting.
- **Maybe: cargo sizes.** Every item takes one cargo space, so expensive items are usually the best cargo. In simulations the best is nearly always one of the five that cost 70 or more.

## Scale

- **`normal_stock` is set by hand.** It should grow with the total cargo space of active players.
- **Settling a trade takes several database calls, one after another.** Combine them before a large launch.
- **Reads stop at 1,000 rows**, the Supabase limit. Factories reach it at about 55 players who each hold every item. Some players would then silently miss production. Add paging before a larger launch.
