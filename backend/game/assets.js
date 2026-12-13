const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')
const { getSetting } = require('./settings')

/**
 * Giving and taking gold, items, ships and factories. Anything that changes
 * what a player owns goes through here: admin actions, onboarding, trades,
 * factories, and later purchases.
 */

/** Round to cents, as players.gold is stored. */
function roundGold(value) {
  return Math.round(value * 100) / 100
}

/**
 * Item changes between two inventories.
 * @param {Record<string, number>} before
 * @param {Record<string, number>} after
 * @returns {Record<string, number>} item -> change, without zeros
 */
function diffQuantities(before = {}, after = {}) {
  const changes = {}
  for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const change = (after[name] || 0) - (before[name] || 0)
    if (change !== 0) changes[name] = change
  }
  return changes
}

// Changes are sent to the database as amounts to add, never as new totals, so
// simultaneous changes add up (migration 017).

async function adjustPlayerGold(playerId, amount) {
  return unwrap(await supabase.rpc('adjust_player_gold', { p_player_id: playerId, p_delta: roundGold(amount) }), 'Gold')
}

async function adjustPlayerItem(playerId, itemName, amount) {
  return unwrap(await supabase.rpc('adjust_player_item', { p_player_id: playerId, p_item_name: itemName, p_delta: amount }), 'Inventory item')
}

async function adjustShipItem(shipId, itemName, amount) {
  return unwrap(await supabase.rpc('adjust_ship_item', { p_ship_id: shipId, p_item_name: itemName, p_delta: amount }), 'Cargo item')
}

/**
 * Move items between a player's inventory and their docked ships.
 * The database function checks ownership, space and quantity.
 * @param {{ playerId: string, itemName: string, quantity: number, fromShipId?: string, toShipId?: string }} move
 *   Leave out a ship to mean the player's inventory.
 */
async function transferItem({ playerId, itemName, quantity, fromShipId = null, toShipId = null }) {
  unwrap(await supabase.rpc('transfer_item', {
    p_player_id: playerId,
    p_item_name: itemName,
    p_quantity: quantity,
    p_from_ship: fromShipId,
    p_to_ship: toShipId,
  }), 'Item')
}

async function requirePlayer(playerId) {
  if (!playerId) throw new UserError('player_id is required')
  unwrap(await supabase.from('players').select('id').eq('id', playerId).single(), 'Player')
}

/** @param {{ name: string, speed: number, cargo_capacity: number }} ship */
async function createShip(playerId, { name, speed, cargo_capacity }) {
  await requirePlayer(playerId)
  return unwrap(await supabase
    .from('ships')
    .insert({ player_id: playerId, name, speed, cargo_capacity, status: 'READY' })
    .select()
    .single(), 'Ship')
}

/**
 * Throw unless every name is a real item. A factory with an unknown item would
 * fail to save its results every time it ran.
 */
async function requireItems(names) {
  const wanted = [...new Set(names)].filter((name) => name !== 'Gold')
  if (wanted.length === 0) return
  const found = unwrap(await supabase.from('items').select('name').in('name', wanted), 'Items').map((i) => i.name)
  const unknown = wanted.filter((name) => !found.includes(name))
  if (unknown.length > 0) throw new UserError(`No such item: ${unknown.join(', ')}`)
}

/**
 * @param {object} factory
 * @param {string} factory.factory_type
 * @param {Array<{ item: string, quantity: number }>} factory.input_requirements
 * @param {{ item: string, quantity: number }} factory.output_production
 */
async function createFactory(playerId, factory) {
  await requirePlayer(playerId)
  await requireFactoryItems(factory)
  const { factory_type, input_requirements, output_production } = factory
  return unwrap(await supabase
    .from('factories')
    .insert({ player_id: playerId, factory_type, input_requirements, output_production, active: true })
    .select()
    .single(), 'Factory')
}

async function requireFactoryItems({ input_requirements, output_production }) {
  await requireItems([output_production.item, ...input_requirements.map((i) => i.item)])
}

/** Pick a new player's factory from the starting_player_state setting. */
function pickStartingFactory({ possible_outputs, possible_inputs, output_quantity }) {
  const output = possible_outputs[Math.floor(Math.random() * possible_outputs.length)]
  const choices = possible_inputs.filter((item) => item !== output)
  const count = choices.length === 0 ? 0 : Math.min(choices.length, Math.floor(Math.random() * 2) + 1)

  const inputs = []
  while (inputs.length < count) {
    const [item] = choices.splice(Math.floor(Math.random() * choices.length), 1)
    inputs.push({ item, quantity: Math.floor(Math.random() * 3) + 1 })
  }
  return { factory_type: output, input_requirements: inputs, output_production: { item: output, quantity: output_quantity } }
}

/**
 * Give a new player their starting gold, ship and factory. Works once per player.
 * @returns {Promise<{ ship: object, factory: object }>}
 */
async function startPlayer(playerId, shipName) {
  const start = await getSetting('starting_player_state')
  return unwrap(await supabase.rpc('complete_onboarding', {
    p_player_id: playerId,
    p_gold: start.starting_gold,
    p_ship: { name: shipName, ...start.first_ship },
    p_factory: pickStartingFactory(start.first_factory),
  }), 'Player')
}

module.exports = {
  roundGold,
  diffQuantities,
  adjustPlayerGold,
  adjustPlayerItem,
  adjustShipItem,
  transferItem,
  createShip,
  createFactory,
  requireFactoryItems,
  pickStartingFactory,
  startPlayer,
}
