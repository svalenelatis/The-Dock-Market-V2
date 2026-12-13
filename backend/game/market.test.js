import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const supabase = require('../lib/supabase')
const { createFakeSupabase } = require('../test-utils/fakeSupabase')
const { runMarketUpdate, assignTag } = require('./market')

const original = { from: supabase.from, rpc: supabase.rpc }
let fake

const GRAIN = { id: 'i-grain', name: 'Grain', base_price: 10, tags: ['Food'], active: true }

function seed(overrides = {}) {
  return {
    cities: [{ id: 'c1', name: 'Katu', active: true, volatility: 0 }],
    items: [GRAIN],
    price_sheets: [{ id: 'ps1', city_id: 'c1', item_id: 'i-grain', price: 10, demand_setpoint: 1, integral: 0 }],
    city_tags: [],
    city_tag_assignments: [],
    ...overrides,
  }
}

function useSeed(data) {
  fake = createFakeSupabase(data)
  supabase.from = fake.client.from
  supabase.rpc = fake.client.rpc
}

/** An assignment row with its tag embedded, as Supabase returns it. */
function assignment(effects, extra = {}, tag = {}) {
  return {
    id: 'a1', city_id: 'c1', tag_id: 't1', active: true, is_permanent: true, expires_on_day: null,
    city_tags: { id: 't1', name: 'Tag', active: true, effects, ...tag },
    ...extra,
  }
}

const sheet = () => fake.tables().price_sheets[0]

// 0.99 means no random event (the chance check fails). Price noise is off
// because volatility is 0.
beforeEach(() => vi.spyOn(Math, 'random').mockReturnValue(0.99))
afterEach(() => {
  vi.restoreAllMocks()
  Object.assign(supabase, original)
})

describe('prices', () => {
  it('moves a price toward its target', async () => {
    useSeed(seed())
    const result = await runMarketUpdate(10)
    // target 11, error 1: 10 + 0.3 + 0.2
    expect(sheet()).toMatchObject({ price: 10.5, integral: 0.2, demand_setpoint: 1 })
    expect(result).toMatchObject({ itemsUpdated: 1, tagsRemoved: 0, tagsAdded: 0 })
  })

  it('settles at 1.1 times the base price after overshooting', async () => {
    useSeed(seed())
    let highest = 0
    for (let i = 0; i < 150; i++) {
      await runMarketUpdate(10)
      highest = Math.max(highest, sheet().price)
    }
    expect(highest).toBeGreaterThan(11)
    expect(sheet().price).toBeCloseTo(11, 0)
  })

  it('adds item and category effects together', async () => {
    useSeed(seed({ city_tag_assignments: [assignment({ goods: { Grain: 1 }, tags: { Food: 0.5, 'Luxury Goods': 5 } })] }))
    await runMarketUpdate(10)
    expect(sheet().demand_setpoint).toBe(2.5)
  })

  it('never lets demand or price fall to zero', async () => {
    useSeed(seed({ city_tag_assignments: [assignment({ goods: { Grain: -10 }, tags: {} })] }))
    for (let i = 0; i < 20; i++) await runMarketUpdate(10)
    expect(sheet().demand_setpoint).toBe(0.1)
    expect(sheet().price).toBeGreaterThanOrEqual(0.01)
  })

  it('keeps random movement within the city volatility', async () => {
    useSeed(seed({ cities: [{ id: 'c1', name: 'Katu', active: true, volatility: 0.5 }] }))
    Math.random.mockReturnValue(1)
    await runMarketUpdate(10)
    expect(sheet().price).toBeCloseTo(10.5 * 1.05, 2)
  })

  it('does not move the price of a retired item', async () => {
    useSeed(seed({ items: [{ ...GRAIN, active: false }] }))
    await runMarketUpdate(10)
    expect(sheet().price).toBe(10)
  })
})

describe('deleted tags', () => {
  it('have no effect on prices', async () => {
    useSeed(seed({ city_tag_assignments: [assignment({ goods: { Grain: 5 }, tags: {} }, {}, { active: false })] }))
    await runMarketUpdate(10)
    expect(sheet().demand_setpoint).toBe(1)
  })
})

