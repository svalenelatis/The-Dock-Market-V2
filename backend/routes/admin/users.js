const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { recordAudit } = require('../../utils/audit')
const { route, firstRow } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

// Only super admins may see or change who is an admin.
router.use((req, res, next) => {
  next(req.adminRole === 'super_admin' ? undefined : new UserError('Super admin privileges required', 403))
})

const COLUMNS = 'id, email, role, created_at'

/** GET /api/admin/users */
router.get('/', route(async (req, res) => {
  res.json(unwrap(await supabase.from('admin_users').select(COLUMNS).order('created_at', { ascending: false }), 'Admin users'))
}))

/** PUT /api/admin/users/:id. Body: { role } */
router.put('/:id', route(async (req, res) => {
  const { role } = req.body
  if (role !== 'admin' && role !== 'super_admin') throw new UserError('Role must be one of: admin, super_admin')
  const user = firstRow(unwrap(await supabase
    .from('admin_users').update({ role }).eq('id', req.params.id).select(COLUMNS), 'Admin user'), 'Admin user')
  await recordAudit(req, 'UPDATE', 'admin_user', user.id, { role })
  res.json(user)
}))

module.exports = router
