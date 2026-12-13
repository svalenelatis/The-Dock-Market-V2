const { Router } = require('express')
const authMiddleware = require('../middleware/auth')
const playerAuth = require('../middleware/player')
const { UserError } = require('../lib/errors')
const { createPlayer, startPlayer } = require('../game/assets')
const { route } = require('../utils/http')

const router = Router()

/**
 * POST /api/onboarding/start: make a player for a signed-in account that has
 * none, such as one an admin deleted. They then go through onboarding.
 */
router.post('/start', authMiddleware, route(async (req, res) => {
  await createPlayer(req.userId)
  req.log.info({ operation: 'createPlayer' }, 'Player created for an existing account')
  res.json({ message: 'Welcome back, Captain!' })
}))

/**
 * POST /api/onboarding/complete: give a new player their starting gold, ship and
 * factory, from the starting_player_state setting. Works once per player.
 * Body: { ship_name }
 */
router.post('/complete', playerAuth, route(async (req, res) => {
  const name = typeof req.body.ship_name === 'string' ? req.body.ship_name.trim() : ''
  if (name.length < 1 || name.length > 50) throw new UserError('Ship name must be 1 to 50 characters')

  const { gold, ship, factory } = await startPlayer(req.player.id, name)
  req.log.info({ operation: 'completeOnboarding', shipId: ship.id, factoryId: factory.id }, 'Onboarding completed')
  res.json({ message: 'Welcome aboard, Captain!', gold, ship, factory })
}))

module.exports = router
