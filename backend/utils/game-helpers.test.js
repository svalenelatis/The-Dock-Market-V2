import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const {
  localDateString,
  validateAction,
  diffQuantities,
  normalizeInputRequirements,
  roundGold,
} = require('./game-helpers')

describe('localDateString', () => {
  it('formats with zero padding', () => {
    expect(localDateString(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

describe('validateAction', () => {
  it('accepts valid buy, sell and return actions', () => {
    expect(validateAction({ type: 'buy', itemName: 'Grain', quantity: 1 })).toBeNull()
    expect(validateAction({ type: 'sell', itemName: 'Grain', quantity: 10 })).toBeNull()
    expect(validateAction({ type: 'return' })).toBeNull()
  })

  it.each([
    [null],
    [{ type: 'steal', itemName: 'Grain', quantity: 1 }],
    [{ type: 'buy', itemName: '', quantity: 1 }],
    [{ type: 'buy', itemName: 'Grain', quantity: 0 }],
    [{ type: 'buy', itemName: 'Grain', quantity: -5 }],
    [{ type: 'sell', itemName: 'Grain', quantity: 1.5 }],
    [{ type: 'sell', itemName: 'Grain', quantity: '3' }],
  ])('rejects %j', (action) => {
    expect(validateAction(action)).toEqual(expect.any(String))
  })
})

describe('diffQuantities', () => {
  it('returns only non-zero changes, including removals and additions', () => {
    expect(diffQuantities({ Grain: 3, Iron: 4, Wood: 1 }, { Grain: 5, Iron: 4, Fish: 2 }))
      .toEqual({ Grain: 2, Wood: -1, Fish: 2 })
  })

  it('handles missing snapshots', () => {
    expect(diffQuantities(undefined, { Grain: 1 })).toEqual({ Grain: 1 })
    expect(diffQuantities({ Grain: 1 }, undefined)).toEqual({ Grain: -1 })
  })
})

describe('normalizeInputRequirements', () => {
  it('supports array, single-object and legacy map formats', () => {
    expect(normalizeInputRequirements([{ item: 'Grain', quantity: 2 }])).toEqual([{ item: 'Grain', quantity: 2 }])
    expect(normalizeInputRequirements({ item: 'Grain', quantity: 2 })).toEqual([{ item: 'Grain', quantity: 2 }])
    expect(normalizeInputRequirements({ Grain: 2, Iron: 1 })).toEqual([
      { item: 'Grain', quantity: 2 },
      { item: 'Iron', quantity: 1 },
    ])
  })

  it('treats empty values as no requirements', () => {
    expect(normalizeInputRequirements(null)).toEqual([])
    expect(normalizeInputRequirements({})).toEqual([])
  })
})

describe('roundGold', () => {
  it('rounds to cents', () => {
    expect(roundGold(0.1 + 0.2)).toBe(0.3)
    expect(roundGold(12.3456)).toBe(12.35)
    expect(roundGold(-4.444)).toBe(-4.44)
  })
})
