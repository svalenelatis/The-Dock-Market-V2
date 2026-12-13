const { Router } = require('express')
const playerAuth = require('../middleware/player')
const { UserError } = require('../lib/errors')
const { transferItem } = require('../game/assets')
const { route } = require('../utils/http')

const router = Router()
router.use(playerAuth)

/**
 * POST /api/inventory/transfer: move items between the player's inventory and docked ships.
 * Body: { ship_id, item_name, quantity, direction, destination_ship_id? }
 * direction: 'to_ship', 'to_player', or 'ship_to_ship' (needs destination_ship_id)
 */
router.post('/transfer', route(async (req, res) => {
  const { ship_id, item_name, quantity, direction, destination_ship_id } = req.body
  if (!ship_id) throw new UserError('ship_id is required')
  if (typeof item_name !== 'string' || item_name.trim() === '') throw new UserError('item_name is required')
  if (!Number.isInteger(quantity) || quantity < 1) throw new UserError('quantity must be a whole number of at least 1')
  if (direction === 'ship_to_ship' && !destination_ship_id) throw new UserError('destination_ship_id is required')

  const ships = {
    to_ship: { toShipId: ship_id },
    to_player: { fromShipId: ship_id },
    ship_to_ship: { fromShipId: ship_id, toShipId: destination_ship_id },
  }
  if (!Object.hasOwn(ships, direction)) throw new UserError('direction must be to_ship, to_player or ship_to_ship')

  await transferItem({ playerId: req.player.id, itemName: item_name, quantity, ...ships[direction] })
  res.json({ message: 'Transfer complete', direction, item_name, quantity })
}))

module.exports = router
