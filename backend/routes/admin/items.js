const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { unwrap } = require('../../lib/errors')
const { validateItem, sanitizeString } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid, firstRow } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

/** Body: { name, base_price, components?, tags? } */
function itemFields(body) {
  assertValid(validateItem(body))
  const fields = { name: sanitizeString(body.name), base_price: body.base_price }
  for (const key of ['components', 'tags']) {
    if (body[key] !== undefined) fields[key] = body[key].map(sanitizeString)
  }
  return fields
}

/** GET /api/admin/items */
router.get('/', route(async (req, res) => {
  res.json(unwrap(await supabase.from('items').select('*').order('name', { ascending: true }), 'Items'))
}))

/** POST /api/admin/items */
router.post('/', route(async (req, res) => {
  const fields = itemFields(req.body)
  const item = unwrap(await supabase.from('items').insert(fields).select().single(), 'Item')
  await recordAudit(req, 'CREATE', 'item', item.id, fields)
  res.status(201).json(item)
}))

/** PUT /api/admin/items/:id */
router.put('/:id', route(async (req, res) => {
  const fields = itemFields(req.body)
  const item = firstRow(unwrap(await supabase.from('items').update(fields).eq('id', req.params.id).select(), 'Item'), 'Item')
  await recordAudit(req, 'UPDATE', 'item', item.id, fields)
  res.json(item)
}))

/** DELETE /api/admin/items/:id: retire it. Players can still hold and sell it. */
router.delete('/:id', route(async (req, res) => {
  const item = firstRow(unwrap(await supabase
    .from('items').update({ active: false }).eq('id', req.params.id).select(), 'Item'), 'Item')
  await recordAudit(req, 'DELETE', 'item', item.id, { name: item.name })
  res.json(item)
}))

module.exports = router
