const supabase = require('../lib/supabase')
const { unwrap } = require('../lib/errors')
const { createChildLogger } = require('../lib/logger')
const { adjustPlayerGold, adjustPlayerItem, diffQuantities } = require('./assets')

const log = createChildLogger('factories')

/**
 * Run one factory against what its owner holds. Pure.
 * "Gold" is the player's gold; everything else is an inventory item.
 * @param {{ input_requirements: Array<{ item: string, quantity: number }>, output_production: { item: string, quantity: number } }} factory
 * @param {Record<string, number>} held - item -> quantity, including Gold
 * @returns {Record<string, number>|null} What is held afterwards, or null if an input is missing
 */
function produce({ input_requirements: inputs, output_production: output }, held) {
  const after = { ...held }
  for (const { item, quantity } of inputs) {
    if ((after[item] || 0) < quantity) return null
    after[item] -= quantity
  }
  after[output.item] = (after[output.item] || 0) + output.quantity
  return after
}

/**
 * The order a player's factories run in: oldest first, except that shops, whose
 * output is Gold, run after the rest. Shops then sell what is left once the
 * day's goods are made, rather than what a converter needed.
 */
function runOrder(a, b) {
  const shop = (f) => (f.output_production?.item === 'Gold' ? 1 : 0)
  return shop(a) - shop(b) || String(a.created_at).localeCompare(String(b.created_at))
}

/**
 * Run every active factory once. A player's factories run one after another, in
 * runOrder, so one can use what another just made. Archived players' factories are paused.
 */
async function runFactoryProcessing() {
  const result = { processed: 0, skipped: 0, failed: 0, errors: [] }

  const factories = unwrap(await supabase.from('factories').select('*').eq('active', true), 'Factories').sort(runOrder)
  if (factories.length === 0) return result

  const ownerIds = [...new Set(factories.map((f) => f.player_id))]
  const [playersRes, inventoryRes] = await Promise.all([
    supabase.from('players').select('id, gold, archived').in('id', ownerIds),
    supabase.from('player_inventories').select('player_id, item_name, quantity').in('player_id', ownerIds),
  ])

  const before = {} // playerId -> item -> quantity
  for (const p of unwrap(playersRes, 'Players')) {
    if (!p.archived) before[p.id] = { Gold: Number(p.gold) }
  }
  for (const row of unwrap(inventoryRes, 'Inventories')) {
    if (before[row.player_id]) before[row.player_id][row.item_name] = row.quantity
  }

  const after = { ...before }
  for (const factory of factories) {
    const held = after[factory.player_id]
    if (!held) continue // archived

    const output = factory.output_production
    if (!output?.item || typeof output.quantity !== 'number') {
      log.warn({ factoryId: factory.id, playerId: factory.player_id, output }, 'Skipping factory with an invalid output')
      result.failed++
      continue
    }
    const made = produce(factory, held)
    if (made) {
      after[factory.player_id] = made
      result.processed++
    } else {
      result.skipped++
    }
  }

  // Save only what changed
  for (const playerId of Object.keys(before)) {
    try {
      const { Gold: gold = 0, ...items } = diffQuantities(before[playerId], after[playerId])
      for (const [item, change] of Object.entries(items)) await adjustPlayerItem(playerId, item, change)
      if (gold !== 0) await adjustPlayerGold(playerId, gold)
    } catch (err) {
      log.error({ operation: 'writeFactoryResults', playerId, err }, `Failed writing factory results: ${err.message}`)
      result.errors.push(`Player ${playerId}: ${err.message}`)
    }
  }

  log.info({ ...result, total: factories.length }, 'Factory processing complete')
  return result
}

module.exports = { produce, runOrder, runFactoryProcessing }
