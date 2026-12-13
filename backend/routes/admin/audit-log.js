const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { route } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

const PAGE = 50

/**
 * GET /api/admin/audit-log?before=<timestamp>: what admins did, newest first, a
 * page at a time. Pass the last entry's timestamp as `before` for the next page.
 * Each entry has the admin's email, or null if they are no longer a player or admin.
 * @returns {{ entries: object[], more: boolean }}
 */
router.get('/', route(async (req, res) => {
  const { before } = req.query
  if (before !== undefined && Number.isNaN(Date.parse(before))) throw new UserError('before must be a timestamp')

  let query = supabase.from('admin_audit_log')
    .select('id, admin_id, action, entity_type, entity_id, details, timestamp')
    .order('timestamp', { ascending: false })
    .limit(PAGE + 1)
  if (before) query = query.lt('timestamp', before)
  const rows = unwrap(await query, 'Audit log')

  const entries = rows.slice(0, PAGE)
  const ids = [...new Set(entries.map((e) => e.admin_id))]
  const emails = new Map()
  if (ids.length) {
    // An admin who was removed may still be a player, and the other way round
    const [players, admins] = await Promise.all([
      supabase.from('players').select('id, email').in('id', ids),
      supabase.from('admin_users').select('id, email').in('id', ids),
    ])
    for (const row of [...unwrap(players, 'Players'), ...unwrap(admins, 'Admins')]) emails.set(row.id, row.email)
  }

  res.json({
    entries: entries.map((e) => ({ ...e, admin_email: emails.get(e.admin_id) ?? null })),
    more: rows.length > PAGE,
  })
}))

module.exports = router
