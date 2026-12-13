const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { validateItem, sanitizeString } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid } = require('../../utils/http')
const setActive = require('./setActive')

const router = Router()
router.use(adminAuth)

/** The price, components, categories and only seller that were sent. */
function itemFields(body) {
  const fields = { base_price: body.base_price }
  for (const key of ['components', 'tags']) {
    if (body[key] !== undefined) fields[key] = body[key].map(sanitizeString)
  }
  if (body.only_sold_in !== undefined) fields.only_sold_in = body.only_sold_in
  return fields
}

/** GET /api/admin/items */
router.get('/', route(async (req, res) => {
  res.json(unwrap(await supabase.from('items').select('*').order('name', { ascending: true }), 'Items'))
}))

/** POST /api/admin/items. Body: { name, base_price, components?, tags?, only_sold_in? }. A database trigger prices it in every city. */
router.post('/', route(async (req, res) => {
  assertValid(validateItem(req.body))
  const name = sanitizeString(req.body.name).trim()
  if (name.toLowerCase() === 'gold') throw new UserError("Gold is the currency, so it can't be an item")
  const fields = { name, ...itemFields(req.body) }
  const item = unwrap(await supabase.from('items').insert(fields).select().single(), 'An item with this name')
  await recordAudit(req, 'CREATE', 'item', item.id, fields)
  res.status(201).json(item)
}))

/** PUT /api/admin/items/:id. Body: { base_price, components?, tags?, only_sold_in? } */
router.put('/:id', route(async (req, res) => {
  const { id } = req.params
  const { name } = unwrap(await supabase.from('items').select('name').eq('id', id).single(), 'Item')
  // Inventories, recipes, trades and tags all refer to items by name
  if (req.body.name !== undefined && req.body.name !== name) {
    throw new UserError("Items can't be renamed. Retire this one and create another.")
  }
  assertValid(validateItem({ ...req.body, name }))
  const fields = itemFields(req.body)
  const item = unwrap(await supabase.from('items').update(fields).eq('id', id).select().single(), 'Item')
  await recordAudit(req, 'UPDATE', 'item', id, fields)
  res.json(item)
}))

/** PUT /api/admin/items/:id/active. A retired item can still be held and sold, but not bought. */
router.put('/:id/active', setActive({ table: 'items', entity: 'item', what: 'Item' }))

module.exports = router
