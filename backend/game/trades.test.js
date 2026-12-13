import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const supabase = require('../lib/supabase')
const { createFakeSupabase } = require('../test-utils/fakeSupabase')
const { checkPlan, settle, sendShip, previewTrip, runTransactionProcessing } = require('./trades')

const buy = (itemName, quantity) => ({ type: 'buy', itemName, quantity })
const sell = (itemName, quantity) => ({ type: 'sell', itemName, quantity })
const MARKET = { Grain: { price: 10, active: true }, Iron: { price: 20, active: true }, Amber: { price: 5, active: false } }

describe('settle', () => {
  it('records what was asked for and what happened, in order', () => {
    const after = settle([sell('Iron', 5), buy('Grain', 10)], { gold: 0, cargo: { Iron: 3 }, market: MARKET })
    expect(after).toEqual({
      gold: 0,
      cargo: { Iron: 0, Grain: 6 },
      results: [
        { type: 'sell', itemName: 'Iron', requested: 5, filled: 3, price: 20, total: 60 },
        { type: 'buy', itemName: 'Grain', requested: 10, filled: 6, price: 10, total: 60 },
      ],
    })
  })

  it('buys everything affordable despite decimal rounding', () => {
    const { gold, results } = settle([buy('Grain', 5)], { gold: 0.3, cargo: {}, market: { Grain: { price: 0.1, active: true } } })
    expect(results[0].filled).toBe(3)
    expect(gold).toBe(0)
  })

  it('buys nothing when the player is in debt', () => {
    expect(settle([buy('Grain', 1)], { gold: -5, cargo: {}, market: MARKET })).toMatchObject({ gold: -5, results: [{ filled: 0 }] })
  })

  it('sells retired items but does not buy them', () => {
    const { results } = settle([sell('Amber', 1), buy('Amber', 1)], { gold: 100, cargo: { Amber: 1 }, market: MARKET })
    expect(results.map((r) => r.filled)).toEqual([1, 0])
  })

  it.each([
    [buy('Grain', 0)], [buy('Grain', -5)], [sell('Grain', 1.5)], [sell('Grain', '3')], [buy('', 1)], [{ type: 'steal', itemName: 'Grain', quantity: 1 }], [null],
  ])('rejects %j', (action) => {
    expect(() => settle([action], { gold: 100, cargo: {}, market: MARKET })).toThrow(/Action 1/)
  })
})

