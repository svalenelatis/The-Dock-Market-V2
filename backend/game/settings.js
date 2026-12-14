const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')
const { createChildLogger } = require('../lib/logger')
const { validateConfiguration } = require('../utils/admin-validators')
const { NORMAL_STOCK } = require('./pricing')
const { EXCHANGE_DEFAULT } = require('./exchangeDefaults')

const log = createChildLogger('settings')

/** Used when a setting is missing or invalid. */
const DEFAULTS = {
  random_tag_chance: 0.2,
  normal_stock: NORMAL_STOCK,
  ship_speed_scalar: 1,
  max_trade_actions: 10,
  starting_player_state: {
    starting_gold: 100,
    first_ship: { speed: 1, cargo_capacity: 15 },
    first_factory: { possible_outputs: ['Grain'], possible_inputs: [], output_quantity: 2 },
  },
  exchange: EXCHANGE_DEFAULT,
}

/**
 * Read a game setting from the configurations table.
 * @param {keyof typeof DEFAULTS} key
 */
async function getSetting(key) {
  const row = unwrap(await supabase.from('configurations').select('value').eq('key', key).maybeSingle(), 'Setting')
  const { isValid, errors } = validateConfiguration(key, row?.value)
  if (isValid) return row.value
  log.warn({ key, value: row?.value, errors }, `Setting "${key}" is missing or invalid; using the default`)
  return DEFAULTS[key]
}

/** Every setting the game uses. */
async function getAllSettings() {
  const keys = Object.keys(DEFAULTS)
  const values = await Promise.all(keys.map(getSetting))
  return Object.fromEntries(keys.map((key, i) => [key, values[i]]))
}

/**
 * @param {string} key
 * @param {unknown} value
 * @param {() => Promise<void>} [check] - Further checks on a valid value
 * @returns {Promise<{ previous: unknown }>}
 */
async function saveSetting(key, value, check) {
  if (!Object.hasOwn(DEFAULTS, key)) throw new UserError('Setting not found', 404)
  const { isValid, errors } = validateConfiguration(key, value)
  if (!isValid) throw new UserError(errors.join('. '))
  if (check) await check()
  const previous = await getSetting(key)
  unwrap(await supabase.from('configurations').upsert({ key, value }, { onConflict: 'key' }), 'Setting')
  return { previous }
}

module.exports = { getSetting, getAllSettings, saveSetting, DEFAULTS }
