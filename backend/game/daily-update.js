const { createChildLogger } = require('../lib/logger')
const { runMarketUpdate } = require('./market')
const { runTransactionProcessing } = require('./trades')
const { runFactoryProcessing } = require('./factories')

const log = createChildLogger('daily-update')

/** The game jobs, by the name used in cron_* settings and admin routes. Run them through lib/jobLock.js. */
const jobs = {
  market: runMarketUpdate,
  transactions: runTransactionProcessing,
  factories: runFactoryProcessing,
}

/** Run every job in order. If one fails, the others still run. */
async function runAllJobs() {
  const results = { market: null, transactions: null, factories: null, errors: [] }
  for (const [name, run] of Object.entries(jobs)) {
    try {
      results[name] = await run()
      for (const message of results[name].errors || []) results.errors.push(`${name}: ${message}`)
    } catch (err) {
      log.error({ job: name, err }, `${name} failed: ${err.message}`)
      results.errors.push(`${name} failed: ${err.message}`)
    }
  }
  return results
}

module.exports = { jobs, runAllJobs }
