# Game Design

How Dock Market plays, as the code works today. For how it is built, see [architecture.md](architecture.md). For why, see [decisions.md](decisions.md).

## Player loop

1. A player signs up and verifies their email. A database trigger creates their player record with Katu as home port, or another open city if Katu is retired. An account that signs in without one, such as a deleted player, gets one then.
2. **Onboarding:** they name a ship, and receive that ship, one factory and starting gold. The factory's output is picked at random from a list.
3. They load cargo from their inventory onto a docked ship.
4. They send the ship to one city with a list of buys and sells, from the Transactions page or from that city's prices on the map. The ship is now `TRAVELING`.
5. On arrival, the trade settles in that city's market and the ship starts home (`RETURNING`).
6. At home, all cargo is unloaded into the player's inventory and the ship is `READY` again.
7. **Growing:** they buy more ships and buildings at [the Exchange](#the-exchange).

Every trip is home → city → home.

## Time

Everything runs on numbered game days. **One game day is 24 real hours** by default, and admins can change the length at any time. When a new day starts, these happen in order:

1. **Market:** stock and prices move, expired events end and new ones may start.
2. **Trades:** ships that have arrived trade and head home, and returning ships unload.
3. **Factories:** every active factory runs once.
4. **Exchange:** on a restock day, every player gets a new stock. Any player still without one, such as one an earlier run missed, gets it too.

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
- **On arrival:** prices start from the city's current ones, not the ones seen when sending, and [move as the ship trades](#trades-move-prices).
- **Partial purchases:** if gold or the city's stock is short, the ship buys as many as it can. The trade still counts as completed.
- The trade history shows what was bought and sold, at what average price, and why a trade failed.
- **Retired items** can be sold but not bought. If one is retired while a ship is on its way to buy it, the ship buys none.
- **Items that only one city sells** can be sold in every city, but only bought in that one. In the default game this is Zerikanium, in Blazefin Isles. If that city is retired, nobody sells the item.
- **Retired cities** can't be traded with or used as a home port. Ships already on their way still trade there.
- If an action is invalid on arrival, such as an item with no price there, the whole trade fails with no effect and the ship sails home.

## Prices

Every city holds a stock of every item. It makes some and uses some each day, and players add to it or take from it. The price follows how scarce the item is.

```
each day:  stock = stock + 0.2 × (normal stock × supply × luck − demand × stock)
price    = base price × (normal stock ÷ stock) ^ 0.9        (minimum 0.01)
```

- **Supply and demand** are 1 in a city without tags. Each is 1 plus the effects of the city's tags, and stays between 0.1 and 5.
- **Where it settles:** at `normal stock × supply ÷ demand`. A city uses less as stock runs low, so it doesn't run out. About half of any change is gone after 3 days.
- **Luck** is random for each item and day, up to ±(city volatility). A volatility of 0.2 makes up to 20% more or less.
- **Normal stock** is the city's size × the `normal_stock` setting, 600 by default. Size decides how hard a city's prices are to move, and not where they settle.

### Trades move prices

The price changes with every unit. Buying raises it and selling lowers it, so a large order does a little worse than the listed price. Buying and then selling the same amount in one city gains nothing.

Buying this many units at once from normal stock raises the price by:

| City size | 15 | 45 | 150 |
|---|---|---|---|
| 0.5 | 5% | 16% | 87% |
| 1 | 2% | 7% | 30% |
| 2 | 1% | 4% | 13% |

Ships that arrive on the same day trade in the order they were sent, so the first gets the best price. A city keeps the last 1% of its normal stock.

**Raise `normal_stock` as the game grows.** It should grow with the total cargo space of all ships. If it doesn't, trades move prices so far that nobody profits. Once players buy ships this matters a lot: in simulations of a 540-day season at 600, 25 players who buy from the Exchange end poorer than players who never buy. About 2400 works for 25 players, and 9600 for 100.

### City tags

Tags are the only thing that changes supply and demand. A tag can affect named items (`goods`) or whole categories (`tags`), and effects from several tags add up.

| Kind | How it is assigned |
|---|---|
| City trait | Permanent, such as Katu being Industrial |
| Random event | Each day, each city has a chance of one, set by `random_tag_chance` (20% by default). It lasts 3–7 days. |
| Market event | Created by an admin for one city. The code calls it a price override. |

Traits are small, around 0.1, because they last. Events are large, around 0.5, because stock takes days to react: an event that raises demand by 0.5 raises prices by about 30% over 5 days.

A temporary tag starts affecting prices the day after it begins, and affects as many days as it lasts. Prices then take a few days to go back. A deleted tag stops affecting prices, even in cities that still have it.

**Retired items and cities** keep their last stock and price, except that selling a retired item still lowers its price there.

**An admin can set a price directly,** which changes the stock to match. It moves back toward its target from the next day. A market event changes the target itself.

**What players can see:** prices, but not city sizes or tag effects. A price shows how scarce an item is, and not how many there are.

## Factories

- Each active factory runs once a day, for every player, at no cost beyond its inputs.
- If any input is missing, the factory skips that day. It never produces a partial amount.
- Inputs and outputs can be items or `Gold`.
- A player's factories run one after another, oldest first, so one can use what another just produced. **Shops**, whose output is Gold, run after the rest, so they sell what is left once the day's goods are made.
- Every factory is at the player's home port. Factories have no city of their own.

## The Exchange

Each player has their own shop of ships and buildings, so players never compete for what is on offer. What it can sell is the `exchange` setting, which admins edit in the Settings tab. The defaults are in [exchangeDefaults.js](../backend/game/exchangeDefaults.js).

- **Restocking:** every shop restocks on day 1 and every `refresh_days` after, 6 by default. At 4-hour days that is once a real day. The old stock goes, sold or not.
- **What is on offer:** `offers` offers, 4 by default. The first is always a ship and the second a building; the rest are either. Each is picked at random by its template's `weight`.
- **Prices** are fixed when an offer is put out: the template's price, plus `price_growth` (25%) for each ship, or building, the player owns beyond their first. The 3rd ship costs 1.25² = 1.56 times its template price.
- **Buying** needs the gold now, unlike a trade. A new ship is named by the player and docked at home. A building is named after its template and runs from the next day. A bought offer stays in the shop, marked sold, until the restock.
- **Rerolling** replaces every unsold offer, for `reroll_cost` gold (75), once per stock. What the player bought stays.
- **Kinds of building:** producers make goods from nothing; converters turn goods into better goods; shops take goods and pay a fixed amount of gold, about their base price, without moving any market. A Bank pays gold from nothing.

Every default ship and building pays for itself in 9 to 17 days at the season's average prices, in simulations with a large enough market (see [Prices](#prices)). Shops are a floor and a convenience, not a profit engine: they pay about what the goods are worth, and save shipping them.

A player can't go broke through the Exchange: buying needs the gold, and the starting factory never goes away.

## Archived players

An archived player can't trade, move cargo or finish onboarding, and their factories pause. Ships already at sea finish their trips.

## Deleted players

Deleting a player removes everything they own, but not their login. If they sign in again, they get a new player and go through onboarding, like a new account.

## Resetting the game

An admin can start the game over.

- **Deleted:** every player's gold, items, ships, factories and trades, plus random events and temporary market events.
- **Kept:** accounts, admins, home ports, cities, items, permanent tags and market events, and settings.

Prices start where each city's tags make them settle, players go through onboarding again, and the clock is paused on day 1.

## Starting state

Set by `starting_player_state` in the `configurations` table. The defaults are 100 gold, a ship with speed 1 and 15 cargo space, and a factory making 2 of Grain, Water, Textiles, Iron Ore, Stone or Wood with no inputs.

## Planned, not working yet

These exist in the database but have no effect on the game. They are kept on purpose for planned features.

| What | Planned use |
|---|---|
| `items.components` | Crafting recipes for factories |
| `ships.current_city_id` | Trips with more than one stop |
