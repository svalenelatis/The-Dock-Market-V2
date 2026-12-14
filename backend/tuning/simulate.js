const fs = require('node:fs')
const path = require('node:path')
const { travelDays } = require('../game/travel')
const { createTestDatabase } = require('../test-utils/testDatabase')
const pricing = require('../game/pricing')
const { rollOffers, stockedDay } = require('../game/offers')

/**
 * Plays the market with simulated players, to tune it. It uses the game's own pricing
 * rules and an in-memory database filled from seed.sql. It never connects to a real one.
 */

const SEED = path.join(__dirname, '../../supabase/seed.sql')
const HOME = 'Katu' // where every new player starts

/** The cities, items, events and settings of a new game. */
async function loadWorld() {
  const { db } = await createTestDatabase()
  try {
    await db.exec(fs.readFileSync(SEED, 'utf8'))
    const rows = async (sql) => (await db.query(sql)).rows
    const items = await rows(`
      SELECT i.name, i.base_price::float AS "basePrice", i.tags, c.name AS "onlySoldIn"
        FROM items i LEFT JOIN cities c ON c.id = i.only_sold_in WHERE i.active ORDER BY i.name`)
    const cities = await rows(`
      SELECT c.name, c.size::float AS size, c.volatility::float AS volatility, c.location, array_agg(t.effects) AS effects
        FROM cities c JOIN city_tag_assignments a ON a.city_id = c.id JOIN city_tags t ON t.id = a.tag_id
       GROUP BY c.id ORDER BY c.name`)
    const events = await rows('SELECT name, effects FROM city_tags WHERE can_be_event ORDER BY name')
    const settings = Object.fromEntries((await rows('SELECT key, value FROM configurations')).map((s) => [s.key, s.value]))
    return { cities, items, events, settings }
  } finally {
    await db.close()
  }
}

