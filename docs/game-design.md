# Game Design

How Dock Market plays, as the code works today. For how it is built, see [architecture.md](architecture.md). For why, see [decisions.md](decisions.md).

## Player loop

1. A player signs up and verifies their email. A database trigger creates their player record with Katu as home port, or another open city if Katu is retired.
2. **Onboarding:** they name a ship, and receive that ship, one factory and starting gold. The factory's output is picked at random from a list.
3. They load cargo from their inventory onto a docked ship.
4. They send the ship to one city with a list of buys and sells. The ship is now `TRAVELING`.
5. On arrival, the trade settles at that city's current prices and the ship starts home (`RETURNING`).
6. At home, all cargo is unloaded into the player's inventory and the ship is `READY` again.

Every trip is home → city → home. Players can't buy ships or factories yet; only admins can create them.

## Time

Everything runs on numbered game days. **One game day is 24 real hours** by default, and admins can change the length at any time. When a new day starts, these happen in order:

1. **Market:** prices move, expired events end and new ones may start.
2. **Trades:** ships that have arrived trade and head home, and returning ships unload.
3. **Factories:** every active factory runs once.

- **Changing the day length** doesn't change any results, only how long a day takes. Time already spent in the current day still counts.
- **Pausing** keeps the time left in the day. Players can still send ships and move cargo.
- **Running a day early** starts the next day now and restarts the timer.
- **After downtime,** one overdue day runs and the timer restarts. Missed days are skipped.

### Travel

- `travel days = distance ÷ (ship speed × ship_speed_scalar)`, rounded up, with a minimum of 1. Distance is a straight line between map coordinates.
- A ship sent on day 5 with 2 days of travel trades when day 7 starts, and is home when day 9 starts.
- `ship_speed_scalar` is a setting that speeds up or slows down every ship, 1 by default. It applies when a ship leaves each port.

## Trading

- A trade is a list of buys and sells, carried out in order. The `max_trade_actions` setting limits how many, 10 by default.
- **When sending:** the ship must be docked, must hold what it sells, and must have room for what it buys. Gold isn't checked or reserved.
- **On arrival:** prices are the city's current prices, not the ones seen when sending.
- **Partial purchases:** if gold is short, the ship buys as many as it can afford. The trade still counts as completed.
- The trade records what was bought and sold, and at what price. Players can't see that yet.
- **Retired items** can be sold but not bought. If one is retired while a ship is on its way to buy it, the ship buys none.
- **Retired cities** can't be traded with or used as a home port. Ships already on their way still trade there.
- If an action is invalid on arrival, such as an item with no price there, the whole trade fails with no effect and the ship sails home.
- Player trades don't move prices, and cities have unlimited stock.

## Prices

Each city has a price for each item. Every day, each price moves toward a target:

```
demand = 1 + effects of the city's tags        (minimum 0.1)
target = base price × (0.2 + demand × 0.9)
error  = target − price
drift  = old drift × 0.9 + error × 0.2
price  = price + error × 0.3 + drift           (minimum 0.01)
```

Then a random change of up to ±(city volatility × 10%) is applied. Prices overshoot the target a little before settling, which is intended.

With no tag effects, an item settles at 1.1 × its base price.

### City tags

Tags are the only thing that changes demand. A tag can affect named items (`goods`) or whole categories (`tags`), and effects from several tags add up.

| Kind | How it is assigned |
|---|---|
| City trait | Permanent, such as Katu being Industrial |
| Random event | Each day, each city has a chance of one, set by `random_tag_chance` (25% by default). It lasts 3–7 days. |
| Price override | Created by an admin for one city |

A temporary tag starts affecting prices the day after it begins, and affects as many days as it lasts. A deleted tag stops affecting prices, even in cities that still have it. Retired items and cities keep their last prices.

**An admin can set a price directly.** It moves back toward its target from the next day. A price override changes the target itself.

## Factories

- Each active factory runs once a day, for every player, at no cost beyond its inputs.
- If any input is missing, the factory skips that day. It never produces a partial amount.
- Inputs and outputs can be items or `Gold`.
- A player's factories run one after another, so one can use what another just produced.

## Archived players

An archived player can't trade, move cargo or finish onboarding, and their factories pause. Ships already at sea finish their trips.

## Resetting the game

An admin can start the game over.

- **Deleted:** every player's gold, items, ships, factories and trades, plus events and temporary price overrides.
- **Kept:** accounts, admins, home ports, cities, items, permanent tags and overrides, and settings.

Prices return to base, players go through onboarding again, and the clock is paused on day 1.

## Starting state

Set by `starting_player_state` in the `configurations` table. The defaults are 100 gold, a ship with speed 1 and 15 cargo space, and a factory making 2 of Grain, Water, Textiles, Iron Ore, Stone or Wood with no inputs.

## Planned, not working yet

These exist in the database but have no effect on the game. They are kept on purpose for planned features.

| What | Planned use |
|---|---|
| `items.components` | Crafting recipes for factories |
| `ships.current_city_id` | Trips with more than one stop |
