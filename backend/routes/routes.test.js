import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { startTestServer } = require('../test-utils/testServer')

let server
let fake

beforeAll(async () => { server = await startTestServer() })
afterAll(() => server.close())

beforeEach(() => {
  fake = server.useDatabase({
    admin_users: [{ id: 'admin', email: 'a@x.test', role: 'admin' }, { id: 'boss', email: 'b@x.test', role: 'super_admin' }],
    admin_audit_log: [],
    players: [
      { id: 'p1', email: 'ann_1@example.com', gold: 100, home_port_id: 'home', archived: false, onboarding_complete: false },
      { id: 'gone', email: 'ann21@example.com', gold: 5, home_port_id: 'home', archived: true, onboarding_complete: true },
    ],
    cities: [{ id: 'home', name: 'Home', size: 2, volatility: 0, location: { x: 0, y: 0 }, active: true }],
    items: [{ id: 'i1', name: 'Grain', active: true }],
    ships: [{ id: 's1', player_id: 'p1', name: 'Gull', speed: 1, cargo_capacity: 10, status: 'READY' }],
    ship_inventories: [{ id: 'si', ship_id: 's1', item_name: 'Grain', quantity: 6 }],
    transactions: [],
    configurations: [{ key: 'max_trade_actions', value: 10 }],
    city_tags: [],
    game_clock: [{ current_day: 4, day_length_minutes: 60, next_day_at: '2999-01-01T00:00:00Z', seconds_left: null }],
    city_tag_assignments: [],
  })
})

