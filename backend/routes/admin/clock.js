const { Router } = require('express')
const adminAuth = require('../../middleware/admin')
const { runExclusive } = require('../../lib/jobLock')
const scheduler = require('../../lib/scheduler')
const { getClock, pauseClock, resumeClock, setDayLength } = require('../../game/clock')
const { getDaySteps, runNextDayNow } = require('../../game/day')
const { recordAudit } = require('../../utils/audit')
const { route } = require('../../utils/http')

const router = Router()
router.use(adminAuth)

/** GET /api/admin/clock: the clock, and what ran on the current day. */
router.get('/', route(async (req, res) => {
  const clock = await getClock()
  res.json({ clock, steps: await getDaySteps(clock.current_day) })
}))

/** Change the clock, and have the scheduler notice. */
async function change(req, res, clock, details) {
  scheduler.checkSoon()
  await recordAudit(req, 'UPDATE', 'game_clock', 'clock', details)
  res.json({ clock })
}

/** POST /api/admin/clock/pause and /resume. Pausing keeps the time left in the day. */
router.post('/pause', route(async (req, res) => change(req, res, await pauseClock(), { paused: true })))
router.post('/resume', route(async (req, res) => change(req, res, await resumeClock(), { paused: false })))

/** PUT /api/admin/clock/day-length. Body: { minutes } */
router.put('/day-length', route(async (req, res) => {
  const { minutes } = req.body
  await change(req, res, await setDayLength(minutes), { day_length_minutes: minutes })
}))

/** POST /api/admin/clock/run-day: start the next day now. Body: { day }, the current day. */
router.post('/run-day', route(async (req, res) => {
  const { day, steps } = await runExclusive('admin:run-day', () => runNextDayNow(req.body.day))
  scheduler.checkSoon()
  await recordAudit(req, 'CREATE', 'game_day', String(day), { steps })
  res.json({ clock: await getClock(), steps })
}))

module.exports = router
