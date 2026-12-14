# Backlog

Work that isn't scheduled. Remove items when they are done.

## Features

- **More ways to grow,** beside the Exchange: blueprints that let a player build a ship or building from goods, shipyards in particular ports that sell their own ships and upgrades, and a shared auction for rare items.
- **Moving home port.** Buildings are at the home port, so moving would sell them for part of their price, paid to the player.
- **Trade between islands (market 1.1):** goods flow between cities by themselves. It fits in `moveStock` in `backend/game/market.js`, after each city has made and used its goods and before the new stock is saved.
- **Crew members or emissaries** who show players stock, trends and comparisons.
- **Hints about the market** for everyone, such as price history, or the names of events in a city. Players only see today's prices.
- **Trips with more than one stop.**
- **Factory recipes from item components.** The Exchange's buildings have their own recipes for now. Coal isn't an item; Wood stands in for it in components.
- **Notifications:** tell players what happened while they were away, such as a ship arriving, a trade settling, or a factory making goods or skipping a day for want of inputs.
- **Better onboarding, and a theme for it.** The onboarding pages are plain next to the rest of the game, and could show a new player more of how it works.

## Game balance

- **Katu to Blue Harbor is too good a route.** It is one day's sail from where everyone starts, and Blue Harbor's traits (Mercantile, Lawless and Wealthy) raise the price of most expensive goods. It is the best route for Armor and Weapons, Building Materials, Tools and Clothing. Moving a trait such as Wealthy to a more distant city would spread trade out. Fine-tune routes after more playtesting.
- **Buy orders have no price limit.** A ship buys as much as the player can afford, at any price. In simulations, rich players' ships drained cities to their last 1%, paying 63 times the base price. Let players set the most they will pay.
- **The first Exchange purchase comes late:** around day 25–30 in simulations, which is 4–5 real days at 4-hour days. Raise `starting_gold` or cheapen a common template if the playtest wants it sooner.
- **Maybe: cargo sizes.** Every item takes one cargo space, so expensive items are usually the best cargo. In simulations the best is nearly always one of the five that cost 70 or more.

## Scale

- **`normal_stock` is set by hand.** It should grow with the total cargo space of active players. The Exchange makes this pressing: fleets grow about tenfold over a season, and at 600 that hurts players. See [Prices](game-design.md#prices).
- **Settling a trade takes several database calls, one after another.** Combine them before a large launch.
- **Reads stop at 1,000 rows**, the Supabase limit. Factories reach it at about 55 players who each hold every item, or 100 players with 10 buildings each. Some players would then silently miss production. The exchange step reads every offer of the current stock, and reaches it at 250 players with 4 offers each. Add paging before a larger launch.
