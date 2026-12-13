const { Router } = require('express')
const playerAuth = require('../middleware/player')
const { previewTrip, sendShip } = require('../game/trades')
const { route } = require('../utils/http')

const router = Router()
router.use(playerAuth)

/** GET /api/transactions/travel-time?shipId&targetCityId -> { days, arrivesOnDay } */
router.get('/travel-time', route(async (req, res) => {
  const { shipId, targetCityId } = req.query
  res.json(await previewTrip(req.player, { shipId, targetCityId }))
}))

/**
 * POST /api/transactions: send a ship to trade.
 * Body: { shipId, targetCityId, actions: [{ type: 'buy'|'sell', itemName, quantity }] }
 */
router.post('/', route(async (req, res) => {
  const { shipId, targetCityId, actions } = req.body
  const trade = await sendShip(req.player, { shipId, targetCityId, actions })
  req.log.info({ operation: 'sendShip', shipId, targetCityId, ...trade }, 'Ship sent')
  res.status(201).json(trade)
}))

module.exports = router
