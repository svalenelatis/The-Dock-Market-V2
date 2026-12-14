import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const supabase = require('../lib/supabase')
const { createFakeSupabase } = require('../test-utils/fakeSupabase')
const { runDueDay, runNextDayNow } = require('./day')

const original = { from: supabase.from, rpc: supabase.rpc }
const START = new Date('2030-01-01T12:00:00Z')
let fake

function useSeed({ minutes = 60, clock, ...overrides } = {}) {
  fake = createFakeSupabase({
    game_clock: [{ current_day: 1, day_length_minutes: minutes, next_day_at: new Date(+START + minutes * 60000).toISOString(), ...clock }],
    game_day_steps: [],
    players: [{ id: 'p1', gold: 100, home_port_id: 'home', archived: false }],
    ships: [{ id: 's1', player_id: 'p1', speed: 1, status: 'TRAVELING' }],
    cities: [
      { id: 'home', name: 'Home', active: true, size: 1, volatility: 0.5, location: { x: 0, y: 0 } },
      { id: 'port', name: 'Port', active: true, size: 1, volatility: 0.5, location: { x: 2, y: 0 } },
    ],
    items: [{ id: 'grain', name: 'Grain', base_price: 10, tags: ['Food'], active: true }],
    price_sheets: ['home', 'port'].map((city_id) => ({
      id: `ps-${city_id}`, city_id, item_id: 'grain', price: 10, stock_level: 1, items: { name: 'Grain', active: true, base_price: 10 },
    })),
    city_tags: [{ id: 'ev', can_be_event: true, active: true, effects: {} }],
    city_tag_assignments: [],
    configurations: [{ key: 'random_tag_chance', value: 0.5 }],
    factories: [{ id: 'f1', player_id: 'p1', active: true, input_requirements: [], output_production: { item: 'Grain', quantity: 2 } }],
    player_inventories: [],
    ship_inventories: [],
    transactions: [{
      id: 't1', player_id: 'p1', ship_id: 's1', target_city_id: 'port', status: 'PENDING', arrives_on_day: 3, created_at: 'a',
      actions: { action: [{ type: 'buy', itemName: 'Grain', quantity: 3 }] },
    }],
    ...overrides,
  })
  supabase.from = fake.client.from
  supabase.rpc = fake.client.rpc
}

const today = () => fake.tables().game_clock[0].current_day
const steps = () => Object.fromEntries(fake.tables().game_day_steps.map((s) => [`${s.day} ${s.step}`, s.status]))
const made = () => fake.tables().player_inventories[0]?.quantity ?? 0
const later = (minutes) => vi.setSystemTime(Date.now() + minutes * 60000)

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ['Date'] })
  useSeed()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  Object.assign(supabase, original)
})

describe('runDueDay', () => {
  it('waits until the day is due, then runs every step once', async () => {
    await runDueDay()
    expect([today(), steps()]).toEqual([1, {}])
    later(60)
    await runDueDay()
    await runDueDay()
    expect(today()).toBe(2)
    expect(steps()).toEqual({ '2 market': 'done', '2 trades': 'done', '2 factories': 'done', '2 exchange': 'done' })
    expect(made()).toBe(2)
  })

  it('does nothing while paused, until an admin runs a day', async () => {
    useSeed({ clock: { next_day_at: null, seconds_left: 5 } })
    later(6000)
    await runDueDay()
    expect(today()).toBe(1)
    expect(await runNextDayNow(1)).toMatchObject({ day: 2, steps: [{ status: 'done' }, { status: 'done' }, { status: 'done' }, { status: 'done' }] })
  })

  it('runs one day after a long downtime', async () => {
    later(60 * 24 * 7)
    await runDueDay()
    await runDueDay()
    expect(today()).toBe(2)
  })

  it('finishes a day that was cut off between steps', async () => {
    useSeed({ clock: { current_day: 2 }, game_day_steps: [
      { day: 2, step: 'market', status: 'done' }, { day: 2, step: 'trades', status: 'waiting' }, { day: 2, step: 'factories', status: 'waiting' },
    ] })
    await runDueDay()
    expect(steps()).toEqual({ '2 market': 'done', '2 trades': 'done', '2 factories': 'done' })
    expect(fake.tables().price_sheets[0].price).toBe(10)
  })

  it('leaves a day alone while another server is running it, then flags the step if that server dies', async () => {
    useSeed({
      clock: { current_day: 2 },
      game_day_steps: [
        { day: 2, step: 'market', status: 'done' },
        { day: 2, step: 'trades', status: 'running', alive_at: START.toISOString() },
        { day: 2, step: 'factories', status: 'waiting' },
      ],
    })
    fake.tables().transactions[0].status = 'EXECUTING'
    later(0.5)
    await runDueDay()
    expect(steps()).toMatchObject({ '2 trades': 'running', '2 factories': 'waiting' })
    await expect(runNextDayNow(2)).rejects.toMatchObject({ statusCode: 409 })

    later(1)
    await runDueDay()
    expect(steps()).toMatchObject({ '2 trades': 'interrupted', '2 factories': 'done' })
    expect(fake.tables().transactions[0].status).toBe('FAILED') // never repeated
    expect(fake.tables().ships[0].status).toBe('READY') // and not stuck until the next day
  })

  it('carries on with the other steps when one fails, and does not repeat it', async () => {
    fake.failTable('select', 'items')
    later(60)
    await runDueDay()
    await runDueDay()
    expect(steps()).toEqual({ '2 market': 'failed', '2 trades': 'done', '2 factories': 'done', '2 exchange': 'done' })
    expect(made()).toBe(2)
  })

  it('tries trades once more if they could not be loaded', async () => {
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn) => { fn() })
    useSeed({ transactions: [{ id: 't1', player_id: 'p1', ship_id: 's1', target_city_id: 'port', status: 'PENDING', arrives_on_day: 2, actions: { action: [{ type: 'buy', itemName: 'Grain', quantity: 1 }] } }] })
    const from = supabase.from
    let failures = 1
    supabase.from = (table) => {
      if (table === 'ship_inventories' && failures-- > 0) throw new Error('network')
      return from(table)
    }
    later(60)
    await runDueDay()
    expect(steps()['2 trades']).toBe('done')
    expect(fake.tables().transactions[0].status).toBe('COMPLETED')
  })
})

describe('day length', () => {
  /** Ten days with the same random numbers, with or without real time in between. */
  async function play(minutes) {
    vi.setSystemTime(START)
    let seed = 42
    vi.spyOn(Math, 'random').mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647)
    useSeed({ minutes })
    for (let i = 0; i < 10; i++) {
      later(minutes)
      await runDueDay()
    }
    const tables = fake.tables()
    const { game_clock, game_day_steps, ...rest } = tables
    expect(game_clock[0].current_day).toBe(11)
    return JSON.parse(JSON.stringify(rest, (key, value) => (key === 'assigned_at' ? undefined : value)))
  }

  it('does not change what happens', async () => {
    const hour = await play(60)
    expect(await play(1440)).toEqual(hour)
    expect(hour.transactions.map((t) => [t.status, t.arrives_on_day])).toEqual([['COMPLETED', 3], ['COMPLETED', 5]])
    expect(hour.city_tag_assignments.length).toBeGreaterThan(0)
  })
})
