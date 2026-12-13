import { createRequire } from 'module'
import { describe, it, expect } from 'vitest'
import { previewTrade } from './tradePlan'

// The backend won't load without these. Nothing here contacts a project.
for (const key of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) process.env[key] ||= 'http://localhost'
const { checkPlan, settle } = createRequire(import.meta.url)('../../../backend/game/trades.js')

const prices = [
  { itemName: 'Grain', price: 10, active: true },
  { itemName: 'Iron', price: 0.1, active: true },
  { itemName: 'Coal', price: 5, active: false },
]
const ship = { cargo: { Grain: 5, Coal: 2 }, capacity: 10, gold: 20, prices }
const buy = (itemName, quantity) => ({ type: 'buy', itemName, quantity })
const sell = (itemName, quantity) => ({ type: 'sell', itemName, quantity })

describe('previewTrade', () => {
  it('starts from what the ship holds', () => {
    expect(previewTrade([], ship)).toEqual({ lines: [], cargo: { Grain: 5, Coal: 2 }, space: 3, cost: 0, revenue: 0, valid: true, short: false })
  })

  it('works in order, so selling first makes room and pays for what follows', () => {
    const plan = previewTrade([sell('Grain', 5), buy('Grain', 7)], ship)
    expect(plan).toMatchObject({ valid: true, short: false, cost: 70, revenue: 50, cargo: { Grain: 7, Coal: 2 }, space: 1 })
    expect(previewTrade([buy('Grain', 3), sell('Grain', 8)], ship)).toMatchObject({ valid: true, short: true })
  })

  it('marks what cannot be done, such as a sale whose purchase was removed', () => {
    expect(previewTrade([sell('Grain', 6)], ship).lines[0].problem).toBe('Only 5 aboard by then')
    expect(previewTrade([buy('Grain', 4)], ship).lines[0].problem).toBe('Only room for 3 by then')
    expect(previewTrade([buy('Coal', 1)], ship)).toMatchObject({ valid: false, lines: [{ value: null, problem: "Isn't sold there" }] })
    expect(previewTrade([sell('Coal', 2)], ship)).toMatchObject({ valid: true, revenue: 10 })
  })

  it('counts in cents', () => {
    expect(previewTrade([buy('Iron', 3)], { ...ship, gold: 0.3 })).toMatchObject({ short: false, cost: 0.3 })
  })

  it('agrees with the backend', () => {
    // In a city so large that prices don't move during an order, which the form leaves out
    const market = Object.fromEntries(prices.map((p) => [p.itemName, { active: p.active, basePrice: p.price, level: 1, normal: 1e9 }]))
    const steps = [buy('Grain', 1), buy('Grain', 3), buy('Iron', 2), buy('Coal', 1), sell('Grain', 5), sell('Grain', 6), sell('Coal', 2), sell('Iron', 1)]
    for (const a of steps) for (const b of steps) for (const c of steps) {
      const actions = [a, b, c]
      const plan = previewTrade(actions, ship)
      expect(plan.valid, JSON.stringify(actions)).toBe(checkPlan(actions, { ...ship, market }) === null)
      if (!plan.valid) continue
      const boughtAll = settle(actions, { ...ship, market }).results.every((r) => r.type === 'sell' || r.filled === r.requested)
      expect(!plan.short, JSON.stringify(actions)).toBe(boughtAll)
    }
  })
})