describe('retired cities', () => {
  it('keep their prices and get no events', async () => {
    useSeed(seed({ cities: [{ id: 'c1', name: 'Katu', active: false, volatility: 0 }], city_tags: [{ id: 'ev', can_be_event: true, active: true }] }))
    Math.random.mockReturnValue(0)
    expect(await runMarketUpdate(10)).toMatchObject({ itemsUpdated: 0, tagsAdded: 0 })
    expect(sheet().price).toBe(10)
  })
})

describe('temporary tags', () => {
  it('deletes the tag of an expired price override, but not of an event', async () => {
    useSeed(seed({
      city_tags: [{ id: 'override', is_admin_override: true }, { id: 'event', is_admin_override: false }],
      city_tag_assignments: ['override', 'event'].map((id) => assignment({}, { id, tag_id: id, is_permanent: false, expires_on_day: 10 })),
    }))
    await runMarketUpdate(10)
    expect(fake.tables().city_tags.map((t) => t.id)).toEqual(['event'])
  })

  it('removes expired ones and keeps the rest', async () => {
    useSeed(seed({
      city_tag_assignments: [
        assignment({}, { id: 'old', is_permanent: false, expires_on_day: 10 }),
        assignment({}, { id: 'current', is_permanent: false, expires_on_day: 11 }),
        assignment({}, { id: 'permanent' }),
      ],
    }))
    const result = await runMarketUpdate(10)
    expect(result.tagsRemoved).toBe(1)
    expect(fake.tables().city_tag_assignments.map((a) => a.id)).toEqual(['current', 'permanent'])
  })
})

describe('random events', () => {
  const EVENT = { id: 'ev', name: 'Drought', can_be_event: true, active: true, effects: {} }

  it('starts one in a city when the chance check passes', async () => {
    useSeed(seed({ city_tags: [EVENT] }))
    Math.random.mockReturnValue(0)
    const result = await runMarketUpdate(10)
    expect(result.tagsAdded).toBe(1)
    expect(fake.tables().city_tag_assignments[0]).toMatchObject({ city_id: 'c1', tag_id: 'ev', is_permanent: false, expires_on_day: 13, active: true })
  })

  it('does not start one the city already has', async () => {
    useSeed(seed({ city_tags: [EVENT], city_tag_assignments: [assignment({}, { tag_id: 'ev' })] }))
    Math.random.mockReturnValue(0)
    expect((await runMarketUpdate(10)).tagsAdded).toBe(0)
  })

  it('uses the random_tag_chance setting', async () => {
    Math.random.mockReturnValue(0.5)
    useSeed(seed({ city_tags: [EVENT], configurations: [{ key: 'random_tag_chance', value: 0.4 }] }))
    expect((await runMarketUpdate(10)).tagsAdded).toBe(0)
    useSeed(seed({ city_tags: [EVENT], configurations: [{ key: 'random_tag_chance', value: 0.6 }] }))
    expect((await runMarketUpdate(10)).tagsAdded).toBe(1)
  })

  it('reuses the row of a tag that was removed from the city', async () => {
    useSeed(seed({ city_tags: [EVENT], city_tag_assignments: [assignment({}, { tag_id: 'ev', active: false })] }))
    Math.random.mockReturnValue(0)
    expect((await runMarketUpdate(10)).tagsAdded).toBe(1)
    expect(fake.tables().city_tag_assignments).toHaveLength(1)
    expect(fake.tables().city_tag_assignments[0]).toMatchObject({ id: 'a1', active: true, is_permanent: false })
  })
})

describe('assignTag', () => {
  it('refuses a tag the city already has', async () => {
    useSeed(seed({ city_tag_assignments: [assignment({})] }))
    await expect(assignTag({ cityId: 'c1', tagId: 't1', days: null })).rejects.toMatchObject({ statusCode: 409 })
  })

  it('makes a tag permanent, or counts its days from today', async () => {
    useSeed(seed({ game_clock: [{ current_day: 7 }] }))
    expect(await assignTag({ cityId: 'c1', tagId: 't2', days: null })).toMatchObject({ is_permanent: true, expires_on_day: null })
    expect(await assignTag({ cityId: 'c1', tagId: 't3', days: 3 })).toMatchObject({ is_permanent: false, expires_on_day: 10 })
    for (const days of [0, 1.5, '3', undefined]) {
      await expect(assignTag({ cityId: 'c1', tagId: 't4', days })).rejects.toMatchObject({ statusCode: 400 })
    }
  })
})
