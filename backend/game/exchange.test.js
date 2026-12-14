import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const supabase = require('../lib/supabase')
const { createFakeSupabase } = require('../test-utils/fakeSupabase')
const { stockedDay, priceFor, rollOffers, isShop } = require('./offers')
const { runExchangeRestock } = require('./exchange')
const { runOrder, runFactoryProcessing } = require('./factories')
const { EXCHANGE_DEFAULT } = require('./exchangeDefaults')
const { validateConfiguration } = require('../utils/admin-validators')

/** The same numbers every time. */
function seeded(seed = 7) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}

describe('stockedDay', () => {
  it('restocks on day 1 and every refresh_days after', () => {
    expect([1, 6, 7, 12, 13].map((day) => stockedDay(day, 6))).toEqual([1, 1, 7, 7, 13])
    expect([1, 2, 3].map((day) => stockedDay(day, 1))).toEqual([1, 2, 3])
  })
})

describe('priceFor', () => {
  it('charges more for each one owned beyond the first', () => {
    expect([0, 1, 2, 3].map((owned) => priceFor(600, owned, 0.25))).toEqual([600, 600, 750, 938])
    expect(priceFor(600, 5, 0)).toBe(600)
  })
})

describe('rollOffers', () => {
  const config = { ...EXCHANGE_DEFAULT, offers: 6 }

  it('always offers a ship first and a building second', () => {
    const random = seeded()
    for (let i = 0; i < 50; i++) {
      const offers = rollOffers(config, { ships: 1, factories: 1 }, random)
      expect(offers.map((o) => o.slot)).toEqual([0, 1, 2, 3, 4, 5])
      expect(offers.slice(0, 2).map((o) => o.kind)).toEqual(['ship', 'factory'])
    }
  })

  it('describes what will be built, priced for what the player owns', () => {
    const [ship, building] = rollOffers({ ...config, ships: [config.ships[0]], factories: [config.factories[0]] }, { ships: 3, factories: 1 }, seeded())
    expect(ship).toEqual({ slot: 0, kind: 'ship', name: 'Sloop', spec: { speed: 1, cargo_capacity: 20 }, price: Math.round(600 * 1.25 ** 2) })
    expect(building).toEqual({
      slot: 1, kind: 'factory', name: 'Farm', price: 400,
      spec: { input_requirements: [], output_production: { item: 'Grain', quantity: 3 } },
    })
  })

  it('picks templates by weight', () => {
    const counts = { Common: 0, Rare: 0 }
    const ships = [{ name: 'Common', weight: 9, price: 1, speed: 1, cargo_capacity: 1 }, { name: 'Rare', weight: 1, price: 1, speed: 1, cargo_capacity: 1 }]
    const random = seeded()
    for (let i = 0; i < 2000; i++) counts[rollOffers({ ...config, offers: 2, ships }, { ships: 1, factories: 1 }, random)[0].name]++
    expect(counts.Rare / 2000).toBeCloseTo(0.1, 1)
  })
})

describe('the default exchange setting', () => {
  it('is valid, and has ships, converters, producers and shops', () => {
    expect(validateConfiguration('exchange', EXCHANGE_DEFAULT).errors).toEqual([])
    const shops = EXCHANGE_DEFAULT.factories.filter((f) => isShop(f))
    expect(shops.map((s) => s.name)).toEqual(expect.arrayContaining(['Lumber Yard', 'Bank']))
    expect(EXCHANGE_DEFAULT.factories.some((f) => !isShop(f) && f.input_requirements.length > 0)).toBe(true)
    expect(EXCHANGE_DEFAULT.factories.some((f) => f.input_requirements.length === 0 && !isShop(f))).toBe(true)
  })

  it('is refused when broken', () => {
    const bad = { ...EXCHANGE_DEFAULT, refresh_days: 0, ships: [], factories: [{ name: '', price: -1, weight: 0, input_requirements: 'x', output_production: {} }] }
    expect(validateConfiguration('exchange', bad).errors).toEqual([
      'refresh_days must be a whole number from 1 to 365',
      'ships must be a list of 1 to 100 templates',
      'factories[0]: name must be 1 to 50 characters',
      'factories[0]: price must be a whole number from 0 to 1,000,000',
      'factories[0]: weight must be a number from 0.01 to 1000',
      'factories[0]: input_requirements must be an array',
      'factories[0]: output_production.item must be a non-empty string',
      'factories[0]: output_production.quantity must be an integer between 1 and 10,000',
    ])
  })
})

