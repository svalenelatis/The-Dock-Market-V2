import { describe, it, expect, vi } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { createSkewRetryFetch } = require('./supabase')

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const skewError = () => json(401, { code: 'PGRST303', message: 'JWT issued at future' })

function setup(responses) {
  const fetchImpl = vi.fn()
  for (const r of responses) fetchImpl.mockImplementationOnce(async () => r())
  const onRetry = vi.fn()
  const wrapped = createSkewRetryFetch({ fetchImpl, delaysMs: [1, 1, 1], onRetry })
  return { wrapped, fetchImpl, onRetry }
}

describe('createSkewRetryFetch', () => {
  it('retries PGRST303 and returns the first success', async () => {
    const { wrapped, fetchImpl, onRetry } = setup([skewError, skewError, () => json(200, [{ id: 1 }])])

    const res = await wrapped('https://x.supabase.co/rest/v1/price_sheets', { method: 'GET' })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([{ id: 1 }])
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(onRetry).toHaveBeenCalledTimes(2)
  })

  it('re-sends the same body on retried writes', async () => {
    const { wrapped, fetchImpl } = setup([skewError, () => json(201, {})])
    const init = { method: 'POST', body: JSON.stringify({ p_delta: 5 }) }

    await wrapped('https://x.supabase.co/rest/v1/rpc/adjust_player_gold', init)

    expect(fetchImpl.mock.calls[1][1].body).toBe(init.body)
  })

  it('gives up after the configured retries and returns the last error', async () => {
    const { wrapped, fetchImpl } = setup([skewError, skewError, skewError, skewError])

    const res = await wrapped('https://x.supabase.co/rest/v1/items')

    expect(res.status).toBe(401)
    expect((await res.json()).code).toBe('PGRST303')
    expect(fetchImpl).toHaveBeenCalledTimes(4) // 1 + 3 retries
  })

  it('does not retry other 401s or other errors', async () => {
    for (const r of [
      () => json(401, { code: 'PGRST301', message: 'JWT expired' }),
      () => json(500, { code: 'XX000' }),
      () => new Response('not json', { status: 401 }),
    ]) {
      const { wrapped, fetchImpl, onRetry } = setup([r])
      await wrapped('https://x.supabase.co/rest/v1/items')
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(onRetry).not.toHaveBeenCalled()
    }
  })

  it('does not retry Request objects, whose body cannot be re-sent', async () => {
    const { wrapped, fetchImpl } = setup([skewError])
    const res = await wrapped(new Request('https://x.supabase.co/rest/v1/items'))
    expect(res.status).toBe(401)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
