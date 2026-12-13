const { Router } = require('express')
const authMiddleware = require('../middleware/auth')
const { loadPlayer } = require('../middleware/player')
const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')
const { startPlayer } = require('../game/assets')
const { route } = require('../utils/http')

const router = Router()
router.use(authMiddleware)

/**
 * POST /api/onboarding/complete: give a new player their starting gold, ship and
 * factory, from the starting_player_state setting. Works once per player.
 * Body: { ship_name }
 */
router.post('/complete', loadPlayer, route(async (req, res) => {
  const name = typeof req.body.ship_name === 'string' ? req.body.ship_name.trim() : ''
  if (name.length < 1 || name.length > 50) throw new UserError('Ship name must be 1 to 50 characters')

  const { ship, factory } = await startPlayer(req.player.id, name)
  req.log.info({ operation: 'completeOnboarding', shipId: ship.id, factoryId: factory.id }, 'Onboarding completed')
  res.json({ message: 'Welcome aboard, Captain!', ship, factory })
}))

/** GET /api/onboarding/status: whether to show the onboarding page. */
router.get('/status', route(async (req, res) => {
  const player = unwrap(await supabase
    .from('players').select('onboarding_complete').eq('id', req.userId).maybeSingle(), 'Player')
  res.json({ onboarding_complete: player?.onboarding_complete ?? null, player_exists: Boolean(player) })
}))

module.exports = router
