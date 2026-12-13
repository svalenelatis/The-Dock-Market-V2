const supabase = require('../../lib/supabase')
const { UserError, unwrap } = require('../../lib/errors')
const { recordAudit } = require('../../utils/audit')
const { route, firstRow } = require('../../utils/http')

/**
 * The handler for PUT /:id/active, body { active }. Items, cities and tags are
 * retired and brought back instead of deleted, because other data refers to them.
 * @param {object} p
 * @param {string} p.table
 * @param {string} p.entity - Name in the audit log
 * @param {string} p.what - Name in messages
 * @param {(id: string) => Promise<void>} [p.beforeRetiring] - Throws if it can't be retired
 */
function setActive({ table, entity, what, beforeRetiring }) {
  return route(async (req, res) => {
    const { id } = req.params
    const { active } = req.body
    if (typeof active !== 'boolean') throw new UserError('active must be true or false')
    if (!active && beforeRetiring) await beforeRetiring(id)
    const row = firstRow(unwrap(await supabase.from(table).update({ active }).eq('id', id).select(), what), what)
    await recordAudit(req, 'UPDATE', entity, id, { name: row.name, active })
    res.json(row)
  })
}

module.exports = setActive
