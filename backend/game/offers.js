/**
 * The rules of the Exchange: when it restocks, and what an offer is and costs.
 * No database and no randomness of its own, so the simulator can use them too.
 * Stocking and buying are in exchange.js.
 */

/** The day the stock on `day` was put out: day 1, then every refresh_days. */
function stockedDay(day, refreshDays) {
  return day - ((day - 1) % refreshDays)
}

/** A price for a player who owns `owned` of that kind: dearer for each beyond the first. */
function priceFor(price, owned, growth) {
  return Math.round(price * (1 + growth) ** Math.max(owned - 1, 0))
}

/** @template T @param {Array<T & { weight: number }>} list @returns {T} */
function pickWeighted(list, random) {
  let roll = random() * list.reduce((sum, t) => sum + t.weight, 0)
  for (const t of list) {
    roll -= t.weight
    if (roll < 0) return t
  }
  return list.at(-1)
}

/** Whether a building sells goods for gold, rather than making goods. */
function isShop(spec) {
  return spec.output_production.item === 'Gold'
}

/**
 * A whole new stock of offers. The first slot is always a ship and the second a
 * building; the rest can be either. Pure.
 * @param {object} config - The exchange setting
 * @param {{ ships: number, factories: number }} owned - What the player has now
 * @param {() => number} [random]
 * @returns {Array<{ slot: number, kind: 'ship'|'factory', name: string, spec: object, price: number }>}
 */
function rollOffers(config, owned, random = Math.random) {
  const ships = config.ships.map((t) => ({ ...t, kind: 'ship' }))
  const factories = config.factories.map((t) => ({ ...t, kind: 'factory' }))
  return Array.from({ length: config.offers }, (_, slot) => {
    const pool = slot === 0 ? ships : slot === 1 ? factories : [...ships, ...factories]
    const t = pickWeighted(pool, random)
    const spec = t.kind === 'ship'
      ? { speed: t.speed, cargo_capacity: t.cargo_capacity }
      : { input_requirements: t.input_requirements, output_production: t.output_production }
    const count = t.kind === 'ship' ? owned.ships : owned.factories
    return { slot, kind: t.kind, name: t.name, spec, price: priceFor(t.price, count, config.price_growth) }
  })
}

module.exports = { stockedDay, priceFor, pickWeighted, isShop, rollOffers }
