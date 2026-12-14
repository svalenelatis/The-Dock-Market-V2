const { Router } = require('express')
const playerAuth = require('../middleware/player')
const { buyOffer, rerollOffers } = require('../game/exchange')
const { route } = require('../utils/http')

/** The Exchange. Players read their offers from the exchange_offers table. */
const router = Router()
router.use(playerAuth)

/**
 * POST /api/exchange/offers/:offerId/buy: buy a ship or building.
 * Body: { ship_name } for a ship.
 */
router.post('/offers/:offerId/buy', route(async (req, res) => {
  const bought = await buyOffer(req.player, { offerId: req.params.offerId, shipName: req.body.ship_name })
  req.log.info({ operation: 'buyOffer', offerId: req.params.offerId, kind: bought.kind, price: bought.price }, 'Exchange offer bought')
  res.json(bought)
}))

/** POST /api/exchange/reroll: replace the unsold offers, once per restock. */
router.post('/reroll', route(async (req, res) => {
  const offers = await rerollOffers(req.player)
  req.log.info({ operation: 'rerollExchange' }, 'Exchange rerolled')
  res.json({ offers })
}))

module.exports = router
