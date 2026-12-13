const supabase = require('../lib/supabase')
const { unwrap } = require('../lib/errors')
const { createChildLogger } = require('../lib/logger')
const { settlePrices } = require('./market')

const log = createChildLogger('reset')

/** Totals for the admin panel. */
async function getCounts() {
  const count = async (query) => {
    const result = await query
    unwrap(result, 'Counts')
    return result.count
  }
  const all = (table) => supabase.from(table).select('id', { count: 'exact', head: true })
  const [players, archivedPlayers, ships, shipsAtSea, factories, trades] = await Promise.all([
    count(all('players')),
    count(all('players').eq('archived', true)),
    count(all('ships')),
    count(all('ships').neq('status', 'READY')),
    count(all('factories')),
    count(all('transactions')),
  ])
  return { players, archivedPlayers, ships, shipsAtSea, factories, trades }
}

/**
 * Start the game over, in one database transaction (migration 022). Accounts and
 * the world are kept. Prices then start where each city's tags make them settle, or
 * at base price if that fails. Call it through lib/jobLock.js.
 * @returns {Promise<object>} The clock, paused on day 1
 */
async function resetGame() {
  const clock = unwrap(await supabase.rpc('reset_game').single(), 'Game')
  try {
    await settlePrices()
  } catch (err) {
    // The game is already reset. Prices move there by themselves over the first days.
    log.error({ err }, `Could not settle prices after the reset: ${err.message}`)
  }
  return clock
}

module.exports = { getCounts, resetGame }
