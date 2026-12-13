const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')

/**
 * The game clock: which day it is, and when the next one starts. While paused,
 * next_day_at is null and seconds_left holds the time left in the day.
 * Running the days is in day.js.
 */

/** @returns {Promise<{ current_day: number, day_length_minutes: number, next_day_at: string|null, seconds_left: number|null }>} */
async function getClock() {
  return unwrap(await supabase
    .from('game_clock').select('current_day, day_length_minutes, next_day_at, seconds_left').single(), 'Game clock')
}

async function getCurrentDay() {
  return (await getClock()).current_day
}

async function pauseClock() {
  return unwrap(await supabase.rpc('pause_clock').single(), 'Game clock')
}

async function resumeClock() {
  return unwrap(await supabase.rpc('resume_clock').single(), 'Game clock')
}

async function setDayLength(minutes) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 43200) {
    throw new UserError('Day length must be a whole number of minutes, from 1 to 43,200 (30 days)')
  }
  return unwrap(await supabase.rpc('set_day_length', { p_minutes: minutes }).single(), 'Game clock')
}

module.exports = { getClock, getCurrentDay, pauseClock, resumeClock, setDayLength }
