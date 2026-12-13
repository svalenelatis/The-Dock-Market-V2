/**
 * UI formatting helpers for the Dock Market frontend.
 * Pure functions for displaying game data in a human-readable format.
 */

/** An amount of gold without its unit, e.g. "1,234.5" */
export function formatGold(amount) {
  return Number(amount).toLocaleString(undefined, { maximumFractionDigits: 2 })
}

/**
 * Sorts an array of price entries alphabetically by item name.
 *
 * @param {Array<{itemName: string, price: number}>} entries - Price entries to sort
 * @returns {Array<{itemName: string, price: number}>} New array sorted alphabetically by itemName
 */
export function sortPriceEntries(entries) {
  return [...entries].sort((a, b) => a.itemName.localeCompare(b.itemName))
}
