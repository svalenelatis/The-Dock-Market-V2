const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const supabase = require('../../lib/supabase')
const { route } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

const TABLES = ['players', 'cities', 'items', 'transactions', 'ships']

/** GET /api/admin/stats: how many rows each main table has. */
router.get('/', route(async (req, res) => {
  const counts = await Promise.all(TABLES.map(async (table) => {
    const { count, error } = await supabase.from(table).select('*', { count: 'exact', head: true })
    if (error) throw new Error(`Count ${table}: ${error.message || 'failed'}`)
    return [table, count]
  }))
  res.json(Object.fromEntries(counts))
}))

module.exports = router
