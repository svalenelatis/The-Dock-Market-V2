const { createChildLogger } = require('./logger')

const log = createChildLogger('job-lock')

/**
 * Serializes game days so they never run concurrently, whether started by the clock or by an admin.
 *
 * Jobs queue behind each other in FIFO order. Overlapping jobs used to
 * overwrite each other's gold/inventory writes.
 *
 * This covers one process. Between servers, each day and step is claimed in the
 * database (see game/day.js), so a brief overlap during a deploy is safe.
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
