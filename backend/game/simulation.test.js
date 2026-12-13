import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'module'

// Load via Node's require so the game code and this test share the same
// lib/supabase singleton, which we point at an in-memory fake.
const require = createRequire(import.meta.url)
const supabase = require('../lib/supabase')
const { createFakeSupabase } = require('../test-utils/fakeSupabase')
const { runTransactionProcessing } = require('./trades')
const { runFactoryProcessing } = require('./factories')

const TODAY = 10
const HOME = 'city-home'
const PORT = 'city-port'

function baseSeed(overrides = {}) {
  return {
    players: [{ id: 'p1', gold: 100, home_port_id: HOME }],
    ships: [{ id: 's1', player_id: 'p1', speed: 1, status: 'TRAVELING' }],
    cities: [
      // So large that trades don't move prices
      { id: HOME, active: true, size: 1e9, location: { x: 0, y: 0 } },
      { id: PORT, active: true, size: 1e9, location: { x: 3, y: 4 } },
    ],
    price_sheets: [
      { city_id: PORT, item_id: 'grain', price: 10, stock_level: 1, items: { name: 'Grain', active: true, base_price: 10 } },
      { city_id: PORT, item_id: 'iron', price: 20, stock_level: 1, items: { name: 'Iron', active: true, base_price: 20 } },
    ],
    ship_inventories: [],
    player_inventories: [],
    transactions: [],
    factories: [],
    ...overrides,
  }
}

function tradeTx(id, actions, extra = {}) {
  return {
    id,
    player_id: 'p1',
    ship_id: 's1',
    transaction_type: 'BUY',
    actions: { action: actions },
    target_city_id: PORT,
    arrives_on_day: TODAY,
    status: 'PENDING',
    created_at: '2030-01-01T00:00:00.000Z',
    ...extra,
  }
}

function returnTx(id, extra = {}) {
  return tradeTx(id, [{ type: 'return' }], { transaction_type: 'TRANSFER', target_city_id: HOME, ...extra })
}

let fake
const original = { from: supabase.from, rpc: supabase.rpc }

function useSeed(seed) {
  fake = createFakeSupabase(seed)
  supabase.from = fake.client.from
  supabase.rpc = fake.client.rpc
}

/** Settle trades a trip later each time, so a ship sent home has arrived by the next call. */
let day
const settleDay = () => runTransactionProcessing((day += 10) - 10)

const db = () => fake.tables()
const findTx = (id) => db().transactions.find((t) => t.id === id)
const ship = () => db().ships.find((s) => s.id === 's1')
const gold = () => db().players.find((p) => p.id === 'p1').gold
const playerItem = (name) => db().player_inventories.find((r) => r.player_id === 'p1' && r.item_name === name)?.quantity ?? 0
const shipItem = (name) => db().ship_inventories.find((r) => r.ship_id === 's1' && r.item_name === name)?.quantity ?? 0

beforeEach(() => {
  day = TODAY
  useSeed(baseSeed())
})
afterEach(() => {
  supabase.from = original.from
  supabase.rpc = original.rpc
})

