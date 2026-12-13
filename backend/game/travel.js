/**
 * Travel rules. This is the only copy of the travel formula.
 */

/**
 * Days to sail between two map locations: distance / speed, rounded up, at least 1.
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} to
 * @param {number} speed - The ship's speed times the ship_speed_scalar setting
 */
function travelDays(from, to, speed) {
  const distance = Math.sqrt((to.x - from.x) ** 2 + (to.y - from.y) ** 2)
  return Math.max(1, Math.ceil(distance / speed))
}

module.exports = { travelDays }
