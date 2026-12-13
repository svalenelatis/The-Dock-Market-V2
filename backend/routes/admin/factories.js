const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { createFactory, requireFactoryItems } = require('../../game/assets')
const { validateFactory, sanitizeString } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid, firstRow } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

/** Body: { type, input_requirements: [{ item, quantity }], output_production: { item, quantity } } */
function factoryFields({ type, input_requirements, output_production }) {
  assertValid(validateFactory({ type, input_requirements, output_production }))
  return { factory_type: sanitizeString(type), input_requirements, output_production }
}

/** POST /api/admin/factories. Also needs player_id. */
router.post('/', route(async (req, res) => {
  const factory = await createFactory(req.body.player_id, factoryFields(req.body))
  await recordAudit(req, 'CREATE', 'factory', factory.id, factory)
  res.status(201).json(factory)
}))

/** PUT /api/admin/factories/:id. Can also set active. */
router.put('/:id', route(async (req, res) => {
  const fields = factoryFields(req.body)
  const { active } = req.body
  if (active !== undefined) {
    if (typeof active !== 'boolean') throw new UserError('active must be true or false')
    fields.active = active
  }
  await requireFactoryItems(fields)
  const factory = firstRow(unwrap(await supabase
    .from('factories').update(fields).eq('id', req.params.id).select(), 'Factory'), 'Factory')
  await recordAudit(req, 'UPDATE', 'factory', factory.id, fields)
  res.json(factory)
}))

/** DELETE /api/admin/factories/:id */
router.delete('/:id', route(async (req, res) => {
  const factory = firstRow(unwrap(await supabase
    .from('factories').delete().eq('id', req.params.id).select(), 'Factory'), 'Factory')
  await recordAudit(req, 'DELETE', 'factory', factory.id, factory)
  res.json({ message: 'Factory deleted successfully' })
}))

module.exports = router
