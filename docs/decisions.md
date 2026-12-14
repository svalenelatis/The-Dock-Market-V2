# Decisions

Choices that look odd or are easy to undo by accident, with the reason for each. Add an entry when you make one.

## In effect

**The browser reads from Supabase and writes through the backend.** Reads stay simple and fast, and players can't change game data directly. *Cost:* every table needs correct read policies.

**Plain JavaScript, no TypeScript.** The project was moved off Next.js and TypeScript to React + Vite and Express. *Cost:* mismatches between a form and its route aren't caught unless a test covers them.

**`getClaims()` instead of `getUser()`.** Tokens are checked without a network call on each request. *Cost:* a revoked session keeps working until its token expires, about an hour.

**Events and price overrides are city tags.** One mechanism covers city traits, random events and admin changes, so the market has one rule to apply. The admin panel calls overrides market events, because they push prices over several days instead of setting them.

**Prices follow stock.** Earlier versions moved each price toward a target, first with a PID controller. The targets hardly changed, so the best route never did, and players had no effect. Now tags, events and trades all change one thing, the stock, and the price follows.

**Supply and demand are separate,** although only their ratio decides where a price settles. A mine collapse and a buying rush then read differently and recover at different speeds.

**Demand falls as stock runs low.** With fixed amounts made and used each day, stock would run out or grow forever.

**Stock is saved relative to normal.** Changing a city's size or `normal_stock` then doesn't make prices jump.

**Prices move during an order, not after it.** Otherwise a player could push a price up with one ship and sell into it with the next.

**The first ship sent gets the best price.** Trades on the same day settle in the order they were sent.

**Players can't read city sizes or tag effects.** Crew members who reveal them are planned. *Cost:* `select('*')` on `cities` and `city_tags` fails in the browser. Base prices and the code are public, so players can work out how scarce an item is, but not how many there are.

**Only Blazefin Isles sells Zerikanium, at a base price of 270.** It should be expensive, with a factory for it as an endgame reward. Sold everywhere at 270, it was the best cargo on about 90% of simulated days. At 100 it was worth less than its components, which cost 170, so a factory lost money. The Guarded Mines trait keeps it at about 270 there, because distance alone wasn't enough. *Cost:* faster ships make the voyage shorter. With the Exchange's ships, up to speed 3, it is still the best route on about 30% of simulated days, as before.

**An item is sold in every city or in one.** `items.only_sold_in` is a single city, and not a list or a switch for each price, because one rare item is all the game needs. A new city doesn't start selling the item by accident.

**Partial purchases.** Prices can change while a ship is at sea, so it buys what the player can afford on arrival. Failing the trade would waste the trip.

**An interrupted trade fails and is never retried.** Some of its effects may already be saved, and repeating it could pay a player twice.

**A failed return trip doesn't schedule another.** That could loop forever. The ship is set to `READY` with its cargo aboard.

**Items are identified by name** in inventories, recipes, trades and tag effects. Names are readable, and switching to IDs would be a large change for little gain. *Cost:* renaming an item breaks whatever refers to it.

**Trips are home → city → home.** Trips with more stops are a future feature. `ships.current_city_id` is kept for them.

**Players grow through the Exchange, a shop of their own.** Ships and buildings are offered at random and restocked for everyone at once, so it works with any number of players and nobody competes for stock. A shared auction and building from recipes were considered; they may come later as other ways to grow. *Cost:* luck decides what is offered. The guaranteed ship and building and the reroll soften it.

**An offer's price is fixed when it is put out.** The price a player sees is the price they pay, even if they buy something else first. *Cost:* a player can buy two ships from one stock at the same price. The next stock or a reroll prices in the first.

**The backend rolls offers, and database functions save them.** Rolling needs the `exchange` setting, which the backend validates; saving, buying and rerolling each need to be one transaction. The functions lock the player first, then their offers, so they can't deadlock. Reroll gets offers for every slot and keeps only those for slots still unsold, so a purchase at the same moment can't be overwritten.

**Restocking is a day step that fills in what is missing.** It runs every day, not only on restock days, and only stocks players who have no offers for the current stock. Running it twice changes nothing, and a player an interrupted run missed gets stocked the next day. Onboarding stocks a new player straight away; if that fails, they are onboarded anyway.

