const supabase = require('../lib/supabase')
const { unwrap } = require('../lib/errors')
const { createChildLogger } = require('../lib/logger')
const { validateConfiguration } = require('../utils/admin-validators')

const log = createChildLogger('settings')

/** Used when a setting is missing or invalid. */
const DEFAULTS = {
  random_tag_chance: 0.25,
  ship_speed_scalar: 1,
  max_trade_actions: 10,
  starting_player_state: {
    starting_gold: 100,
    first_ship: { speed: 1, cargo_capacity: 15 },
    first_factory: { possible_outputs: ['Grain'], possible_inputs: [], output_quantity: 2 },
  },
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

module.exports = { getSetting, DEFAULTS }
