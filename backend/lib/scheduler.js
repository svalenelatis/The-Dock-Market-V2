const { createChildLogger } = require('./logger')
const { runExclusive } = require('./jobLock')
const { runDueDay } = require('../game/day')

const log = createChildLogger('scheduler')

/**
 * Starts each game day when it is due. The clock itself is in the database, so
 * a restart doesn't affect it. Changes made by an admin are noticed within
 * MAX_WAIT_MS, or immediately through checkSoon().
 */
const MAX_WAIT_MS = 30_000
const MIN_WAIT_MS = 1_000

let timer = null
let running = false

function start() {
  running = true
  schedule(0)
  log.info('Game clock started')
}

function stop() {
  running = false
  clearTimeout(timer)
}

/** Look at the clock again now, after an admin changes it. */
function checkSoon() {
  if (running) schedule(0)
}

function schedule(delay) {
  clearTimeout(timer)
  timer = setTimeout(check, delay)
}

async function check() {
  let wait = MAX_WAIT_MS
  try {
    const clock = await runExclusive('clock', runDueDay)
    if (clock.next_day_at) wait = Math.min(Math.max(new Date(clock.next_day_at) - Date.now(), MIN_WAIT_MS), MAX_WAIT_MS)
  } catch (err) {
    log.error({ err }, `Could not check the game clock: ${err.message}`)
  }
  if (running) schedule(wait)
}

module.exports = { start, stop, checkSoon }
