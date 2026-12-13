const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')
const authMiddleware = require('./auth')
const { route } = require('../utils/http')

/** Loads the signed-in player into req.player, and stops archived players. */
async function loadPlayer(req, res, next) {
  await route(async () => {
    const player = unwrap(await supabase
      .from('players')
      .select('id, gold, home_port_id, onboarding_complete, archived')
      .eq('id', req.userId)
      .single(), 'Player')
    if (player.archived) throw new UserError('This account is archived', 403)
    req.player = player
    next()
  })(req, res, next)
}

/** Use on every route where a player does something. */
module.exports = [authMiddleware, loadPlayer]
module.exports.loadPlayer = loadPlayer
