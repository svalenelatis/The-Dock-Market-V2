const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')
const { getSetting } = require('./settings')
const { stockExchangeFor } = require('./exchange')
const { createChildLogger } = require('../lib/logger')

const log = createChildLogger('assets')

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

/** Throw unless every name is a real item. */
async function requireItems(names) {
  const wanted = [...new Set(names)]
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

/** A factory with an unknown item would fail to save its results every time it ran. Gold is allowed. */
async function requireFactoryItems({ input_requirements, output_production }) {
  await requireItems([output_production.item, ...input_requirements.map((i) => i.item)].filter((name) => name !== 'Gold'))
}

// Admin changes. Amounts are added, or subtracted if negative, and stop at zero.

/** @returns {Promise<number>} Their gold afterwards */
async function changeGold(playerId, amount) {
  return Number(await adjustPlayerGold(playerId, amount))
}

/** @returns {Promise<number>} The quantity afterwards */
async function changeInventory(playerId, itemName, amount) {
  await requirePlayer(playerId)
  if (amount > 0) await requireItems([itemName])
  return adjustPlayerItem(playerId, itemName, amount)
}

/** The same for a ship's hold, which has limited space. */
async function changeCargo(shipId, itemName, amount) {
  const { cargo_capacity } = unwrap(await supabase.from('ships').select('cargo_capacity').eq('id', shipId).single(), 'Ship')
  if (amount > 0) {
    await requireItems([itemName])
    const cargo = unwrap(await supabase.from('ship_inventories').select('quantity').eq('ship_id', shipId), 'Cargo')
    const space = cargo_capacity - cargo.reduce((sum, row) => sum + row.quantity, 0)
    if (amount > space) throw new UserError(`Not enough cargo space: room for ${Math.max(space, 0)} more`)
  }
  return adjustShipItem(shipId, itemName, amount)
}

/** Cancel a ship's trip and dock it at home, with its cargo aboard. */
async function freeShip(shipId) {
  return unwrap(await supabase.rpc('free_ship', { p_ship_id: shipId }).single(), 'Ship')
}

/** Ships already heading home still arrive as planned. Later trips use the new home port. */
async function setHomePort(playerId, cityId) {
  await requirePlayer(playerId)
  if (!cityId) throw new UserError('city_id is required')
  const city = unwrap(await supabase.from('cities').select('name, active').eq('id', cityId).single(), 'City')
  if (!city.active) throw new UserError(`${city.name} is retired, so it can't be a home port`)
  unwrap(await supabase.from('players').update({ home_port_id: cityId }).eq('id', playerId), 'Player')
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
 * Make a player for a confirmed account that has none, such as one an admin
 * deleted. They start with nothing and go through onboarding. Does nothing if
 * the account already has a player.
 */
async function createPlayer(userId) {
  unwrap(await supabase.rpc('create_player', { p_user_id: userId }), 'Account')
}

/**
 * Give a new player their starting gold, ship and factory, and stock their
 * Exchange. Works once per player.
 * @returns {Promise<{ gold: number, ship: object, factory: object }>} What they were given
 */
async function startPlayer(playerId, shipName) {
  const start = await getSetting('starting_player_state')
  const given = unwrap(await supabase.rpc('complete_onboarding', {
    p_player_id: playerId,
    p_gold: start.starting_gold,
    p_ship: { name: shipName, ...start.first_ship },
    p_factory: pickStartingFactory(start.first_factory),
  }), 'Player')
  try {
    await stockExchangeFor(playerId)
  } catch (err) {
    // They are onboarded either way. The next day's exchange step stocks it.
    log.error({ operation: 'stockExchange', playerId, err }, `Could not stock a new player's Exchange: ${err.message}`)
  }
  return { gold: start.starting_gold, ...given }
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
  requireItems,
  requireFactoryItems,
  changeGold,
  changeInventory,
  changeCargo,
  freeShip,
  setHomePort,
  pickStartingFactory,
  createPlayer,
  startPlayer,
}
