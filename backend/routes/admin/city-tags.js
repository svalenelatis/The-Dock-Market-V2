const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { assignTag } = require('../../game/market')
const { validateCityTag, sanitizeString } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid, firstRow } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

const EDITABLE = ['name', 'description', 'effects', 'can_be_permanent', 'can_be_event']

/** The editable fields that were sent, cleaned up. */
function tagFields(body) {
  const fields = Object.fromEntries(EDITABLE.filter((key) => body[key] !== undefined).map((key) => [key, body[key]]))
  for (const key of ['name', 'description']) {
    if (fields[key] !== undefined) fields[key] = sanitizeString(fields[key])
  }
  return fields
}

/** GET /api/admin/city-tags */
router.get('/', route(async (req, res) => {
  res.json(unwrap(await supabase.from('city_tags').select('*').order('name', { ascending: true }), 'City tags'))
}))

/** POST /api/admin/city-tags */
router.post('/', route(async (req, res) => {
  assertValid(validateCityTag(req.body))
  const fields = tagFields(req.body)
  const tag = unwrap(await supabase.from('city_tags').insert(fields).select().single(), 'City tag')
  await recordAudit(req, 'CREATE', 'city_tag', tag.id, fields)
  res.status(201).json(tag)
}))

/** PUT /api/admin/city-tags/:id. Fields that aren't sent stay as they are. */
router.put('/:id', route(async (req, res) => {
  const { id } = req.params
  const existing = unwrap(await supabase.from('city_tags').select('*').eq('id', id).single(), 'City tag')
  assertValid(validateCityTag({ ...existing, ...req.body }))
  const fields = tagFields(req.body)
  if (Object.keys(fields).length === 0) throw new UserError('No fields to update')
  const tag = unwrap(await supabase.from('city_tags').update(fields).eq('id', id).select().single(), 'City tag')
  await recordAudit(req, 'UPDATE', 'city_tag', id, fields)
  res.json(tag)
}))

/** DELETE /api/admin/city-tags/:id. The tag is kept but stops affecting prices. */
router.delete('/:id', route(async (req, res) => {
  const { id } = req.params
  firstRow(unwrap(await supabase.from('city_tags').update({ active: false }).eq('id', id).select('id'), 'City tag'), 'City tag')
  await recordAudit(req, 'DELETE', 'city_tag', id)
  res.json({ message: 'City tag deleted' })
}))

/** GET /api/admin/city-tags/assignments: which cities have which tags now. */
router.get('/assignments', route(async (req, res) => {
  res.json(unwrap(await supabase
    .from('city_tag_assignments')
    .select('id, city_id, tag_id, is_permanent, expires_at, active, assigned_at, cities(name), city_tags(name, description)')
    .eq('active', true)
    .order('assigned_at', { ascending: false }), 'City tags'))
}))

/** POST /api/admin/city-tags/assignments. Body: { city_id, tag_id, is_permanent, expires_at } */
router.post('/assignments', route(async (req, res) => {
  const { city_id, tag_id, is_permanent, expires_at } = req.body
  if (!city_id) throw new UserError('city_id is required')
  if (!tag_id) throw new UserError('tag_id is required')
  if (!is_permanent && !expires_at) throw new UserError('expires_at is required for temporary tags')

  const assignment = await assignTag({ cityId: city_id, tagId: tag_id, isPermanent: Boolean(is_permanent), expiresAt: expires_at })
  await recordAudit(req, 'CREATE', 'city_tag_assignment', assignment.id, assignment)
  res.status(201).json(assignment)
}))

/** DELETE /api/admin/city-tags/assignments/:id */
router.delete('/assignments/:id', route(async (req, res) => {
  const assignment = firstRow(unwrap(await supabase
    .from('city_tag_assignments').delete().eq('id', req.params.id).select(), 'Assignment'), 'Assignment')
  await recordAudit(req, 'DELETE', 'city_tag_assignment', assignment.id, assignment)
  res.json(assignment)
}))

module.exports = router
