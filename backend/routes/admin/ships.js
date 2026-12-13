const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { createShip } = require('../../game/assets')
const { validateShip, sanitizeString } = require('../../utils/admin-validators')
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

/** PUT /api/admin/ships/:id. Can also set status, to free a stuck ship. */
router.put('/:id', route(async (req, res) => {
  const fields = shipFields(req.body)
  const { status } = req.body
  if (status !== undefined) {
    if (status !== 'READY' && status !== 'TRAVELING') throw new UserError('Status must be READY or TRAVELING')
    fields.status = status
  }
  const ship = firstRow(unwrap(await supabase
    .from('ships').update(fields).eq('id', req.params.id).select(), 'Ship'), 'Ship')
  await recordAudit(req, 'UPDATE', 'ship', ship.id, fields)
  res.json(ship)
}))

/** DELETE /api/admin/ships/:id. Its cargo and trade history go with it. */
router.delete('/:id', route(async (req, res) => {
  const { id } = req.params
  const active = unwrap(await supabase
    .from('transactions').select('id').eq('ship_id', id).in('status', ['PENDING', 'EXECUTING']), 'Trades')
  if (active.length > 0) throw new UserError('This ship is on a trip. Delete it once it is home.')

  const ship = firstRow(unwrap(await supabase.from('ships').delete().eq('id', id).select(), 'Ship'), 'Ship')
  await recordAudit(req, 'DELETE', 'ship', id, ship)
  res.json({ message: 'Ship deleted successfully' })
}))

module.exports = router