async function call(user, method, path, body) {
  const res = await fetch(`${server.url}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user && { Authorization: `Bearer ${user}` }) },
    body: body && JSON.stringify(body),
  })
  return { status: res.status, body: await res.json() }
}
const audits = () => fake.tables().admin_audit_log

describe('player routes', () => {
  const transfer = { ship_id: 's1', item_name: 'Grain', quantity: 2, direction: 'to_player' }

  it('refuse archived players, and accounts without a player', async () => {
    expect(await call('gone', 'POST', '/inventory/transfer', transfer)).toMatchObject({ status: 403, body: { error: 'This account is archived' } })
    expect((await call('gone', 'POST', '/transactions', {})).status).toBe(403)
    expect((await call('gone', 'POST', '/onboarding/complete', { ship_name: 'X' })).status).toBe(403)
    expect((await call('nobody', 'POST', '/inventory/transfer', transfer)).status).toBe(404)
    expect((await call(null, 'POST', '/inventory/transfer', transfer)).status).toBe(401)
    expect(fake.rpcCalls).toEqual([])
  })

  it.each([
    ['to_player', { p_from_ship: 's1', p_to_ship: null }],
    ['to_ship', { p_from_ship: null, p_to_ship: 's1' }],
    ['ship_to_ship', { p_from_ship: 's1', p_to_ship: 's2' }],
  ])('transfer %s', async (direction, ships) => {
    fake.onRpc('transfer_item', () => ({ data: null, error: null }))
    const res = await call('p1', 'POST', '/inventory/transfer', { ...transfer, direction, destination_ship_id: 's2' })
    expect(res.status).toBe(200)
    expect(fake.rpcCalls[0].args).toMatchObject({ p_player_id: 'p1', p_item_name: 'Grain', p_quantity: 2, ...ships })
  })

  it('reject bad transfers with a message', async () => {
    for (const bad of [{ quantity: -1 }, { quantity: 1.5 }, { direction: 'toString' }, { direction: 'ship_to_ship' }, { item_name: '' }, { ship_id: undefined }]) {
      const res = await call('p1', 'POST', '/inventory/transfer', { ...transfer, ...bad })
      expect(res).toMatchObject({ status: 400, body: { error: expect.any(String) } })
    }
  })

  it('pass on messages from our database functions, but not database errors', async () => {
    fake.onRpc('transfer_item', () => ({ data: null, error: { code: 'GM400', message: 'Not enough Grain to move' } }))
    expect(await call('p1', 'POST', '/inventory/transfer', transfer)).toMatchObject({ status: 400, body: { error: 'Not enough Grain to move' } })
    fake.onRpc('transfer_item', () => ({ data: null, error: { code: '42P01', message: 'secret table missing' } }))
    const res = await call('p1', 'POST', '/inventory/transfer', transfer)
    expect(res).toMatchObject({ status: 500, body: { error: 'Internal server error' } })
  })

  it('say what a new player was given', async () => {
    fake.onRpc('complete_onboarding', ({ p_ship, p_factory }) => ({ data: { ship: p_ship, factory: p_factory }, error: null }))
    const res = await call('p1', 'POST', '/onboarding/complete', { ship_name: ' Tern ' })
    expect(res.body).toMatchObject({ gold: 100, ship: { name: 'Tern', cargo_capacity: 15 }, factory: { output_production: { item: 'Grain', quantity: 2 } } })
    // and their Exchange is stocked, for the stock put out on day 1
    expect(fake.tables().exchange_offers.filter((o) => o.player_id === 'p1' && o.stocked_day === 1)).toHaveLength(4)
  })

  it('onboard a player even if their Exchange cannot be stocked yet', async () => {
    fake.onRpc('complete_onboarding', ({ p_ship, p_factory }) => ({ data: { ship: p_ship, factory: p_factory }, error: null }))
    fake.failRpc('stock_exchange')
    expect((await call('p1', 'POST', '/onboarding/complete', { ship_name: 'Tern' })).status).toBe(200)
  })

  it('make a player for a signed-in account that has none', async () => {
    fake.onRpc('create_player', () => ({ data: 'nobody', error: null }))
    expect(await call('nobody', 'POST', '/onboarding/start')).toMatchObject({ status: 200 })
    expect(fake.rpcCalls).toEqual([{ fn: 'create_player', args: { p_user_id: 'nobody' } }])
    expect((await call(null, 'POST', '/onboarding/start')).status).toBe(401)

    fake.onRpc('create_player', () => ({ data: null, error: { code: 'GM400', message: 'Confirm your email address first' } }))
    expect(await call('nobody', 'POST', '/onboarding/start')).toMatchObject({ status: 400, body: { error: 'Confirm your email address first' } })
  })
})

describe('admin routes', () => {
  const ship = { player_id: 'p1', name: 'Tern', speed: 2, cargo_capacity: 20 }

  it('are for admins only', async () => {
    for (const path of ['audit-log', 'cities', 'city-tags', 'clock', 'game', 'items', 'map', 'market/home', 'players', 'players/p1', 'price-overrides', 'settings']) {
      expect((await call('p1', 'GET', `/admin/${path}`)).status, path).toBe(403)
    }
    expect((await call('p1', 'POST', '/admin/ships', ship)).status).toBe(403)
    expect((await call('p1', 'POST', '/admin/clock/run-day')).status).toBe(403)
    expect((await call('p1', 'POST', '/admin/game/reset', { confirm: 'RESET' })).status).toBe(403)
    expect((await call('admin', 'GET', '/admin/admins')).status).toBe(403) // super admins only
    expect((await call('admin', 'POST', '/admin/admins', { email: 'ann_1@example.com', role: 'admin' })).status).toBe(403)
  })

  it('send one error shape', async () => {
    const res = await call('admin', 'POST', '/admin/ships', { ...ship, speed: 0, name: '' })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/Name.*Speed/)
    expect(res.body.errors).toBeUndefined()
  })

  it('record the change, and still succeed if recording it fails', async () => {
    expect((await call('admin', 'POST', '/admin/ships', ship)).status).toBe(201)
    expect(audits()).toMatchObject([{ admin_id: 'admin', action: 'CREATE', entity_type: 'ship' }])

    fake.failTable('insert', 'admin_audit_log')
    expect((await call('admin', 'POST', '/admin/ships', ship)).status).toBe(201)
    expect(fake.tables().ships).toHaveLength(3)
    expect(audits()).toHaveLength(1)
  })

  it('delete ships that have only finished trades', async () => {
    fake.tables().transactions.push({ id: 't1', ship_id: 's1', status: 'PENDING' })
    expect((await call('admin', 'DELETE', '/admin/ships/s1')).status).toBe(400)
    fake.tables().transactions[0].status = 'COMPLETED'
    expect((await call('admin', 'DELETE', '/admin/ships/s1')).status).toBe(200)
    expect((await call('admin', 'DELETE', '/admin/ships/s1')).status).toBe(404)
  })

  it('give and take gold and items, stopping at zero', async () => {
    const gold = (amount) => call('admin', 'POST', '/admin/players/p1/gold', { amount })
    expect((await gold(25.5)).body).toEqual({ gold: 125.5 })
    expect((await gold(-500)).body).toEqual({ gold: 0 })
    for (const bad of [0, '5', 0.001, null]) expect((await gold(bad)).status, String(bad)).toBe(400)
    expect((await call('admin', 'POST', '/admin/players/nobody/gold', { amount: 1 })).status).toBe(404)

    const items = (item_name, amount) => call('admin', 'POST', '/admin/players/p1/items', { item_name, amount })
    expect((await items('Grain', 500)).body).toEqual({ item_name: 'Grain', quantity: 500 })
    expect((await items('Grain', -501)).body).toEqual({ item_name: 'Grain', quantity: 0 })
    expect((await items('Grian', 1)).body.error).toBe('No such item: Grian')
    expect((await items('Gold', 1)).status).toBe(400)
    expect((await items('Grain', 1.5)).status).toBe(400)
    expect(audits().map((a) => a.details)).toMatchObject([{ gold_change: 25.5 }, { gold_change: -500 }, { change: 500 }, { change: -501, quantity: 0 }])
  })

  it('load cargo within the space of the ship', async () => {
    const cargo = (amount) => call('admin', 'POST', '/admin/ships/s1/cargo', { item_name: 'Grain', amount })
    expect((await cargo(4)).body).toEqual({ item_name: 'Grain', quantity: 10 })
    expect((await cargo(1)).body.error).toMatch(/room for 0 more/)
    expect((await cargo(-3)).body).toEqual({ item_name: 'Grain', quantity: 7 })
  })

  it('show a player with their ships, cargo and trips', async () => {
    fake.tables().ships[0].ship_inventories = [{ item_name: 'Grain', quantity: 6 }]
    fake.tables().transactions.push({ id: 't1', player_id: 'p1', ship_id: 's1', status: 'PENDING', arrives_on_day: 6, cities: { name: 'Home' } })
    expect((await call('admin', 'GET', '/admin/players/p1')).body).toMatchObject({
      gold: 100, inventory: [], factories: [],
      ships: [{ name: 'Gull', cargo: [{ item_name: 'Grain', quantity: 6 }], trip: { city: 'Home', arrives_on_day: 6 } }],
    })
    expect((await call('admin', 'GET', '/admin/players/nobody')).status).toBe(404)
  })

  it('only retire a city nobody lives in, and only allow open cities as a home port', async () => {
    fake.tables().cities.push({ id: 'far', name: 'Far', active: true })
    const retire = (id, active) => call('admin', 'PUT', `/admin/cities/${id}/active`, { active })
    expect((await retire('home', false)).body.error).toMatch(/ann_1@example.com/)
    expect((await retire('far', false)).body).toMatchObject({ active: false })
    expect((await call('admin', 'PUT', '/admin/players/p1/home-port', { city_id: 'far' })).status).toBe(400)
    expect((await retire('far', true)).body).toMatchObject({ active: true })
    expect((await call('admin', 'PUT', '/admin/players/p1/home-port', { city_id: 'far' })).status).toBe(200)
    expect(fake.tables().players[0].home_port_id).toBe('far')
  })

  it('do not rename items', async () => {
    expect((await call('admin', 'PUT', '/admin/items/i1', { name: 'Wheat', base_price: 5 })).status).toBe(400)
    expect((await call('admin', 'PUT', '/admin/items/i1', { base_price: 5, tags: ['Food'] })).body).toMatchObject({ name: 'Grain', base_price: 5, tags: ['Food'] })
    expect((await call('admin', 'PUT', '/admin/items/i1', { base_price: 5.5 })).status).toBe(400)
    expect((await call('admin', 'POST', '/admin/items', { name: 'Gold', base_price: 5 })).status).toBe(400)
  })

  it('choose the only city that sells an item', async () => {
    const save = (only_sold_in) => call('admin', 'PUT', '/admin/items/i1', { base_price: 5, only_sold_in })
    expect((await save('home')).body).toMatchObject({ only_sold_in: 'home' })
    expect((await save(undefined)).body).toMatchObject({ only_sold_in: 'home' }) // not sent, so not changed
    expect((await save(['home'])).status).toBe(400)
    expect((await save('')).status).toBe(400)
    expect((await save(null)).body).toMatchObject({ only_sold_in: null })
  })

  it('set a price, which then drifts back', async () => {
    fake.tables().price_sheets = [{ id: 'ps', city_id: 'home', item_id: 'i1', price: 11, stock_level: 0.9, items: { name: 'Grain', base_price: 10, active: true, tags: [] } }]
    expect((await call('admin', 'PUT', '/admin/market/home/i1', { price: 20 })).status).toBe(200)
    expect((await call('admin', 'GET', '/admin/market/home')).body).toMatchObject([{ name: 'Grain', price: 20, target: 10, stock: 556, normal_stock: 1200 }])
    for (const price of [0, '5', null, 100000]) expect((await call('admin', 'PUT', '/admin/market/home/i1', { price })).status).toBe(400)
  })

  it('delete the tag of a price override with it, so its name can be used again', async () => {
    const override = { name: 'Festival', description: 'x', effects: { supply: { goods: {}, tags: {} }, demand: { goods: { Grain: 1 }, tags: {} } }, city_id: 'home', days: 2 }
    const bad = [
      { supply: { goods: {}, tags: {} }, demand: { goods: {}, tags: {} } }, // does nothing
      { goods: { Grain: 1 }, tags: {} }, // the old format
      { demand: { goods: { Grain: 1 }, tags: {} } },
      { supply: { goods: {}, tags: {} }, demand: { goods: { Grain: '1' }, tags: {} } },
    ]
    for (const effects of bad) expect((await call('admin', 'POST', '/admin/price-overrides', { ...override, effects })).status).toBe(400)
    const { body } = await call('admin', 'POST', '/admin/price-overrides', override)
    expect(body.assignment).toMatchObject({ city_id: 'home', is_permanent: false, expires_on_day: 6 })
    fake.tables().city_tag_assignments[0].city_tags = { is_admin_override: true }
    await call('admin', 'DELETE', `/admin/price-overrides/${body.assignment.id}?mode=expire`)
    expect(fake.tables().city_tag_assignments[0].expires_on_day).toBe(5)
    await call('admin', 'DELETE', `/admin/price-overrides/${body.assignment.id}`)
    expect([fake.tables().city_tags, fake.tables().city_tag_assignments]).toEqual([[], []])
  })

  it('need a sensible size for a city', async () => {
    const city = { name: 'Home', size: 3, volatility: 0.1, location: { x: 0, y: 0 } }
    expect((await call('admin', 'PUT', '/admin/cities/home', city)).body).toMatchObject({ size: 3 })
    for (const size of [0, 101, '2', undefined]) expect((await call('admin', 'PUT', '/admin/cities/home', { ...city, size })).status).toBe(400)
  })

  it('settle prices after a reset, which still counts if that fails', async () => {
    fake.onRpc('reset_game', () => ({ data: { current_day: 1 }, error: null }))
    const tag = { active: true, effects: { supply: { goods: {}, tags: {} }, demand: { goods: { Grain: 1 }, tags: {} } } }
    Object.assign(fake.tables().items[0], { base_price: 10, tags: [] })
    fake.tables().city_tag_assignments = [{ id: 'a', city_id: 'home', active: true, is_permanent: true, city_tags: tag }]
    fake.tables().price_sheets = [{ id: 'ps', city_id: 'home', item_id: 'i1', price: 10, stock_level: 1 }]
    const reset = () => call('admin', 'POST', '/admin/game/reset', { confirm: 'RESET' })
    expect((await reset()).status).toBe(200)
    expect(fake.tables().price_sheets[0]).toMatchObject({ price: 18.66, stock_level: 0.5 })
    fake.failTable('upsert', 'price_sheets')
    expect((await reset()).status).toBe(200)
    expect(audits()).toHaveLength(2)
  })

  it('reset only when confirmed', async () => {
    fake.onRpc('reset_game', () => ({ data: { current_day: 1 }, error: null }))
    for (const body of [{}, { confirm: 'reset' }]) expect((await call('admin', 'POST', '/admin/game/reset', body)).status).toBe(400)
    expect(fake.rpcCalls).toEqual([])
    expect((await call('admin', 'POST', '/admin/game/reset', { confirm: 'RESET' })).body).toEqual({ clock: { current_day: 1 } })
    expect(audits()).toMatchObject([{ entity_type: 'game', details: { players: 2, archivedPlayers: 1, ships: 1, shipsAtSea: 0 } }])
  })

  it('let super admins manage everyone but themselves', async () => {
    expect((await call('boss', 'POST', '/admin/admins', { email: 'who@x.test', role: 'admin' })).status).toBe(404)
    expect((await call('boss', 'POST', '/admin/admins', { email: ' Ann_1@Example.com ', role: 'admin' })).body).toMatchObject({ id: 'p1', role: 'admin' })
    expect((await call('boss', 'PUT', '/admin/admins/p1', { role: 'super_admin' })).body.role).toBe('super_admin')
    expect((await call('boss', 'PUT', '/admin/admins/p1', { role: 'owner' })).status).toBe(400)
    expect((await call('boss', 'DELETE', '/admin/admins/boss')).status).toBe(400)
    expect((await call('boss', 'PUT', '/admin/admins/boss', { role: 'admin' })).status).toBe(400)
    expect((await call('boss', 'DELETE', '/admin/admins/p1')).status).toBe(200)
    expect((await call('boss', 'GET', '/admin/admins')).body).toHaveLength(2)
  })

  it('only save settings the game knows, with items that exist', async () => {
    const start = { starting_gold: 5, first_ship: { speed: 1, cargo_capacity: 5 }, first_factory: { possible_outputs: ['Grain'], possible_inputs: [], output_quantity: 1 } }
    const put = (key, value) => call('admin', 'PUT', `/admin/settings/${key}`, { value })
    expect((await put('starting_player_state', start)).status).toBe(200)
    start.first_factory.possible_outputs = ['Grian']
    expect((await put('starting_player_state', start)).body.error).toBe('No such item: Grian')
    expect((await put('anything', 1)).status).toBe(404)
    expect((await call('admin', 'GET', '/admin/settings')).body).toMatchObject({ max_trade_actions: 10, ship_speed_scalar: 1, starting_player_state: { starting_gold: 5 } })
  })

  it('check the edges of the map', async () => {
    fake.tables().map_config = [{ id: 'm', x_min: -5, x_max: 5, y_min: -5, y_max: 5 }]
    const bounds = { x_min: -8, x_max: 8, y_min: -5, y_max: 6 }
    expect((await call('admin', 'PUT', '/admin/map', bounds)).body).toMatchObject(bounds)
    expect((await call('admin', 'PUT', '/admin/map', { ...bounds, x_min: 8 })).status).toBe(400)
    expect((await call('admin', 'PUT', '/admin/map', { x_min: 1 })).status).toBe(400)
  })

  it('search players literally, hiding archived ones', async () => {
    const emails = async (query) => (await call('admin', 'GET', `/admin/players?q=${query}`)).body.map((p) => p.email)
    expect(await emails('ANN')).toEqual(['ann_1@example.com'])
    expect(await emails('ann&archived=true')).toHaveLength(2)
    expect(await emails('n_1&archived=true')).toEqual(['ann_1@example.com'])
  })

  it('only accept a whole number of trade actions', async () => {
    for (const value of [0, 2.5, '5', null]) {
      expect((await call('admin', 'PUT', '/admin/settings/max_trade_actions', { value })).status).toBe(400)
    }
    expect((await call('admin', 'PUT', '/admin/settings/max_trade_actions', { value: 3 })).body).toMatchObject({ value: 3 })
    expect(audits()).toMatchObject([{ details: { previous_value: 10, new_value: 3 } }])
  })

  it('do not let a tag edit change fields that are not editable', async () => {
    fake.tables().city_tags.push({ id: 't1', name: 'Port', description: 'A port', effects: { supply: { goods: {}, tags: {} }, demand: { goods: {}, tags: {} } }, active: true })
    await call('admin', 'PUT', '/admin/city-tags/t1', { name: 'Harbor', active: false, id: 'other' })
    expect(fake.tables().city_tags[0]).toMatchObject({ id: 't1', name: 'Harbor', active: true })
  })

  it('run the next day once, however often it is asked', async () => {
    const [first, second] = await Promise.all([1, 2].map(() => call('admin', 'POST', '/admin/clock/run-day', { day: 4 })))
    expect(first).toMatchObject({ status: 200, body: { clock: { current_day: 5 }, steps: [{ step: 'market', status: 'done' }, { step: 'trades' }, { step: 'factories' }, { step: 'exchange' }] } })
    expect(second.status).toBe(400)
    expect((await call('admin', 'POST', '/admin/clock/run-day', {})).status).toBe(400)
    expect(audits()).toMatchObject([{ entity_type: 'game_day', entity_id: '5' }])
    expect((await call('admin', 'GET', '/admin/clock')).body).toMatchObject({ clock: { current_day: 5 }, steps: [{}, {}, {}, {}] })
  })

  it('only accept a sensible day length', async () => {
    for (const minutes of [0, 1.5, '60', 43201, undefined]) {
      expect((await call('admin', 'PUT', '/admin/clock/day-length', { minutes })).status).toBe(400)
    }
  })
})

describe('audit log', () => {
  it('lists what admins did, newest first, a page at a time, with their emails', async () => {
    const log = audits()
    for (let i = 0; i < 52; i++) {
      log.push({ id: `e${i}`, admin_id: i === 0 ? 'removed' : 'admin', action: 'UPDATE', entity_type: 'item', entity_id: 'i1', details: { n: i }, timestamp: new Date(Date.UTC(2030, 0, 1, 0, i)).toISOString() })
    }
    const first = await call('admin', 'GET', '/admin/audit-log')
    expect(first.status).toBe(200)
    expect(first.body.more).toBe(true)
    expect(first.body.entries).toHaveLength(50)
    expect(first.body.entries[0]).toMatchObject({ id: 'e51', admin_email: 'a@x.test', details: { n: 51 } })

    const next = await call('admin', 'GET', `/admin/audit-log?before=${encodeURIComponent(first.body.entries[49].timestamp)}`)
    expect(next.body).toEqual({ more: false, entries: [expect.objectContaining({ id: 'e1' }), expect.objectContaining({ id: 'e0', admin_email: null })] })

    expect((await call('admin', 'GET', '/admin/audit-log?before=soon')).status).toBe(400)
  })
})

describe('exchange routes', () => {
  const bought = { kind: 'ship', price: 600, gold: 0, asset: { id: 's9' } }

  it('buy an offer from the current stock, with a ship name if it is a ship', async () => {
    fake.onRpc('buy_exchange_offer', () => ({ data: bought, error: null }))
    expect(await call('p1', 'POST', '/exchange/offers/o1/buy', { ship_name: ' Swift ' })).toEqual({ status: 200, body: bought })
    // day 4 is in the stock put out on day 1
    expect(fake.rpcCalls[0].args).toEqual({ p_player_id: 'p1', p_offer_id: 'o1', p_stocked_day: 1, p_day: 4, p_ship_name: 'Swift' })
    await call('p1', 'POST', '/exchange/offers/o2/buy', {})
    expect(fake.rpcCalls[1].args.p_ship_name).toBeNull()
  })

  it('refuse a long ship name, archived players, and pass on what the database refuses', async () => {
    expect((await call('p1', 'POST', '/exchange/offers/o1/buy', { ship_name: 'x'.repeat(51) })).status).toBe(400)
    expect((await call('gone', 'POST', '/exchange/offers/o1/buy', {})).status).toBe(403)
    expect((await call('gone', 'POST', '/exchange/reroll', {})).status).toBe(403)
    expect(fake.rpcCalls).toEqual([])
    fake.onRpc('buy_exchange_offer', () => ({ data: null, error: { code: 'GM400', message: 'Not enough gold: it costs 600' } }))
    expect(await call('p1', 'POST', '/exchange/offers/o1/buy', { ship_name: 'Swift' })).toMatchObject({ status: 400, body: { error: 'Not enough gold: it costs 600' } })
  })

  it('reroll with new offers for every slot, priced for what the player owns', async () => {
    fake.onRpc('reroll_exchange', () => ({ data: [], error: null }))
    expect(await call('p1', 'POST', '/exchange/reroll', {})).toEqual({ status: 200, body: { offers: [] } })
    const { args } = fake.rpcCalls[0]
    expect(args).toMatchObject({ p_player_id: 'p1', p_stocked_day: 1, p_cost: 75 })
    expect(args.p_offers.map((o) => o.slot)).toEqual([0, 1, 2, 3])
    expect(args.p_offers[0]).toMatchObject({ kind: 'ship' })
  })

  it('let admins change what the Exchange sells, but only to real items', async () => {
    const { EXCHANGE_DEFAULT } = require('../game/exchangeDefaults')
    const granary = { name: 'Granary', price: 300, weight: 1, input_requirements: [{ item: 'Grain', quantity: 4 }], output_production: { item: 'Gold', quantity: 35 } }
    const value = { ...EXCHANGE_DEFAULT, refresh_days: 3, factories: [granary] }

    expect(await call('admin', 'PUT', '/admin/settings/exchange', { value: { ...value, offers: 1 } })).toMatchObject({ status: 400, body: { error: 'offers must be a whole number from 2 to 8' } })
    const unknown = { ...value, factories: [{ ...granary, input_requirements: [{ item: 'Coal', quantity: 1 }] }] }
    expect(await call('admin', 'PUT', '/admin/settings/exchange', { value: unknown })).toMatchObject({ status: 400, body: { error: 'No such item: Coal' } })
    expect(audits()).toEqual([])

    expect(await call('admin', 'PUT', '/admin/settings/exchange', { value })).toMatchObject({ status: 200, body: { value } })
    expect(audits()).toMatchObject([{ entity_id: 'exchange', details: { new_value: { refresh_days: 3 } } }])
    expect((await call('admin', 'GET', '/admin/settings')).body.exchange.refresh_days).toBe(3)
  })
})
