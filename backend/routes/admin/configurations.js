const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { unwrap } = require('../../lib/errors')
const { validateConfiguration, validateConfigKey } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

const COLUMNS = 'key, value, updated_at'

/** GET /api/admin/configurations */
router.get('/', route(async (req, res) => {
  res.json(unwrap(await supabase.from('configurations').select(COLUMNS), 'Configurations'))
}))

/** PUT /api/admin/configurations/:key. Body: { value } */
router.put('/:key', route(async (req, res) => {
  const { key } = req.params
  const { value } = req.body
  const previous = unwrap(await supabase.from('configurations').select('value').eq('key', key).single(), 'Configuration key')
  assertValid(validateConfiguration(key, value))
  const saved = unwrap(await supabase
    .from('configurations').update({ value }).eq('key', key).select(COLUMNS).single(), 'Configuration key')
  await recordAudit(req, 'UPDATE', 'configuration', key, { previous_value: previous.value, new_value: value })
  res.json(saved)
}))

/** POST /api/admin/configurations. Body: { key, value } */
router.post('/', route(async (req, res) => {
  const { key, value } = req.body
  assertValid(validateConfigKey(key))
  assertValid(validateConfiguration(key, value))
  const saved = unwrap(await supabase
    .from('configurations').insert({ key, value }).select(COLUMNS).single(), 'Configuration key')
  await recordAudit(req, 'CREATE', 'configuration', key, { value })
  res.status(201).json(saved)
}))

module.exports = router
