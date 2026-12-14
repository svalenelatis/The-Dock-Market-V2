import { describe, it, expect, beforeAll } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { loadWorld, runSimulation } = require('./simulate')
const { priceAt, rateFor, settledLevel } = require('../game/pricing')
const { validateCityTag, validateConfiguration } = require('../utils/admin-validators')

let world
beforeAll(async () => { world = await loadWorld() }, 60000)

describe('seed.sql', () => {
  it('has tags that are valid and only affect items and categories that exist', () => {
    expect([world.cities.length, world.items.length, world.events.length]).toEqual([14, 18, 28])
    const items = world.items.map((i) => i.name)
    const categories = world.items.flatMap((i) => i.tags)
    for (const effects of [...world.events.map((e) => e.effects), ...world.cities.flatMap((c) => c.effects)]) {
      expect(validateCityTag({ name: 'x', description: 'x', effects }).errors).toEqual([])
      for (const { goods, tags } of Object.values(effects)) {
        for (const name of Object.keys(goods)) expect(items).toContain(name)
        for (const name of Object.keys(tags)) expect(categories).toContain(name)
      }
    }
  })

  it('sells Zerikanium in one city, for about its base price', () => {
    expect(world.items.filter((i) => i.onlySoldIn).map((i) => [i.name, i.onlySoldIn])).toEqual([['Zerikanium', 'Blazefin Isles']])
    const item = world.items.find((i) => i.name === 'Zerikanium')
    const { effects } = world.cities.find((c) => c.name === 'Blazefin Isles')
    const level = settledLevel({ supply: rateFor('supply', item, effects), demand: rateFor('demand', item, effects) })
    expect(priceAt({ basePrice: item.basePrice, level })).toBeCloseTo(270, 0)
  })

  it('has valid market settings', () => {
    for (const key of ['random_tag_chance', 'normal_stock', 'exchange']) expect(validateConfiguration(key, world.settings[key]).errors).toEqual([])
  })
})

describe('runSimulation', () => {
  it('gives the same result for the same seed', () => {
    const options = { players: 5, days: 50 }
    expect(runSimulation(world, options)).toEqual(runSimulation(world, options))
    expect(runSimulation(world, options)).not.toEqual(runSimulation(world, { ...options, seed: 2 }))
  })

  it('has players buy from the Exchange, unless told not to', () => {
    const { exchange } = runSimulation(world, { players: 5, days: 60, normalStock: 2400 })
    expect(exchange.ships + exchange.buildings).toBeGreaterThan(2)
    expect(exchange.templates.map((t) => t.name)).toEqual([...world.settings.exchange.ships, ...world.settings.exchange.factories].map((t) => t.name))
    expect(runSimulation(world, { players: 5, days: 60, exchange: false }).exchange).toBeUndefined()
  })
})