**Shops pay a fixed amount of gold.** They never move a market, so they don't need the market step or `saveStock`. Their rates are set at about the goods' base price, so shipping is usually better and a shop is a floor and a convenience. *Cost:* goods a player makes always fetch that much, however low the market falls. Price growth limits how many shops a player buys.

**Shops run after a player's other factories.** Otherwise a shop could sell the goods a converter was about to use.

**Wood stands in for Coal in item components.** Coal isn't an item. Wood lights fires just as well.

**The Exchange was tuned for a 540-day season.** That is 3 months at 4-hour days, with a reset at the end. Prices grow 25% per ship or building owned instead of a cap. At a large enough `normal_stock`, players end a season with about 11 ships and 10 buildings.

**The number of actions in a trade is limited by a setting.** It defaults to 10, and admins can change it.

**Retired items can be sold but not bought.** Players who hold one aren't stuck with it.

**Archived players can't act and their factories pause.** Ships already at sea finish their trips, so nothing is left half done.

**A failed audit log entry doesn't fail the action.** The change is already saved, so reporting a failure would be wrong. *Cost:* the audit log can miss an entry, which then appears only in the server logs.

**Whole player actions run inside one database function.** Moving cargo, sending a ship and onboarding each change several rows, and the Supabase client can't group writes into a transaction. *Cost:* part of those rules is in SQL.

**Factories can only use items that exist.** A factory with a misspelled item would fail to save its output on every run.

**One game clock.** Everything runs on a numbered game day, in the order market, trades, factories. Game rules use day numbers only, so changing the day length can't change the results.

**Missed days are skipped after downtime.** Players couldn't act during them. One overdue day runs and the timer restarts.

**Pausing stops the clock, not the players.** They can still send ships and move cargo.

**A step interrupted mid-day isn't repeated.** It is flagged for an admin, for the same reason as interrupted trades. *Cost:* if factories are interrupted, some players miss a day of production.

**The clock is in the database, not in the server.** Restarts and extra servers can't lose or repeat a day.

**Item names can't be changed.** To rename an item, retire it and create a new one.

**Items, cities and tags are retired, not deleted.** Past trades and other data refer to them. A city that is a player's home port can't be retired.

**Resetting the game keeps accounts** and sends everyone back through onboarding, so testers don't need to sign up again.

**Gold and items are given and taken as amounts, and stop at zero.** Typing a new total could overwrite a trade that settled in the meantime.

**Freeing a ship cancels its trip.** If the trade stayed active, it could still settle while the ship was docked.

**Nobody can change their own admin role.** One mistake can't leave the game without a super admin.

**The audit log keeps entries from removed admins.** It has no link to `admin_users`, because that link deleted an admin's history with them.

**The trade form repeats some trade rules.** It has to show cargo, cost and problems while the player types. The backend still decides. It estimates at the listed prices, because how far an order moves them depends on the city's size, which players can't see. *Cost:* two copies of the rules, kept the same by a test.

**Pages refresh when the day changes, not continuously.** Nothing else in the game changes by itself, and it keeps Supabase usage low. *Cost:* a gift from an admin appears only on the next refresh, such as when the player opens a page or comes back to the browser tab.

**The PGRST303 retry stays after the PostgREST update.** It costs nothing unless the error returns, and protects anyone who installs the game on an older project.

**Placeholder columns and settings stay.** They are listed in [game-design.md](game-design.md#planned-not-working-yet).

**`CLAUDE.md` is public.** It helps anyone who installs the game, and contains nothing private.

**`seed.sql` is the source for starting data.** The original `dataObjects.json` is kept in [archive/](archive/) for reference. The two don't match exactly. When you change the live world in the admin panel, such as moving a city, make the same change in `seed.sql`, or new databases and the simulator drift from the real game.

**Local Supabase doesn't ask new accounts to confirm their email; the hosted project does.** Local testing doesn't need a mail inbox. The signup trigger watches for an email being confirmed, so if a local account has no player after signing up, it gets one when it first opens a player page, as a deleted player does. *Cost:* the confirmation emails and the Verify Email page are only tested against the hosted project.

**Starting factories need no inputs, so nobody can go broke.** Nothing costs gold except buying, and a factory without inputs makes goods every day, so a player with no gold still has something to sell. *Cost:* if `starting_player_state` is given possible inputs, or an admin gives someone a factory that needs inputs, a player who spends everything can be stuck for good.
