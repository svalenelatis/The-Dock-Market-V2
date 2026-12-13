import { describe, it, expect } from 'vitest'
import { formatCurrency, sortPriceEntries } from './formatters'

describe('lib/formatters', () => {
  describe('formatCurrency', () => {
    it('formats an integer with two decimal places', () => {
      expect(formatCurrency(10)).toBe('$10.00')
    })

    it('formats a decimal with one digit to two decimal places', () => {
      expect(formatCurrency(0.5)).toBe('$0.50')
    })

    it('formats a number already with two decimal places', () => {
      expect(formatCurrency(1234.56)).toBe('$1234.56')
    })

    it('formats zero', () => {
      expect(formatCurrency(0)).toBe('$0.00')
    })

    it('formats a large number', () => {
      expect(formatCurrency(99999.99)).toBe('$99999.99')
    })

    it('rounds to two decimal places', () => {
      expect(formatCurrency(1.999)).toBe('$2.00')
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
