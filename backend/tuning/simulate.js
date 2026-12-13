const fs = require('node:fs')
const path = require('node:path')
const { travelDays } = require('../game/travel')
const { createTestDatabase } = require('../test-utils/testDatabase')
const pricing = require('../game/pricing')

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

/** Who plays, and for how long. 180 game days is 30 real days at 4 hours each. */
const SCENARIO = { players: 25, ships: 1, cargo: 15, days: 180, seed: 1 }

/**
 * @param {object} world - From loadWorld()
 * @param {object} [options] - Anything in SCENARIO, and changes to the game's settings and rules:
 * @param {number} [options.eventChance]
 * @param {number} [options.normalStock]
 * @param {object} [options.rules] - Changes to RULES in game/pricing.js
 */
function runSimulation(world, options = {}) {
  const { cities, items, settings } = world
  const { players, ships, cargo, days, seed } = { ...SCENARIO, ...options }
  const { eventChance = settings.random_tag_chance, normalStock = settings.normal_stock } = options
  const rules = { ...pricing.RULES, ...options.rules }
  const random = createRandom(seed)
  const pick = (list) => list[Math.floor(random() * list.length)]
  const market = createMarket(world, { normalStock, rules }, createRandom(seed + 1000))

  const home = cities.find((c) => c.name === HOME).location
  const sells = (c, i) => !items[i].onlySoldIn || items[i].onlySoldIn === cities[c].name
  const sail = cities.map((c) => travelDays(home, c.location, 1))
  const { starting_gold, first_factory } = settings.starting_player_state
  const starterGoods = first_factory.possible_outputs.map((n) => items.findIndex((i) => i.name === n))
  const fleet = Array.from({ length: players }, () => ({
    gold: starting_gold, held: items.map(() => 0), makes: pick(starterGoods),
    ships: Array.from({ length: ships }, () => ({ status: 'docked', hold: items.map(() => 0) })),
  }))

  let events = cities.map(() => [])
  const history = { prices: [], routes: [], events: 0, worth: [] }

  for (let day = 1; day <= days; day++) {
    // The same order as a real game day: market, trades, factories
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
    for (const player of fleet) player.held[player.makes] += first_factory.output_quantity

    const prices = cities.map((_, c) => items.map((_, i) => market.price(c, i)))
    const quotes = cities.map((_, c) => items.map((_, i) => ({ buy: market.quote(c, i, 'buy', cargo), sell: market.quote(c, i, 'sell', cargo) })))
    const averages = items.map((_, i) => prices.reduce((sum, row) => sum + row[i], 0) / cities.length)
    for (const player of fleet) {
      for (const ship of player.ships) if (ship.status === 'docked') send(player, ship, day, quotes, averages)
    }

    history.prices.push(prices)
    history.routes.push(bestRoute(quotes))
    history.worth.push(median(fleet.map((p) => p.gold + items.reduce((sum, item, i) => sum + item.basePrice * (p.held[i] + p.ships.reduce((n, s) => n + s.hold[i], 0)), 0))))
  }
  return report(world, history, days)

  function arrive(player, ship, day) {
    if (ship.status === 'home') {
      ship.hold.forEach((n, i) => { player.held[i] += n })
      ship.hold.fill(0)
      ship.status = 'docked'
      return
    }
    ship.hold.forEach((n, i) => {
      if (n === 0) return
      player.gold += market.trade(ship.city, i, 'sell', n).total
      ship.hold[i] = 0
    })
    if (ship.buys !== null) {
      const { filled, total } = market.trade(ship.city, ship.buys, 'buy', cargo, player.gold)
      player.gold -= total
      ship.hold[ship.buys] = filled
    }
    Object.assign(ship, { status: 'home', arrives: day + sail[ship.city] })
  }

  /**
   * Players look for the best pair of trips: sell what they hold, buy something there,
   * and sell that somewhere else. They judge it only roughly, so they don't all agree.
   */
  function send(player, ship, day, quotes, averages) {
    let best = null
    for (let c = 0; c < cities.length; c++) {
      const load = loadFor(player, quotes[c])
      const gold = player.gold + load.reduce((sum, [i, n]) => sum + n * quotes[c][i].sell, 0)
      const gain = load.reduce((sum, [i, n]) => sum + n * (quotes[c][i].sell - averages[i]), 0)
      consider({ city: c, load, buys: null, score: gain / (2 * sail[c]) })
      for (let i = 0; i < items.length; i++) {
        const quantity = Math.min(cargo, Math.floor(gold / quotes[c][i].buy))
        if (quantity < 1 || !sells(c, i)) continue
        for (let next = 0; next < cities.length; next++) {
          const profit = quantity * (quotes[next][i].sell - quotes[c][i].buy)
          if (profit > 0) consider({ city: c, load, buys: i, score: (gain + profit) / (2 * (sail[c] + sail[next])) })
        }
      }
    }
    if (best.load.length === 0 && best.buys === null) return // nothing worth doing today
    for (const [i, n] of best.load) {
      player.held[i] -= n
      ship.hold[i] = n
    }
    Object.assign(ship, { status: 'out', city: best.city, buys: best.buys, sent: day + random(), arrives: day + sail[best.city] })

    function consider(plan) {
      if (plan.score > 0) plan.score *= 0.7 + random() * 0.6
      if (!best || plan.score > best.score) best = plan
    }
  }

  /** Fill the hold with whatever sells for the most. */
  function loadFor(player, quotes) {
    let space = cargo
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

function report({ cities, items }, history, days) {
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
  return {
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
    worthAfterWeek: worthOn(42),
    worthAtEnd: worthOn(days),
    incomeAtEnd: (worthOn(days) - worthOn(Math.floor(days / 2))) / (days - Math.floor(days / 2)),
  }
}

module.exports = { SCENARIO, loadWorld, runSimulation }
