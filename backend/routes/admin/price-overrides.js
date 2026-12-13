const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { getCurrentDay } = require('../../game/clock')
const { assignTag, removeAssignment, requireDuration } = require('../../game/market')
const { validateCityTag, sanitizeString } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

// A price override is a tag made for one city, marked is_admin_override. The admin
// panel calls it a market event.

/** GET /api/admin/price-overrides */
router.get('/', route(async (req, res) => {
  res.json(unwrap(await supabase
    .from('city_tag_assignments')
    .select('id, city_id, is_permanent, expires_on_day, cities(name), city_tags!inner(name, description, effects, is_admin_override)')
    .eq('active', true)
    .eq('city_tags.is_admin_override', true), 'Price overrides'))
}))

/** POST /api/admin/price-overrides. Body: { name, description, effects, city_id, is_permanent, days } */
router.post('/', route(async (req, res) => {
  const { name, description, effects, city_id, is_permanent, days } = req.body
  assertValid(validateCityTag({ name, description, effects }))
  if (Object.values(effects).every(({ goods, tags }) => Object.keys({ ...goods, ...tags }).length === 0)) throw new UserError('Add at least one effect')
  if (!city_id) throw new UserError('city_id is required')
  if (!is_permanent) requireDuration(days)
  unwrap(await supabase.from('cities').select('id').eq('id', city_id).single(), 'City')

  const tag = unwrap(await supabase
    .from('city_tags')
    .insert({ name: sanitizeString(name), description: sanitizeString(description), effects, is_admin_override: true })
    .select()
    .single(), 'A tag with this name')
  const assignment = await assignTag({ cityId: city_id, tagId: tag.id, days: is_permanent ? null : days })
  await recordAudit(req, 'CREATE', 'city_tag', tag.id, { tag, assignment })
  res.status(201).json({ tag, assignment })
}))

/**
 * DELETE /api/admin/price-overrides/:id?mode=immediate|expire
 * "immediate" removes it now. "expire" lets it affect one more day.
 */
router.delete('/:id', route(async (req, res) => {
  const { id } = req.params
  const { mode = 'immediate' } = req.query
  if (mode !== 'immediate' && mode !== 'expire') throw new UserError('Mode must be "immediate" or "expire"')

  const assignment = unwrap(await supabase
    .from('city_tag_assignments').select('id, city_id, tag_id, city_tags(is_admin_override)').eq('id', id).single(), 'Assignment')
  if (!assignment.city_tags?.is_admin_override) throw new UserError('Assignment is not an admin override')

  if (mode === 'immediate') {
    await removeAssignment(id)
  } else {
    unwrap(await supabase.from('city_tag_assignments')
      .update({ is_permanent: false, expires_on_day: (await getCurrentDay()) + 1 }).eq('id', id), 'Assignment')
  }
  await recordAudit(req, 'DELETE', 'city_tag', assignment.tag_id, { assignment_id: id, city_id: assignment.city_id, mode })
  res.json({ id, mode })
}))

module.exports = router
