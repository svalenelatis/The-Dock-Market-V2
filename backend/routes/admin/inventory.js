const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { adjustPlayerItem, adjustShipItem } = require('../../game/assets')
const { validateInventoryEntry } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid, firstRow } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

/** The two kinds of inventory work the same way, except that ships have limited space. */
const INVENTORIES = {
  player: { table: 'player_inventories', owner: 'player_id', add: adjustPlayerItem },
  ship: { table: 'ship_inventories', owner: 'ship_id', add: adjustShipItem },
}

/** Throw unless a ship has room for `quantity`, not counting what it holds of `replacing`. */
async function requireSpace(shipId, quantity, replacing = null) {
  const [shipRes, cargoRes] = await Promise.all([
    supabase.from('ships').select('cargo_capacity').eq('id', shipId).single(),
    supabase.from('ship_inventories').select('item_name, quantity').eq('ship_id', shipId),
  ])
  const { cargo_capacity } = unwrap(shipRes, 'Ship')
  const used = unwrap(cargoRes, 'Cargo').reduce((sum, row) => (row.item_name === replacing ? sum : sum + row.quantity), 0)
  if (used + quantity > cargo_capacity) {
    throw new UserError(`Cargo capacity exceeded. Remaining capacity: ${cargo_capacity - used}`)
  }
}

for (const [kind, { table, owner, add }] of Object.entries(INVENTORIES)) {
  /** GET /api/admin/inventory/player/:id or /ship/:id */
  router.get(`/${kind}/:id`, route(async (req, res) => {
    res.json(unwrap(await supabase.from(table).select('item_name, quantity').eq(owner, req.params.id), 'Inventory'))
  }))

  /** POST: add to what is there. Body: { item_name, quantity } */
  router.post(`/${kind}/:id`, route(async (req, res) => {
    const { id } = req.params
    assertValid(validateInventoryEntry(req.body))
    const { item_name, quantity } = req.body
    if (kind === 'ship') await requireSpace(id, quantity)
    const newQuantity = await add(id, item_name, quantity)
    await recordAudit(req, 'CREATE', `${kind}_inventory`, id, { item_name, added: quantity, quantity: newQuantity })
    res.status(201).json({ [owner]: id, item_name, quantity: newQuantity })
  }))

  /** PUT: replace the quantity. Body: { quantity } */
  router.put(`/${kind}/:id/:itemName`, route(async (req, res) => {
    const { id, itemName } = req.params
    const { quantity } = req.body
    assertValid(validateInventoryEntry({ item_name: itemName, quantity }))
    if (kind === 'ship') await requireSpace(id, quantity, itemName)
    const row = firstRow(unwrap(await supabase
      .from(table).update({ quantity }).eq(owner, id).eq('item_name', itemName).select(), 'Inventory entry'), 'Inventory entry')
    await recordAudit(req, 'UPDATE', `${kind}_inventory`, id, { item_name: itemName, quantity })
    res.json(row)
  }))

  /** DELETE: remove an item completely. */
  router.delete(`/${kind}/:id/:itemName`, route(async (req, res) => {
    const { id, itemName } = req.params
    const row = firstRow(unwrap(await supabase
      .from(table).delete().eq(owner, id).eq('item_name', itemName).select(), 'Inventory entry'), 'Inventory entry')
    await recordAudit(req, 'DELETE', `${kind}_inventory`, id, { item_name: itemName, quantity: row.quantity })
    res.json(row)
  }))
}

module.exports = router
