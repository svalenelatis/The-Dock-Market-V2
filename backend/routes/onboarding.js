const { Router } = require('express')
const playerAuth = require('../middleware/player')
const { UserError } = require('../lib/errors')
const { startPlayer } = require('../game/assets')
const { route } = require('../utils/http')

const router = Router()
router.use(playerAuth)

/**
 * POST /api/onboarding/complete: give a new player their starting gold, ship and
 * factory, from the starting_player_state setting. Works once per player.
 * Body: { ship_name }
 */
router.post('/complete', route(async (req, res) => {
  const name = typeof req.body.ship_name === 'string' ? req.body.ship_name.trim() : ''
  if (name.length < 1 || name.length > 50) throw new UserError('Ship name must be 1 to 50 characters')

  const { gold, ship, factory } = await startPlayer(req.player.id, name)
  req.log.info({ operation: 'completeOnboarding', shipId: ship.id, factoryId: factory.id }, 'Onboarding completed')
  res.json({ message: 'Welcome aboard, Captain!', gold, ship, factory })
}))

module.exports = router
