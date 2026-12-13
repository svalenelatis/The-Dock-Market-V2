const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { unwrap } = require('../../lib/errors')
const { validateMapBounds } = require('../../utils/admin-validators')
const { recordAudit } = require('../../utils/audit')
const { route, assertValid } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

const COLUMNS = 'id, x_min, x_max, y_min, y_max'

const getMap = async () => unwrap(await supabase.from('map_config').select(COLUMNS).limit(1).single(), 'Map')

/** GET /api/admin/map: the coordinates at the edges of the map. */
router.get('/', route(async (req, res) => {
  res.json(await getMap())
}))

/** PUT /api/admin/map. Body: { x_min, x_max, y_min, y_max } */
router.put('/', route(async (req, res) => {
  assertValid(validateMapBounds(req.body))
  const { x_min, x_max, y_min, y_max } = req.body
  const { id } = await getMap()
  const map = unwrap(await supabase
    .from('map_config').update({ x_min, x_max, y_min, y_max }).eq('id', id).select(COLUMNS).single(), 'Map')
  await recordAudit(req, 'UPDATE', 'map', id, { x_min, x_max, y_min, y_max })
  res.json(map)
}))

module.exports = router
