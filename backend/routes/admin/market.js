const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const { runExclusive } = require('../../lib/jobLock')
const { getCityPrices, setPrice } = require('../../game/market')
const { recordAudit } = require('../../utils/audit')
const { route } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

/** GET /api/admin/market/:cityId: each item's price and stock, and the target the price is moving toward. */
router.get('/:cityId', route(async (req, res) => {
  res.json(await getCityPrices(req.params.cityId))
}))

/** PUT /api/admin/market/:cityId/:itemId: set a price now. It then drifts back to its target. Body: { price } */
router.put('/:cityId/:itemId', route(async (req, res) => {
  const { cityId, itemId } = req.params
  const { price } = req.body
  // Not while a day is moving prices, which would overwrite it
  const { previous } = await runExclusive('admin:set-price', () => setPrice(cityId, itemId, price))
  await recordAudit(req, 'UPDATE', 'price', `${cityId}/${itemId}`, { previous, price })
  res.json({ price })
}))

module.exports = router