/** Random numbers from 0 to 1 that are the same for the same seed. */
function createRandom(seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Stock and prices for every city and item, by their position in the lists. */
function createMarket({ cities, items }, { normalStock, rules }, random) {
  const rates = (item, effects) => ({ supply: pricing.rateFor('supply', item, effects), demand: pricing.rateFor('demand', item, effects) })
  const book = cities.map((city) => items.map((item) => {
    return { basePrice: item.basePrice, normal: city.size * normalStock, level: pricing.settledLevel(rates(item, city.effects)) }
  }))
  return {
    price: (c, i) => pricing.priceAt(book[c][i], rules),
    /** Roughly the average price of an order. */
    quote: (c, i, type, quantity) => {
      const { basePrice, normal, level } = book[c][i]
      return pricing.priceAt({ basePrice, level: level + (type === 'buy' ? -quantity : quantity) / 2 / normal }, rules)
    },
    trade(c, i, type, quantity, gold) {
      const { filled, total, level } = pricing.fillOrder(type, quantity, book[c][i], gold, rules)
      book[c][i].level = level
      return { filled, total }
    },
    nextDay(events) {
      cities.forEach((city, c) => items.forEach((item, i) => {
        const effects = [...city.effects, ...events[c].map((e) => e.effects)]
        const luck = city.volatility * (random() * 2 - 1)
        book[c][i].level = pricing.nextLevel({ ...book[c][i], ...rates(item, effects), luck }, rules)
      }))
    },
  }
}

/** Who plays, and for how long. 180 game days is 30 real days at 4 hours each; a season of 3 months is 540. */
const SCENARIO = { players: 25, ships: 1, cargo: 15, days: 180, seed: 1, exchange: true }

/**
 * How simulated players judge the Exchange. Assumptions, not game rules:
 * - A ship earns what the player's ships have earned so far, per cargo space and day,
 *   starting from PRIOR_RATE. Faster ships earn more for their shorter trips.
 * - Converters get their inputs at the cheapest port each day, as if a ship fetched them for free,
 *   when the goods they make are worth more than the inputs cost there.
 * - Shops are only bought by players who make what they take. Their goods would otherwise
 *   take cargo space, so they count at SHOP_GOODS_VALUE of their price.
 * - Players keep RESERVE gold per cargo space to trade with, and buy what pays for
 *   itself soonest, if it does within MAX_PAYBACK days or a third of what is left of the season.
 */
const BUYERS = { PRIOR_RATE: 4, RESERVE: 5, MAX_PAYBACK: 60, SHOP_GOODS_VALUE: 0.75 }

/**
 * @param {object} world - From loadWorld()
 * @param {object} [options] - Anything in SCENARIO, and changes to the game's settings and rules:
 * @param {number} [options.eventChance]
 * @param {number} [options.normalStock]
 * @param {object} [options.rules] - Changes to RULES in game/pricing.js
 * @param {object} [options.exchangeSetting] - Changes to the exchange setting
 */
function runSimulation(world, options = {}) {
  const { cities, items, settings } = world
  const { players, ships, cargo, days, seed, exchange: buys } = { ...SCENARIO, ...options }
  const { eventChance = settings.random_tag_chance, normalStock = settings.normal_stock } = options
  const rules = { ...pricing.RULES, ...options.rules }
  const exchange = { ...settings.exchange, ...options.exchangeSetting }
  const random = createRandom(seed)
  const pick = (list) => list[Math.floor(random() * list.length)]
  const market = createMarket(world, { normalStock, rules }, createRandom(seed + 1000))

  const home = cities.find((c) => c.name === HOME).location
  const itemIndex = (name) => (name === 'Gold' ? -1 : items.findIndex((i) => i.name === name))
  const sells = (c, i) => !items[i].onlySoldIn || items[i].onlySoldIn === cities[c].name
  const sailing = new Map()
  const sailFor = (speed) => {
    if (!sailing.has(speed)) sailing.set(speed, cities.map((c) => travelDays(home, c.location, speed)))
    return sailing.get(speed)
  }
  const meanSail = (speed) => sailFor(speed).reduce((a, b) => a + b) / cities.length
  const newShip = (speed, space) => ({ speed, cargo: space, sail: sailFor(speed), status: 'docked', hold: items.map(() => 0) })
  const newFactory = (name, { input_requirements, output_production }) => ({
    name,
    inputs: input_requirements.map((r) => [itemIndex(r.item), r.quantity]),
    out: itemIndex(output_production.item),
    quantity: output_production.quantity,
  })

  const { starting_gold, first_factory } = settings.starting_player_state
  const fleet = Array.from({ length: players }, () => {
    const makes = pick(first_factory.possible_outputs)
    return {
      gold: starting_gold, held: items.map(() => 0),
      ships: Array.from({ length: ships }, () => newShip(1, cargo)),
      factories: [newFactory(makes, { input_requirements: [], output_production: { item: makes, quantity: first_factory.output_quantity } })],
      offers: [], stockedOn: 0, rerolled: false, rerolls: 0, spent: 0, firstBuy: null, bought: [],
      net: 0, cargoDays: 0,
    }
  })

  let events = cities.map(() => [])
  const history = { prices: [], routes: [], events: 0, worth: [] }

  for (let day = 1; day <= days; day++) {
    // The same order as a real game day: market, trades, factories, exchange
    market.nextDay(events)
    events = events.map((list) => list.filter((e) => e.endsOn > day))
    events.forEach((list) => {
      if (random() >= eventChance) return
      const event = pick(world.events)
      if (!list.some((e) => e.name === event.name)) list.push({ ...event, endsOn: day + 3 + Math.floor(random() * 5) })
    })
    history.events += events.flat().length

    const due = fleet.flatMap((p) => p.ships.filter((s) => s.status !== 'docked' && s.arrives === day).map((s) => [p, s]))
    due.sort(([, a], [, b]) => a.sent - b.sent) // first to sail trades first
    for (const [player, ship] of due) arrive(player, ship, day)

    const prices = cities.map((_, c) => items.map((_, i) => market.price(c, i)))
    const averages = items.map((_, i) => prices.reduce((sum, row) => sum + row[i], 0) / cities.length)
    for (const player of fleet) runFactories(player, averages)

    if (buys) {
      for (const player of fleet) {
        const stocked = stockedDay(day, exchange.refresh_days)
        if (player.stockedOn !== stocked) {
          Object.assign(player, { offers: rollOffers(exchange, owned(player), random), stockedOn: stocked, rerolled: false })
        }
        shop(player, day, averages)
      }
    }

    const quotes = cities.map((_, c) => items.map((_, i) => ({ buy: market.quote(c, i, 'buy', cargo), sell: market.quote(c, i, 'sell', cargo) })))
    for (const player of fleet) {
      for (const ship of player.ships) {
        player.cargoDays += ship.cargo
        if (ship.status === 'docked') send(player, ship, day, quotes, averages)
      }
    }

    history.prices.push(prices)
    history.routes.push(bestRoute(quotes))
    history.worth.push(fleet.map(worth))
  }
  return report(world, history, days, { fleet, exchange, buys, sailFor, meanSail })

  function worth(p) {
    return p.gold + items.reduce((sum, item, i) => sum + item.basePrice * (p.held[i] + p.ships.reduce((n, s) => n + s.hold[i], 0)), 0)
  }

  function owned(player) {
    return { ships: player.ships.length, factories: player.factories.length }
  }

  function reserve(player) {
    return BUYERS.RESERVE * player.ships.reduce((n, s) => n + s.cargo, 0)
  }

  /** Feed the converters, then run every factory once: goods first, shops last. */
  function runFactories(player, averages) {
    for (const f of player.factories) {
      if (f.out < 0 || f.inputs.length === 0) continue
      const where = f.inputs.map(([i]) => cheapest(i))
      const cost = f.inputs.reduce((sum, [i, n], k) => sum + Math.max(n - player.held[i], 0) * market.price(where[k], i), 0)
      if (f.quantity * averages[f.out] <= cost) continue
      for (const [k, [i, n]] of f.inputs.entries()) {
        const need = n - player.held[i]
        if (need <= 0) continue
        const { filled, total } = market.trade(where[k], i, 'buy', need, Math.max(player.gold - reserve(player), 0))
        player.gold -= total
        player.held[i] += filled
      }
    }
    const order = [...player.factories.filter((f) => f.out >= 0), ...player.factories.filter((f) => f.out < 0)]
    for (const f of order) {
      if (f.inputs.some(([i, n]) => player.held[i] < n)) continue
      for (const [i, n] of f.inputs) player.held[i] -= n
      if (f.out < 0) player.gold += f.quantity
      else player.held[f.out] += f.quantity
    }
  }

  function cheapest(i) {
    let best = -1
    for (let c = 0; c < cities.length; c++) {
      if (sells(c, i) && (best < 0 || market.price(c, i) < market.price(best, i))) best = c
    }
    return best
  }

  /** What an offer is worth to this player in a day, roughly. */
  function valuePerDay(player, offer, averages) {
    if (offer.kind === 'ship') {
      const rate = (player.net + BUYERS.PRIOR_RATE * 150) / (player.cargoDays + 150)
      return rate * offer.spec.cargo_capacity * (meanSail(1) / meanSail(offer.spec.speed))
    }
    const f = newFactory(offer.name, offer.spec)
    const inputs = f.inputs.reduce((sum, [i, n]) => sum + n * averages[i], 0)
    if (f.out >= 0) return f.quantity * averages[f.out] - inputs
    const makes = new Set(player.factories.filter((g) => g.out >= 0).map((g) => g.out))
    if (f.inputs.some(([i]) => !makes.has(i))) return 0
    return f.quantity - BUYERS.SHOP_GOODS_VALUE * inputs
  }

  /** Buy whatever pays for itself soonest, while it can; reroll once if nothing is worth it. */
  function shop(player, day, averages) {
    const limit = Math.min(BUYERS.MAX_PAYBACK, (days - day) / 3)
    const worthBuying = () => player.offers
      .filter((o) => !o.sold)
      .map((o) => ({ offer: o, payback: o.price / valuePerDay(player, o, averages) }))
      .filter((o) => o.payback > 0 && o.payback <= limit)
      .sort((a, b) => a.payback - b.payback)

    let choices = worthBuying()
    if (choices.length === 0 && !player.rerolled && player.offers.some((o) => !o.sold) && player.gold - reserve(player) >= 4 * exchange.reroll_cost) {
      const fresh = rollOffers(exchange, owned(player), random)
      player.offers = player.offers.map((o) => (o.sold ? o : fresh[o.slot]))
      player.gold -= exchange.reroll_cost
      player.spent += exchange.reroll_cost
      Object.assign(player, { rerolled: true, rerolls: player.rerolls + 1 })
      choices = worthBuying()
    }
    for (const { offer } of choices) {
      if (player.gold - reserve(player) < offer.price) continue
      player.gold -= offer.price
      player.spent += offer.price
      player.firstBuy ??= day
      player.bought.push(offer.name)
      offer.sold = true
      if (offer.kind === 'ship') player.ships.push(newShip(offer.spec.speed, offer.spec.cargo_capacity))
      else player.factories.push(newFactory(offer.name, offer.spec))
    }
  }

  function arrive(player, ship, day) {
    if (ship.status === 'home') {
      ship.hold.forEach((n, i) => { player.held[i] += n })
      ship.hold.fill(0)
      ship.status = 'docked'
      return
    }
    ship.hold.forEach((n, i) => {
      if (n === 0) return
      const { total } = market.trade(ship.city, i, 'sell', n)
      player.gold += total
      player.net += total
      ship.hold[i] = 0
    })
    if (ship.buys !== null) {
      const { filled, total } = market.trade(ship.city, ship.buys, 'buy', ship.cargo, player.gold)
      player.gold -= total
      player.net -= total
      ship.hold[ship.buys] = filled
    }
    Object.assign(ship, { status: 'home', arrives: day + ship.sail[ship.city] })
  }

  /**
   * Players look for the best pair of trips: sell what they hold, buy something there,
   * and sell that somewhere else. They judge it only roughly, so they don't all agree.
   */
  function send(player, ship, day, quotes, averages) {
    const { sail } = ship
    let best = null
    for (let c = 0; c < cities.length; c++) {
      const load = loadFor(player, ship.cargo, quotes[c])
      const gold = player.gold + load.reduce((sum, [i, n]) => sum + n * quotes[c][i].sell, 0)
      const gain = load.reduce((sum, [i, n]) => sum + n * (quotes[c][i].sell - averages[i]), 0)
      consider(c, load, null, gain / (2 * sail[c]))
      for (let i = 0; i < items.length; i++) {
        const quantity = Math.min(ship.cargo, Math.floor(gold / quotes[c][i].buy))
        if (quantity < 1 || !sells(c, i)) continue
        for (let next = 0; next < cities.length; next++) {
          const profit = quantity * (quotes[next][i].sell - quotes[c][i].buy)
          if (profit > 0) consider(c, load, i, (gain + profit) / (2 * (sail[c] + sail[next])))
        }
      }
    }
    if (best.load.length === 0 && best.buys === null) return // nothing worth doing today
    for (const [i, n] of best.load) {
      player.held[i] -= n
      ship.hold[i] = n
    }
    Object.assign(ship, { status: 'out', city: best.city, buys: best.buys, sent: day + random(), arrives: day + sail[best.city] })

    function consider(city, load, buysItem, score) {
      if (score > 0) score *= 0.7 + random() * 0.6
      if (!best || score > best.score) best = { city, load, buys: buysItem, score }
    }
  }

  /** Fill the hold with whatever sells for the most. */
  function loadFor(player, space, quotes) {
    const load = []
    const held = player.held.map((n, i) => [i, n]).filter(([, n]) => n > 0).sort(([a], [b]) => quotes[b].sell - quotes[a].sell)
    for (const [i, n] of held) {
      if (space === 0) break
      load.push([i, Math.min(n, space)])
      space -= load.at(-1)[1]
    }
    return load
  }

  /** The most profitable full load that a rich player could buy in one city and sell in another. */
  function bestRoute(quotes) {
    const sail = sailFor(1)
    let best = { profit: -Infinity }
    for (let i = 0; i < items.length; i++) {
      for (let from = 0; from < cities.length; from++) {
        if (!sells(from, i)) continue
        for (let to = 0; to < cities.length; to++) {
          const profit = (cargo * (quotes[to][i].sell - quotes[from][i].buy)) / (2 * (sail[from] + sail[to]))
          if (profit > best.profit) best = { profit, item: items[i].name, name: `${items[i].name}, ${cities[from].name} to ${cities[to].name}` }
        }
      }
    }
    return best
  }
}

const percentile = (list, p) => [...list].sort((a, b) => a - b)[Math.min(Math.floor(list.length * p), list.length - 1)]
const median = (list) => percentile(list, 0.5)

/** Each value's share of a list, most common first. */
function shares(list) {
  const counts = {}
  for (const value of list) counts[value] = (counts[value] || 0) + 1
  return Object.entries(counts).map(([name, n]) => ({ name, share: n / list.length })).sort((a, b) => b.share - a.share)
}

function report({ cities, items }, history, days, { fleet, exchange, buys, meanSail }) {
  const series = cities.flatMap((_, c) => items.map((item, i) => history.prices.map((day) => day[c][i] / item.basePrice)))
  /** How far prices range over a number of days, as a share of their average. */
  const swings = (length) => series.flatMap((s) => {
    const result = []
    for (let d = 0; d + length <= s.length; d += length) {
      const part = s.slice(d, d + length)
      result.push((Math.max(...part) - Math.min(...part)) / (part.reduce((a, b) => a + b) / length))
    }
    return result
  })
  const all = series.flat()
  const worthOn = (day) => history.worth[Math.min(day, days) - 1]
  const half = Math.floor(days / 2)
  const result = {
    dailyMove: median(series.flatMap((s) => s.slice(1).map((p, d) => Math.abs(p / s[d] - 1)))),
    swingPerRealDay: median(swings(6)),
    swingPerRealWeek: median(swings(42)),
    bigSwingPerRealWeek: percentile(swings(42), 0.95),
    priceRange: [percentile(all, 0.01), percentile(all, 0.99)],
    lowest: percentile(all, 0),
    highest: percentile(all, 1),
    eventsPerCity: history.events / days / cities.length,
    routes: shares(history.routes.map((r) => r.name)),
    routeItems: shares(history.routes.map((r) => r.item)),
    worthAfterWeek: median(worthOn(42)),
    worthAtEnd: median(worthOn(days)),
    worthSpread: [percentile(worthOn(days), 0.1), percentile(worthOn(days), 0.9)],
    incomeAtEnd: (median(worthOn(days)) - median(worthOn(half))) / (days - half),
  }
  if (!buys) return result

  // What each template is worth over the season, at its average prices and ship earnings
  const average = items.map((_, i) => history.prices.reduce((sum, day) => sum + day.reduce((n, row) => n + row[i], 0), 0) / days / cities.length)
  const priceOf = (name) => average[items.findIndex((i) => i.name === name)]
  const rate = fleet.reduce((n, p) => n + p.net, 0) / fleet.reduce((n, p) => n + p.cargoDays, 0)
  const counts = shares(fleet.flatMap((p) => p.bought))
  const timesBought = (name) => fleet.reduce((n, p) => n + p.bought.filter((b) => b === name).length, 0)
  const templates = [
    ...exchange.ships.map((t) => ({ name: t.name, price: t.price, perDay: rate * t.cargo_capacity * (meanSail(1) / meanSail(t.speed)) })),
    ...exchange.factories.map((t) => {
      const inputs = t.input_requirements.reduce((sum, r) => sum + r.quantity * priceOf(r.item), 0)
      const out = t.output_production.item === 'Gold' ? t.output_production.quantity : t.output_production.quantity * priceOf(t.output_production.item)
      return { name: t.name, price: t.price, perDay: out - inputs, shop: t.output_production.item === 'Gold', goods: inputs }
    }),
  ].map((t) => ({ ...t, payback: t.perDay > 0 ? t.price / t.perDay : Infinity, bought: timesBought(t.name) / fleet.length }))

  return {
    ...result,
    exchange: {
      ships: median(fleet.map((p) => p.ships.length)),
      buildings: median(fleet.map((p) => p.factories.length)),
      mostShips: Math.max(...fleet.map((p) => p.ships.length)),
      spent: median(fleet.map((p) => p.spent)),
      firstBuy: median(fleet.map((p) => p.firstBuy ?? Infinity)),
      rerolls: fleet.reduce((n, p) => n + p.rerolls, 0) / fleet.length,
      earnedPerCargo: rate,
      mostBought: counts,
      templates,
    },
  }
}

module.exports = { SCENARIO, BUYERS, loadWorld, runSimulation }
