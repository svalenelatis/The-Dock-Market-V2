import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { runExclusive, whenIdle, getState } = require('./jobLock')

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))

describe('jobLock', () => {
  it('runs jobs one at a time, in order', async () => {
    const events = []
    const job = (name, ms) => async () => {
      events.push(`start:${name}`)
      await tick(ms)
      events.push(`end:${name}`)
      return name
    }

    const results = await Promise.all([
      runExclusive('a', job('a', 20)),
      runExclusive('b', job('b', 1)),
      runExclusive('c', job('c', 1)),
    ])

    expect(results).toEqual(['a', 'b', 'c'])
    expect(events).toEqual(['start:a', 'end:a', 'start:b', 'end:b', 'start:c', 'end:c'])
  })

  it('keeps working after a job throws', async () => {
    await expect(runExclusive('boom', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    await expect(runExclusive('after', async () => 'ok')).resolves.toBe('ok')
  })

  it('whenIdle resolves only after queued jobs finish', async () => {
    let done = false
    runExclusive('slow', async () => { await tick(15); done = true })
    expect(getState().running === 'slow' || getState().pending > 0).toBe(true)
    await whenIdle()
    expect(done).toBe(true)
    expect(getState()).toEqual({ running: null, pending: 0 })
  })
})