describe('runExchangeRestock', () => {
  const original = { from: supabase.from, rpc: supabase.rpc }
  let fake

  beforeEach(() => {
    fake = createFakeSupabase({
      players: [
        { id: 'p1', onboarding_complete: true, archived: false },
        { id: 'p2', onboarding_complete: true, archived: false },
        { id: 'new', onboarding_complete: false, archived: false },
        { id: 'gone', onboarding_complete: true, archived: true },
      ],
      ships: [{ id: 's1', player_id: 'p1' }, { id: 's2', player_id: 'p1' }, { id: 's3', player_id: 'p2' }],
      factories: [{ id: 'f1', player_id: 'p1' }],
      exchange_offers: [],
      configurations: [{ key: 'exchange', value: { ...EXCHANGE_DEFAULT, ships: [EXCHANGE_DEFAULT.ships[0]] } }],
    })
    supabase.from = fake.client.from
    supabase.rpc = fake.client.rpc
  })
  afterEach(() => Object.assign(supabase, original))

  const offers = () => fake.tables().exchange_offers

  it('stocks every active player once per restock, priced for what each owns', async () => {
    expect(await runExchangeRestock(1)).toMatchObject({ stockedDay: 1, stocked: 2, failed: 0 })
    expect(new Set(offers().map((o) => o.player_id))).toEqual(new Set(['p1', 'p2']))
    expect(offers().filter((o) => o.player_id === 'p1')).toHaveLength(4)
    const sloop = (player) => offers().find((o) => o.player_id === player && o.slot === 0).price
    expect([sloop('p1'), sloop('p2')]).toEqual([750, 600])

    const before = JSON.stringify(offers())
    expect(await runExchangeRestock(6)).toMatchObject({ stockedDay: 1, stocked: 0 })
    expect(JSON.stringify(offers())).toBe(before)

    expect(await runExchangeRestock(7)).toMatchObject({ stockedDay: 7, stocked: 2 })
    expect(offers().every((o) => o.stocked_day === 7)).toBe(true)
    expect(offers()).toHaveLength(8)
  })

  it('stocks the others when one fails, and that one on the next day', async () => {
    let failures = 1
    fake.onRpc('stock_exchange', (args) => {
      if (args.p_player_id === 'p1' && failures-- > 0) return { data: null, error: { message: 'boom' } }
      fake.tables().exchange_offers.push(...args.p_offers.map((o) => ({ ...o, player_id: args.p_player_id, stocked_day: args.p_stocked_day })))
      return { data: true, error: null }
    })
    expect(await runExchangeRestock(1)).toMatchObject({ stocked: 1, failed: 1 })
    expect(await runExchangeRestock(2)).toMatchObject({ stocked: 1, failed: 0 })
    expect(new Set(offers().map((o) => o.player_id))).toEqual(new Set(['p1', 'p2']))
  })
})

describe('shops', () => {
  it('run after the factories that make goods, which run oldest first', () => {
    const factories = [
      { id: 'yard', created_at: '1', output_production: { item: 'Gold', quantity: 35 } },
      { id: 'mill', created_at: '3', output_production: { item: 'Flour', quantity: 5 } },
      { id: 'farm', created_at: '2', output_production: { item: 'Grain', quantity: 3 } },
    ]
    expect(factories.sort(runOrder).map((f) => f.id)).toEqual(['farm', 'mill', 'yard'])
  })

  it('sell goods for gold, including goods made the same day', async () => {
    const original = { from: supabase.from, rpc: supabase.rpc }
    const fake = createFakeSupabase({
      players: [{ id: 'p1', gold: 10, archived: false }],
      player_inventories: [{ player_id: 'p1', item_name: 'Wood', quantity: 2 }],
      factories: [
        { id: 'yard', player_id: 'p1', active: true, created_at: '1', input_requirements: [{ item: 'Wood', quantity: 4 }], output_production: { item: 'Gold', quantity: 35 } },
        { id: 'camp', player_id: 'p1', active: true, created_at: '2', input_requirements: [], output_production: { item: 'Wood', quantity: 3 } },
      ],
    })
    supabase.from = fake.client.from
    supabase.rpc = fake.client.rpc
    try {
      expect(await runFactoryProcessing()).toMatchObject({ processed: 2, skipped: 0 })
      expect(fake.tables().players[0].gold).toBe(45)
      expect(fake.tables().player_inventories).toMatchObject([{ item_name: 'Wood', quantity: 1 }])
    } finally {
      Object.assign(supabase, original)
    }
  })
})
