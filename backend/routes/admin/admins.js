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

function requireRole(role) {
  if (role !== 'admin' && role !== 'super_admin') throw new UserError('Role must be one of: admin, super_admin')
}

/** Nobody can change themselves, so one mistake can't leave the game without a super admin. */
function requireSomeoneElse(req) {
  if (req.params.id === req.userId) throw new UserError("You can't change or remove yourself. Ask another super admin.")
}

/** GET /api/admin/admins */
router.get('/', route(async (req, res) => {
  res.json(unwrap(await supabase.from('admin_users').select(COLUMNS).order('email', { ascending: true }), 'Admins'))
}))

/** POST /api/admin/admins. Body: { email, role }. They need an account first. */
router.post('/', route(async (req, res) => {
  const { email, role } = req.body
  requireRole(role)
  if (typeof email !== 'string' || !email.trim()) throw new UserError('Email is required')
  const account = unwrap(await supabase
    .from('players').select('id, email').eq('email', email.trim().toLowerCase()).maybeSingle(), 'Player')
  if (!account) throw new UserError('No player has this email. They need to sign up and verify it first.', 404)
  const admin = unwrap(await supabase
    .from('admin_users').insert({ id: account.id, email: account.email, role }).select(COLUMNS).single(), 'This admin')
  await recordAudit(req, 'CREATE', 'admin_user', admin.id, admin)
  res.status(201).json(admin)
}))

/** PUT /api/admin/admins/:id. Body: { role } */
router.put('/:id', route(async (req, res) => {
  const { role } = req.body
  requireRole(role)
  requireSomeoneElse(req)
  const admin = firstRow(unwrap(await supabase
    .from('admin_users').update({ role }).eq('id', req.params.id).select(COLUMNS), 'Admin'), 'Admin')
  await recordAudit(req, 'UPDATE', 'admin_user', admin.id, { role })
  res.json(admin)
}))

/** DELETE /api/admin/admins/:id. They stay a player. */
router.delete('/:id', route(async (req, res) => {
  requireSomeoneElse(req)
  const admin = firstRow(unwrap(await supabase
    .from('admin_users').delete().eq('id', req.params.id).select(COLUMNS), 'Admin'), 'Admin')
  await recordAudit(req, 'DELETE', 'admin_user', admin.id, admin)
  res.json(admin)
}))

module.exports = router