describe('checkPlan', () => {
  const ship = { cargo: { Iron: 4 }, capacity: 10, market: MARKET }

  it('follows the cargo through each action', () => {
    expect(checkPlan([sell('Iron', 4), buy('Grain', 10)], ship)).toBeNull()
    expect(checkPlan([buy('Grain', 10), sell('Iron', 4)], ship)).toMatch(/Action 1: not enough cargo space/)
    expect(checkPlan([buy('Grain', 2), sell('Grain', 3)], ship)).toMatch(/Action 2: not enough Grain/)
  })

  it('refuses retired and unpriced items, except selling retired ones', () => {
    expect(checkPlan([buy('Amber', 1)], ship)).toMatch(/Amber isn't traded there/)
    expect(checkPlan([buy('Unobtainium', 1)], ship)).toMatch(/isn't traded there/)
    expect(checkPlan([sell('Amber', 1)], { ...ship, cargo: { Amber: 1 } })).toBeNull()
  })
})

describe('with a database', () => {
  const original = { from: supabase.from, rpc: supabase.rpc }
  const player = { id: 'p1', home_port_id: 'home' }
  let fake

  function useSeed(overrides = {}) {
    fake = createFakeSupabase({
      players: [{ id: 'p1', gold: 100, home_port_id: 'home' }],
      ships: [{ id: 's1', player_id: 'p1', speed: 1, cargo_capacity: 10, status: 'READY' }],
      cities: [{ id: 'home', active: true, location: { x: 0, y: 0 } }, { id: 'port', active: true, location: { x: 3, y: 4 } }],
      price_sheets: [{ city_id: 'port', price: 10, items: { name: 'Grain', active: true } }],
      ship_inventories: [{ id: 'si', ship_id: 's1', item_name: 'Iron', quantity: 4 }],
      configurations: [{ key: 'max_trade_actions', value: 2 }],
      game_clock: [{ current_day: 3 }],
      ...overrides,
    })
    fake.onRpc('dispatch_ship', () => ({ data: { transaction_id: 'new-trade', arrival_day: 8 }, error: null }))
    supabase.from = fake.client.from
    supabase.rpc = fake.client.rpc
  }
  beforeEach(() => useSeed())
  afterEach(() => { Object.assign(supabase, original) })

  const send = (actions, extra) => sendShip(player, { shipId: 's1', targetCityId: 'port', actions, ...extra })

  it('sends a ship with clean actions and the cargo it was checked against', async () => {
    const trade = await send([{ ...buy('Grain', 2), price: 1, junk: true }])
    expect(trade).toMatchObject({ transactionId: 'new-trade', travelDays: 5, arrivesOnDay: 8 })
    expect(fake.rpcCalls).toEqual([{
      fn: 'dispatch_ship',
      args: expect.objectContaining({
        p_player_id: 'p1', p_ship_id: 's1', p_target_city_id: 'port',
        p_transaction_type: 'BUY', p_actions: { action: [buy('Grain', 2)] }, p_travel_days: 5, p_cargo: 4,
      }),
    }])
  })

  it('does not send a ship to a retired city, but settles one already on its way', async () => {
    useSeed({ transactions: [arrived([buy('Grain', 1)])] })
    fake.tables().cities[1].active = false
    await expect(send([buy('Grain', 1)])).rejects.toThrow('no longer open for trade')
    expect(await runTransactionProcessing(3)).toMatchObject({ processed: 1, failed: 0 })
    expect(fake.tables().transactions).toHaveLength(2) // and it comes home
  })

  it('uses the ship speed setting in both directions', async () => {
    useSeed({ configurations: [{ key: 'ship_speed_scalar', value: 2 }], transactions: [arrived([buy('Grain', 1)])] })
    expect(await previewTrip(player, { shipId: 's1', targetCityId: 'port' })).toEqual({ days: 3, arrivesOnDay: 6 })
    await runTransactionProcessing(3)
    expect(fake.tables().transactions.find((t) => t.id !== 't1').arrives_on_day).toBe(6)
  })

  it('enforces the max_trade_actions setting, or 10 without one', async () => {
    const three = [buy('Grain', 1), buy('Grain', 1), buy('Grain', 1)]
    await expect(send(three)).rejects.toMatchObject({ statusCode: 400, message: 'A trade can have at most 2 actions' })
    useSeed({ configurations: [] })
    await expect(send(three)).resolves.toBeTruthy()
    await expect(send(Array(11).fill(buy('Grain', 1)))).rejects.toThrow('at most 10')
  })

  it("refuses someone else's ship, ships at sea, and bad input", async () => {
    useSeed({ ships: [
      { id: 's1', player_id: 'other', speed: 1, cargo_capacity: 10, status: 'READY' },
      { id: 's2', player_id: 'p1', speed: 1, cargo_capacity: 10, status: 'TRAVELING' },
    ] })
    await expect(send([buy('Grain', 1)])).rejects.toMatchObject({ statusCode: 404 })
    await expect(send([buy('Grain', 1)], { shipId: 's2' })).rejects.toThrow('not docked')
    await expect(send([])).rejects.toMatchObject({ statusCode: 400 })
    await expect(send([buy('Grain', 1)], { targetCityId: undefined })).rejects.toThrow('targetCityId')
    await expect(previewTrip(player, { shipId: 's1', targetCityId: 'port' })).rejects.toMatchObject({ statusCode: 404 })
    expect(fake.rpcCalls).toEqual([])
  })

  const arrived = (actions) => ({
    id: 't1', player_id: 'p1', ship_id: 's1', target_city_id: 'port', status: 'PENDING',
    arrives_on_day: 3, created_at: '2030-01-01', actions: { action: actions },
  })
  const trade = () => fake.tables().transactions.find((t) => t.id === 't1')

  it('saves the results of a trade, and what is unloaded at home', async () => {
    useSeed({ transactions: [arrived([buy('Grain', 50)])] })
    await runTransactionProcessing(3)
    expect(trade()).toMatchObject({
      status: 'COMPLETED',
      results: [{ type: 'buy', itemName: 'Grain', requested: 50, filled: 10, price: 10, total: 100 }],
    })
    expect(fake.tables().transactions.find((t) => t.id !== 't1').arrives_on_day).toBe(8)
    await runTransactionProcessing(7) // still on its way home
    expect(fake.tables().ships[0].status).toBe('RETURNING')
    await runTransactionProcessing(8)
    const trip = fake.tables().transactions.find((t) => t.actions.action[0].type === 'return')
    expect(trip.results).toEqual([
      { type: 'unload', itemName: 'Iron', filled: 4 },
      { type: 'unload', itemName: 'Grain', filled: 10 },
    ])
  })

  it('saves a readable reason when a trade fails, without internal details', async () => {
    useSeed({ transactions: [arrived([buy('Unobtainium', 1)])] })
    await runTransactionProcessing(3)
    expect(trade()).toMatchObject({ status: 'FAILED', failure_reason: "Unobtainium isn't traded there." })

    useSeed({ transactions: [arrived([buy('Grain', 1)])] })
    fake.failRpc('adjust_player_gold')
    await runTransactionProcessing(3)
    expect(trade().failure_reason).toBe('Something went wrong while settling this trade.')
  })

  it('releases claimed trades for the next run when loading fails', async () => {
    useSeed({ transactions: [arrived([buy('Grain', 1)])] })
    fake.failTable('select', 'price_sheets')
    await expect(runTransactionProcessing(3)).rejects.toThrow()
    expect(trade().status).toBe('PENDING')
  })
})
