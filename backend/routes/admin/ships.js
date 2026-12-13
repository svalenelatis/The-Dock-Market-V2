const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { runExclusive } = require('../../lib/jobLock')
const { UserError, unwrap } = require('../../lib/errors')
const { createShip, changeCargo, freeShip } = require('../../game/assets')
const { validateShip, validateItemChange, sanitizeString } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid, firstRow } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

/** Body: { name, speed, cargo_capacity } */
function shipFields({ name, speed, cargo_capacity }) {
  assertValid(validateShip({ name, speed, cargo_capacity }))
  return { name: sanitizeString(name), speed, cargo_capacity }
}

/** POST /api/admin/ships. Also needs player_id. */
router.post('/', route(async (req, res) => {
  const ship = await createShip(req.body.player_id, shipFields(req.body))
  await recordAudit(req, 'CREATE', 'ship', ship.id, ship)
  res.status(201).json(ship)
}))

/** PUT /api/admin/ships/:id */
router.put('/:id', route(async (req, res) => {
  const fields = shipFields(req.body)
  const ship = firstRow(unwrap(await supabase
    .from('ships').update(fields).eq('id', req.params.id).select(), 'Ship'), 'Ship')
  await recordAudit(req, 'UPDATE', 'ship', ship.id, fields)
  res.json(ship)
}))

/** POST /api/admin/ships/:id/cargo: add to the hold, or take from it with a negative amount. Body: { item_name, amount } */
router.post('/:id/cargo', route(async (req, res) => {
  assertValid(validateItemChange(req.body))
  const { item_name, amount } = req.body
  const quantity = await changeCargo(req.params.id, item_name, amount)
  await recordAudit(req, 'UPDATE', 'ship_inventory', req.params.id, { item_name, change: amount, quantity })
  res.json({ item_name, quantity })
}))

/** POST /api/admin/ships/:id/free: cancel its trip and dock it at home, with its cargo aboard. */
router.post('/:id/free', route(async (req, res) => {
  const ship = await runExclusive('admin:free-ship', () => freeShip(req.params.id))
  await recordAudit(req, 'UPDATE', 'ship', ship.id, { freed: true })
  res.json(ship)
}))

/** DELETE /api/admin/ships/:id. Its cargo and trade history go with it. */
router.delete('/:id', route(async (req, res) => {
  const { id } = req.params
  const active = unwrap(await supabase
    .from('transactions').select('id').eq('ship_id', id).in('status', ['PENDING', 'EXECUTING']), 'Trades')
  if (active.length > 0) throw new UserError('This ship is on a trip. Free it first, or wait until it is home.')

  const ship = firstRow(unwrap(await supabase.from('ships').delete().eq('id', id).select(), 'Ship'), 'Ship')
  await recordAudit(req, 'DELETE', 'ship', id, ship)
  res.json({ id })
}))

module.exports = router
