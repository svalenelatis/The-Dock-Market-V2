/**
 * Travel rules. This is the only copy of the travel formula.
 */

/**
 * Days to sail between two map locations: distance / speed, rounded up, at least 1.
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} to
 * @param {number} speed
 */
function travelDays(from, to, speed) {
  const distance = Math.sqrt((to.x - from.x) ** 2 + (to.y - from.y) ** 2)
  return Math.max(1, Math.ceil(distance / speed))
}

/**
 * YYYY-MM-DD in the server's local timezone. All scheduled_date values are
 * written and compared in this format.
 */
function localDateString(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** The date a number of days from now. */
function dateAfter(days) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return localDateString(date)
}

// TODO: PLAYTEST OVERRIDE. Trades and return trips arrive the same day.
// To restore real travel times, return dateAfter(days).
function scheduledDate(days) {
  return dateAfter(0)
}

module.exports = { travelDays, localDateString, dateAfter, scheduledDate }
