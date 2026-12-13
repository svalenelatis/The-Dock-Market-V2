const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { assignPermanentTags } = require('../../game/market')
const { validateCity, sanitizeString } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid, firstRow } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

const COLUMNS = 'id, name, volatility, location'

function cityFields(body) {
  assertValid(validateCity(body))
  return { name: sanitizeString(body.name), volatility: body.volatility, location: body.location }
}

/** GET /api/admin/cities: all cities with their current tags. */
router.get('/', route(async (req, res) => {
  res.json(unwrap(await supabase
    .from('cities')
    .select(`${COLUMNS}, updated_at, city_tag_assignments(id, tag_id, is_permanent, expires_on_day, city_tags(id, name))`)
    .eq('city_tag_assignments.active', true)
    .order('name', { ascending: true }), 'Cities'))
}))

/** GET /api/admin/cities/:id/price-sheet */
router.get('/:id/price-sheet', route(async (req, res) => {
  res.json(unwrap(await supabase
    .from('price_sheets')
    .select('id, price, demand_setpoint, integral, updated_at, items(id, name, base_price)')
    .eq('city_id', req.params.id), 'Prices'))
}))

/** POST /api/admin/cities. A database trigger creates the city's prices. */
router.post('/', route(async (req, res) => {
  const { tags = [] } = req.body
  if (!Array.isArray(tags)) throw new UserError('tags must be a list of tag names')
  const city = unwrap(await supabase.from('cities').insert(cityFields(req.body)).select(COLUMNS).single(), 'City')
  await assignPermanentTags(city.id, tags)
  await recordAudit(req, 'CREATE', 'city', city.id, { name: city.name, tags })
  res.status(201).json(city)
}))

/** PUT /api/admin/cities/:id */
router.put('/:id', route(async (req, res) => {
  const fields = cityFields(req.body)
  const city = firstRow(unwrap(await supabase
    .from('cities').update(fields).eq('id', req.params.id).select(COLUMNS), 'City'), 'City')
  await recordAudit(req, 'UPDATE', 'city', city.id, fields)
  res.json(city)
}))

/** PUT /api/admin/cities/:id/tags: replace the city's permanent tags. Body: { tags: [name] } */
router.put('/:id/tags', route(async (req, res) => {
  const { id } = req.params
  const { tags } = req.body
  if (!Array.isArray(tags)) throw new UserError('tags must be a list of tag names')
  unwrap(await supabase.from('city_tag_assignments').delete().eq('city_id', id).eq('is_permanent', true), 'City tags')
  await assignPermanentTags(id, tags)
  await recordAudit(req, 'UPDATE', 'city', id, { tags })
  res.json({ message: 'Tags updated', tags })
}))

module.exports = router
