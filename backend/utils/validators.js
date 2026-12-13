/**
 * Normalizes a value that should be a JSON object but may have been stored
 * as a stringified JSON string. Handles double-encoding from Supabase inserts
 * where a string was passed for a JSONB column.
 *
 * @param {*} value - The value to normalize (could be object, string, or null)
 * @returns {object|null} Parsed object, or null if unparseable
 *
 * Examples:
 *   normalizeJsonb({ item: "Grain" })  → { item: "Grain" }
 *   normalizeJsonb('{"item":"Grain"}') → { item: "Grain" }
 *   normalizeJsonb('{}')               → {}
 *   normalizeJsonb(null)               → null
 *   normalizeJsonb('not json')         → null
 */
function normalizeJsonb(value) {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value === 'object') {
    return value
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (typeof parsed === 'object' && parsed !== null) {
        return parsed
      }
      return null
    } catch {
      return null
    }
  }
  return null
}

module.exports = {
  normalizeJsonb,
}
