/**
 * Cargo is { item name: quantity }. Nothing here changes the cargo it is given.
 */

export const total = (cargo = {}) => Object.values(cargo).reduce((sum, quantity) => sum + quantity, 0)

/** [name, quantity] pairs, sorted by name. */
export const listCargo = (cargo = {}) => Object.entries(cargo).sort(([a], [b]) => a.localeCompare(b))

/** Cargo with an amount added, or taken if negative. Items that reach zero are removed. */
export function withItem(cargo = {}, item, amount) {
  const { [item]: held = 0, ...rest } = cargo
  return held + amount > 0 ? { ...rest, [item]: held + amount } : rest
}

/** The place in a transfer that isn't a ship. */
export const PLAYER = 'player'

/**
 * Whether cargo can be moved to a place, and how much fits there.
 * @param {string} from - PLAYER or a ship ID
 * @param {string} to - PLAYER or a ship ID
 * @param {object[]} ships
 * @param {Record<string, object>} cargoByShip
 * @returns {number} Infinity for the player's inventory. 0 if nothing can be moved there.
 */
export function roomFor(from, to, ships, cargoByShip) {
  if (from === to) return 0
  const docked = (id) => id === PLAYER || ships.find((s) => s.id === id)?.status === 'READY'
  if (!docked(from) || !docked(to)) return 0
  if (to === PLAYER) return Infinity
  return Math.max(0, ships.find((s) => s.id === to).cargo_capacity - total(cargoByShip[to]))
}

/** The body of POST /api/inventory/transfer. */
export function transferRequest({ item, quantity, from, to }) {
  const move = { item_name: item, quantity }
  if (from === PLAYER) return { ...move, direction: 'to_ship', ship_id: to }
  if (to === PLAYER) return { ...move, direction: 'to_player', ship_id: from }
  return { ...move, direction: 'ship_to_ship', ship_id: from, destination_ship_id: to }
}
