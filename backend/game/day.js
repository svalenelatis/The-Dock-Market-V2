const supabase = require('../lib/supabase')
const { UserError, unwrap } = require('../lib/errors')
const { createChildLogger } = require('../lib/logger')
const { getClock, getCurrentDay } = require('./clock')
const { runMarketUpdate } = require('./market')
const { runTransactionProcessing, recoverInterruptedTrades } = require('./trades')
const { runFactoryProcessing } = require('./factories')
const { runExchangeRestock } = require('./exchange')

const log = createChildLogger('game-day')

/**
 * Running game days. Every day runs the same steps in this order. Steps are given
 * the day number and never look at real time, so day length can't change results.
 *
 * Call the run* functions through lib/jobLock.js.
 *
 * `retry`: the step only throws before it has saved anything, so it can safely
 * be tried again. The market step can throw after moving the prices.
 */
const STEPS = [
  { name: 'market', run: runMarketUpdate },
  { name: 'trades', run: runTransactionProcessing, retry: true, recover: recoverInterruptedTrades },
  { name: 'factories', run: runFactoryProcessing, retry: true },
  { name: 'exchange', run: runExchangeRestock, retry: true },
]

const HEARTBEAT_MS = 15_000
const DEAD_AFTER_MS = 60_000
const RETRY_DELAY_MS = 5_000

const now = () => new Date().toISOString()

/** What ran on a day, in order. Empty for a day that never ran, such as day 1. */
async function getDaySteps(day) {
  const rows = unwrap(await supabase.from('game_day_steps').select('*').eq('day', day), 'Game day')
  return STEPS.map(({ name }) => rows.find((r) => r.step === name)).filter(Boolean)
}

/**
 * Finish the current day if a restart cut it off, then run the next day if it is due.
 * @returns {Promise<object>} The clock afterwards
 */
async function runDueDay() {
  const clock = await getClock()
  if (!(await runWaitingSteps(clock.current_day))) return clock
  if (!clock.next_day_at || new Date(clock.next_day_at) > new Date()) return clock

  const day = unwrap(await supabase.rpc('start_next_day', { p_from_day: null }), 'Game day')
  if (day === null) return getClock() // another server started it
  await runWaitingSteps(day)
  return getClock()
}

/**
 * Run the next day now, for an admin.
 * @param {number} fromDay - The day the admin saw, so a double click can't skip two
 * @returns {Promise<{ day: number, steps: object[] }>}
 */
async function runNextDayNow(fromDay) {
  if (!Number.isInteger(fromDay)) throw new UserError('day must be the current day number')
  if (!(await runWaitingSteps(await getCurrentDay()))) throw new UserError('The current day is still running. Try again in a minute.', 409)

  const day = unwrap(await supabase.rpc('start_next_day', { p_from_day: fromDay }), 'Game day')
  await runWaitingSteps(day)
  return { day, steps: await getDaySteps(day) }
}

/**
 * Run the steps of a day that haven't started. A step that was interrupted is
 * flagged and never repeated, because some of it may already be saved.
 * @returns {Promise<boolean>} False if another server is still running the day
 */
async function runWaitingSteps(day) {
  const rows = await getDaySteps(day)
  for (const step of STEPS) {
    const row = rows.find((r) => r.step === step.name)
    if (row?.status === 'running') {
      if (Date.now() - new Date(row.alive_at) < DEAD_AFTER_MS) return false
      await flagInterrupted(day, step, row)
    }
    if (row?.status === 'waiting' && !(await runStep(day, step))) return false
  }
  return true
}

async function flagInterrupted(day, step, row) {
  const flagged = unwrap(await supabase
    .from('game_day_steps')
    .update({ status: 'interrupted', finished_at: now() })
    .eq('day', day).eq('step', step.name).eq('status', 'running').eq('alive_at', row.alive_at)
    .select(), 'Game day')
  if (flagged.length === 0) return // another server handled it
  log.error({ day, step: step.name }, `The ${step.name} step of day ${day} was interrupted and won't be repeated. Check what it saved.`)
  if (step.recover) await step.recover()
}

/** @returns {Promise<boolean>} False if another server has already taken this step */
async function runStep(day, step) {
  const key = { day, step: step.name }
  const claimed = unwrap(await supabase
    .from('game_day_steps')
    .update({ status: 'running', started_at: now(), alive_at: now() })
    .match(key).eq('status', 'waiting')
    .select(), 'Game day')
  if (claimed.length === 0) return false

  const heartbeat = setInterval(async () => {
    const { error } = await supabase.from('game_day_steps').update({ alive_at: now() }).match(key).eq('status', 'running')
    if (error) log.warn({ ...key, err: error }, 'Could not update the step heartbeat')
  }, HEARTBEAT_MS)

  let outcome
  try {
    outcome = { status: 'done', result: await attempt(day, step) }
    log.info({ ...key, result: outcome.result }, `Day ${day}: ${step.name} done`)
  } catch (err) {
    outcome = { status: 'failed', result: { errors: [err.message] } }
    log.error({ ...key, err }, `Day ${day}: ${step.name} failed: ${err.message}`)
  } finally {
    clearInterval(heartbeat)
  }
  unwrap(await supabase.from('game_day_steps').update({ ...outcome, finished_at: now() }).match(key).eq('status', 'running'), 'Game day')
  return true
}

async function attempt(day, { name, run, retry }) {
  try {
    return await run(day)
  } catch (err) {
    if (!retry) throw err
    log.warn({ day, step: name, err }, `Day ${day}: ${name} failed, trying once more: ${err.message}`)
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
    return run(day)
  }
}

module.exports = { getDaySteps, runDueDay, runNextDayNow }
