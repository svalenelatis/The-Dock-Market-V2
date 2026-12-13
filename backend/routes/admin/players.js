const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { validatePlayerUpdate } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid, firstRow } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

const COLUMNS = 'id, email, gold, home_port_id, archived, created_at'

/** GET /api/admin/players/search?q&includeArchived: up to 10 players whose email contains q. */
router.get('/search', route(async (req, res) => {
  const { q, includeArchived } = req.query
  if (typeof q !== 'string' || q.length < 2) throw new UserError('Search query must be at least 2 characters')

  const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`
  let query = supabase.from('players').select(COLUMNS).ilike('email', pattern).order('email', { ascending: true }).limit(10)
  if (includeArchived !== 'true') query = query.eq('archived', false)
  res.json(unwrap(await query, 'Players'))
}))

/** GET /api/admin/players/:id: a player and everything they own. */
router.get('/:id', route(async (req, res) => {
  const { id } = req.params
  const player = unwrap(await supabase.from('players').select(COLUMNS).eq('id', id).single(), 'Player')
  const [ships, factories, inventory, homePort] = await Promise.all([
    supabase.from('ships').select('id, name, speed, cargo_capacity, status').eq('player_id', id),
    supabase.from('factories').select('id, factory_type, input_requirements, output_production, active').eq('player_id', id),
    supabase.from('player_inventories').select('item_name, quantity').eq('player_id', id),
    player.home_port_id
      ? supabase.from('cities').select('id, name').eq('id', player.home_port_id).maybeSingle()
      : { data: null, error: null },
  ])
  res.json({
    ...player,
    home_port: unwrap(homePort, 'Home port'),
    ships: unwrap(ships, 'Ships'),
    factories: unwrap(factories, 'Factories'),
    inventory: unwrap(inventory, 'Inventory'),
  })
}))

async function updatePlayer(req, res, fields) {
  const player = firstRow(unwrap(await supabase
    .from('players').update(fields).eq('id', req.params.id).select(), 'Player'), 'Player')
  await recordAudit(req, 'UPDATE', 'player', player.id, fields)
  res.json(player)
}

/** PUT /api/admin/players/:id. Body: { gold?, home_port_id? } */
router.put('/:id', route(async (req, res) => {
  assertValid(validatePlayerUpdate(req.body))
  const fields = {}
  for (const key of ['gold', 'home_port_id']) {
    if (req.body[key] !== undefined) fields[key] = req.body[key]
  }
  if (Object.keys(fields).length === 0) throw new UserError('No fields to update')
  await updatePlayer(req, res, fields)
}))

/** POST /api/admin/players/:id/archive and /unarchive. Archived players can't act and their factories pause. */
router.post('/:id/archive', route((req, res) => updatePlayer(req, res, { archived: true })))
router.post('/:id/unarchive', route((req, res) => updatePlayer(req, res, { archived: false })))

/** DELETE /api/admin/players/:id. The database deletes everything they own with them. */
router.delete('/:id', route(async (req, res) => {
  const player = firstRow(unwrap(await supabase
    .from('players').delete().eq('id', req.params.id).select('id, email'), 'Player'), 'Player')
  await recordAudit(req, 'DELETE', 'player', player.id, { email: player.email })
  res.json({ message: 'Player permanently deleted', id: player.id })
}))

module.exports = router
