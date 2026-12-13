const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { assignTag } = require('../../game/market')
const { localDateString } = require('../../game/travel')
const { validateAdminTag, validateCityTag, sanitizeString } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

// A price override is a tag made for one city, marked is_admin_override.

/** GET /api/admin/price-overrides */
router.get('/', route(async (req, res) => {
  res.json(unwrap(await supabase
    .from('city_tag_assignments')
    .select('*, city_tags!inner(*)')
    .eq('active', true)
    .eq('city_tags.is_admin_override', true), 'Price overrides'))
}))

/** POST /api/admin/price-overrides. Body: { name, description, effects, city_id, is_permanent, expires_at } */
router.post('/', route(async (req, res) => {
  const { name, description, effects, city_id, is_permanent, expires_at } = req.body
  assertValid(validateCityTag({ name, description, effects }))
  if (!city_id) throw new UserError('city_id is required')
  if (!is_permanent) {
    if (!expires_at) throw new UserError('expires_at is required for temporary overrides')
    assertValid(validateAdminTag({ effects, expiry: expires_at }))
  }
  unwrap(await supabase.from('cities').select('id').eq('id', city_id).single(), 'City')

  const tag = unwrap(await supabase
    .from('city_tags')
    .insert({ name: sanitizeString(name), description: sanitizeString(description), effects, is_admin_override: true })
    .select()
    .single(), 'A tag with this name')
  const assignment = await assignTag({ cityId: city_id, tagId: tag.id, isPermanent: Boolean(is_permanent), expiresAt: expires_at })
  await recordAudit(req, 'CREATE', 'city_tag', tag.id, { tag, assignment })
  res.status(201).json({ tag, assignment })
}))

/**
 * DELETE /api/admin/price-overrides/:id?mode=immediate|expire
 * "immediate" removes it now. "expire" lets it affect one more market update.
 */
router.delete('/:id', route(async (req, res) => {
  const { id } = req.params
  const { mode = 'immediate' } = req.query
  if (mode !== 'immediate' && mode !== 'expire') throw new UserError('Mode must be "immediate" or "expire"')

  const assignment = unwrap(await supabase
    .from('city_tag_assignments').select('id, city_id, tag_id, city_tags(is_admin_override)').eq('id', id).single(), 'Assignment')
  if (!assignment.city_tags?.is_admin_override) throw new UserError('Assignment is not an admin override')

  const change = mode === 'immediate' ? { active: false } : { is_permanent: false, expires_at: localDateString() }
  unwrap(await supabase.from('city_tag_assignments').update(change).eq('id', id), 'Assignment')
  await recordAudit(req, 'DELETE', 'city_tag', assignment.tag_id, { assignment_id: id, city_id: assignment.city_id, mode })
  res.json({ message: `Assignment ${mode === 'immediate' ? 'removed' : 'set to expire'}` })
}))

module.exports = router
