const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')
const { createChildLogger } = require('../lib/logger')
const { getSetting } = require('./settings')
const { getCurrentDay } = require('./clock')
const { stockedDay, rollOffers } = require('./offers')

const log = createChildLogger('exchange')

/**
 * The Exchange: each player's own shop of ships and buildings, restocked for
 * everyone at once every `refresh_days`. What it sells is the `exchange` setting
 * (game/exchangeDefaults.js), and what an offer is, in game/offers.js. Buying,
 * rerolling and restocking are each one database function, in migration 028.
 */

/** How many ships and buildings each player owns. @returns {Promise<Map<string, { ships: number, factories: number }>>} */
async function countOwned(playerIds) {
  const [ships, factories] = await Promise.all([
    supabase.from('ships').select('player_id').in('player_id', playerIds),
    supabase.from('factories').select('player_id').in('player_id', playerIds),
  ])
  const owned = new Map(playerIds.map((id) => [id, { ships: 0, factories: 0 }]))
  for (const { player_id } of unwrap(ships, 'Ships')) owned.get(player_id).ships++
  for (const { player_id } of unwrap(factories, 'Factories')) owned.get(player_id).factories++
  return owned
}

/** Put out a player's stock for this restock, unless they have it. @returns {Promise<boolean>} Whether it was new */
async function stockPlayer(playerId, day, config, owned) {
  return unwrap(await supabase.rpc('stock_exchange', {
    p_player_id: playerId,
    p_stocked_day: day,
    p_offers: rollOffers(config, owned),
  }), 'Exchange')
}

/**
 * The day's exchange step: every active player who has finished onboarding and
 * has no offers for this restock gets them. Players who already have them are
 * left alone, so it can run every day and be tried again safely. That also
 * stocks anyone an earlier run missed.
 */
async function runExchangeRestock(day) {
  const config = await getSetting('exchange')
  const stocked = stockedDay(day, config.refresh_days)
  const result = { stockedDay: stocked, stocked: 0, failed: 0, errors: [] }

  const [players, offers] = await Promise.all([
    supabase.from('players').select('id').eq('onboarding_complete', true).eq('archived', false),
    supabase.from('exchange_offers').select('player_id').eq('stocked_day', stocked),
  ])
  const have = new Set(unwrap(offers, 'Exchange').map((o) => o.player_id))
  const missing = unwrap(players, 'Players').map((p) => p.id).filter((id) => !have.has(id))
  if (missing.length === 0) return result

  const owned = await countOwned(missing)
  for (const playerId of missing) {
    try {
      if (await stockPlayer(playerId, stocked, config, owned.get(playerId))) result.stocked++
    } catch (err) {
      log.error({ operation: 'stockExchange', playerId, err }, `Failed to stock an Exchange: ${err.message}`)
      result.failed++
      result.errors.push(`Player ${playerId}: ${err.message}`)
    }
  }
  return result
}

/** Stock one player's Exchange now, such as when they finish onboarding. */
async function stockExchangeFor(playerId) {
  const [config, day] = await Promise.all([getSetting('exchange'), getCurrentDay()])
  const owned = await countOwned([playerId])
  return stockPlayer(playerId, stockedDay(day, config.refresh_days), config, owned.get(playerId))
}

/**
 * Buy an offer. A ship needs a name; buildings are named after their template.
 * @param {{ id: string }} player
 * @param {{ offerId: string, shipName?: string }} order
 * @returns {Promise<{ kind: string, price: number, gold: number, asset: object }>}
 */
async function buyOffer(player, { offerId, shipName }) {
  if (typeof offerId !== 'string' || offerId.length === 0) throw new UserError('offerId is required')
  const name = typeof shipName === 'string' ? shipName.trim() : ''
  if (name.length > 50) throw new UserError('Ship name must be 1 to 50 characters')

  const [config, day] = await Promise.all([getSetting('exchange'), getCurrentDay()])
  return unwrap(await supabase.rpc('buy_exchange_offer', {
    p_player_id: player.id,
    p_offer_id: offerId,
    p_stocked_day: stockedDay(day, config.refresh_days),
    p_day: day,
    p_ship_name: name || null,
  }), 'Offer')
}

/**
 * Replace a player's unsold offers, for gold, once per restock. Offers they
 * bought stay, so the first slot is still a ship and the second a building.
 * @returns {Promise<object[]>} Their offers afterwards
 */
async function rerollOffers(player) {
  const [config, day] = await Promise.all([getSetting('exchange'), getCurrentDay()])
  const owned = await countOwned([player.id])
  return unwrap(await supabase.rpc('reroll_exchange', {
    p_player_id: player.id,
    p_stocked_day: stockedDay(day, config.refresh_days),
    p_cost: config.reroll_cost,
    p_offers: rollOffers(config, owned.get(player.id)),
  }), 'Exchange')
}

module.exports = {
  runExchangeRestock,
  stockExchangeFor,
  buyOffer,
  rerollOffers,
}
