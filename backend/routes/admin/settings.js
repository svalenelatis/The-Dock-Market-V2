const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const { getAllSettings, saveSetting } = require('../../game/settings')
const { requireItems, requireFactoryItems } = require('../../game/assets')
const { recordAudit } = require('../../utils/audit')
const { route } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

/** GET /api/admin/settings: { key: value } for every setting the game uses. */
router.get('/', route(async (req, res) => {
  res.json(await getAllSettings())
}))

/** PUT /api/admin/settings/:key. Body: { value } */
router.put('/:key', route(async (req, res) => {
  const { key } = req.params
  const { value } = req.body
  const { previous } = await saveSetting(key, value, async () => {
    if (key === 'starting_player_state') {
      const { possible_outputs, possible_inputs } = value.first_factory
      await requireItems([...possible_outputs, ...possible_inputs])
    }
    if (key === 'exchange') {
      for (const template of value.factories) await requireFactoryItems(template)
    }
  })
  await recordAudit(req, 'UPDATE', 'configuration', key, { previous_value: previous, new_value: value })
  res.json({ key, value })
}))

module.exports = router
