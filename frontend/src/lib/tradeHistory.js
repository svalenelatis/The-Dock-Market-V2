import { formatGold } from './formatters'

/**
 * Turns a row of the transactions table into words.
 *
 * Every trip is two rows: the trade, and the trip home, whose only action is
 * { type: 'return' }. Once settled, `results` lists what really happened.
 */

const STATUS = { EXECUTING: 'Arriving', COMPLETED: 'Done', FAILED: 'Failed' }
const VERBS = { buy: ['Buy', 'Bought'], sell: ['Sell', 'Sold'] }

export const isUnderway = (trade) => trade.status === 'PENDING' || trade.status === 'EXECUTING'

/**
 * @param {object} trade
 * @returns {{ isReturn: boolean, status: string, lines: string[], gold: number|null, reason: string|null }}
 *   `gold` is the change once it has traded. `reason` is why it failed.
 */
export function describeTrade(trade) {
  const actions = trade.actions?.action ?? []
  const isReturn = actions.some((a) => a.type === 'return')
  const status = STATUS[trade.status] ?? (isReturn ? 'Heading home' : 'On the way')
  const reason = trade.status === 'FAILED' ? trade.failure_reason || 'Something went wrong.' : null
  const results = trade.status === 'COMPLETED' ? trade.results : null

  if (isReturn) {
    const unloaded = results?.map((r) => `${r.filled} ${r.itemName}`)
    const line = !unloaded ? 'Return trip' : unloaded.length > 0 ? `Unloaded ${unloaded.join(', ')}` : 'Came home empty'
    return { isReturn, status, lines: [line], gold: null, reason }
  }
  if (!results) {
    return { isReturn, status, lines: actions.map((a) => `${VERBS[a.type]?.[0] ?? a.type} ${a.quantity} ${a.itemName}`), gold: null, reason }
  }
  return {
    isReturn,
    status,
    lines: results.map(({ type, itemName, requested, filled, price }) =>
      `${VERBS[type][1]} ${filled}${filled < requested ? ` of ${requested}` : ''} ${itemName} at ${formatGold(price)} each`),
    gold: results.reduce((sum, r) => sum + (r.type === 'sell' ? r.total : -r.total), 0),
    reason,
  }
}
