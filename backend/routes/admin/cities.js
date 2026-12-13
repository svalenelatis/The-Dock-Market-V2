const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { validateCity, sanitizeString } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid, firstRow } = require('../../utils/http')
const setActive = require('./setActive')

const router = Router()
router.use(adminAuth)

const COLUMNS = 'id, name, size, volatility, location, active'

/** Body: { name, size, volatility, location: { x, y } } */
function cityFields(body) {
  assertValid(validateCity(body))
  const { size, volatility, location: { x, y } } = body
  return { name: sanitizeString(body.name).trim(), size, volatility, location: { x, y } }
}

/** GET /api/admin/cities: all cities with their tags. */
router.get('/', route(async (req, res) => {
  res.json(unwrap(await supabase
    .from('cities')
    .select(`${COLUMNS}, city_tag_assignments(id, tag_id, is_permanent, expires_on_day, city_tags(name, active, is_admin_override))`)
    .order('name', { ascending: true }), 'Cities'))
}))

/** POST /api/admin/cities. A database trigger creates the city's prices. */
router.post('/', route(async (req, res) => {
  const fields = cityFields(req.body)
  const city = unwrap(await supabase.from('cities').insert(fields).select(COLUMNS).single(), 'A city with this name')
  await recordAudit(req, 'CREATE', 'city', city.id, fields)
  res.status(201).json(city)
}))

/** PUT /api/admin/cities/:id */
router.put('/:id', route(async (req, res) => {
  const fields = cityFields(req.body)
  const city = firstRow(unwrap(await supabase
    .from('cities').update(fields).eq('id', req.params.id).select(COLUMNS), 'A city with this name'), 'City')
  await recordAudit(req, 'UPDATE', 'city', city.id, fields)
  res.json(city)
}))

/** PUT /api/admin/cities/:id/active. Ships already on their way to a retired city still trade there. */
router.put('/:id/active', setActive({
  table: 'cities',
  entity: 'city',
  what: 'City',
  async beforeRetiring(id) {
    const residents = unwrap(await supabase.from('players').select('email').eq('home_port_id', id).limit(4), 'Players').map((p) => p.email)
    if (residents.length === 0) return
    const names = residents.slice(0, 3).join(', ') + (residents.length > 3 ? ' and others' : '')
    throw new UserError(`Players have this city as their home port. Move them first: ${names}`)
  },
}))

module.exports = router
