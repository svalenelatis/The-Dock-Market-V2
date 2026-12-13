/**
 * How supply and demand set prices. Pure: no database and no randomness. Used by the
 * game and by the simulator in tuning/. See docs/game-design.md (Prices).
 *
 * A city's stock of an item is kept as a level, where 1 is its normal stock. Prices
 * depend only on the level, so a city's size changes how hard it is to move its
 * prices and not where they settle.
 */

const RULES = {
  recovery: 0.2, // share of normal stock that a city makes, and uses, each day
  pricePower: 0.9, // how strongly the price follows scarcity
}
const NORMAL_STOCK = 600 // of each item in a city of size 1. Admins can change it.

// Keep stock stable however many tags add up
const MIN_RATE = 0.1
const MAX_RATE = 5
const MIN_LEVEL = 0.01

const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places

/**
 * A city's supply or demand for an item. 1 is normal, and the effects of tags add up.
 * @param {'supply'|'demand'} side
 * @param {{ name: string, tags: string[] }} item
 * @param {Array<{ supply?: object, demand?: object }>} effects - Each side is { goods: { item: change }, tags: { category: change } }
 */
function rateFor(side, item, effects) {
  let rate = 1
  for (const effect of effects) {
    const { goods = {}, tags = {} } = effect[side] || {}
    rate += goods[item.name] || 0
    for (const category of item.tags || []) rate += tags[category] || 0
  }
  return Math.min(Math.max(rate, MIN_RATE), MAX_RATE)
}

/** The level that stock settles at if nothing changes. */
const settledLevel = ({ supply, demand }) => supply / demand

/**
 * Stock after one day of making and using. A city uses less as stock runs low, so it
 * settles instead of running out.
 * @param {object} p
 * @param {number} p.level
 * @param {number} p.supply - From rateFor()
 * @param {number} p.demand
 * @param {number} p.luck - Random change in what is made, as a fraction: 0.1 for +10%
 */
function nextLevel({ level, supply, demand, luck }, rules = RULES) {
  return Math.max(level + rules.recovery * (supply * (1 + luck) - demand * level), MIN_LEVEL)
}

/** The base price at normal stock, higher when there is less and lower when there is more. */
function priceAt({ basePrice, level }, rules = RULES) {
  return Math.max(round(basePrice * Math.max(level, MIN_LEVEL) ** -rules.pricePower, 2), 0.01)
}

/** The level at which an item has this price. The opposite of priceAt(). */
const levelFor = ({ basePrice, price }, rules = RULES) => (basePrice / price) ** (1 / rules.pricePower)

/** The most an item can cost, when a city has almost none. */
const highestPrice = (basePrice, rules = RULES) => priceAt({ basePrice, level: MIN_LEVEL }, rules)

/**
 * Buy from a city or sell to it. The price moves with every unit, so buying and then
 * selling the same amount gains nothing. With one price for the whole order, players
 * could push a price up and then sell into it.
 * @param {'buy'|'sell'} type
 * @param {number} quantity
 * @param {{ basePrice: number, level: number, normal: number }} market - normal is the city's normal stock, in units
 * @param {number} [gold] - Buying stops when it runs out, or when the city has almost none left
 * @returns {{ filled: number, total: number, level: number }}
 */
function fillOrder(type, quantity, { basePrice, level, normal }, gold = Infinity, rules = RULES) {
  const step = (type === 'buy' ? -1 : 1) / normal
  const budget = Math.round(gold * 100)
  let cents = 0
  let filled = 0
  while (filled < quantity) {
    if (type === 'buy' && level + step < MIN_LEVEL) break
    const unit = Math.round(priceAt({ basePrice, level: level + step / 2 }, rules) * 100)
    if (type === 'buy' && cents + unit > budget) break
    cents += unit
    level += step
    filled++
  }
  return { filled, total: cents / 100, level }
}

module.exports = { RULES, NORMAL_STOCK, rateFor, settledLevel, nextLevel, priceAt, levelFor, highestPrice, fillOrder }
