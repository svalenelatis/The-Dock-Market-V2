const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const { runExclusive } = require('../../lib/jobLock')
const scheduler = require('../../lib/scheduler')
const { UserError } = require('../../lib/errors')
const { getCounts, resetGame } = require('../../game/reset')
const { recordAudit } = require('../../utils/audit')
const { route } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

/** GET /api/admin/game: how many players, ships, factories and trades there are. */
router.get('/', route(async (req, res) => {
  res.json(await getCounts())
}))

/** POST /api/admin/game/reset: start the game over. Body: { confirm: 'RESET' } */
router.post('/reset', route(async (req, res) => {
  if (req.body.confirm !== 'RESET') throw new UserError('Type RESET to confirm')
  const before = await getCounts()
  const clock = await runExclusive('admin:reset', resetGame)
  scheduler.checkSoon()
  await recordAudit(req, 'DELETE', 'game', 'game', before)
  res.json({ clock })
}))

module.exports = router
