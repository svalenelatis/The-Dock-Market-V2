# Game Design

How Dock Market plays, as the code works today. For how it is built, see [architecture.md](architecture.md). For why, see [decisions.md](decisions.md).

## Player loop

1. A player signs up and verifies their email. A database trigger creates their player record with Katu as home port.
2. **Onboarding:** they name a ship, and receive that ship, one factory and starting gold. The factory's output is picked at random from a list.
3. They load cargo from their inventory onto a docked ship.
4. They send the ship to one city with a list of buys and sells. The ship is now `TRAVELING`.
5. On arrival, the trade settles at that city's current prices and the ship starts home (`RETURNING`).
6. At home, all cargo is unloaded into the player's inventory and the ship is `READY` again.

Every trip is home → city → home. Players can't buy ships or factories yet; only admins can create them.

## Time

**The intended rule is 1 game day = 24 real hours.** The code doesn't have a game day yet. Three separate jobs run on their own schedules, set for a short playtest:

| Job | Default schedule (server time) | What it does |
|---|---|---|
| Transactions | Hourly, :00 | Settles trades, unloads returning ships |
| Market | Every 6 hours, :20 | Moves prices, removes expired events, adds new ones |
| Factories | Every 6 hours, :40 | Runs every active factory once |

### Travel

- `travel days = distance ÷ ship speed`, rounded up, with a minimum of 1. Distance is a straight line between map coordinates.
- **Playtest override:** trades and return trips currently take 0 days, so a round trip takes two transactions runs to any city. The trade form still shows the real number of days.

## Trading

- A trade is a list of buys and sells, carried out in order. The `max_trade_actions` setting limits how many, 10 by default.
- **When sending:** the ship must be docked, must hold what it sells, and must have room for what it buys. Gold isn't checked or reserved.
- **On arrival:** prices are the city's current prices, not the ones seen when sending.
- **Partial purchases:** if gold is short, the ship buys as many as it can afford. The trade still counts as completed.
- The trade records what was bought and sold, and at what price. Players can't see that yet.
- **Retired items** can be sold but not bought. If one is retired while a ship is on its way to buy it, the ship buys none.
- If an action is invalid on arrival, such as an item with no price there, the whole trade fails with no effect and the ship sails home.
- Player trades don't move prices, and cities have unlimited stock.

## Prices

Each city has a price for each item. On every market run, each price moves toward a target:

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
| Random event | On each market run, each city has a chance of one, set by `random_tag_chance` (25% by default). It lasts 3–7 days. |
| Price override | Created by an admin for one city |

A deleted tag stops affecting prices, even in cities that still have it. Retired items keep their last price.

## Factories

- Each active factory runs once per factories run, for every player, at no cost beyond its inputs.
- If any input is missing, the factory skips that run. It never produces a partial amount.
- Inputs and outputs can be items or `Gold`.
- A player's factories run one after another, so one can use what another just produced.

## Archived players

An archived player can't trade, move cargo or finish onboarding, and their factories pause. Ships already at sea finish their trips.

## Starting state

Set by `starting_player_state` in the `configurations` table. The defaults are 100 gold, a ship with speed 1 and 15 cargo space, and a factory making 2 of Grain, Water, Textiles, Iron Ore, Stone or Wood with no inputs.

## Planned, not working yet

These exist in the database but have no effect on the game. They are kept on purpose for planned features.

| What | Planned use |
|---|---|
| `items.components` | Crafting recipes for factories |
| `ships.current_city_id` | Trips with more than one stop |
| `ship_speed_scalar` setting | Adjusting every ship's speed at once |
