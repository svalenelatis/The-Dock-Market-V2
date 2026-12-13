import { total, withItem } from './cargo'

/**
 * What a planned trade would do at today's prices. This is only for the trade form:
 * the backend checks the plan again when the ship is sent, and settles it at the
 * prices on arrival (backend/game/trades.js). Prices also move during an order there.
 * That isn't included here, because it depends on city sizes, which players can't see.
 */

const toCents = (gold) => Math.round(gold * 100)

/**
 * Work through a list of buys and sells in order.
 * @param {Array<{ type: 'buy'|'sell', itemName: string, quantity: number }>} actions
 * @param {object} p
 * @param {Record<string, number>} p.cargo - What the ship holds now
 * @param {number} p.capacity
 * @param {number} p.gold
 * @param {Array<{ itemName: string, price: number, active: boolean }>} p.prices - In the target city
 * @returns {{
 *   lines: Array<{ value: number|null, problem: string|null, short: boolean }>,
 *   cargo: Record<string, number>, space: number, cost: number, revenue: number, valid: boolean, short: boolean
 * }} `problem` is why an action can't be done. `short` means there isn't enough gold
 *   for all of it, which is allowed: the ship buys what it can.
 */
export function previewTrade(actions, { cargo, capacity, gold, prices }) {
  const listings = new Map(prices.map((p) => [p.itemName, p]))
  let hold = { ...cargo }
  let purse = toCents(gold)
  let cost = 0
  let revenue = 0

  const lines = actions.map(({ type, itemName, quantity }) => {
    const listing = listings.get(itemName)
    if (!listing || (type === 'buy' && !listing.active)) return { value: null, problem: "Isn't sold there", short: false }

    const held = hold[itemName] || 0
    const space = capacity - total(hold)
    const price = toCents(listing.price)
    const value = price * quantity
    if (type === 'sell') {
      hold = withItem(hold, itemName, -quantity)
      purse += value
      revenue += value
      return { value: value / 100, problem: held < quantity ? `Only ${held} aboard by then` : null, short: false }
    }
    const short = value > purse
    hold = withItem(hold, itemName, quantity)
    purse -= short ? Math.floor(purse / price) * price : value
    cost += value
    return { value: value / 100, problem: space < quantity ? `Only room for ${Math.max(space, 0)} by then` : null, short }
  })

  return {
    lines,
    cargo: hold,
    space: capacity - total(hold),
    cost: cost / 100,
    revenue: revenue / 100,
    valid: lines.every((line) => !line.problem),
    short: lines.some((line) => line.short),
  }
}
