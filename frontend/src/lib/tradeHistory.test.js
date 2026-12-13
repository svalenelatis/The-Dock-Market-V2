import { describe, it, expect } from 'vitest'
import { describeTrade } from './tradeHistory'

const actions = { action: [{ type: 'sell', itemName: 'Grain', quantity: 5 }, { type: 'buy', itemName: 'Iron', quantity: 4 }] }
const home = { action: [{ type: 'return' }] }

describe('describeTrade', () => {
  it('lists the plan while the ship is on its way', () => {
    expect(describeTrade({ status: 'PENDING', actions })).toEqual({ isReturn: false, status: 'On the way', lines: ['Sell 5 Grain', 'Buy 4 Iron'], gold: null, reason: null })
  })

  it('lists what really happened afterwards', () => {
    const results = [
      { type: 'sell', itemName: 'Grain', requested: 5, filled: 5, price: 12, total: 60 },
      { type: 'buy', itemName: 'Iron', requested: 4, filled: 3, price: 30.5, total: 91.5 },
    ]
    expect(describeTrade({ status: 'COMPLETED', actions, results })).toMatchObject({
      status: 'Done', lines: ['Sold 5 Grain at 12 each', 'Bought 3 of 4 Iron at 30.5 each'], gold: -31.5,
    })
  })

  it('describes trips home', () => {
    expect(describeTrade({ status: 'PENDING', actions: home })).toMatchObject({ isReturn: true, status: 'Heading home', lines: ['Return trip'] })
    const results = [{ type: 'unload', itemName: 'Iron', filled: 3 }, { type: 'unload', itemName: 'Coal', filled: 1 }]
    expect(describeTrade({ status: 'COMPLETED', actions: home, results }).lines).toEqual(['Unloaded 3 Iron, 1 Coal'])
    expect(describeTrade({ status: 'COMPLETED', actions: home, results: [] }).lines).toEqual(['Came home empty'])
  })

  it('says why a trade failed', () => {
    expect(describeTrade({ status: 'FAILED', actions, failure_reason: 'An admin cancelled this trip.' })).toMatchObject({ status: 'Failed', lines: ['Sell 5 Grain', 'Buy 4 Iron'], reason: 'An admin cancelled this trip.' })
    expect(describeTrade({ status: 'FAILED', actions: home, failure_reason: null }).reason).toBe('Something went wrong.')
  })
})
