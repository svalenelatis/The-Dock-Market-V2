import { describe, it, expect } from 'vitest'
import { formatGold, sortPriceEntries } from './formatters'

describe('lib/formatters', () => {
  describe('formatGold', () => {
    it('shows up to two decimal places, without a unit', () => {
      expect(formatGold(10)).toBe('10')
      expect(formatGold(0.5)).toBe('0.5')
      expect(formatGold(1.999)).toBe('2')
      expect(formatGold(12.345)).toBe('12.35')
    })
  })

  describe('sortPriceEntries', () => {
    it('sorts entries alphabetically by itemName', () => {
      const entries = [
        { itemName: 'Copper', price: 5 },
        { itemName: 'Apple', price: 2 },
        { itemName: 'Bread', price: 3 },
      ]
      const sorted = sortPriceEntries(entries)
      expect(sorted[0].itemName).toBe('Apple')
      expect(sorted[1].itemName).toBe('Bread')
      expect(sorted[2].itemName).toBe('Copper')
    })

    it('does not mutate the original array', () => {
      const entries = [
        { itemName: 'Zinc', price: 10 },
        { itemName: 'Iron', price: 8 },
      ]
      const sorted = sortPriceEntries(entries)
      expect(entries[0].itemName).toBe('Zinc')
      expect(sorted[0].itemName).toBe('Iron')
    })

    it('handles an empty array', () => {
      expect(sortPriceEntries([])).toEqual([])
    })

    it('handles a single entry', () => {
      const entries = [{ itemName: 'Gold', price: 100 }]
      const sorted = sortPriceEntries(entries)
      expect(sorted).toEqual([{ itemName: 'Gold', price: 100 }])
    })
  })
})
