import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'
import fc from 'fast-check'

const { rateFor, settledLevel, nextLevel, priceAt, levelFor, highestPrice, fillOrder } = createRequire(import.meta.url)('./pricing')

const GRAIN = { name: 'Grain', tags: ['Food'] }
const MARKET = { basePrice: 10, normal: 600, level: 1 }

describe('supply and demand', () => {
  it('add up item and category effects from every tag, each on its own side', () => {
    const effects = [
      { supply: { goods: { Grain: 0.2 }, tags: { Food: 0.1, 'Luxury Goods': 3 } } },
      { supply: { goods: {}, tags: { Food: -0.5 } }, demand: { goods: { Grain: 0.4 }, tags: {} } },
    ]
    expect(rateFor('supply', GRAIN, effects)).toBeCloseTo(0.8)
    expect(rateFor('demand', GRAIN, effects)).toBeCloseTo(1.4)
  })

  it('stay within limits however many effects add up', () => {
    expect(rateFor('supply', GRAIN, [{ supply: { goods: { Grain: -10 } } }])).toBe(0.1)
    expect(rateFor('demand', GRAIN, [{ demand: { goods: { Grain: 10 } } }])).toBe(5)
  })
})

describe('stock', () => {
  it('settles from any start, at the extremes too', () => {
    for (const supply of [0.1, 1, 5]) {
      for (const demand of [0.1, 1, 5]) {
        for (let level of [0.01, 1, 80]) {
          for (let day = 0; day < 2000; day++) level = nextLevel({ level, supply, demand, luck: 0 })
          expect(level).toBeCloseTo(settledLevel({ supply, demand }), 6)
        }
      }
    }
  })

  it('never runs out, even with the worst luck', () => {
    expect(nextLevel({ level: 1, supply: 0.1, demand: 5, luck: -1 })).toBeGreaterThan(0)
  })
})

describe('prices', () => {
  it('are the base price at normal stock, and rise as stock falls', () => {
    expect(priceAt({ basePrice: 10, level: 1 })).toBe(10)
    expect(priceAt({ basePrice: 10, level: 0.5 })).toBeCloseTo(18.66)
    expect(priceAt({ basePrice: 10, level: 2 })).toBeCloseTo(5.36)
    expect(priceAt({ basePrice: 0, level: 1 })).toBe(0.01)
  })

  it('can be turned back into stock', () => {
    for (const price of [0.5, 10, 33.33, highestPrice(10)]) {
      expect(priceAt({ basePrice: 10, level: levelFor({ basePrice: 10, price }) })).toBe(price)
    }
  })
})

describe('orders', () => {
  it('raise the price when buying and lower it when selling, more so in a small city', () => {
    const bought = fillOrder('buy', 15, MARKET)
    expect(bought.filled).toBe(15)
    expect(bought.total).toBeGreaterThan(150)
    expect(priceAt({ ...MARKET, level: bought.level })).toBeCloseTo(10.23)
    expect(fillOrder('sell', 15, MARKET).total).toBeLessThan(150)
    expect(fillOrder('buy', 15, { ...MARKET, normal: 300 }).total).toBeGreaterThan(bought.total)
  })

  it('stop when the gold or the stock runs out', () => {
    expect(fillOrder('buy', 15, MARKET, 100).filled).toBe(9)
    expect(fillOrder('buy', 15, MARKET, 100).total).toBeLessThanOrEqual(100)
    const last = fillOrder('buy', 50, { ...MARKET, level: 20.5 / 600 })
    expect(last.filled).toBe(14) // a city keeps the last 1%
    expect(last.level).toBeGreaterThan(0.01)
  })

  it('never make money by trading back and forth in one city', () => {
    const order = fc.record({ type: fc.constantFrom('buy', 'sell'), quantity: fc.integer({ min: 1, max: 80 }) })
    fc.assert(fc.property(fc.array(order, { maxLength: 8 }), fc.integer({ min: 100, max: 2000 }), (orders, stock) => {
      let level = stock / 600
      let gold = 0
      let held = 0
      const trade = (type, quantity) => {
        const result = fillOrder(type, quantity, { basePrice: 10, normal: 600, level })
        level = result.level
        gold += type === 'buy' ? -result.total : result.total
        held += type === 'buy' ? result.filled : -result.filled
      }
      for (const { type, quantity } of orders) trade(type, quantity)
      if (held !== 0) trade(held > 0 ? 'sell' : 'buy', Math.abs(held))
      if (held === 0) expect(Math.abs(gold)).toBeLessThan(0.1) // a price may round the other way
    }))
  })
})