describe('runTransactionProcessing', () => {
  it('completes a trade, sends the ship home, and unloads it on the next run', async () => {
    useSeed(baseSeed({ transactions: [tradeTx('t1', [{ type: 'buy', itemName: 'Grain', quantity: 5 }])] }))

    const first = await settleDay()
    expect(first).toMatchObject({ processed: 1, failed: 0, errors: [] })
    expect(gold()).toBe(50)
    expect(shipItem('Grain')).toBe(5)
    expect(findTx('t1').status).toBe('COMPLETED')
    expect(ship().status).toBe('RETURNING')

    const returns = db().transactions.filter((t) => t.actions.action[0].type === 'return')
    expect(returns).toHaveLength(1)
    expect(returns[0]).toMatchObject({ status: 'PENDING', ship_id: 's1', target_city_id: HOME })

    const second = await settleDay()
    expect(second).toMatchObject({ processed: 1, failed: 0 })
    expect(playerItem('Grain')).toBe(5)
    expect(shipItem('Grain')).toBe(0)
    expect(ship().status).toBe('READY')
  })

  it('never processes the same transaction twice', async () => {
    useSeed(baseSeed({ transactions: [tradeTx('t1', [{ type: 'buy', itemName: 'Grain', quantity: 5 }])] }))

    await settleDay()
    const goldAfterFirst = gold()
    const grainAfterFirst = shipItem('Grain')

    // Second run only sees the new return trip, not t1 again
    await settleDay()
    expect(gold()).toBe(goldAfterFirst)
    expect(findTx('t1').status).toBe('COMPLETED')
    expect(playerItem('Grain')).toBe(grainAfterFirst)
  })

  it('partially fills buys when gold runs out, chaining gold across transactions', async () => {
    useSeed(baseSeed({
      players: [{ id: 'p1', gold: 35, home_port_id: HOME }],
      ships: [
        { id: 's1', player_id: 'p1', speed: 1, status: 'TRAVELING' },
        { id: 's2', player_id: 'p1', speed: 1, status: 'TRAVELING' },
      ],
      transactions: [
        tradeTx('t1', [{ type: 'buy', itemName: 'Grain', quantity: 2 }], { created_at: '2030-01-01T00:00:00Z' }),
        tradeTx('t2', [{ type: 'buy', itemName: 'Grain', quantity: 5 }], { ship_id: 's2', created_at: '2030-01-01T00:00:01Z' }),
      ],
    }))

    await settleDay()
    expect(gold()).toBe(5) // 2*10 + 1*10
    expect(shipItem('Grain')).toBe(2)
    expect(db().ship_inventories.find((r) => r.ship_id === 's2').quantity).toBe(1)
  })

  it('credits cargo only once when a ship has two return trips', async () => {
    useSeed(baseSeed({
      ship_inventories: [{ id: 'si1', ship_id: 's1', item_name: 'Iron', quantity: 7 }],
      ships: [{ id: 's1', player_id: 'p1', speed: 1, status: 'RETURNING' }],
      transactions: [returnTx('r1'), returnTx('r2')],
    }))

    const result = await settleDay()
    expect(result.processed).toBe(2)
    expect(playerItem('Iron')).toBe(7)
    expect(shipItem('Iron')).toBe(0)
    expect(ship().status).toBe('READY')
  })

  it('fails transactions with invalid quantities without touching gold, and still brings the ship home', async () => {
    useSeed(baseSeed({ transactions: [tradeTx('t1', [{ type: 'buy', itemName: 'Grain', quantity: -100 }])] }))

    const result = await settleDay()
    expect(result).toMatchObject({ processed: 0, failed: 1 })
    expect(gold()).toBe(100)
    expect(findTx('t1').status).toBe('FAILED')
    expect(ship().status).toBe('RETURNING')
    expect(db().transactions.some((t) => t.status === 'PENDING' && t.actions.action[0].type === 'return')).toBe(true)
  })

  it('does not apply earlier buys when a later action in the same transaction fails', async () => {
    useSeed(baseSeed({
      transactions: [tradeTx('t1', [
        { type: 'buy', itemName: 'Grain', quantity: 2 },
        { type: 'buy', itemName: 'Unobtainium', quantity: 1 },
      ])],
    }))

    await settleDay()
    expect(findTx('t1').status).toBe('FAILED')
    expect(gold()).toBe(100)
    expect(shipItem('Grain')).toBe(0)
  })

  it('marks transactions left EXECUTING by an interrupted run as FAILED and frees the ship', async () => {
    useSeed(baseSeed({
      ships: [{ id: 's1', player_id: 'p1', speed: 1, status: 'TRAVELING' }],
      transactions: [tradeTx('t1', [{ type: 'buy', itemName: 'Grain', quantity: 1 }], { status: 'EXECUTING' })],
    }))

    const result = await settleDay()
    expect(findTx('t1').status).toBe('FAILED')
    expect(result.shipsRecovered).toBe(1)
    expect(ship().status).toBe('READY')
    expect(gold()).toBe(100)
  })

  it('does not pick up transactions scheduled in the future', async () => {
    useSeed(baseSeed({ transactions: [tradeTx('t1', [{ type: 'buy', itemName: 'Grain', quantity: 1 }], { arrives_on_day: TODAY + 1 })] }))

    const result = await settleDay()
    expect(result.processed).toBe(0)
    expect(findTx('t1').status).toBe('PENDING')
    expect(ship().status).toBe('TRAVELING') // has a pending transaction, so not swept
  })

  it('reports write errors and fails the affected transaction instead of retrying it', async () => {
    useSeed(baseSeed({ transactions: [tradeTx('t1', [{ type: 'buy', itemName: 'Grain', quantity: 1 }])] }))
    fake.failRpc('adjust_player_gold')

    const result = await settleDay()
    expect(result.errors.length).toBeGreaterThan(0)
    expect(findTx('t1').status).toBe('FAILED')
    expect(ship().status).toBe('RETURNING')
  })
})

