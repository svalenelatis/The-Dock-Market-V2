import { describe, it, expect, afterEach, vi } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const supabase = require('../lib/supabase')
const { createFakeSupabase } = require('../test-utils/fakeSupabase')
const { roundGold, diffQuantities, pickStartingFactory, createFactory, startPlayer } = require('./assets')
const { runFactoryProcessing } = require('./factories')
const { travelDays, localDateString } = require('./travel')
const { getSetting, DEFAULTS } = require('./settings')

const original = { from: supabase.from, rpc: supabase.rpc }
let fake
function useSeed(seed) {
  fake = createFakeSupabase(seed)
  supabase.from = fake.client.from
  supabase.rpc = fake.client.rpc
}
afterEach(() => {
  vi.restoreAllMocks()
  Object.assign(supabase, original)
})

describe('travel', () => {
  it('takes distance / speed days, rounded up, and at least one', () => {
    expect(travelDays({ x: 0, y: 0 }, { x: 3, y: 4 }, 2)).toBe(3)
    expect(travelDays({ x: 3, y: 4 }, { x: -3, y: -4 }, 5)).toBe(2)
    expect(travelDays({ x: 5, y: 5 }, { x: 5, y: 5 }, 10)).toBe(1)
  })

  it('writes dates with zero padding', () => {
    expect(localDateString(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

describe('amounts', () => {
  it('rounds gold to cents', () => {
    expect(roundGold(0.1 + 0.2)).toBe(0.3)
    expect(roundGold(-4.444)).toBe(-4.44)
  })

  it('finds only what changed', () => {
    expect(diffQuantities({ Grain: 3, Iron: 4, Wood: 1 }, { Grain: 5, Iron: 4, Fish: 2 })).toEqual({ Grain: 2, Wood: -1, Fish: 2 })
    expect(diffQuantities(undefined, { Grain: 1 })).toEqual({ Grain: 1 })
  })
})

describe('settings', () => {
  it('falls back to the default when a setting is missing or invalid', async () => {
    useSeed({ configurations: [{ key: 'max_trade_actions', value: 2.5 }, { key: 'random_tag_chance', value: 0 }] })
    expect(await getSetting('max_trade_actions')).toBe(10)
    expect(await getSetting('random_tag_chance')).toBe(0)
    expect(await getSetting('starting_player_state')).toEqual(DEFAULTS.starting_player_state)
  })
})

describe('starting out', () => {
  it('never picks the output as an input, or the same input twice', () => {
    for (let i = 0; i < 200; i++) {
      const factory = pickStartingFactory({ possible_outputs: ['Grain', 'Iron'], possible_inputs: ['Grain', 'Iron', 'Wood'], output_quantity: 2 })
      const inputs = factory.input_requirements.map((r) => r.item)
      expect(inputs).not.toContain(factory.output_production.item)
      expect(new Set(inputs).size).toBe(inputs.length)
      expect(inputs.length).toBeGreaterThanOrEqual(1)
      expect(factory.factory_type).toBe(factory.output_production.item)
    }
  })

  it('needs no inputs when there are none to choose from', () => {
    expect(pickStartingFactory({ possible_outputs: ['Grain'], possible_inputs: ['Grain'], output_quantity: 2 }).input_requirements).toEqual([])
  })

  it('uses the starting_player_state setting', async () => {
    const start = { ...DEFAULTS.starting_player_state, starting_gold: 777 }
    useSeed({ configurations: [{ key: 'starting_player_state', value: start }] })
    fake.onRpc('complete_onboarding', (args) => ({ data: args, error: null }))
    expect(await startPlayer('p1', 'Gull')).toMatchObject({ p_gold: 777, p_ship: { name: 'Gull', speed: 1, cargo_capacity: 15 } })
  })
})

describe('factories', () => {
  const grain = { input_requirements: [], output_production: { item: 'Grain', quantity: 2 } }

  it('pauses for archived players', async () => {
    useSeed({
      players: [{ id: 'p1', gold: 0, archived: true }, { id: 'p2', gold: 0, archived: false }],
      factories: [{ id: 'f1', player_id: 'p1', active: true, ...grain }, { id: 'f2', player_id: 'p2', active: true, ...grain }],
    })
    expect(await runFactoryProcessing()).toMatchObject({ processed: 1, skipped: 0, failed: 0 })
    expect(fake.rpcCalls.map((c) => c.args.p_player_id)).toEqual(['p2'])
  })

  it('can only be created with real items, or Gold', async () => {
    useSeed({ players: [{ id: 'p1' }], items: [{ name: 'Grain' }] })
    const gold = [{ item: 'Gold', quantity: 5 }]
    await expect(createFactory('p1', { factory_type: 'Farm', ...grain, input_requirements: gold })).resolves.toMatchObject({ factory_type: 'Farm' })
    await expect(createFactory('p1', { factory_type: 'X', ...grain, input_requirements: [{ item: 'Grian', quantity: 1 }] })).rejects.toThrow('No such item: Grian')
    await expect(createFactory('nobody', { factory_type: 'Farm', ...grain })).rejects.toMatchObject({ statusCode: 404 })
  })
})
