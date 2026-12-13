const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const { runExclusive } = require('../../lib/jobLock')
const { jobs, runAllJobs } = require('../../game/daily-update')
const { recordAudit } = require('../../utils/audit')
const { route } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

// Everything runs through runExclusive, so a manual run never overlaps another job.

/** POST /api/admin/daily-update: run every game job now. 207 if part of it failed. */
router.post('/', route(async (req, res) => {
  const startTime = Date.now()
  const results = await runExclusive('manual:daily-update', runAllJobs)
  const elapsed_ms = Date.now() - startTime
  await recordAudit(req, 'CREATE', 'daily_update', 'manual', { elapsed_ms, results })

  const success = results.errors.length === 0
  req.log[success ? 'info' : 'warn']({ operation: 'runDailyUpdate', elapsed_ms, results }, 'Daily update finished')
  res.status(success ? 200 : 207).json({ success, elapsed_ms, ...results })
}))

/** POST /api/admin/daily-update/market, /transactions or /factories: run one game job now. */
for (const [name, job] of Object.entries(jobs)) {
  router.post(`/${name}`, route(async (req, res) => {
    const result = await runExclusive(`manual:${name}`, job)
    await recordAudit(req, 'CREATE', 'daily_update', name, { result })
    res.json(result)
  }))
}

module.exports = router