describe('sweepStuckShips (via runTransactionProcessing)', () => {
  it('resets ships that have no transaction to bring them home', async () => {
    useSeed(baseSeed({
      ships: [
        { id: 's1', player_id: 'p1', speed: 1, status: 'RETURNING' },
        { id: 's2', player_id: 'p1', speed: 1, status: 'TRAVELING' },
      ],
      transactions: [tradeTx('future', [{ type: 'buy', itemName: 'Grain', quantity: 1 }], { ship_id: 's2', arrives_on_day: TODAY + 1 })],
    }))

    const result = await settleDay()
    expect(result.shipsRecovered).toBe(1)
    expect(ship().status).toBe('READY')
    expect(db().ships.find((s) => s.id === 's2').status).toBe('TRAVELING')
  })

  it('frees the ship when its return trip cannot be built', async () => {
    useSeed(baseSeed({
      players: [{ id: 'p1', gold: 100, home_port_id: 'city-missing' }],
      transactions: [tradeTx('t1', [{ type: 'buy', itemName: 'Grain', quantity: 1 }])],
    }))

    const result = await settleDay()
    expect(findTx('t1').status).toBe('COMPLETED')
    expect(result.shipsRecovered).toBe(1)
    expect(ship().status).toBe('READY')
    expect(shipItem('Grain')).toBe(1) // cargo stays aboard for the player to unload
  })
})

describe('runFactoryProcessing', () => {
  it('writes only changed items, as deltas', async () => {
    useSeed(baseSeed({
      player_inventories: [
        { id: 'i1', player_id: 'p1', item_name: 'Grain', quantity: 3 },
        { id: 'i2', player_id: 'p1', item_name: 'Iron', quantity: 4 },
      ],
      factories: [{ id: 'f1', player_id: 'p1', active: true, input_requirements: [], output_production: { item: 'Grain', quantity: 2 } }],
    }))

    const result = await runFactoryProcessing()
    expect(result).toMatchObject({ processed: 1, skipped: 0, failed: 0, errors: [] })
    expect(playerItem('Grain')).toBe(5)
    expect(playerItem('Iron')).toBe(4)
    expect(fake.rpcCalls).toEqual([
      { fn: 'adjust_player_item', args: { p_player_id: 'p1', p_item_name: 'Grain', p_delta: 2 } },
    ])
  })

  it('consumes inputs (including Gold) and lets one factory feed the next', async () => {
    useSeed(baseSeed({
      player_inventories: [{ id: 'i1', player_id: 'p1', item_name: 'Grain', quantity: 1 }],
      factories: [
        { id: 'f1', player_id: 'p1', active: true, input_requirements: [], output_production: { item: 'Grain', quantity: 2 } },
        { id: 'f2', player_id: 'p1', active: true, input_requirements: [{ item: 'Grain', quantity: 3 }, { item: 'Gold', quantity: 10 }], output_production: { item: 'Bread', quantity: 1 } },
      ],
    }))

    const result = await runFactoryProcessing()
    expect(result.processed).toBe(2)
    expect(playerItem('Grain')).toBe(0)
    expect(playerItem('Bread')).toBe(1)
    expect(gold()).toBe(90)
  })

  it('preserves inventory changes made by other writers during the run', async () => {
    useSeed(baseSeed({
      player_inventories: [{ id: 'i1', player_id: 'p1', item_name: 'Grain', quantity: 3 }],
      factories: [{ id: 'f1', player_id: 'p1', active: true, input_requirements: [], output_production: { item: 'Grain', quantity: 2 } }],
    }))

    // Simulate a player transfer landing between the factory's read and write
    const realRpc = supabase.rpc
    supabase.rpc = async (fn, args) => {
      if (fn === 'adjust_player_item') {
        db().player_inventories.find((r) => r.item_name === 'Grain').quantity += 10
      }
      return realRpc(fn, args)
    }

    await runFactoryProcessing()
    expect(playerItem('Grain')).toBe(15) // 3 + 10 (concurrent) + 2 (factory)
  })

  it('skips factories with missing inputs without writing anything', async () => {
    useSeed(baseSeed({
      factories: [{ id: 'f1', player_id: 'p1', active: true, input_requirements: [{ item: 'Iron', quantity: 5 }], output_production: { item: 'Tools', quantity: 1 } }],
    }))

    const result = await runFactoryProcessing()
    expect(result).toMatchObject({ processed: 0, skipped: 1 })
    expect(fake.rpcCalls).toEqual([])
  })

  it('reports write failures instead of silently losing them', async () => {
    useSeed(baseSeed({
      factories: [{ id: 'f1', player_id: 'p1', active: true, input_requirements: [], output_production: { item: 'Grain', quantity: 2 } }],
    }))
    fake.failRpc('adjust_player_item')

    const result = await runFactoryProcessing()
    expect(result.errors).toHaveLength(1)
  })
})
