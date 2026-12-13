const supabase = require('../lib/supabase')

/**
 * Record an admin action in admin_audit_log. Call it after the change is saved.
 * It never throws: the change has already happened, so a failed log entry must
 * not report it as failed.
 *
 * @param {import('express').Request} req
 * @param {'CREATE'|'UPDATE'|'DELETE'} action
 * @param {string} entityType - e.g. 'ship'
 * @param {string} entityId
 * @param {object} [details]
 */
async function recordAudit(req, action, entityType, entityId, details = null) {
  try {
    const { error } = await supabase.from('admin_audit_log').insert({
      admin_id: req.userId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      details,
    })
    if (error) throw error
  } catch (err) {
    req.log.error({ operation: 'recordAudit', action, entityType, entityId, details, err }, 'Audit log entry could not be saved')
  }
}

module.exports = { recordAudit }
