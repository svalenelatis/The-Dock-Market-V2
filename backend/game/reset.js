const supabase = require('../lib/supabase')
const { unwrap } = require('../lib/errors')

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
 * Start the game over, in one database transaction (migration 021). Accounts and
 * the world are kept. Call it through lib/jobLock.js.
 * @returns {Promise<object>} The clock, paused on day 1
 */
async function resetGame() {
  return unwrap(await supabase.rpc('reset_game').single(), 'Game')
}

module.exports = { getCounts, resetGame }
