/**
 * Pure helpers used by the daily game processing (routes/admin/daily-update.js).
 * No database access here, so everything is unit-testable.
 */

/**
 * Format a date as YYYY-MM-DD using the server's local timezone.
 * All scheduled_date values are written and compared in this format.
 * (Railway runs in UTC, so local == UTC in production.)
 * @param {Date} [date]
 * @returns {string}
 */
function localDateString(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const ACTION_TYPES = new Set(['buy', 'sell', 'return'])

/**
 * Validate one action from a transaction's `actions.action` array.
 * The player-facing route validates on submission; this re-checks at
 * processing time so a bad row can never e.g. buy a negative quantity.
 * @param {unknown} action
 * @returns {string|null} Error message, or null if valid
 */
function validateAction(action) {
  if (!action || typeof action !== 'object') return 'action must be an object'
  if (!ACTION_TYPES.has(action.type)) return `invalid action type "${action.type}"`
  if (action.type === 'return') return null
  if (typeof action.itemName !== 'string' || action.itemName.trim() === '') {
    return 'action itemName must be a non-empty string'
  }
  if (!Number.isInteger(action.quantity) || action.quantity < 1) {
    return `action quantity must be a positive integer (got ${action.quantity})`
  }
  return null
}

/**
 * Compute per-item changes between two inventory snapshots.
 * @param {Record<string, number>} before - itemName -> quantity
 * @param {Record<string, number>} after - itemName -> quantity
 * @returns {Record<string, number>} itemName -> non-zero delta (after - before)
 */
function diffQuantities(before = {}, after = {}) {
  const deltas = {}
  const names = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const name of names) {
    const delta = (after[name] || 0) - (before[name] || 0)
    if (delta !== 0) deltas[name] = delta
  }
  return deltas
}

/**
 * Normalize a factory's input_requirements to an array of { item, quantity }.
 * Supports:
 *   - Array of objects: [{ item: "Grain", quantity: 10 }, ...]
 *   - Single object:    { item: "Grain", quantity: 10 }
 *   - Legacy map:       { "Grain": 10, "Iron": 5 }
 * @param {unknown} raw - Already JSON-parsed value (may be null)
 * @returns {Array<{ item: string, quantity: number }>}
 */
function normalizeInputRequirements(raw) {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  if (typeof raw !== 'object') return []
  if (raw.item && raw.quantity !== undefined) return [raw]
  return Object.entries(raw).map(([item, quantity]) => ({ item, quantity }))
}

/**
 * Round a gold amount to 2 decimal places (players.gold is NUMERIC(12,2)).
 * @param {number} value
 * @returns {number}
 */
function roundGold(value) {
  return Math.round(value * 100) / 100
}

module.exports = {
  localDateString,
  validateAction,
  diffQuantities,
  normalizeInputRequirements,
  roundGold,
}
