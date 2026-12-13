const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { unwrap } = require('../../lib/errors')
const { changeGold, changeInventory, setHomePort } = require('../../game/assets')
const { validateGoldChange, validateItemChange } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid, firstRow } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

const COLUMNS = 'id, email, username, gold, home_port_id, onboarding_complete, archived, created_at'
const MAX_RESULTS = 50

/** GET /api/admin/players?q&archived=true: the first 50 players whose email contains q. */
router.get('/', route(async (req, res) => {
  const { q, archived } = req.query
  let query = supabase.from('players').select(COLUMNS).order('email', { ascending: true }).limit(MAX_RESULTS)
  if (typeof q === 'string' && q) query = query.ilike('email', `%${q.replace(/[\\%_]/g, '\\$&')}%`)
  if (archived !== 'true') query = query.eq('archived', false)
  res.json(unwrap(await query, 'Players'))
}))

/** GET /api/admin/players/:id: a player and everything they own. Ships include their cargo and current trip. */
router.get('/:id', route(async (req, res) => {
  const { id } = req.params
  const [player, ships, factories, inventory, trips] = await Promise.all([
    supabase.from('players').select(COLUMNS).eq('id', id).single(),
    supabase.from('ships').select('id, name, speed, cargo_capacity, status, ship_inventories(item_name, quantity)').eq('player_id', id).order('created_at'),
    supabase.from('factories').select('id, factory_type, input_requirements, output_production, active').eq('player_id', id).order('created_at'),
    supabase.from('player_inventories').select('item_name, quantity').eq('player_id', id).order('item_name'),
    supabase.from('transactions').select('ship_id, arrives_on_day, cities(name)').eq('player_id', id).in('status', ['PENDING', 'EXECUTING']),
  ])
  const tripByShip = new Map(unwrap(trips, 'Trades').map((t) => [t.ship_id, { city: t.cities?.name, arrives_on_day: t.arrives_on_day }]))
  res.json({
    ...unwrap(player, 'Player'),
    ships: unwrap(ships, 'Ships').map(({ ship_inventories: cargo = [], ...ship }) => ({ ...ship, cargo, trip: tripByShip.get(ship.id) || null })),
    factories: unwrap(factories, 'Factories'),
    inventory: unwrap(inventory, 'Inventory'),
  })
}))

/** POST /api/admin/players/:id/gold: give gold, or take it with a negative amount. Body: { amount } */
router.post('/:id/gold', route(async (req, res) => {
  assertValid(validateGoldChange(req.body))
  const { amount } = req.body
  const gold = await changeGold(req.params.id, amount)
  await recordAudit(req, 'UPDATE', 'player', req.params.id, { gold_change: amount, gold })
  res.json({ gold })
}))

/** POST /api/admin/players/:id/items: the same for an item. Body: { item_name, amount } */
router.post('/:id/items', route(async (req, res) => {
  assertValid(validateItemChange(req.body))
  const { item_name, amount } = req.body
  const quantity = await changeInventory(req.params.id, item_name, amount)
  await recordAudit(req, 'UPDATE', 'player_inventory', req.params.id, { item_name, change: amount, quantity })
  res.json({ item_name, quantity })
}))

/** PUT /api/admin/players/:id/home-port. Body: { city_id } */
router.put('/:id/home-port', route(async (req, res) => {
  const { city_id } = req.body
  await setHomePort(req.params.id, city_id)
  await recordAudit(req, 'UPDATE', 'player', req.params.id, { home_port_id: city_id })
  res.json({ home_port_id: city_id })
}))

/** POST /api/admin/players/:id/archive and /unarchive. Archived players can't act and their factories pause. */
for (const [path, archived] of [['archive', true], ['unarchive', false]]) {
  router.post(`/:id/${path}`, route(async (req, res) => {
    const { id } = req.params
    firstRow(unwrap(await supabase.from('players').update({ archived }).eq('id', id).select('id'), 'Player'), 'Player')
    await recordAudit(req, 'UPDATE', 'player', id, { archived })
    res.json({ archived })
  }))
}

/** DELETE /api/admin/players/:id. The database deletes everything they own with them. Their login stays, and signing in again starts them over. */
router.delete('/:id', route(async (req, res) => {
  const player = firstRow(unwrap(await supabase
    .from('players').delete().eq('id', req.params.id).select('id, email'), 'Player'), 'Player')
  await recordAudit(req, 'DELETE', 'player', player.id, { email: player.email })
  res.json({ id: player.id })
}))

module.exports = router
