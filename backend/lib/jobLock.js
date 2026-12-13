const { createChildLogger } = require('./logger')

const log = createChildLogger('job-lock')

/**
 * Serializes background game jobs (market, transactions, factories) so they
 * never run concurrently, whether started by cron or by an admin endpoint.
 *
 * Jobs queue behind each other in FIFO order. Overlapping jobs used to
 * overwrite each other's gold/inventory writes — see
 * docs/playtest-stability-plan.md (D1).
 *
 * Single-process only: this does not coordinate across multiple backend
 * instances. Transaction processing additionally claims rows in the database
 * (PENDING → EXECUTING) so it is safe even if two instances briefly overlap
 * during a deploy.
 */

let tail = Promise.resolve()
let running = null // name of the job currently running, or null
let pending = 0

/**
 * Run `fn` once every previously queued job has finished.
 * @template T
 * @param {string} name - Job name, for logging
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>} Resolves/rejects with fn's result
 */
function runExclusive(name, fn) {
  pending++
  if (running) {
    log.info({ job: name, waitingOn: running, queued: pending }, `Job "${name}" queued behind "${running}"`)
  }

  const run = tail.then(async () => {
    pending--
    running = name
    try {
      return await fn()
    } finally {
      running = null
    }
  })

  // Keep the chain alive regardless of this job's outcome
  tail = run.catch(() => {})
  return run
}

/**
 * Resolves when every job queued so far has finished.
 * @returns {Promise<void>}
 */
function whenIdle() {
  return tail
}

/** @returns {{ running: string|null, pending: number }} */
function getState() {
  return { running, pending }
}

module.exports = { runExclusive, whenIdle, getState }
